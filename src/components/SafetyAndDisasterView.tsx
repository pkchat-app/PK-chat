import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  CloudSun,
  Compass,
  Droplets,
  ExternalLink,
  Flashlight,
  Globe,
  MapPin,
  MessageSquareText,
  Navigation,
  Plus,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import { COUNTRIES } from '../data/constants';
import { usePkChat } from '../context/PkChatContext';
import { useAppI18n } from '../lib/i18n';
import {
  OfflineSmsDispatchRecord,
  getOfflineSmsDispatchLog,
  isAndroidNativeSmsBridgeAvailable,
  triggerOfflineSimSmsSos,
  tryReadAndroidBridgeGps,
} from '../lib/offlineSmsSos';
import { getCurrentLocationSafe } from '../lib/locationSafe';
import { searchManualLocationPlaces } from '../lib/emergencyService';
import { ConsentedLocation } from '../types/pkchat';
import { PkLiveLocationModal } from './PkLiveLocationModal';
import { PkOsmMap, buildGoogleMapsUrl } from './PkOsmMap';
import { localizeRedAlert, markOfficialIdsRead } from '../lib/officialInboxEngine';
import { MessengerDisasterAlerts } from './MessengerDisasterAlerts';
import { PkGlobalAlertOfficialAvatar } from './OfficialChannelAvatars';
import {
  formatCountdownMs,
  getCardinalDirection,
  initiateSosPhoneDial,
  useCompassAndSos,
} from '../hooks/useCompassAndSos';

