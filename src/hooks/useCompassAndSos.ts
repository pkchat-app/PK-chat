import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ConsentedLocation, EmergencyContact } from '../types/pkchat';
import { getCachedGpsFix, getFastAccurateGps, saveCachedGpsFix } from '../lib/connectivityAndDnd';
import { tryReadAndroidBridgeGps } from '../lib/offlineSmsSos';
import { isVipFounderFreeNumber } from '../lib/subscriptionBilling';
import { isPreseededNonUserSosNumber } from '../lib/countryEmergencyCleanup';
import {
  saveSosAlertToSupabase,
  updateSosAlertInSupabase,
} from '../lib/supabaseRealtime';

export interface CompassGpsCoords {
  lat: number;
  lng: number;
  accuracy?: number;
  altitude?: number | null;
  heading?: number | null;
  source: 'Live GPS' | 'Cached GPS' | 'Consented Area';
  capturedAtMs: number;
}

export interface TriggerSosWithCallOptions {
  note?: string;
  shareLiveLocation?: boolean;
  /** Whether to initiate a phone dialer call to the user's non-VIP emergency contact / local emergency number */
  initiateEmergencyCall?: boolean;
  /** Optional explicit emergency number (strictly rejected if VIP founder number) */
  preferredCallNumber?: string;
  /** Optional pre-captured GPS coordinates */
  coordsOverride?: { lat: number; lng: number; accuracy?: number } | null;
}

export interface TriggerSosWithCallResult {
  alertId: string;
  savedToSupabase: boolean;
  hasGps: boolean;
  latitude?: number;
  longitude?: number;
  emergencyNumberDialed: string | null;
  callInitiated: boolean;
}

export interface UseCompassAndSosParams {
  userId?: string;
  userName?: string;
  countryCode?: string;
  consentedLocation?: ConsentedLocation | null;
  emergencyContacts?: EmergencyContact[];
  sosTrackingExpiresAtMs?: number | null;
  onPersistLocalSos?: (params: {
    alertId?: string;
    shareLiveLocation: boolean;
    latitude?: number;
    longitude?: number;
    note?: string;
    skipSupabaseWrite?: boolean;
  }) => Promise<void> | void;
}

export function normalizeHeadingDegrees(rawDeg: number): number {
  if (!Number.isFinite(rawDeg)) return 0;
  return Math.round(((rawDeg % 360) + 360) % 360) % 360;
}

export function getCardinalDirection(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const normalized = ((deg % 360) + 360) % 360;
  return dirs[Math.round(normalized / 45) % 8];
}

