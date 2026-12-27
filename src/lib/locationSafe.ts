import { tryReadAndroidBridgeGps } from './offlineSmsSos';
import { getCachedGpsFix, saveCachedGpsFix } from './connectivityAndDnd';

export const PK_SAFE_GPS_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 12000,
  maximumAge: 10000,
};

export type SafeLocationErrorCode =
  | 'PERMISSION_DENIED'
  | 'POSITION_UNAVAILABLE'
  | 'TIMEOUT'
  | 'UNSUPPORTED'
  | 'UNKNOWN';

export interface SafeLocationResult {
  ok: boolean;
  lat?: number;
  lng?: number;
  accuracy?: number;
  mapsUrl?: string;
  source?: 'live_gps' | 'android_bridge' | 'cached';
  errorCode?: SafeLocationErrorCode;
  errorMessage?: string;
}

export function buildStandardGoogleMapsUrl(lat: number, lng: number): string {
  return `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
}

function classifyGeoError(err: unknown): { code: SafeLocationErrorCode; message: string } {
  const numCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? Number((err as { code?: unknown }).code)
      : 0;
  if (numCode === 1) {
    return {
      code: 'PERMISSION_DENIED',
      message:
        'Location permission denied. Enable Location access in browser or device settings and try again.',
    };
  }
  if (numCode === 2) {
    return {
      code: 'POSITION_UNAVAILABLE',
      message:
        'GPS signal is currently unavailable. Turn on device Location/GPS and try again.',
    };
  }
  if (numCode === 3) {
    return {
      code: 'TIMEOUT',
      message:
        'Location request timed out after 12 seconds. Move near a window or retry GPS.',
    };
  }
  return {
    code: 'UNKNOWN',
    message:
      err instanceof Error && err.message
        ? err.message
        : 'Unable to determine your current location right now.',
  };
}

/**
 * Shared high-accuracy GPS helper for Normal Chat, Live Location, SOS, and Emergency alerts.
 * Uses enableHighAccuracy: true, timeout: 12000, maximumAge: 10000.
 * Never throws; returns clear errorMessage if GPS fails or is denied.
 */
export async function getCurrentLocationSafe(): Promise<SafeLocationResult> {
  const buildOk = (
    latRaw: number,
    lngRaw: number,
    accuracyRaw: number | undefined,
    source: 'live_gps' | 'android_bridge' | 'cached',
    notice?: string
  ): SafeLocationResult => {
    const lat = Number(latRaw.toFixed(6));
    const lng = Number(lngRaw.toFixed(6));
    const accuracy =
      typeof accuracyRaw === 'number' && Number.isFinite(accuracyRaw) && accuracyRaw >= 0
        ? Math.round(accuracyRaw)
        : undefined;
    return {
      ok: true,
      lat,
      lng,
      accuracy,
      mapsUrl: buildStandardGoogleMapsUrl(lat, lng),
      source,
      ...(notice ? { errorMessage: notice } : {}),
    };
  };

  let lastError: { code: SafeLocationErrorCode; message: string } | null = null;

  if (typeof navigator !== 'undefined' && navigator.geolocation?.getCurrentPosition) {
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, PK_SAFE_GPS_OPTIONS);
      });
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
        const accuracy =
          typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
            ? Math.round(pos.coords.accuracy)
            : undefined;
        saveCachedGpsFix({
          latitude: Number(lat.toFixed(6)),
          longitude: Number(lng.toFixed(6)),
          accuracyMeters: accuracy,
          source: 'live_gps',
          capturedAtMs: Date.now(),
        });
        return buildOk(lat, lng, accuracy, 'live_gps');
      }
      lastError = {
        code: 'POSITION_UNAVAILABLE',
        message: 'GPS returned invalid coordinates. Please try again.',
      };
    } catch (err) {
      lastError = classifyGeoError(err);
    }
  } else {
    lastError = {
      code: 'UNSUPPORTED',
      message: 'Geolocation is not supported on this device/browser.',
    };
  }

  // Fallback to native Android GPS bridge when available
  const bridge = tryReadAndroidBridgeGps();
  if (
    bridge &&
    Number.isFinite(bridge.latitude) &&
    Number.isFinite(bridge.longitude) &&
    !(bridge.latitude === 0 && bridge.longitude === 0)
  ) {
    saveCachedGpsFix({
      latitude: Number(bridge.latitude.toFixed(6)),
      longitude: Number(bridge.longitude.toFixed(6)),
      accuracyMeters: bridge.accuracyMeters,
      source: 'android_bridge',
      capturedAtMs: Date.now(),
    });
    return buildOk(
      bridge.latitude,
      bridge.longitude,
      bridge.accuracyMeters,
      'android_bridge',
      lastError?.code === 'PERMISSION_DENIED' ? undefined : lastError?.message
    );
  }

  // Fallback to last cached GPS fix (non-blocking notice preserved)
  const cached = getCachedGpsFix();
  if (
    cached &&
    Number.isFinite(cached.latitude) &&
    Number.isFinite(cached.longitude) &&
    !(cached.latitude === 0 && cached.longitude === 0)
  ) {
    return buildOk(
      cached.latitude,
      cached.longitude,
      cached.accuracyMeters,
      'cached',
      lastError
        ? `${lastError.message} Showing your last known location.`
        : 'Using your last known location.'
    );
  }

  return {
    ok: false,
    errorCode: lastError?.code || 'UNKNOWN',
    errorMessage:
      lastError?.message ||
      'Unable to get your location. Enable GPS permission and try again.',
  };
}