export function SafetyAndDisasterView() {
  const {
    activeScreen,
    setActiveScreen,
    userProfile,
    consentedLocation,
    locationConsent,
    locationLoading,
    locationError,
    grantGpsLocation,
    setManualConsentedLocation,
    stopLocationSharing,
    toggleAutoTravelUpdate,
    emergencyContacts,
    contacts,
    addEmergencyContact,
    removeEmergencyContact,
    clearAllEmergencyContacts,
    sosAlerts,
    triggerSosAlert,
    resolveSosAlert,
    sosTrackingExpiresAtMs,
    sosLastTrackSyncAtMs,
    homeLocation,
    saveHomeLocation,
    clearHomeLocation,
    disasterAlerts,
    disasterFeedErrors,
    disasterAlertsLastCheckedAt,
    disasterAlertsRefreshing,
    disasterApiUnreachable,
    disasterCountryBriefing,
    detectedNetworkCountry,
    alertCountrySelection,
    setAlertCountrySelection,
    selectedCountry,
    refreshDisasterAlerts,
    triggerQuickSosOneTap,
    triggerLongPressSosSiren,
    sosRelayStatus,
    pendingSosQueueCount,
    flushPendingSosQueue,
    userAccount,
    appLanguage,
  } = usePkChat();

  useEffect(() => {
    if (activeScreen !== 'disaster_alerts' || disasterAlerts.length === 0) return;
    markOfficialIdsRead(
      userProfile?.uid,
      disasterAlerts.map((a) => `disaster_${a.alertId}`)
    );
  }, [activeScreen, disasterAlerts, userProfile?.uid]);

  const { t } = useAppI18n();

  const [confirmSosOpen, setConfirmSosOpen] = useState(false);
  const [pendingSosMode, setPendingSosMode] = useState<'standard' | 'quick_relay' | 'urgent_siren'>('standard');
  const [shareLocation, setShareLocation] = useState(true);
  const [alsoSendOfflineSms, setAlsoSendOfflineSms] = useState(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [alsoDialEmergencyCall, setAlsoDialEmergencyCall] = useState(true);
  const [sosNote, setSosNote] = useState('');
  const [sosBusy, setSosBusy] = useState(false);
  const [geoCoords, setGeoCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [safeAlertBanner, setSafeAlertBanner] = useState<string | null>(null);
  const [smsStatusBanner, setSmsStatusBanner] = useState<string | null>(null);
  const [smsDispatchLog, setSmsDispatchLog] = useState<OfflineSmsDispatchRecord[]>(() =>
    getOfflineSmsDispatchLog()
  );
  const [liveLocationModalOpen, setLiveLocationModalOpen] = useState(false);

  // Trusted contact form
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRelation, setNewRelation] = useState('Family');

  // Manual place search
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<ConsentedLocation[]>([]);
  const [searchingPlace, setSearchingPlace] = useState(false);

  // Siren & Flashlight Override
  const [sirenActive, setSirenActive] = useState(false);
  const [flashlightActive, setFlashlightActive] = useState(false);
  const [strobePhase, setStrobePhase] = useState(false);
  const sirenCtxRef = useRef<AudioContext | null>(null);
  const sirenOscRef = useRef<OscillatorNode | null>(null);
  const sirenIntervalRef = useRef<number | null>(null);
  const torchStreamRef = useRef<MediaStream | null>(null);
  const isMountedRef = useRef(true);
  const torchRequestIdRef = useRef(0);

  // Unified Compass, Supabase SOS + Non-VIP Emergency Call & Live Timer Hook
  const {
    compassHeading,
    cardinalDirection,
    compassActive,
    compassSource,
    compassError,
    gpsCoords: offlineCoords,
    activateCompass,
    stopCompass,
    primaryEmergencyDialNumber,
    triggerSosWithCall,
    nowMs,
  } = useCompassAndSos({
    userId: userProfile?.uid,
    userName: userProfile?.fullName,
    countryCode: consentedLocation?.countryCode || userProfile?.countryCode || 'LK',
    consentedLocation,
    emergencyContacts,
    sosTrackingExpiresAtMs,
    onPersistLocalSos: triggerSosAlert,
  });

  const stopSiren = useCallback(() => {
    if (sirenIntervalRef.current !== null) {
      window.clearInterval(sirenIntervalRef.current);
      sirenIntervalRef.current = null;
    }
    if (sirenOscRef.current) {
      try {
        sirenOscRef.current.stop();
        sirenOscRef.current.disconnect();
      } catch {
        // ignore
      }
      sirenOscRef.current = null;
    }
    if (sirenCtxRef.current) {
      sirenCtxRef.current.close().catch(() => {});
      sirenCtxRef.current = null;
    }
    setSirenActive(false);
  }, []);

  const stopFlashlight = useCallback(() => {
    torchRequestIdRef.current += 1;
    if (torchStreamRef.current) {
      torchStreamRef.current.getTracks().forEach((tr) => tr.stop());
      torchStreamRef.current = null;
    }
    setFlashlightActive(false);
    setStrobePhase(false);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopSiren();
      stopFlashlight();
    };
  }, [stopFlashlight, stopSiren]);

  useEffect(() => {
    if (!flashlightActive) return;
    const id = window.setInterval(() => setStrobePhase((p) => !p), 350);
    return () => window.clearInterval(id);
  }, [flashlightActive]);

  const toggleSiren = () => {
    if (sirenActive) {
      stopSiren();
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(780, ctx.currentTime);
      gain.gain.setValueAtTime(0.28, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      let high = true;
      sirenIntervalRef.current = window.setInterval(() => {
        high = !high;
        osc.frequency.setValueAtTime(high ? 960 : 620, ctx.currentTime);
      }, 380);
      sirenCtxRef.current = ctx;
      sirenOscRef.current = osc;
      setSirenActive(true);
    } catch {
      setSafetyError('Browser blocked siren audio playback. Tap the button again to enable audio.');
    }
  };

  const toggleFlashlight = async () => {
    if (flashlightActive) {
      stopFlashlight();
      return;
    }
    const requestId = ++torchRequestIdRef.current;
    setFlashlightActive(true);
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!isMountedRef.current || torchRequestIdRef.current !== requestId) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        torchStreamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        if (track && 'applyConstraints' in track) {
          await track.applyConstraints({
            advanced: [{ torch: true } as unknown as MediaTrackConstraintSet],
          });
        }
      }
    } catch {
      // Screen high-contrast strobe override remains active cleanly when hardware torch is unavailable
    }
  };

  const [hazardFilter, setHazardFilter] = useState<
    | 'all'
    | 'earthquake'
    | 'tsunami'
    | 'flood'
    | 'cyclone'
    | 'severe_weather'
    | 'virus_outbreak'
    | 'medical_emergency'
    | 'nasa_alert'
  >('all');
  const [refreshingDisasters, setRefreshingDisasters] = useState(false);
  const [safetyError, setSafetyError] = useState<string | null>(null);

  const autoDetectedCountry = {
    name:
      consentedLocation?.country ||
      detectedNetworkCountry?.countryName ||
      userProfile?.country ||
      selectedCountry?.name ||
      'Sri Lanka',
    code:
      consentedLocation?.countryCode ||
      detectedNetworkCountry?.countryCode ||
      userProfile?.countryCode ||
      selectedCountry?.code ||
      'LK',
    source: locationConsent?.gpsConsentGranted
      ? 'GPS Location'
      : detectedNetworkCountry
        ? 'Network / IP Context'
        : userProfile?.country
          ? 'Profile Country'
          : 'Default Region',
  };

  const selectedCountryRecord =
    alertCountrySelection !== 'AUTO' && alertCountrySelection !== 'GLOBAL'
      ? COUNTRIES.find((c) => c.code === alertCountrySelection) || null
      : null;

  const activeAlertCountryName =
    alertCountrySelection === 'GLOBAL'
      ? 'Worldwide (All Countries)'
      : selectedCountryRecord?.name || autoDetectedCountry.name;

  const activeAlertCountryCode =
    alertCountrySelection === 'GLOBAL'
      ? 'GLOBAL'
      : selectedCountryRecord?.code || autoDetectedCountry.code;

  const handleCountryOverrideChange = async (nextSelection: string) => {
    setAlertCountrySelection(nextSelection);
    setRefreshingDisasters(true);
    try {
      if (nextSelection === 'AUTO') {
        await refreshDisasterAlerts(false, null);
      } else if (nextSelection === 'GLOBAL') {
        await refreshDisasterAlerts(false, { global: true });
      } else {
        const picked = COUNTRIES.find((c) => c.code === nextSelection);
        await refreshDisasterAlerts(false, {
          country: picked?.name || nextSelection,
          countryCode: picked?.code || nextSelection,
          global: false,
        });
      }
    } finally {
      setRefreshingDisasters(false);
    }
  };

  const handleRefreshAlertOffice = async (forceRefresh = true) => {
    setRefreshingDisasters(true);
    try {
      if (alertCountrySelection === 'GLOBAL') {
        await refreshDisasterAlerts(forceRefresh, { global: true });
      } else if (alertCountrySelection === 'AUTO') {
        await refreshDisasterAlerts(forceRefresh, null);
      } else {
        const picked = COUNTRIES.find((c) => c.code === alertCountrySelection);
        await refreshDisasterAlerts(forceRefresh, {
          country: picked?.name || activeAlertCountryName,
          countryCode: picked?.code || activeAlertCountryCode,
          global: false,
        });
      }
    } finally {
      setRefreshingDisasters(false);
    }
  };

  const captureLocationAndOpenConfirm = (mode: 'standard' | 'quick_relay' | 'urgent_siren' = 'standard') => {
    setGeoStatus(null);
    setPendingSosMode(mode);
    // Open Cancel / Confirm immediately on 1 tap with zero delay
    setConfirmSosOpen(true);
    if (consentedLocation?.latitude !== undefined && consentedLocation?.longitude !== undefined) {
      setGeoCoords({ lat: consentedLocation.latitude, lng: consentedLocation.longitude });
      return;
    }
    if (shareLocation) {
      void getCurrentLocationSafe().then((safeLoc) => {
        if (safeLoc.ok && typeof safeLoc.lat === 'number' && typeof safeLoc.lng === 'number') {
          setGeoCoords({ lat: safeLoc.lat, lng: safeLoc.lng });
          if (safeLoc.errorMessage) {
            setGeoStatus(safeLoc.errorMessage);
          }
        } else {
          setGeoStatus(
            safeLoc.errorMessage ||
              'GPS unavailable or denied; SOS will still notify your 3 personal contacts.'
          );
        }
      });
    }
  };

  const handleSendOfflineSimSms = (overrideRecipients?: string[]) => {
    setSafetyError(null);
    setSmsStatusBanner(null);

    const bridgeGps = tryReadAndroidBridgeGps();
    const lat =
      geoCoords?.lat ??
      offlineCoords?.lat ??
      consentedLocation?.latitude ??
      bridgeGps?.latitude;
    const lng =
      geoCoords?.lng ??
      offlineCoords?.lng ??
      consentedLocation?.longitude ??
      bridgeGps?.longitude;
    const acc =
      offlineCoords?.accuracy ??
      consentedLocation?.accuracyMeters ??
      bridgeGps?.accuracyMeters;
    const areaLabel = [
      consentedLocation?.city,
      consentedLocation?.district,
      consentedLocation?.country,
    ]
      .filter(Boolean)
      .join(', ');

    const recipients =
      overrideRecipients && overrideRecipients.length > 0
        ? overrideRecipients
        : emergencyContacts
            .filter((ec) => ec.notifyOnSos !== false)
            .map((ec) => ec.phone);

    const dispatchResult = triggerOfflineSimSmsSos({
      senderName: userProfile?.fullName || userAccount?.phoneNumber || 'Friend',
      recipients,
      latitude: shareLocation ? lat : undefined,
      longitude: shareLocation ? lng : undefined,
      accuracyMeters: shareLocation ? acc : undefined,
      locationLabel: shareLocation ? areaLabel : undefined,
      note: sosNote,
    });

    if (dispatchResult.error) {
      setSafetyError(dispatchResult.error);
      return;
    }

    setSmsDispatchLog(getOfflineSmsDispatchLog());
    const coordsSummary =
      shareLocation && typeof lat === 'number' && typeof lng === 'number'
        ? `with GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`
        : 'without GPS coordinates';

    setSmsStatusBanner(
      dispatchResult.dispatchedVia === 'android_native_sim'
        ? `Offline SIM SMS SOS dispatched directly via cellular SIM to ${dispatchResult.recipients.length} contact(s) ${coordsSummary}.`
        : `Cellular SIM SMS composer opened for ${dispatchResult.recipients.length} trusted contact(s) ${coordsSummary}. Tap Send in Messages.`
    );
  };

  const handleConfirmSos = async () => {
    setSafetyError(null);
    setSafeAlertBanner(null);
    setSosBusy(true);
    try {
      if (pendingSosMode === 'urgent_siren') {
        const res = await triggerLongPressSosSiren({ demoLocalPreview: true });
        setSafeAlertBanner(
          `🚨 Urgent SOS Siren & 3-Contact Relay dispatched (${res.sentContacts} contact(s))${res.hasGps ? ' with Live GPS' : ''} (DND Overridden).`
        );
      } else {
        const relayRes = await triggerQuickSosOneTap();
        if (alsoSendOfflineSms && emergencyContacts.length > 0 && !relayRes.offlineSmsDispatched) {
          handleSendOfflineSimSms();
        }
        if (alsoDialEmergencyCall && primaryEmergencyDialNumber) {
          initiateSosPhoneDial(primaryEmergencyDialNumber);
        }
        setSafeAlertBanner(
          relayRes.queuedOffline
            ? `SOS queued locally while offline — will transmit automatically when data returns${relayRes.offlineSmsDispatched ? ' · Cellular SIM SMS ready' : ''}.`
            : `🆘 SOS sent with "Immediate protection needed — go immediately." & direct call number across 3-Contact Relay Chain (${relayRes.sentContacts} contact(s))${relayRes.hasGps ? ' with Live GPS' : ''}.`
        );
      }
      setSosNote('');
      setConfirmSosOpen(false);
    } catch (err) {
      setSafetyError(err instanceof Error ? err.message : 'Unable to send SOS alert.');
      setConfirmSosOpen(false);
    } finally {
      setSosBusy(false);
    }
  };


  // Screen 17: SOS Emergency Screen
  if (activeScreen === 'sos_emergency') {
    const remainingMs = sosTrackingExpiresAtMs ? Math.max(0, sosTrackingExpiresAtMs - nowMs) : 0;
    const activeAlerts = sosAlerts.filter((a) => a.status === 'active');

    return (
      <div className="p-4 lg:p-8 space-y-6">
        {/* Flashlight High-Contrast Strobe Override Banner */}
        {flashlightActive && (
          <div
            className={`p-4 rounded-2xl border-2 flex items-center justify-between gap-3 transition-colors ${
              strobePhase
                ? 'bg-white text-slate-950 border-amber-500 shadow-lg'
                : 'bg-amber-400 text-slate-950 border-white shadow-lg'
            }`}
          >
            <div className="flex items-center gap-2.5 text-xs font-extrabold">
              <Flashlight className="w-5 h-5" />
              <span>HIGH-VISIBILITY FLASHLIGHT / STROBE OVERRIDE ACTIVE — TAP STOP TO TURN OFF</span>
            </div>
            <button
              type="button"
              onClick={stopFlashlight}
              className="px-3 py-1.5 rounded-xl bg-slate-950 text-white text-xs font-bold shrink-0"
            >
              Stop Light
            </button>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
              {t('sos.dashboardTitle', 'Smart Emergency Detection, Help & SOS Dashboard')}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {t(
                'sos.dashboardSub',
                '8-hour live SOS GPS tracking, siren/flashlight beacon, offline compass, OK I AM SAFE alert, and nearby verified shelters.'
              )}
            </p>
          </div>
          <button
            onClick={() => setActiveScreen('disaster_alerts')}
            className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold self-start"
          >
            {t('sos.viewOfficialAlerts', 'Official Disaster Alerts')}
          </button>
        </div>

        {/* Mandatory Honest Personal SOS & Disaster Safety Notice Banner */}
        <div className="p-4 rounded-2xl bg-sky-50 dark:bg-[#00c6ff]/[0.06] border border-[#bae6fd] dark:border-[#00c6ff]/25 text-xs text-slate-800 dark:text-slate-200 space-y-1.5">
          <p className="font-bold text-[#0284c7] dark:text-[#38bdf8]">
            {t('sos.disclaimerTitle', 'Personal SOS Contacts & Disaster Safety Notice')}
          </p>
          <p className="font-semibold text-rose-700 dark:text-rose-300">
            🚨 அரசாங்கத்தால் உறுதிப்படுத்தப்பட்ட பேரிடர் எச்சரிக்கை &amp; குடும்ப பாதுகாப்பு: உங்கள் குடும்பத்தினர் மற்றும் நம்பகமான உறவினர்களுக்கு (Max 3) உடனடி SOS தகவல் அனுப்பப்படும்.
          </p>
          <p>
            {t(
              'sos.disclaimerBody',
              'PK CHAT Personal SOS alerts notify only your saved trusted family and personal contacts with optional GPS coordinates.'
            )}
          </p>
        </div>

        {safeAlertBanner && (
          <div className="p-3.5 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-[#bae6fd] dark:border-sky-900 flex items-center justify-between gap-3 text-xs text-[#0369a1] dark:text-sky-200 font-semibold">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{safeAlertBanner}</span>
            </span>
            <button type="button" onClick={() => setSafeAlertBanner(null)} className="underline">
              Dismiss
            </button>
          </div>
        )}

        {(safetyError || locationError) && (
          <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200">
            <span>{safetyError || locationError}</span>
            <button
              type="button"
              onClick={() => setSafetyError(null)}
              className="font-semibold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Quick Emergency Hardware Beacon & Compass Controls */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={toggleSiren}
            className={`p-4 rounded-2xl border text-left transition-colors flex items-center gap-3 ${
              sirenActive
                ? 'bg-rose-600 text-white border-rose-500 shadow-[0_0_20px_rgba(225,29,72,0.5)]'
                : 'bg-[#e3f3ff]/78 dark:bg-white/[0.035] backdrop-blur-2xl border-[#7dd3fc]/75 dark:border-[#00c6ff]/20 hover:border-rose-400'
            }`}
          >
            {sirenActive ? <VolumeX className="w-5 h-5 shrink-0" /> : <Volume2 className="w-5 h-5 text-rose-500 shrink-0" />}
            <div>
              <p className="text-xs font-bold">{sirenActive ? 'Stop SOS Siren' : 'Emergency Siren'}</p>
              <p className={`text-[11px] ${sirenActive ? 'text-rose-100' : 'text-slate-500 dark:text-slate-400'}`}>
                {sirenActive ? 'Playing loud alarm' : 'Dual-tone audio alarm'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={toggleFlashlight}
            className={`p-4 rounded-2xl border text-left transition-colors flex items-center gap-3 ${
              flashlightActive
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-[#e3f3ff]/78 dark:bg-white/[0.035] backdrop-blur-2xl border-[#7dd3fc]/75 dark:border-[#00c6ff]/20 hover:border-amber-400'
            }`}
          >
            <Flashlight className={`w-5 h-5 shrink-0 ${flashlightActive ? 'text-slate-950' : 'text-amber-500'}`} />
            <div>
              <p className="text-xs font-bold">
                {flashlightActive ? 'Stop Flashlight' : 'Flashlight Override'}
              </p>
              <p className={`text-[11px] ${flashlightActive ? 'text-slate-900' : 'text-slate-500 dark:text-slate-400'}`}>
                {flashlightActive ? 'Torch + strobe active' : 'Camera torch & strobe'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={activateCompass}
            className={`p-4 rounded-2xl border text-left transition-colors flex items-center gap-3 ${
              compassActive
                ? 'bg-[#0284c7] text-white border-[#38bdf8]'
                : 'bg-[#e3f3ff]/78 dark:bg-white/[0.035] backdrop-blur-2xl border-[#7dd3fc]/75 dark:border-[#00c6ff]/20 hover:border-[#0284c7]'
            }`}
          >
            <Compass className={`w-5 h-5 shrink-0 ${compassActive ? 'text-sky-100' : 'text-[#0284c7] dark:text-[#38bdf8]'}`} />
            <div>
              <p className="text-xs font-bold">
                {compassActive
                  ? `${compassHeading}° ${getCardinalDirection(compassHeading)}`
                  : 'Offline Compass'}
              </p>
              <p className={`text-[11px] ${compassActive ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'}`}>
                {compassActive ? 'Active (Device Sensor)' : 'GPS & magnetometer heading'}
              </p>
            </div>
          </button>

          <div className="p-4 rounded-2xl bg-white/90 dark:bg-white/[0.035] dark:backdrop-blur-2xl border border-[#bae6fd] dark:border-[#00c6ff]/20 flex items-center gap-3">
            <Radio className={`w-5 h-5 shrink-0 ${sosTrackingExpiresAtMs ? 'text-rose-500' : 'text-[#38bdf8]'}`} />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                {sosTrackingExpiresAtMs ? `8h GPS: ${formatCountdownMs(remainingMs)}` : '8-Hour Live GPS'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {sosTrackingExpiresAtMs
                  ? sosLastTrackSyncAtMs
                    ? `Synced ${new Date(sosLastTrackSyncAtMs).toLocaleTimeString()}`
                    : 'Auto-syncing Supabase'
                  : 'Starts on SOS trigger'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid lg:grid-cols-12 gap-6">
          {/* Left Column: SOS Trigger + Location Consent + Offline Compass + Logs */}
          <div className="lg:col-span-5 space-y-6">
            <div className="bg-[#e3f3ff]/78 dark:bg-white/[0.035] backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-[#00c6ff]/20 rounded-[20px] p-6 space-y-5 shadow-[0_8px_32px_rgba(2,132,199,0.14)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold">Activate Personal SOS Alert</h2>
                {activeAlerts.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      setSafetyError(null);
                      try {
                        const res = await resolveSosAlert(activeAlerts[0].alertId, 'resolved', true);
                        stopSiren();
                        stopFlashlight();
                        setSafeAlertBanner(
                          `OK I AM SAFE sent! Delivered safety notice to ${res.safeNotifiedCount} active PK CHAT contact(s).`
                        );
                      } catch (err) {
                        setSafetyError(err instanceof Error ? err.message : 'Unable to send SAFE alert.');
                      }
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold shadow-xs"
                  >
                    OK I AM SAFE
                  </button>
                )}
              </div>

              <label className="flex items-center gap-3 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shareLocation}
                  onChange={(e) => setShareLocation(e.target.checked)}
                  className="rounded text-rose-600"
                />
                <span className="flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-rose-600" />
                  Share 8-hour live GPS location in Supabase with trusted contacts
                </span>
              </label>

              <textarea
                rows={2}
                value={sosNote}
                onChange={(e) => setSosNote(e.target.value)}
                placeholder="Optional emergency note for trusted contacts..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#eef8ff]/85 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800 text-sm"
              />

              {geoStatus && <p className="text-xs text-amber-600">{geoStatus}</p>}

              <button
                type="button"
                onClick={() => captureLocationAndOpenConfirm('standard')}
                className="w-full min-h-[48px] py-3.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors shadow-sm"
              >
                <AlertOctagon className="w-5 h-5" />
                <span>{t('sos.triggerSosBtn', 'Send Emergency SOS (Confirm First)')}</span>
              </button>

              {/* Dual-Mode Direct Action: Both open Confirm / Cancel first to prevent accidental sends */}
              <div className="grid sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={sosBusy}
                  onClick={() => captureLocationAndOpenConfirm('quick_relay')}
                  className="min-h-[46px] py-3 px-3.5 rounded-2xl bg-gradient-to-r from-[#0284c7] to-[#0369a1] hover:opacity-95 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm"
                >
                  <MapPin className="w-4 h-4 shrink-0" />
                  <span>3-Contact Relay + Live GPS</span>
                </button>
                <button
                  type="button"
                  disabled={sosBusy}
                  onClick={() => captureLocationAndOpenConfirm('urgent_siren')}
                  className="min-h-[46px] py-3 px-3.5 rounded-2xl bg-gradient-to-r from-red-600 to-rose-700 hover:opacity-95 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm"
                >
                  <Volume2 className="w-4 h-4 shrink-0" />
                  <span>🚨 Urgent Siren (DND Override)</span>
                </button>
              </div>

              {/* Offline Queued SOS Indicator */}
              {pendingSosQueueCount > 0 && (
                <div className="p-3 rounded-2xl bg-amber-50/95 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 flex flex-wrap items-center justify-between gap-2 text-xs text-[#000000] dark:text-amber-100">
                  <span className="font-semibold">
                    {pendingSosQueueCount} pending SOS alert(s) queued offline — sends automatically when data returns.
                  </span>
                  <button
                    type="button"
                    onClick={() => void flushPendingSosQueue()}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold text-xs shrink-0"
                  >
                    Retry Send Now
                  </button>
                </div>
              )}

              {/* Live 3-Contact Automatic Relay Chain Progress */}
              {sosRelayStatus && (
                <div className="p-3.5 rounded-2xl bg-[#eef8ff]/95 dark:bg-slate-950/90 border border-[#7dd3fc] dark:border-sky-800 space-y-2.5 text-xs text-[#000000] dark:text-slate-100">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#0369a1] dark:text-[#38bdf8]">
                      3-Contact SOS Relay Chain
                    </span>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-sky-100 dark:bg-sky-900/60 text-[#0369a1] dark:text-sky-200">
                      {sosRelayStatus.acknowledgedBy
                        ? `Acknowledged by ${sosRelayStatus.acknowledgedBy}`
                        : sosRelayStatus.queuedOffline
                        ? 'Queued Offline'
                        : sosRelayStatus.escalatedToCenter
                        ? 'Escalated to Inner Emergency Chain'
                        : `Active Step #${sosRelayStatus.activeStepOrder}`}
                    </span>
                  </div>
                  <p className="font-semibold text-rose-700 dark:text-rose-300">
                    “{sosRelayStatus.urgentMessage}”
                  </p>
                  {sosRelayStatus.senderPhone && (
                    <p className="text-[11px] font-mono">
                      Sender Direct Phone included: <strong>{sosRelayStatus.senderPhone}</strong>
                    </p>
                  )}
                  <div className="space-y-1.5">
                    {sosRelayStatus.steps.map((step) => (
                      <div
                        key={step.contactId}
                        className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#bae6fd] dark:border-slate-800"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold truncate">
                            #{step.order} {step.contactName}{' '}
                            <span className="font-mono text-[11px] opacity-75">({step.phoneNumber})</span>
                          </p>
                          {step.note && <p className="text-[11px] opacity-80">{step.note}</p>}
                        </div>
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-sky-100 dark:bg-slate-800 text-[#0369a1] dark:text-sky-300 shrink-0">
                          {step.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                  {sosRelayStatus.escalationNote && (
                    <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                      {sosRelayStatus.escalationNote}
                    </p>
                  )}
                </div>
              )}

              {/* Offline SIM SMS + GPS Fallback Panel */}
              <div className="p-3.5 rounded-2xl bg-[#dff1ff]/80 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800 space-y-2.5 backdrop-blur-xl">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                    <Smartphone className="w-4 h-4 text-[#0284c7] shrink-0" />
                    <span>Offline SIM SMS + GPS Fallback</span>
                  </div>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/60 text-[#0369a1] dark:text-sky-300">
                    {isAndroidNativeSmsBridgeAvailable() ? 'Native SIM Bridge' : 'SIM SMS Ready'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  No internet required. Sends your exact GPS coordinates &amp; Google Maps pin via standard cellular SIM SMS to{' '}
                  {emergencyContacts.length} trusted contact(s).
                </p>
                <button
                  type="button"
                  onClick={() => handleSendOfflineSimSms()}
                  className="w-full py-2.5 px-3.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <MessageSquareText className="w-4 h-4 shrink-0" />
                  <span>Send Offline SIM SMS SOS (with GPS)</span>
                </button>
                {smsStatusBanner && (
                  <p className="text-[11px] font-medium text-[#0369a1] dark:text-sky-200 bg-sky-50 dark:bg-sky-950/40 border border-[#bae6fd] dark:border-sky-900 rounded-xl p-2">
                    {smsStatusBanner}
                  </p>
                )}
                {smsDispatchLog.length > 0 && (
                  <p className="text-[10px] text-slate-500 font-mono">
                    Last SIM SMS: {new Date(smsDispatchLog[0].createdAt).toLocaleTimeString()} ·{' '}
                    {smsDispatchLog[0].recipientCount} contact(s) ·{' '}
                    {smsDispatchLog[0].hasGps ? 'GPS attached' : 'No GPS'}
                  </p>
                )}
              </div>

              {/* Home Safe-Arrival Geofence (Auto 'OK I AM SAFE') */}
              <div className="p-3.5 rounded-2xl bg-[#f0f9ff] border border-[#bae6fd] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#0369a1]">
                    🏠 Home Safe-Arrival Geofence (Auto &quot;OK I AM SAFE&quot;)
                  </span>
                  {homeLocation && (
                    <button
                      type="button"
                      onClick={() => clearHomeLocation()}
                      className="text-[11px] font-semibold text-rose-600 hover:underline"
                    >
                      Clear Home
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-600">
                  {homeLocation
                    ? `Saved Home (${homeLocation.latitude.toFixed(4)}, ${homeLocation.longitude.toFixed(4)}) · Automatically sends "OK I AM SAFE" when arriving within 150m during active 8h SOS.`
                    : 'Set your Home GPS coordinates so active 8h SOS automatically sends "OK I AM SAFE" when you arrive home.'}
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    setSafetyError(null);
                    const loc = consentedLocation || (await grantGpsLocation(false));
                    if (loc && typeof loc.latitude === 'number' && typeof loc.longitude === 'number') {
                      const saved = saveHomeLocation({
                        latitude: loc.latitude,
                        longitude: loc.longitude,
                        label: loc.city ? `Home (${loc.city})` : 'Home',
                      });
                      if (saved) {
                        setSafeAlertBanner(
                          `Home Safe-Arrival Location saved (${saved.latitude.toFixed(4)}, ${saved.longitude.toFixed(4)}).`
                        );
                      }
                    } else {
                      setSafetyError('Grant GPS or pick a manual location first to save Home coordinates.');
                    }
                  }}
                  className="w-full py-2 px-3 rounded-xl bg-[#dff1ff]/85 hover:bg-[#bae6fd]/80 border border-[#7dd3fc]/80 text-[#0284c7] text-xs font-bold transition-colors"
                >
                  {homeLocation ? 'Update Home Location to Current GPS' : 'Save Current Location as Home'}
                </button>
              </div>

              {/* Free OpenStreetMap (Leaflet) Live Location Sharing Launcher */}
              <div className="p-3.5 rounded-2xl bg-[#0b141a] text-white border border-[#38bdf8]/40 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#38bdf8] flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 shrink-0" />
                    <span>Live Location Map (8h)</span>
                  </span>
                  <span className="text-[10px] text-sky-300 font-semibold">High-Accuracy GPS</span>
                </div>
                <p className="text-[11px] text-[#8696a0]">
                  View your live position on OpenStreetMap, share an 8-hour live location with trusted contacts, or open directions in Google Maps.
                </p>
                {consentedLocation &&
                  typeof consentedLocation.latitude === 'number' &&
                  typeof consentedLocation.longitude === 'number' && (
                    <PkOsmMap
                      lat={consentedLocation.latitude}
                      lng={consentedLocation.longitude}
                      mode="live"
                      heightClass="h-36"
                      interactive={false}
                    />
                  )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setLiveLocationModalOpen(true)}
                    className="flex-1 min-h-[42px] py-2 px-3 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Radio className="w-4 h-4 shrink-0" />
                    <span>Open Live Map</span>
                  </button>
                  {consentedLocation &&
                    typeof consentedLocation.latitude === 'number' &&
                    typeof consentedLocation.longitude === 'number' && (
                      <a
                        href={buildGoogleMapsUrl(
                          consentedLocation.latitude,
                          consentedLocation.longitude
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[42px] py-2 px-3 rounded-xl bg-[#202c33] hover:bg-[#2a3942] border border-[#38bdf8]/40 text-sky-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <span>Open in Google Maps</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    )}
                </div>
              </div>

              {/* Active / Past SOS Alerts */}
              {sosAlerts.length > 0 && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <p className="text-xs font-semibold text-slate-500">Your SOS Alert Log</p>
                  {sosAlerts.slice(0, 5).map((alert) => (
                    <div
                      key={alert.alertId}
                      className="p-3 rounded-xl bg-[#dff1ff]/80 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between font-semibold">
                        <span className="capitalize">Status: {alert.status}</span>
                        <span>Origin: User-Generated</span>
                      </div>
                      <p className="text-slate-500">
                        Emergency Services Notified: No (Manual dial required)
                      </p>
                      {alert.latitude !== undefined && alert.longitude !== undefined && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <p className="font-mono text-blue-700 dark:text-blue-400">
                            GPS: {alert.latitude.toFixed(5)}, {alert.longitude.toFixed(5)}
                          </p>
                          <a
                            href={buildGoogleMapsUrl(alert.latitude, alert.longitude)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <span>Open in Google Maps</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </div>
                      )}
                      {alert.status === 'active' && (
                        <div className="flex gap-2 pt-1">
                          <button
                            onClick={async () => {
                              setSafetyError(null);
                              try {
                                const res = await resolveSosAlert(alert.alertId, 'resolved', true);
                                stopSiren();
                                stopFlashlight();
                                setSafeAlertBanner(
                                  `OK I AM SAFE sent (${res.safeNotifiedCount} PK CHAT chat(s) updated).`
                                );
                              } catch (err) {
                                setSafetyError(
                                  err instanceof Error ? err.message : 'Unable to resolve SOS alert.'
                                );
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white font-semibold"
                          >
                            OK I AM SAFE (Auto-Alert)
                          </button>
                          <button
                            onClick={async () => {
                              setSafetyError(null);
                              try {
                                await resolveSosAlert(alert.alertId, 'cancelled', false);
                                stopSiren();
                                stopFlashlight();
                              } catch (err) {
                                setSafetyError(
                                  err instanceof Error ? err.message : 'Unable to cancel SOS alert.'
                                );
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Consented Location Detection & Offline GPS/Sensor Compass Card */}
            <div className="bg-[#e3f3ff]/78 dark:bg-white/[0.035] backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-[#00c6ff]/20 rounded-[20px] p-6 space-y-4 shadow-[0_8px_32px_rgba(2,132,199,0.14)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Navigation className="w-4 h-4 text-blue-700 dark:text-[#38bdf8]" />
                  <span>{t('sos.locationConsentTitle', 'Consented Location & Offline Compass')}</span>
                </h2>
                {locationConsent?.sharingActive && (
                  <button
                    type="button"
                    onClick={stopLocationSharing}
                    className="text-xs font-semibold text-rose-600 hover:underline"
                  >
                    {t('sos.stopSharing', 'Stop Sharing')}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={locationLoading}
                  onClick={() => grantGpsLocation(true)}
                  className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{locationLoading ? 'Detecting GPS...' : t('sos.enableGps', 'Allow GPS Location')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => (compassActive ? stopCompass() : void activateCompass())}
                  className="px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>{compassActive ? 'Stop Compass' : 'Start Offline Compass'}</span>
                </button>
              </div>

              {consentedLocation && (
                <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-[#bae6fd] dark:border-sky-900 text-xs space-y-1">
                  <p className="font-semibold text-[#0369a1] dark:text-sky-200">
                    Active Area:{' '}
                    {[consentedLocation.city, consentedLocation.district, consentedLocation.province, consentedLocation.country]
                      .filter(Boolean)
                      .join(', ') || consentedLocation.country}
                  </p>
                  {consentedLocation.latitude !== undefined && consentedLocation.longitude !== undefined && (
                    <p className="font-mono text-[#0284c7] dark:text-[#38bdf8]">
                      {consentedLocation.latitude.toFixed(5)}, {consentedLocation.longitude.toFixed(5)}
                      {consentedLocation.accuracyMeters ? ` (±${consentedLocation.accuracyMeters}m)` : ''}
                    </p>
                  )}
                  <label className="flex items-center gap-2 pt-1 cursor-pointer text-[11px] text-slate-600 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={Boolean(locationConsent?.autoTravelUpdateEnabled)}
                      onChange={(e) => toggleAutoTravelUpdate(e.target.checked)}
                    />
                    <span>Auto-refresh regional safety context when traveling</span>
                  </label>
                </div>
              )}

              {/* Manual Place Search */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!placeQuery.trim()) return;
                  setSearchingPlace(true);
                  setSafetyError(null);
                  try {
                    const list = await searchManualLocationPlaces(placeQuery);
                    setPlaceResults(list);
                  } catch (err) {
                    setSafetyError(err instanceof Error ? err.message : 'Place search unavailable.');
                  } finally {
                    setSearchingPlace(false);
                  }
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={placeQuery}
                  onChange={(e) => setPlaceQuery(e.target.value)}
                  placeholder={t('sos.manualSearchPlaceholder', 'Search city or district manually...')}
                  className="flex-1 px-3 py-2 rounded-xl bg-[#eef8ff]/85 dark:bg-white/[0.05] border border-[#7dd3fc]/70 dark:border-[#00c6ff]/30 text-xs"
                />
                <button
                  type="submit"
                  disabled={searchingPlace}
                  className="px-3 py-2 rounded-xl bg-slate-800 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>{searchingPlace ? '...' : 'Set'}</span>
                </button>
              </form>

              {placeResults.length > 0 && (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {placeResults.map((p, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={async () => {
                        await setManualConsentedLocation({
                          country: p.country || 'Unknown',
                          countryCode: p.countryCode || 'US',
                          province: p.province,
                          district: p.district,
                          city: p.city,
                          latitude: p.latitude,
                          longitude: p.longitude,
                        });
                        setPlaceResults([]);
                        setPlaceQuery('');
                      }}
                      className="w-full p-2 rounded-xl bg-[#dff1ff]/80 dark:bg-slate-950 hover:bg-[#bae6fd]/70 dark:hover:bg-blue-950/30 border border-[#7dd3fc]/70 dark:border-slate-800 text-left text-xs"
                    >
                      {p.displayAddress || [p.city, p.province, p.country].filter(Boolean).join(', ')}
                    </button>
                  ))}
                </div>
              )}

              {/* Visual Compass Gauge */}
              <div className="p-3.5 rounded-2xl bg-[#dff1ff]/80 dark:bg-[#00c6ff]/[0.05] border border-[#7dd3fc]/70 dark:border-[#00c6ff]/20 flex items-center gap-4">
                <div className="relative w-16 h-16 rounded-full border-2 border-[#0284c7] flex items-center justify-center bg-[#eef8ff]/90 dark:bg-slate-900 shrink-0">
                  <div
                    className="w-1 h-10 bg-gradient-to-b from-rose-600 via-rose-600 to-slate-400 rounded-full transition-transform duration-150"
                    style={{ transform: `rotate(${compassHeading}deg)` }}
                  />
                  <span className="absolute top-0.5 text-[9px] font-bold text-rose-600">N</span>
                </div>
                <div className="text-xs space-y-0.5">
                  <p className="font-bold text-slate-900 dark:text-white">
                    Offline GPS &amp; Sensor Compass: {compassHeading}° {cardinalDirection}
                    {compassSource === 'magnetometer'
                      ? ' (Live Sensor)'
                      : compassSource === 'gps_bearing'
                        ? ' (GPS Bearing)'
                        : ''}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {offlineCoords
                      ? `${offlineCoords.source || 'Coords'}: ${offlineCoords.lat.toFixed(4)}, ${offlineCoords.lng.toFixed(4)}${offlineCoords.capturedAtMs ? ` (${new Date(offlineCoords.capturedAtMs).toLocaleTimeString()})` : ''}`
                      : 'Tap Allow GPS or Start Compass to lock & cache coordinates'}
                  </p>
                  {compassError && <p className="text-[11px] text-amber-600">{compassError}</p>}
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Personal SOS Contacts (Trusted Emergency Contacts - Max 3) */}
          <div className="lg:col-span-7 space-y-6">
            {/* Personal / Trusted Emergency Contacts (Max 3) - SOS Chain Management */}
            <div className="bg-[#e3f3ff]/78 dark:bg-white/[0.035] backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-[#00c6ff]/20 rounded-[20px] p-6 space-y-4 shadow-[0_8px_32px_rgba(2,132,199,0.14)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm sm:text-base font-bold text-[#0284c7] dark:text-[#38bdf8] flex items-center gap-2">
                  <span>🛡️ Personal SOS Contacts (Max 3)</span>
                  <span className="text-xs font-mono opacity-80">({emergencyContacts.length}/3)</span>
                </h2>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-[#0284c7] dark:text-[#38bdf8]">
                    {emergencyContacts.length > 0 ? 'Active Chain' : 'Setup Chain'}
                  </span>
                  {emergencyContacts.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        setSafetyError(null);
                        try {
                          const removed = await clearAllEmergencyContacts();
                          setSafeAlertBanner(
                            `Removed ${removed} saved SOS contact(s). Only contacts you enter manually are stored.`
                          );
                        } catch (err) {
                          setSafetyError(
                            err instanceof Error ? err.message : 'Unable to clear SOS contacts.'
                          );
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px] font-semibold hover:brightness-105"
                    >
                      Clear All
                    </button>
                  )}
                </div>
              </div>

              <p className="text-[11px] text-slate-700 dark:text-slate-300 bg-[#dff1ff]/80 dark:bg-white/[0.04] border border-[#7dd3fc]/70 dark:border-white/10 rounded-xl px-3 py-2">
                🔒 பயனாளர்கள் மட்டுமே (User-Provided Only): இங்கு பயனாளர்கள் நேரடியாக உள்ளிடும் குடும்ப / அவசர எண்கள் மட்டுமே சேமிக்கப்படும். சேவை அல்லது பிற முன்-சேமிக்கப்பட்ட எண்கள் எதுவும் சேர்க்கப்படாது.
              </p>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newName.trim() || !newPhone.trim()) return;
                  if (emergencyContacts.length >= 3) {
                    setSafetyError('Maximum 3 trusted contacts allowed in the SOS Chain. Remove one to add another.');
                    return;
                  }
                  setSafetyError(null);
                  try {
                    await addEmergencyContact({
                      name: newName.trim(),
                      phone: newPhone.trim(),
                      relationship: newRelation.trim() || 'Family',
                      countryCode: consentedLocation?.countryCode || 'LK',
                      notifyOnSos: true,
                    });
                    setNewName('');
                    setNewPhone('');
                    setSafeAlertBanner('Trusted Contact Added to SOS Chain!');
                  } catch (err) {
                    setSafetyError(
                      err instanceof Error ? err.message : 'Unable to add emergency contact.'
                    );
                  }
                }}
                className="space-y-2.5"
              >
                <div className="grid sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="பெயர் (Full name)"
                    disabled={emergencyContacts.length >= 3}
                    className="px-3.5 py-2.5 rounded-xl bg-[#eef8ff]/85 dark:bg-white/[0.05] border border-[#7dd3fc]/75 dark:border-[#00c6ff]/30 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00c6ff] disabled:opacity-50"
                  />
                  <input
                    type="tel"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="தொலைபேசி எண் (+94 7X XXX XXXX)"
                    disabled={emergencyContacts.length >= 3}
                    className="px-3.5 py-2.5 rounded-xl bg-[#eef8ff]/85 dark:bg-white/[0.05] border border-[#7dd3fc]/75 dark:border-[#00c6ff]/30 text-xs font-mono text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00c6ff] disabled:opacity-50"
                  />
                  <input
                    type="text"
                    value={newRelation}
                    onChange={(e) => setNewRelation(e.target.value)}
                    placeholder="உறவு (Relationship)"
                    disabled={emergencyContacts.length >= 3}
                    className="px-3.5 py-2.5 rounded-xl bg-[#eef8ff]/85 dark:bg-white/[0.05] border border-[#7dd3fc]/75 dark:border-[#00c6ff]/30 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#00c6ff] disabled:opacity-50"
                  />
                </div>
                <button
                  type="submit"
                  disabled={emergencyContacts.length >= 3 || !newName.trim() || !newPhone.trim()}
                  className="w-full py-3 rounded-xl bg-gradient-to-br from-[#00c6ff] to-[#0072ff] hover:brightness-110 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-[0_0_15px_rgba(0,198,255,0.4)] transition-all"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {emergencyContacts.length >= 3
                      ? 'SOS Chain Full (3/3 Contacts)'
                      : 'Add to SOS Chain'}
                  </span>
                </button>
              </form>

              <div className="space-y-2 pt-1">
                {emergencyContacts.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    No trusted contacts added yet. Add up to 3 trusted family or friends for automated SOS priority dispatch.
                  </p>
                ) : (
                  emergencyContacts.map((ec, idx) => (
                    <div
                      key={ec.id}
                      className="px-3.5 py-2.5 rounded-xl bg-sky-50/70 dark:bg-[#00c6ff]/[0.05] border border-[#bae6fd] dark:border-[#00c6ff]/15 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          👤 {ec.name} <span className="font-mono text-[11px] opacity-80">({ec.phone})</span>
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {ec.relationship}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-[11px] font-bold whitespace-nowrap ${
                            idx === 0
                              ? 'text-[#0284c7] dark:text-[#38bdf8]'
                              : 'text-[#0369a1] dark:text-sky-300'
                          }`}
                        >
                          Priority {idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSendOfflineSimSms([ec.phone])}
                          className="px-2 py-1 rounded-lg bg-sky-50 dark:bg-[#38bdf8]/10 text-[#0284c7] dark:text-[#38bdf8] border border-[#bae6fd] dark:border-[#38bdf8]/25 text-[10px] font-semibold flex items-center gap-1 hover:brightness-110"
                          title={`Send offline SIM SMS with GPS to ${ec.name}`}
                        >
                          <MessageSquareText className="w-3 h-3" />
                          <span>SIM SMS</span>
                        </button>
                        <button
                          onClick={async () => {
                            setSafetyError(null);
                            try {
                              await removeEmergencyContact(ec.id);
                            } catch (err) {
                              setSafetyError(
                                err instanceof Error ? err.message : 'Unable to remove emergency contact.'
                              );
                            }
                          }}
                          className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                          aria-label="Remove contact"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 1-Tap Instant Personal SOS Confirmation Modal (Cancel / Confirm) */}
        {confirmSosOpen && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-3xl bg-[#e3f3ff]/96 dark:bg-slate-900 backdrop-blur-2xl border border-rose-300 dark:border-rose-800 p-6 space-y-4 shadow-2xl text-[#000000] dark:text-slate-100">
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
                <ShieldAlert className="w-6 h-6" />
                <h3 className="text-lg font-bold">
                  {pendingSosMode === 'urgent_siren'
                    ? 'Confirm Urgent SOS Siren'
                    : 'Confirm Personal SOS Alert'}
                </h3>
              </div>
              <p className="text-sm text-[#000000] dark:text-slate-300 leading-relaxed">
                This will immediately send{' '}
                <strong>“Immediate protection needed — go immediately.”</strong> with your real phone
                number ({userAccount?.phoneNumber || 'registered phone'}, tap-to-call), live GPS, and
                exact timestamp across your 3-Contact SOS Relay Chain ({Math.min(3, emergencyContacts.length)} saved).
              </p>
              {primaryEmergencyDialNumber ? (
                <label className="flex items-center gap-2.5 p-3 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs text-[#000000] dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alsoDialEmergencyCall}
                    onChange={(e) => setAlsoDialEmergencyCall(e.target.checked)}
                    className="rounded text-rose-600"
                  />
                  <span>
                    Start direct call to Priority #1 contact{' '}
                    <strong className="font-mono">{primaryEmergencyDialNumber}</strong> after dispatch
                  </span>
                </label>
              ) : (
                <div className="p-3 rounded-xl bg-sky-50/80 dark:bg-slate-800/70 border border-sky-200 dark:border-slate-700 text-xs text-[#000000] dark:text-slate-300">
                  Add up to 3 personal SOS contacts in the SOS Chain to enable instant relay alerts and offline SIM SMS fallback.
                </div>
              )}
              {emergencyContacts.length > 0 && (
                <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#dff1ff]/85 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800 text-xs text-[#000000] dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alsoSendOfflineSms}
                    onChange={(e) => setAlsoSendOfflineSms(e.target.checked)}
                    className="rounded text-[#0284c7]"
                  />
                  <span>
                    Also send <strong>Offline Cellular SIM SMS</strong> with exact GPS coordinates to trusted contacts
                  </span>
                </label>
              )}
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmSosOpen(false)}
                  className="flex-1 min-h-[48px] py-2.5 rounded-xl bg-white/90 dark:bg-slate-800 border border-[#7dd3fc] dark:border-slate-700 text-[#000000] dark:text-slate-100 text-sm font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSos}
                  disabled={sosBusy}
                  className="flex-1 min-h-[48px] py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold"
                >
                  {sosBusy ? 'Sending...' : 'Confirm'}
                </button>
              </div>
            </div>
          </div>
        )}

        <PkLiveLocationModal
          open={liveLocationModalOpen}
          onClose={() => setLiveLocationModalOpen(false)}
          initialLat={consentedLocation?.latitude}
          initialLng={consentedLocation?.longitude}
          initialMode="live_8h"
          sharedWith={contacts
            .filter((c) => !c.blocked && c.contactUid && c.contactUid !== userProfile?.uid)
            .map((c) => c.contactUid)}
          userId={userProfile?.uid}
          userName={userProfile?.fullName}
        />
      </div>
    );
  }

  // Screen 18: PK Global Alert Official — Worldwide Official Disaster, Space Weather & Health Alerts
  const alertSyncBusy = refreshingDisasters || disasterAlertsRefreshing;
  const alertUserLocationOverride =
    alertCountrySelection === 'GLOBAL'
      ? null
      : alertCountrySelection === 'AUTO'
        ? {
            country: autoDetectedCountry.name,
            countryCode: autoDetectedCountry.code,
            city: consentedLocation?.city || consentedLocation?.district || '',
            region: consentedLocation?.province || consentedLocation?.district || '',
            latitude: consentedLocation?.latitude,
            longitude: consentedLocation?.longitude,
          }
        : {
            country: activeAlertCountryName,
            countryCode: activeAlertCountryCode,
            city: '',
            region: '',
          };

  return (
    <div className="p-4 lg:p-8 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="flex items-start gap-3.5">
          <PkGlobalAlertOfficialAvatar size="list" showVerifiedBadge className="mt-0.5" />
          <div>
            <h1 className="text-2xl font-bold text-[#000000] dark:text-white">
              {t('alerts.title', 'PK Global Alert Official')}
            </h1>
            <p className="text-sm text-[#000000]/80 dark:text-slate-400">
              {t(
                'alerts.subtitle',
                'Verified official government disaster, health outbreak, UN ReliefWeb, and NASA / NOAA / WMO weather alerts worldwide. Unverified sources are strictly blocked.'
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={alertSyncBusy}
          onClick={() => void handleRefreshAlertOffice(true)}
          className="px-4 py-2.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-2 self-start whitespace-nowrap"
        >
          <RefreshCw className={`w-4 h-4 ${alertSyncBusy ? 'animate-spin' : ''}`} />
          <span>{alertSyncBusy ? 'Syncing Official Feeds...' : t('alerts.refreshFeeds', 'Refresh Official Feeds')}</span>
        </button>
      </div>

      {/* Country Context Auto-Detection + Optional Selector / Fallback Bar */}
      <div className="rounded-2xl bg-[#e3f3ff]/82 dark:bg-white/[0.04] border border-[#7dd3fc]/75 dark:border-[#00c6ff]/25 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 backdrop-blur-xl">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[#0369a1] dark:text-[#38bdf8]">
            <Globe className="w-4 h-4 shrink-0" />
            <span>Active Country Filter: {activeAlertCountryName}</span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-sky-100 dark:bg-sky-900/50 text-[#0284c7] dark:text-sky-200">
              {alertCountrySelection === 'GLOBAL'
                ? 'All Countries'
                : alertCountrySelection === 'AUTO'
                  ? `Auto (${autoDetectedCountry.source})`
                  : 'Manual Selection'}
            </span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            {disasterAlertsLastCheckedAt
              ? `Last verified sync: ${new Date(disasterAlertsLastCheckedAt).toLocaleTimeString()}`
              : 'Connecting to verified official meteorological & emergency portals...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="pk-alert-country-select" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Country:
          </label>
          <select
            id="pk-alert-country-select"
            value={alertCountrySelection}
            onChange={(e) => void handleCountryOverrideChange(e.target.value)}
            className="px-3 py-2 rounded-xl bg-white/95 dark:bg-slate-900 border border-[#7dd3fc] dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-[#0284c7]"
          >
            <option value="AUTO">
              Auto-Detected: {autoDetectedCountry.name} ({autoDetectedCountry.code})
            </option>
            <option value="GLOBAL">Worldwide — All Countries</option>
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.flag} {c.name} ({c.code})
              </option>
            ))}
          </select>

          {!locationConsent?.gpsConsentGranted && (
            <button
              type="button"
              disabled={locationLoading}
              onClick={async () => {
                const loc = await grantGpsLocation(true);
                if (loc) {
                  setAlertCountrySelection('AUTO');
                  await refreshDisasterAlerts(true, null);
                }
              }}
              className="px-3 py-2 rounded-xl bg-white/90 dark:bg-slate-800 border border-[#7dd3fc] dark:border-slate-700 text-[#0369a1] dark:text-sky-200 text-xs font-bold inline-flex items-center gap-1.5 hover:brightness-105 disabled:opacity-50"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{locationLoading ? 'Detecting GPS...' : 'Use GPS Location'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Country Meteorological & Monitoring Briefing Card */}
      {disasterCountryBriefing && alertCountrySelection !== 'GLOBAL' && (
        <div
          className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 backdrop-blur-xl ${
            disasterCountryBriefing.isSevere
              ? 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700'
              : 'bg-[#dff1ff]/80 dark:bg-white/[0.035] border-[#7dd3fc]/70 dark:border-[#00c6ff]/20'
          }`}
        >
          <div className="flex items-start gap-3">
            <span className="text-2xl leading-none mt-0.5" aria-hidden="true">
              {disasterCountryBriefing.icon}
            </span>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <CloudSun className="w-3.5 h-3.5 text-[#0284c7] dark:text-[#38bdf8]" />
                  <span>
                    {disasterCountryBriefing.country} Live Weather &amp; Agency Monitor ·{' '}
                    {disasterCountryBriefing.temperatureC}°C ({disasterCountryBriefing.conditionLabel})
                  </span>
                </span>
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300">
                {disasterCountryBriefing.advisoryText}
              </p>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Wind className="w-3 h-3" /> {disasterCountryBriefing.windKmh} km/h wind
                </span>
                <span className="inline-flex items-center gap-1">
                  <Droplets className="w-3 h-3" /> {disasterCountryBriefing.rainProbabilityPct}% rain chance
                </span>
                <a
                  href={disasterCountryBriefing.officialPortalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#0369a1] dark:text-[#38bdf8] hover:underline"
                >
                  <span>{disasterCountryBriefing.officialAgencyName}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Feed Connection / Partial Upstream Error Notice with Retry */}
      {(disasterApiUnreachable || disasterFeedErrors.length > 0) && (
        <div className="rounded-2xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-100">
          <span className="inline-flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              {disasterApiUnreachable
                ? `Official alert server temporarily unreachable (${disasterFeedErrors[0] || 'network issue'}).`
                : `Some external agencies responded slowly (${disasterFeedErrors.slice(0, 2).join(' · ')}); showing available verified bulletins.`}
            </span>
          </span>
          <button
            type="button"
            onClick={() => void handleRefreshAlertOffice(true)}
            className="px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold text-xs shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Hazard Category Filter Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#cdeaff]/80 dark:bg-slate-800 border border-[#7dd3fc]/70 backdrop-blur-xl rounded-xl">
        {(
          [
            { id: 'all', label: 'All Alerts' },
            { id: 'severe_weather', label: 'Severe Weather' },
            { id: 'flood', label: 'Floods' },
            { id: 'cyclone', label: 'Cyclones' },
            { id: 'earthquake', label: 'Earthquakes' },
            { id: 'tsunami', label: 'Tsunamis' },
            { id: 'nasa_alert', label: 'Space Weather' },
            { id: 'virus_outbreak', label: 'Epidemic' },
            { id: 'medical_emergency', label: 'Health' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setHazardFilter(tab.id)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              hazardFilter === tab.id
                ? 'bg-[#e8f5ff]/95 dark:bg-slate-900 text-[#0369a1] dark:text-white shadow-sm'
                : 'text-[#000000] dark:text-slate-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* PK Global Alert Official Verified Bulletins with Clean Loading, Error & Fallback Cards */}
      <MessengerDisasterAlerts
        variant="chat_message"
        maxVisible={30}
        hazardFilter={hazardFilter}
        showAllGlobal={alertCountrySelection === 'GLOBAL'}
        userLocation={alertUserLocationOverride}
        showEmptyState={true}
        isLoading={alertSyncBusy}
        errorMessage={
          disasterApiUnreachable
            ? disasterFeedErrors[0] || 'Official alert feeds temporarily unreachable.'
            : null
        }
        onRetry={() => void handleRefreshAlertOffice(true)}
        emptyCountryLabel={activeAlertCountryName}
        onShareLiveLocation={() => setLiveLocationModalOpen(true)}
        onOpenSos={() => setActiveScreen('sos_emergency')}
      />

      <PkLiveLocationModal
        open={liveLocationModalOpen}
        onClose={() => setLiveLocationModalOpen(false)}
        initialLat={consentedLocation?.latitude}
        initialLng={consentedLocation?.longitude}
        initialMode="live_8h"
        sharedWith={contacts
          .filter((c) => !c.blocked && c.contactUid && c.contactUid !== userProfile?.uid)
          .map((c) => c.contactUid)}
        userId={userProfile?.uid}
        userName={userProfile?.fullName}
      />
    </div>
  );
}
