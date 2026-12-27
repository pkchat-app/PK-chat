import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  ExternalLink,
  MapPin,
  Radio,
  Send,
  X,
} from 'lucide-react';
import { tryReadAndroidBridgeGps } from '../lib/offlineSmsSos';
import { saveCachedGpsFix } from '../lib/connectivityAndDnd';
import {
  buildStandardGoogleMapsUrl,
  getCurrentLocationSafe,
} from '../lib/locationSafe';
import {
  stopLiveLocationInSupabase,
  upsertLiveLocationToSupabase,
} from '../lib/supabaseRealtime';
import { formatCountdownMs } from '../hooks/useCompassAndSos';
import { PkOsmMap } from './PkOsmMap';

export interface PkLiveLocationModalProps {
  open: boolean;
  onClose: () => void;
  initialLat?: number;
  initialLng?: number;
  initialLabel?: string;
  initialMode?: 'current' | 'live_8h' | 'sos';
  chatId?: string;
  sharedWith?: string[];
  userId?: string;
  userName?: string;
  onShareLocationToChat?: (payload: {
    lat: number;
    lng: number;
    accuracy?: number;
    mode: 'current' | 'live_8h';
    label: string;
    expiresAtMs?: number;
  }) => Promise<void> | void;
}

export function PkLiveLocationModal({
  open,
  onClose,
  initialLat,
  initialLng,
  initialLabel,
  initialMode = 'live_8h',
  chatId,
  sharedWith,
  userId,
  userName,
  onShareLocationToChat,
}: PkLiveLocationModalProps) {
  const [coords, setCoords] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
  } | null>(() =>
    typeof initialLat === 'number' && typeof initialLng === 'number'
      ? { lat: initialLat, lng: initialLng }
      : null
  );
  const [liveTrackingActive, setLiveTrackingActive] = useState(initialMode === 'live_8h');
  const [liveDurationMin, setLiveDurationMin] = useState<15 | 60 | 480>(60);
  const [liveLocationId, setLiveLocationId] = useState<string | null>(null);
  const [liveExpiresAtMs, setLiveExpiresAtMs] = useState<number | null>(null);
  const [liveNowMs, setLiveNowMs] = useState<number>(() => Date.now());
  const [loadingGps, setLoadingGps] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lastLivePushRef = useRef<{ atMs: number; lat: number; lng: number } | null>(null);

  const captureHighAccuracyGps = useCallback(async () => {
    setLoadingGps(true);
    setErrorMsg(null);
    setStatusNotice(null);

    const safeLoc = await getCurrentLocationSafe();
    if (safeLoc.ok && typeof safeLoc.lat === 'number' && typeof safeLoc.lng === 'number') {
      const next = {
        lat: safeLoc.lat,
        lng: safeLoc.lng,
        accuracy: safeLoc.accuracy,
      };
      setCoords(next);
      if (safeLoc.errorMessage) {
        setStatusNotice(safeLoc.errorMessage);
      }
      setLoadingGps(false);
      return next;
    }

    if (coords) {
      setStatusNotice(
        safeLoc.errorMessage || 'Using your previously captured coordinates.'
      );
      setLoadingGps(false);
      return coords;
    }

    setErrorMsg(
      safeLoc.errorMessage ||
        'Enable device GPS permission and tap Refresh GPS for exact live coordinates.'
    );
    setLoadingGps(false);
    return null;
  }, [coords]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (typeof initialLat === 'number' && typeof initialLng === 'number') {
      setCoords({ lat: initialLat, lng: initialLng });
    } else {
      void captureHighAccuracyGps();
    }
  }, [open, initialLat, initialLng]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  // Auto-expire 8-hour live location sharing when expires_at timer reaches 0
  useEffect(() => {
    if (!liveTrackingActive || !liveExpiresAtMs) return;
    const tick = window.setInterval(() => {
      const now = Date.now();
      setLiveNowMs(now);
      if (now >= liveExpiresAtMs) {
        setLiveTrackingActive(false);
        setLiveExpiresAtMs(null);
        if (liveLocationId) {
          void stopLiveLocationInSupabase(liveLocationId, chatId);
          setLiveLocationId(null);
        }
        setStatusNotice('8-hour live location timer expired and automatically stopped sharing.');
      }
    }, 1000);
    return () => window.clearInterval(tick);
  }, [chatId, liveExpiresAtMs, liveLocationId, liveTrackingActive]);

  // Continuous high-accuracy GPS watch while live tracking is active (throttled to >=5s or >=12m movement)
  useEffect(() => {
    if (!open || !liveTrackingActive || typeof navigator === 'undefined' || !navigator.geolocation) {
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const nextCoords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : undefined,
        };
        setCoords(nextCoords);
        const now = Date.now();
        saveCachedGpsFix({
          latitude: nextCoords.lat,
          longitude: nextCoords.lng,
          accuracyMeters: nextCoords.accuracy,
          source: 'live_gps',
          capturedAtMs: now,
        });
        if (liveExpiresAtMs && liveExpiresAtMs > now && userId) {
          const prev = lastLivePushRef.current;
          const approxMeters = prev
            ? Math.hypot(
                (nextCoords.lat - prev.lat) * 111_320,
                (nextCoords.lng - prev.lng) * 111_320 * Math.cos((nextCoords.lat * Math.PI) / 180)
              )
            : Infinity;
          const elapsed = prev ? now - prev.atMs : Infinity;
          if (elapsed >= 5000 || approxMeters >= 12) {
            lastLivePushRef.current = { atMs: now, lat: nextCoords.lat, lng: nextCoords.lng };
            void upsertLiveLocationToSupabase({
              id: liveLocationId || undefined,
              userId,
              userName: userName || 'Friend',
              chatId,
              sharedWith,
              latitude: nextCoords.lat,
              longitude: nextCoords.lng,
              accuracyMeters: nextCoords.accuracy,
              heading:
                typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
                  ? pos.coords.heading
                  : undefined,
              expiresAtMs: liveExpiresAtMs,
            })
              .then((syncRes) => {
                if (syncRes && !syncRes.dbOk && syncRes.errorMessage) {
                  console.warn('[PKCHAT LiveLocation] Background upsert failed:', syncRes.errorCode, syncRes.errorMessage);
                  setErrorMsg(`Live location sync issue: ${syncRes.errorMessage}`);
                }
              })
              .catch((err) => {
                console.warn('[PKCHAT LiveLocation] Background upsert threw:', err);
              });
          }
        }
      },
      (geoErr) => {
        if (geoErr?.code === 1) {
          console.warn('[PKCHAT LiveLocation] watchPosition permission denied.');
          setErrorMsg(
            'Live GPS tracking paused because Location permission is denied. Allow Location access in device/browser settings.'
          );
        } else if (geoErr?.code === 2) {
          console.warn('[PKCHAT LiveLocation] watchPosition unavailable.');
          setStatusNotice('GPS signal temporarily unavailable. Waiting for satellite lock...');
        } else if (geoErr?.code === 3) {
          console.warn('[PKCHAT LiveLocation] watchPosition timeout.');
          setStatusNotice('GPS update timed out — retrying automatically.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [chatId, liveExpiresAtMs, liveLocationId, liveTrackingActive, open, sharedWith, userId, userName]);

  const handleShareLocation = async (mode: 'current' | 'live_8h') => {
    setErrorMsg(null);
    try {
      const fix = coords || (await captureHighAccuracyGps());
      if (!fix) {
        setErrorMsg('Real GPS coordinates are required before sharing location. Enable Location access and tap Refresh GPS.');
        return;
      }
      let expiresAtMs: number | undefined;
      const durationLabel =
        liveDurationMin === 15 ? '15m' : liveDurationMin === 60 ? '1h' : '8h';
      if (mode === 'live_8h') {
        expiresAtMs = Date.now() + liveDurationMin * 60 * 1000;
        setLiveTrackingActive(true);
        setLiveExpiresAtMs(expiresAtMs);
        setLiveNowMs(Date.now());
        void upsertLiveLocationToSupabase({
          userId: userId || 'pkchat_user',
          userName: userName || 'Friend',
          chatId,
          sharedWith,
          latitude: fix.lat,
          longitude: fix.lng,
          accuracyMeters: fix.accuracy,
          label: `Live Location (${durationLabel}) · ${fix.lat.toFixed(4)}, ${fix.lng.toFixed(4)}`,
          expiresAtMs,
        })
          .then((syncRes) => {
            if (syncRes?.id) setLiveLocationId(syncRes.id);
            if (syncRes && !syncRes.dbOk && syncRes.errorMessage) {
              console.warn('[PKCHAT LiveLocation] Initial upsert failed:', syncRes.errorCode, syncRes.errorMessage);
              setErrorMsg(`Live location could not sync to server: ${syncRes.errorMessage}`);
            } else if (syncRes?.dbOk) {
              console.log('[PKCHAT LiveLocation] Initial live location synced:', syncRes.id);
            }
          })
          .catch((err) => {
            console.warn('[PKCHAT LiveLocation] Initial upsert threw:', err);
            // Keep local live sharing active even if Supabase sync is offline
          });
      }

      const label =
        mode === 'live_8h'
          ? `Live Location (${durationLabel}) · ${fix.lat.toFixed(4)}, ${fix.lng.toFixed(4)}`
          : `Current Location · ${fix.lat.toFixed(4)}, ${fix.lng.toFixed(4)}`;

      if (onShareLocationToChat) {
        await onShareLocationToChat({
          lat: fix.lat,
          lng: fix.lng,
          ...(typeof fix.accuracy === 'number' ? { accuracy: fix.accuracy } : {}),
          mode,
          label,
          expiresAtMs,
        });
      }

      setStatusNotice(
        mode === 'live_8h'
          ? `Sharing Live Location (${durationLabel}) via Realtime.`
          : 'Sent Current Location pin with map preview link.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to share location right now.');
    }
  };

  const handleStopLiveSharing = async () => {
    setLiveTrackingActive(false);
    setLiveExpiresAtMs(null);
    lastLivePushRef.current = null;
    if (liveLocationId) {
      await stopLiveLocationInSupabase(liveLocationId, chatId);
      setLiveLocationId(null);
    }
    setStatusNotice('Live location sharing stopped.');
  };

  if (!open) return null;

  const hasValidCoords = Boolean(
    coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)
  );
  const activeLat = coords?.lat;
  const activeLng = coords?.lng;
  const googleMapsHref =
    typeof activeLat === 'number' && typeof activeLng === 'number'
      ? buildStandardGoogleMapsUrl(activeLat, activeLng)
      : null;
  const mapMode = initialMode === 'sos' ? 'sos' : liveTrackingActive || initialMode === 'live_8h' ? 'live' : 'pin';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pk-live-location-modal-title"
      className="fixed inset-0 z-50 bg-sky-950/55 backdrop-blur-md flex items-center justify-center p-3.5 sm:p-4"
    >
      <div className="max-w-lg w-full max-h-[90dvh] overflow-y-auto rounded-3xl bg-[#e6f4ff]/92 dark:bg-[#111b21]/95 backdrop-blur-2xl border border-[#7dd3fc] dark:border-[#222d34] shadow-2xl p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 border-b border-sky-200/80 dark:border-[#222d34] pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0284c7]/15 text-[#0284c7] dark:text-[#38bdf8] flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="pk-live-location-modal-title"
                className="text-base font-bold text-slate-900 dark:text-white truncate"
              >
                {initialLabel || 'Live Location Map'}
              </h2>
              <p className="text-[11px] text-slate-600 dark:text-[#8696a0] truncate">
                High-Accuracy GPS · 8-Hour Live Location &amp; OpenStreetMap
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close location map"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center hover:bg-sky-100 dark:hover:bg-[#202c33] text-slate-600 dark:text-slate-300 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Clean Interactive Free OpenStreetMap (Leaflet) when genuine GPS exists */}
        {hasValidCoords && typeof activeLat === 'number' && typeof activeLng === 'number' ? (
          <PkOsmMap
            lat={activeLat}
            lng={activeLng}
            zoom={16}
            accuracyMeters={coords?.accuracy}
            label={initialLabel || (liveTrackingActive ? 'Live GPS Location' : 'Current Location')}
            mode={mapMode}
            heightClass="h-60 sm:h-64"
            interactive
          />
        ) : (
          <div className="h-60 sm:h-64 rounded-2xl border border-[#7dd3fc]/80 dark:border-[#2a3942] bg-white/75 dark:bg-[#202c33] flex flex-col items-center justify-center text-center p-5 gap-2">
            <MapPin className="w-7 h-7 text-[#0284c7] dark:text-[#38bdf8]" />
            <p className="text-xs font-bold text-slate-800 dark:text-white">
              {loadingGps ? 'Acquiring real GPS coordinates...' : 'Waiting for GPS location fix'}
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 max-w-xs">
              Enable Location/GPS access on your device and tap Refresh GPS to preview and share your exact position.
            </p>
          </div>
        )}

        {/* Coordinates + Refresh GPS + One-Tap Open in Google Maps */}
        <div className="p-3.5 rounded-2xl bg-white/75 dark:bg-[#202c33] border border-[#7dd3fc]/70 dark:border-[#2a3942] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-mono text-[11.5px] font-semibold text-[#0369a1] dark:text-[#7dd3fc] tabular-nums">
              {loadingGps
                ? 'Acquiring High-Accuracy GPS...'
                : typeof activeLat === 'number' && typeof activeLng === 'number'
                  ? `${activeLat.toFixed(5)}, ${activeLng.toFixed(5)}${
                      coords?.accuracy ? ` (±${coords.accuracy}m)` : ''
                    }`
                  : 'GPS Unavailable'}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void captureHighAccuracyGps()}
                disabled={loadingGps}
                className="min-h-[36px] px-2.5 py-1 rounded-xl bg-sky-100/90 dark:bg-slate-800 hover:bg-sky-200/80 dark:hover:bg-slate-700 text-[#0369a1] dark:text-sky-200 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>Refresh GPS</span>
              </button>
              {googleMapsHref && (
                <a
                  href={googleMapsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[36px] px-3 py-1 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-bold inline-flex items-center gap-1 shadow-xs"
                >
                  <span>Google Maps</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {hasValidCoords && typeof activeLat === 'number' && typeof activeLng === 'number' && (
                <a
                  href={`https://www.openstreetmap.org/?mlat=${activeLat.toFixed(6)}&mlon=${activeLng.toFixed(6)}#map=16/${activeLat.toFixed(6)}/${activeLng.toFixed(6)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[36px] px-2.5 py-1 rounded-xl bg-white dark:bg-slate-800 border border-[#7dd3fc] dark:border-slate-600 text-[#0369a1] dark:text-sky-200 text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <span>Map Preview</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-slate-600 dark:text-slate-300">
              Live Duration:
            </span>
            <div className="flex items-center gap-1.5">
              {([
                { min: 15 as const, label: '15 min' },
                { min: 60 as const, label: '1 hour' },
                { min: 480 as const, label: '8 hours' },
              ]).map((opt) => (
                <button
                  key={opt.min}
                  type="button"
                  onClick={() => setLiveDurationMin(opt.min)}
                  className={`px-2.5 py-1 rounded-lg font-semibold border transition-colors ${
                    liveDurationMin === opt.min
                      ? 'bg-[#0284c7] text-white border-[#0284c7]'
                      : 'bg-white dark:bg-[#111b21] text-slate-700 dark:text-slate-200 border-[#bae6fd] dark:border-slate-700 hover:bg-sky-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => void handleShareLocation('current')}
              className="min-h-[44px] py-2.5 px-3 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white font-semibold flex items-center justify-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5 shrink-0" />
              <span>Send Current Location</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShareLocation('live_8h')}
              className="min-h-[44px] py-2.5 px-3 rounded-xl bg-sky-50 dark:bg-[#111b21] border border-[#0284c7] text-[#0284c7] dark:text-[#38bdf8] hover:bg-[#0284c7]/10 font-semibold flex items-center justify-center gap-1.5"
            >
              <Radio className="w-3.5 h-3.5 shrink-0" />
              <span>Share Live Location</span>
            </button>
          </div>

          {liveTrackingActive && liveExpiresAtMs && liveExpiresAtMs > liveNowMs && (
            <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
              <span className="font-mono font-semibold text-[#0369a1] dark:text-[#38bdf8] tabular-nums">
                Live Timer: {formatCountdownMs(liveExpiresAtMs - liveNowMs)} remaining
              </span>
              <button
                type="button"
                onClick={() => void handleStopLiveSharing()}
                className="min-h-[34px] px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold"
              >
                Stop Live
              </button>
            </div>
          )}
        </div>

        {statusNotice && (
          <p className="text-xs text-[#0369a1] dark:text-sky-200 bg-sky-50 dark:bg-sky-950/40 border border-[#bae6fd] dark:border-sky-900 rounded-xl p-2.5">
            {statusNotice}
          </p>
        )}
        {errorMsg && (
          <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl p-2.5">
            {errorMsg}
          </p>
        )}
      </div>
    </div>
  );
}