export function formatCountdownMs(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function isExpiresAtExpired(
  expiresAt: number | string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (expiresAt === null || expiresAt === undefined) return false;
  const epoch = typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
  if (!Number.isFinite(epoch)) return false;
  return epoch <= nowMs;
}

/**
 * Sanitizes a personal emergency contact target and strictly enforces that VIP founder
 * numbers and preseeded public/non-user numbers (such as 119/1998) are NEVER used for SOS.
 */
export function sanitizeSosEmergencyPhone(phone?: string | null): string | null {
  if (!phone) return null;
  const trimmed = String(phone).trim();
  if (!trimmed) return null;
  if (isVipFounderFreeNumber(trimmed) || isPreseededNonUserSosNumber(trimmed)) {
    return null;
  }
  const dialable = trimmed.replace(/[^0-9+*#]/g, '');
  if (dialable.length < 3) return null;
  if (isVipFounderFreeNumber(dialable) || isPreseededNonUserSosNumber(dialable)) {
    return null;
  }
  return dialable;
}

/**
 * Picks the highest-priority user-configured personal emergency contact (up to 3, excluding
 * VIP founder numbers and any preseeded non-user numbers). Never falls back to hardcoded 119/1998.
 */
export function resolveSosEmergencyDialNumber(
  emergencyContacts: EmergencyContact[] = [],
  _countryCode?: string,
  preferredNumber?: string
): string | null {
  const safePreferred = sanitizeSosEmergencyPhone(preferredNumber);
  if (safePreferred) return safePreferred;

  for (const contact of emergencyContacts) {
    if (contact.notifyOnSos === false) continue;
    const safeContactPhone = sanitizeSosEmergencyPhone(contact.phone);
    if (safeContactPhone) return safeContactPhone;
  }

  return null;
}

/**
 * Safely triggers the device phone dialer for an emergency call using a hidden
 * tel: link click (iframe-safe and mobile-WebView-safe, never using window.open).
 * Strictly refuses VIP founder numbers.
 */
export function initiateSosPhoneDial(phoneNumber: string | null | undefined): boolean {
  const safeNumber = sanitizeSosEmergencyPhone(phoneNumber);
  if (!safeNumber || typeof document === 'undefined') return false;
  try {
    const link = document.createElement('a');
    link.href = `tel:${safeNumber}`;
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  }
}

export function useCompassAndSos(params: UseCompassAndSosParams) {
  const {
    userId,
    userName,
    countryCode = 'LK',
    consentedLocation,
    emergencyContacts = [],
    sosTrackingExpiresAtMs = null,
    onPersistLocalSos,
  } = params;

  const [compassHeading, setCompassHeading] = useState<number>(0);
  const [compassActive, setCompassActive] = useState<boolean>(false);
  const [compassSource, setCompassSource] = useState<'idle' | 'magnetometer' | 'gps_bearing'>('idle');
  const [compassError, setCompassError] = useState<string | null>(null);
  const [sosSubmitting, setSosSubmitting] = useState<boolean>(false);
  const [lastSosSyncStatus, setLastSosSyncStatus] = useState<string | null>(null);

  const [gpsCoords, setGpsCoords] = useState<CompassGpsCoords | null>(() => {
    if (
      consentedLocation?.latitude !== undefined &&
      consentedLocation?.longitude !== undefined &&
      Number.isFinite(consentedLocation.latitude) &&
      Number.isFinite(consentedLocation.longitude)
    ) {
      return {
        lat: consentedLocation.latitude,
        lng: consentedLocation.longitude,
        accuracy: consentedLocation.accuracyMeters,
        source: 'Consented Area',
        capturedAtMs: Date.now(),
      };
    }
    const cached = getCachedGpsFix();
    if (cached) {
      return {
        lat: cached.latitude,
        lng: cached.longitude,
        accuracy: cached.accuracyMeters,
        source: 'Cached GPS',
        capturedAtMs: cached.capturedAtMs,
      };
    }
    return null;
  });

  // 1-second reactive timer for SOS 8h tracking countdown & live timers
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!sosTrackingExpiresAtMs && !compassActive) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [compassActive, sosTrackingExpiresAtMs]);

  // Sync consented location updates into gpsCoords & local cache
  useEffect(() => {
    if (
      consentedLocation?.latitude !== undefined &&
      consentedLocation?.longitude !== undefined &&
      Number.isFinite(consentedLocation.latitude) &&
      Number.isFinite(consentedLocation.longitude)
    ) {
      const capturedAtMs = Date.now();
      setGpsCoords({
        lat: consentedLocation.latitude,
        lng: consentedLocation.longitude,
        accuracy: consentedLocation.accuracyMeters,
        source: 'Live GPS',
        capturedAtMs,
      });
      saveCachedGpsFix({
        latitude: consentedLocation.latitude,
        longitude: consentedLocation.longitude,
        accuracyMeters: consentedLocation.accuracyMeters,
        source: 'live_gps',
        capturedAtMs,
      });
    }
  }, [consentedLocation]);

  const absoluteSensorSeenRef = useRef<boolean>(false);
  const compassWatchIdRef = useRef<number | null>(null);

  const stopCompass = useCallback(() => {
    setCompassActive(false);
    setCompassSource('idle');
    absoluteSensorSeenRef.current = false;
    if (compassWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        navigator.geolocation.clearWatch(compassWatchIdRef.current);
      } catch {
        // ignore geolocation cleanup errors
      }
      compassWatchIdRef.current = null;
    }
  }, []);

  const refreshGpsFix = useCallback(async (): Promise<CompassGpsCoords | null> => {
    const bridge = tryReadAndroidBridgeGps();
    if (bridge) {
      const fix: CompassGpsCoords = {
        lat: Number(bridge.latitude.toFixed(5)),
        lng: Number(bridge.longitude.toFixed(5)),
        accuracy: bridge.accuracyMeters,
        source: 'Live GPS',
        capturedAtMs: Date.now(),
      };
      setGpsCoords(fix);
      return fix;
    }

    const fastFix = await getFastAccurateGps({
      latitude: consentedLocation?.latitude ?? gpsCoords?.lat,
      longitude: consentedLocation?.longitude ?? gpsCoords?.lng,
    });

    if (fastFix) {
      const fix: CompassGpsCoords = {
        lat: Number(fastFix.latitude.toFixed(5)),
        lng: Number(fastFix.longitude.toFixed(5)),
        accuracy: fastFix.accuracyMeters,
        source: fastFix.source === 'cached_gps' ? 'Cached GPS' : 'Live GPS',
        capturedAtMs: Date.now(),
      };
      setGpsCoords(fix);
      saveCachedGpsFix({
        latitude: fix.lat,
        longitude: fix.lng,
        accuracyMeters: fix.accuracy,
        source: 'live_gps',
        capturedAtMs: fix.capturedAtMs,
      });
      return fix;
    }

    return gpsCoords;
  }, [consentedLocation?.latitude, consentedLocation?.longitude, gpsCoords]);

  const activateCompass = useCallback(async () => {
    setCompassError(null);
    absoluteSensorSeenRef.current = false;
    try {
      const devOrient = (typeof window !== 'undefined' ? window.DeviceOrientationEvent : undefined) as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof devOrient?.requestPermission === 'function') {
        const permission = await devOrient.requestPermission();
        if (permission !== 'granted') {
          setCompassError('Compass orientation permission denied. Showing GPS bearing fallback.');
          return;
        }
      }

      setCompassActive(true);
      await refreshGpsFix();

      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        if (compassWatchIdRef.current !== null) {
          navigator.geolocation.clearWatch(compassWatchIdRef.current);
        }
        compassWatchIdRef.current = navigator.geolocation.watchPosition(
          (pos) => {
            const fixLat = Number(pos.coords.latitude.toFixed(5));
            const fixLng = Number(pos.coords.longitude.toFixed(5));
            const fixAcc = Math.round(pos.coords.accuracy || 0);
            const capturedAtMs = Date.now();
            setGpsCoords({
              lat: fixLat,
              lng: fixLng,
              accuracy: fixAcc,
              altitude: pos.coords.altitude,
              heading: pos.coords.heading,
              source: 'Live GPS',
              capturedAtMs,
            });
            saveCachedGpsFix({
              latitude: fixLat,
              longitude: fixLng,
              accuracyMeters: fixAcc,
              source: 'live_gps',
              capturedAtMs,
            });
            // Use GPS heading as fallback when magnetometer is unavailable (e.g. desktop / vehicle movement)
            if (
              !absoluteSensorSeenRef.current &&
              typeof pos.coords.heading === 'number' &&
              Number.isFinite(pos.coords.heading) &&
              pos.coords.heading >= 0
            ) {
              setCompassHeading(normalizeHeadingDegrees(pos.coords.heading));
              setCompassSource('gps_bearing');
            }
          },
          () => {
            // Works offline with cached GPS or magnetometer even if GPS lock is slow
          },
          { enableHighAccuracy: true, maximumAge: 5000, timeout: 8000 }
        );
      }
    } catch {
      setCompassError('Device compass sensor unavailable in this browser; displaying GPS fallback.');
    }
  }, [refreshGpsFix]);

  useEffect(() => {
    if (!compassActive || typeof window === 'undefined') return;

    const handleAbsoluteOrientation = (ev: Event) => {
      const orient = ev as DeviceOrientationEvent;
      if (typeof orient.alpha === 'number' && Number.isFinite(orient.alpha)) {
        absoluteSensorSeenRef.current = true;
        setCompassHeading(normalizeHeadingDegrees(360 - orient.alpha));
        setCompassSource('magnetometer');
      }
    };

    const handleOrientation = (ev: DeviceOrientationEvent) => {
      const iosHeading = (ev as unknown as { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof iosHeading === 'number' && Number.isFinite(iosHeading)) {
        absoluteSensorSeenRef.current = true;
        setCompassHeading(normalizeHeadingDegrees(iosHeading));
        setCompassSource('magnetometer');
        return;
      }
      if (absoluteSensorSeenRef.current) return;
      if (typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
        setCompassHeading(normalizeHeadingDegrees(360 - ev.alpha));
        setCompassSource('magnetometer');
      }
    };

    window.addEventListener('deviceorientationabsolute', handleAbsoluteOrientation, true);
    window.addEventListener('deviceorientation', handleOrientation, true);

    return () => {
      window.removeEventListener('deviceorientationabsolute', handleAbsoluteOrientation, true);
      window.removeEventListener('deviceorientation', handleOrientation, true);
    };
  }, [compassActive]);

  useEffect(() => {
    return () => {
      if (compassWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        try {
          navigator.geolocation.clearWatch(compassWatchIdRef.current);
        } catch {
          // ignore
        }
        compassWatchIdRef.current = null;
      }
    };
  }, []);

  // Safe non-VIP emergency contacts & resolved dial target
  const safeEmergencyContacts = useMemo(
    () => emergencyContacts.filter((ec) => !isVipFounderFreeNumber(ec.phone)),
    [emergencyContacts]
  );

  const primaryEmergencyDialNumber = useMemo(
    () => resolveSosEmergencyDialNumber(safeEmergencyContacts, countryCode),
    [countryCode, safeEmergencyContacts]
  );

  const triggerSosWithCall = useCallback(
    async (options: TriggerSosWithCallOptions = {}): Promise<TriggerSosWithCallResult> => {
      setSosSubmitting(true);
      setLastSosSyncStatus(null);
      try {
        const shareLiveLocation = options.shareLiveLocation !== false;
        const resolvedFix = options.coordsOverride
          ? {
              lat: options.coordsOverride.lat,
              lng: options.coordsOverride.lng,
              accuracy: options.coordsOverride.accuracy,
            }
          : shareLiveLocation
            ? await refreshGpsFix()
            : null;

        const alertId = `sos_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const resolvedDialNumber = resolveSosEmergencyDialNumber(
          safeEmergencyContacts,
          countryCode,
          options.preferredCallNumber
        );

        const locationLabel = [
          consentedLocation?.city,
          consentedLocation?.district,
          consentedLocation?.country,
        ]
          .filter(Boolean)
          .join(', ');

        // 1. Persist user location & alert directly into Supabase `public.sos_alerts`
        const supabaseResult = await saveSosAlertToSupabase({
          alertId,
          userId: userId || 'pkchat_user',
          userName: userName || 'Friend',
          latitude: shareLiveLocation ? resolvedFix?.lat : undefined,
          longitude: shareLiveLocation ? resolvedFix?.lng : undefined,
          accuracyMeters: shareLiveLocation ? resolvedFix?.accuracy : undefined,
          locationLabel: locationLabel || undefined,
          note: options.note || 'User-triggered SOS emergency alert',
          status: 'active',
          shareLiveLocation,
          emergencyNumberDialed: options.initiateEmergencyCall ? resolvedDialNumber : null,
          expiresAtMs: Date.now() + 8 * 60 * 60 * 1000,
        });

        // 2. Also run existing local/app SOS workflow (8h tracking + trusted contact chain, without duplicating Supabase insert)
        if (onPersistLocalSos) {
          await Promise.resolve(
            onPersistLocalSos({
              alertId,
              shareLiveLocation: shareLiveLocation && Boolean(resolvedFix),
              latitude: shareLiveLocation ? resolvedFix?.lat : undefined,
              longitude: shareLiveLocation ? resolvedFix?.lng : undefined,
              note: options.note,
              skipSupabaseWrite: true,
            })
          ).catch(() => {});
        }

        // 3. Initiate emergency call (strictly never VIP founder numbers)
        let callInitiated = false;
        if (options.initiateEmergencyCall && resolvedDialNumber) {
          callInitiated = initiateSosPhoneDial(resolvedDialNumber);
        }

        setLastSosSyncStatus(
          supabaseResult.saved
            ? 'SOS location saved to Supabase sos_alerts.'
            : 'SOS triggered locally (will retry sync when online).'
        );

        return {
          alertId,
          savedToSupabase: supabaseResult.saved,
          hasGps: Boolean(resolvedFix),
          latitude: resolvedFix?.lat,
          longitude: resolvedFix?.lng,
          emergencyNumberDialed: callInitiated ? resolvedDialNumber : null,
          callInitiated,
        };
      } finally {
        setSosSubmitting(false);
      }
    },
    [
      consentedLocation?.city,
      consentedLocation?.country,
      consentedLocation?.district,
      countryCode,
      onPersistLocalSos,
      refreshGpsFix,
      safeEmergencyContacts,
      userId,
      userName,
    ]
  );

  const syncSosStatusUpdate = useCallback(
    async (
      alertId: string,
      status: 'resolved' | 'cancelled',
      note?: string
    ): Promise<boolean> => {
      return updateSosAlertInSupabase(alertId, { status, note });
    },
    []
  );

  const sosRemainingMs = sosTrackingExpiresAtMs ? Math.max(0, sosTrackingExpiresAtMs - nowMs) : 0;

  return {
    // Compass state & controls
    compassHeading,
    cardinalDirection: getCardinalDirection(compassHeading),
    compassActive,
    compassSource,
    compassError,
    gpsCoords,
    activateCompass,
    stopCompass,
    refreshGpsFix,
    // SOS + emergency calling (strictly VIP-excluded)
    safeEmergencyContacts,
    primaryEmergencyDialNumber,
    sosSubmitting,
    lastSosSyncStatus,
    triggerSosWithCall,
    syncSosStatusUpdate,
    initiateSosPhoneDial,
    // Timers
    nowMs,
    sosRemainingMs,
    sosRemainingFormatted: formatCountdownMs(sosRemainingMs),
  };
}
