import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink, Loader2, MapPin, PhoneCall, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { usePkChat } from '../context/PkChatContext';
import { translateText } from '../lib/api';
import { isAuthenticOfficialBulletin, isSafeOfficialGovHref } from '../lib/securityShield';
import { TEMP_TEST_CHAT_ENABLED } from '../lib/tempTestChat';
import { AlertLanguageDropdown } from './AlertLanguageDropdown';
import { PkGlobalAlertOfficialAvatar } from './OfficialChannelAvatars';
import {
  DISASTER_ALERT_LANGUAGES,
  DisasterAlertLanguageCode,
  EMERGENCY_CHANNEL_PRIMARY_LANGUAGES,
  MessengerDisasterAlertItem,
  OfficialEmergencyHelpline,
  PKFamilyCareLocation,
  PKFamilyCareMessage,
  PK_EMERGENCY_ALERT_OFFICIAL_NAME,
  PK_GLOBAL_ALERT_OFFICIAL_NAME,
  PK_GLOBAL_ALERT_SIGN_OFF,
  TAMIL_AREAS,
  filterRelevantMessengerAlerts,
  filterVerifiedBulletinsForUserLocation,
  formatMessengerAlertDateSeparator,
  formatMessengerAlertDateTimeLabel,
  getDisasterAlertLanguageMeta,
  getEmergencyAlertCategoryLabel,
  getMessengerAlertDayKey,
  getOfficialEmergencyHelplinesForAlert,
  getOfficialWarningLevelMeta,
  getPKFamilyCareMessage,
  isAppFounderGlobalAlertOwner,
  mapDisasterAlertToMessengerItem,
  mergeGlobalEmergencyAlerts,
  subscribeSupabaseVerifiedAlerts,
} from '../lib/messengerDisasterAlerts';

export {
  DISASTER_ALERT_LANGUAGES,
  EMERGENCY_CHANNEL_PRIMARY_LANGUAGES,
  PK_EMERGENCY_ALERT_OFFICIAL_NAME,
  PK_GLOBAL_ALERT_OFFICIAL_NAME,
  PK_GLOBAL_ALERT_SIGN_OFF,
  TAMIL_AREAS,
  filterRelevantMessengerAlerts,
  filterVerifiedBulletinsForUserLocation,
  getEmergencyAlertCategoryLabel,
  getOfficialEmergencyHelplinesForAlert,
  getPKFamilyCareMessage,
  isAppFounderGlobalAlertOwner,
  mapDisasterAlertToMessengerItem,
  type DisasterAlertLanguageCode,
  type MessengerDisasterAlertItem,
  type OfficialEmergencyHelpline,
  type PKFamilyCareLocation,
  type PKFamilyCareMessage,
};

export interface MessengerDisasterAlertsProps {
  userLocation?: (PKFamilyCareLocation & {
    countryCode?: string;
    latitude?: number;
    longitude?: number;
  }) | null;
  alertsOverride?: MessengerDisasterAlertItem[];
  allowTestDrillAlerts?: boolean;
  maxVisible?: number;
  variant?: 'chat_message' | 'card';
  showAllGlobal?: boolean;
  showEmptyState?: boolean;
  isLoading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  emptyCountryLabel?: string;
  hazardFilter?: string;
  selectedLanguage?: DisasterAlertLanguageCode;
  onLanguageChange?: (lang: DisasterAlertLanguageCode) => void;
  onOpenSos?: () => void;
  onShareLiveLocation?: () => void;
}

const TRANSLATING_LABEL: Record<'ta' | 'en' | 'si', string> = {
  ta: 'தமிழில் மொழிபெயர்க்கப்படுகிறது...',
  en: 'Translating to English...',
  si: 'සිංහලට පරිවර්තනය වෙමින් පවතී...',
};

export function MessengerDisasterAlerts({
  userLocation,
  alertsOverride,
  allowTestDrillAlerts = false,
  maxVisible = 20,
  showAllGlobal,
  showEmptyState = false,
  isLoading = false,
  errorMessage = null,
  onRetry,
  emptyCountryLabel,
  hazardFilter = 'all',
  selectedLanguage,
  onLanguageChange,
  onOpenSos,
  onShareLiveLocation,
}: MessengerDisasterAlertsProps) {
  const {
    disasterAlerts,
    consentedLocation,
    detectedNetworkCountry,
    userProfile,
    userAccount,
    supabaseUser,
    selectedCountry,
    isAdminUser,
    appLanguage,
  } = usePkChat();

  const preferredMyLanguage = (appLanguage || userProfile?.preferredLanguage || 'en').trim() || 'en';
  const [internalLang, setInternalLang] = useState<DisasterAlertLanguageCode>(preferredMyLanguage);
  const manualLangOverrideRef = useRef(false);
  const [supabaseAlerts, setSupabaseAlerts] = useState<MessengerDisasterAlertItem[]>([]);
  const [translationCache, setTranslationCache] = useState<
    Record<string, { title: string; description: string }>
  >({});
  const [translatingKeys, setTranslatingKeys] = useState<Record<string, boolean>>({});
  const [translationUnreachable, setTranslationUnreachable] = useState(false);

  // Keep internal alert language synced with "My Language" unless manually overridden via dropdown
  useEffect(() => {
    if (!manualLangOverrideRef.current) {
      setInternalLang(preferredMyLanguage);
    }
  }, [preferredMyLanguage]);

  const alertLang = selectedLanguage ?? internalLang;

  const handleLanguageSelect = (nextLang: DisasterAlertLanguageCode) => {
    manualLangOverrideRef.current = true;
    setTranslationUnreachable(false);
    if (onLanguageChange) {
      onLanguageChange(nextLang);
    } else {
      setInternalLang(nextLang);
    }
  };

  // Subscribe directly to Supabase Realtime `public.verified_alerts` (is_official_verified = true, created_at ASC)
  useEffect(() => {
    if (alertsOverride) return undefined;
    const unsub = subscribeSupabaseVerifiedAlerts((items) => {
      setSupabaseAlerts(items);
    });
    return () => unsub();
  }, [alertsOverride]);

  const hasExplicitScope = typeof showAllGlobal === 'boolean' || userLocation !== undefined;
  const isFounderGlobal = useMemo(
    () =>
      hasExplicitScope
        ? Boolean(showAllGlobal)
        : isAppFounderGlobalAlertOwner({
            phoneNumber: userAccount?.phoneNumber || supabaseUser?.phone || null,
            isVipFounder: isAdminUser,
          }),
    [hasExplicitScope, isAdminUser, showAllGlobal, supabaseUser?.phone, userAccount?.phoneNumber]
  );

  const resolvedLocation = useMemo(
    () => ({
      city:
        userLocation?.city ||
        consentedLocation?.city ||
        consentedLocation?.district ||
        '',
      region:
        userLocation?.region ||
        consentedLocation?.province ||
        consentedLocation?.district ||
        '',
      country:
        userLocation?.country ||
        consentedLocation?.country ||
        detectedNetworkCountry?.countryName ||
        userProfile?.country ||
        selectedCountry?.name ||
        '',
      countryCode:
        userLocation?.countryCode ||
        consentedLocation?.countryCode ||
        detectedNetworkCountry?.countryCode ||
        userProfile?.countryCode ||
        selectedCountry?.code ||
        '',
      latitude:
        typeof userLocation?.latitude === 'number'
          ? userLocation.latitude
          : consentedLocation?.latitude,
      longitude:
        typeof userLocation?.longitude === 'number'
          ? userLocation.longitude
          : consentedLocation?.longitude,
      language: alertLang,
    }),
    [
      alertLang,
      consentedLocation?.city,
      consentedLocation?.country,
      consentedLocation?.countryCode,
      consentedLocation?.district,
      consentedLocation?.latitude,
      consentedLocation?.longitude,
      consentedLocation?.province,
      detectedNetworkCountry?.countryCode,
      detectedNetworkCountry?.countryName,
      selectedCountry?.code,
      selectedCountry?.name,
      userLocation?.city,
      userLocation?.country,
      userLocation?.countryCode,
      userLocation?.latitude,
      userLocation?.longitude,
      userLocation?.region,
      userProfile?.country,
      userProfile?.countryCode,
    ]
  );

  // Strict official verification + Founder Global / Traveler GPS location routing (created_at ascending)
  const relevantAlerts = useMemo(() => {
    const canShowTestDrills = TEMP_TEST_CHAT_ENABLED && allowTestDrillAlerts;
    const baseList = alertsOverride
      ? alertsOverride.filter(
          (a) =>
            (canShowTestDrills && a.isTestDrill === true) ||
            (a.fromVerifiedAlertsTable === true && a.isVerified === true) ||
            isAuthenticOfficialBulletin({
              title: a.title,
              description: a.description,
              officialSource: a.source,
              sourceUrl: a.sourceUrl,
            }).authentic
        )
      : mergeGlobalEmergencyAlerts(supabaseAlerts, disasterAlerts, 'chat_chronological');

    const locationMatched = filterVerifiedBulletinsForUserLocation(
      baseList,
      {
        country: resolvedLocation.country,
        countryCode: resolvedLocation.countryCode,
        city: resolvedLocation.city,
        region: resolvedLocation.region,
        latitude: resolvedLocation.latitude,
        longitude: resolvedLocation.longitude,
      },
      { isFounderGlobal, sortOrder: 'asc' }
    );

    const filteredByHazard =
      !hazardFilter || hazardFilter === 'all'
        ? locationMatched
        : locationMatched.filter((item) => {
            const blob = `${item.hazardType || ''} ${item.category || ''} ${item.title} ${item.description} ${item.source}`.toLowerCase();
            if (hazardFilter === 'virus_outbreak') {
              return (
                item.hazardType === 'virus_outbreak' ||
                /\b(virus|corona|covid|pandemic|epidemic|outbreak|dengue|influenza|flu|mpox|ebola|sars|mers)\b/i.test(
                  blob
                )
              );
            }
            if (hazardFilter === 'medical_emergency') {
              return (
                item.hazardType === 'medical_emergency' ||
                item.hazardType === 'health_alert' ||
                /\b(hospital|medical|health|who\b|cdc\b|ecdc\b|clinical|quarantine|vaccine)\b/i.test(blob)
              );
            }
            if (hazardFilter === 'nasa_alert') {
              return (
                item.hazardType === 'nasa_alert' ||
                /\b(nasa|swpc|donki|solar|geomagnetic|space\s*weather|cme\b|eonet)\b/i.test(blob)
              );
            }
            return item.hazardType === hazardFilter || item.category === hazardFilter;
          });

    return filteredByHazard.length > maxVisible
      ? filteredByHazard.slice(-maxVisible)
      : filteredByHazard;
  }, [
    alertsOverride,
    allowTestDrillAlerts,
    disasterAlerts,
    hazardFilter,
    isFounderGlobal,
    maxVisible,
    resolvedLocation.city,
    resolvedLocation.country,
    resolvedLocation.countryCode,
    resolvedLocation.latitude,
    resolvedLocation.longitude,
    resolvedLocation.region,
    supabaseAlerts,
  ]);

  // Translate visible official bulletins when user switches language
  useEffect(() => {
    if (relevantAlerts.length === 0) return;
    let cancelled = false;

    const langKey = alertLang;
    const langMeta = getDisasterAlertLanguageMeta(langKey);
    const langName = langMeta.name || 'English';

    const pending = relevantAlerts.filter((alert) => {
      if (langKey === 'en') {
        const hasNonAscii = /[^\x20-\x7E]/.test(`${alert.title} ${alert.description}`);
        if (!hasNonAscii) return false;
      }
      if (
        (langKey === 'en' || langKey === 'ta' || langKey === 'si') &&
        alert.translations?.[langKey]?.title &&
        alert.translations?.[langKey]?.description
      ) {
        return false;
      }
      const cacheKey = `${alert.id}::${langKey}`;
      return !translationCache[cacheKey];
    });

    if (pending.length === 0) {
      setTranslationUnreachable(false);
      return;
    }

    const runTranslations = async () => {
      let anyFailed = false;
      for (const alert of pending.slice(0, 12)) {
        if (cancelled) return;
        const cacheKey = `${alert.id}::${langKey}`;
        setTranslatingKeys((prev) => ({ ...prev, [cacheKey]: true }));
        try {
          const [tTitle, tDesc] = await Promise.all([
            translateText({
              text: alert.title,
              targetLanguage: langKey,
              targetLanguageName: langName,
            }).catch(() => {
              anyFailed = true;
              return null;
            }),
            alert.description
              ? translateText({
                  text: alert.description,
                  targetLanguage: langKey,
                  targetLanguageName: langName,
                }).catch(() => {
                  anyFailed = true;
                  return null;
                })
              : Promise.resolve(null),
          ]);
          if (cancelled) return;
          if (tTitle?.translatedText?.trim() || tDesc?.translatedText?.trim()) {
            setTranslationCache((prev) => ({
              ...prev,
              [cacheKey]: {
                title: tTitle?.translatedText?.trim() || alert.title,
                description: tDesc?.translatedText?.trim() || alert.description,
              },
            }));
          }
        } finally {
          if (!cancelled) {
            setTranslatingKeys((prev) => {
              const next = { ...prev };
              delete next[cacheKey];
              return next;
            });
          }
        }
      }
      if (!cancelled) {
        setTranslationUnreachable(anyFailed);
      }
    };

    void runTranslations();

    return () => {
      cancelled = true;
    };
  }, [alertLang, relevantAlerts, translationCache]);

  // Strict Zero-Dummy Rule: keep inline timelines empty unless caller explicitly requests Alert Office empty/loading/error cards
  if (relevantAlerts.length === 0) {
    if (!showEmptyState) {
      return null;
    }

    const areaDisplay =
      emptyCountryLabel ||
      (isFounderGlobal ? 'All Countries Worldwide' : resolvedLocation.country || 'your region');

    if (isLoading) {
      return (
        <div
          role="status"
          className="w-full rounded-2xl bg-[#e3f3ff]/80 dark:bg-white/[0.04] border border-[#7dd3fc]/75 dark:border-[#00c6ff]/25 p-5 space-y-3 backdrop-blur-xl"
        >
          <div className="flex items-center gap-3 text-sm font-bold text-[#0369a1] dark:text-[#38bdf8]">
            <Loader2 className="w-5 h-5 animate-spin shrink-0" />
            <span>Checking official disaster &amp; meteorological agencies for {areaDisplay}...</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Verifying live feeds from national meteorological bureaus, GDACS, USGS, NOAA, NASA, UN ReliefWeb, and WHO.
          </p>
        </div>
      );
    }

    if (errorMessage) {
      return (
        <div
          role="alert"
          className="w-full rounded-2xl bg-rose-50/90 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-5 space-y-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-rose-800 dark:text-rose-200">
                Unable to load live official alerts for {areaDisplay}
              </p>
              <p className="text-xs text-rose-700 dark:text-rose-300">{errorMessage}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Official Feeds</span>
              </button>
            )}
            {onOpenSos && (
              <button
                type="button"
                onClick={onOpenSos}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Open Personal SOS</span>
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="w-full rounded-2xl bg-[#e3f3ff]/80 dark:bg-white/[0.04] border border-[#7dd3fc]/75 dark:border-[#00c6ff]/25 p-5 space-y-3 backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#0284c7] dark:text-[#38bdf8] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              No registered official alerts or officers for {areaDisplay}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {hazardFilter && hazardFilter !== 'all'
                ? `No verified "${hazardFilter.replace(/_/g, ' ')}" bulletins match right now. Switch to "All Alerts" or choose another country above to view wider official bulletins.`
                : 'Verified government, WMO weather, seismic, UN ReliefWeb, and health agencies were checked with zero registered official officers or active severe warnings right now. Personal SOS and Medical triggers route strictly to your 3 saved personal emergency contacts (never 119 or hardcoded founder/VIP numbers).'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Re-check Live Feeds</span>
            </button>
          )}
          {onShareLiveLocation && (
            <button
              type="button"
              onClick={onShareLiveLocation}
              className="px-3.5 py-2 rounded-xl bg-white/90 dark:bg-slate-800 border border-[#7dd3fc] dark:border-slate-700 text-[#0369a1] dark:text-sky-200 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>Live Safety Map</span>
            </button>
          )}
          {onOpenSos && (
            <button
              type="button"
              onClick={onOpenSos}
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Personal SOS</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const primaryLangKey: 'ta' | 'en' | 'si' =
    alertLang === 'ta' || alertLang === 'si' ? alertLang : 'en';

  return (
    <div
      className="flex flex-col items-start gap-2.5 w-full"
      aria-label={`${PK_GLOBAL_ALERT_OFFICIAL_NAME} verified official alerts`}
      data-verified-official="true"
    >
      {translationUnreachable && alertLang !== 'en' && (
        <div
          role="status"
          className="w-full max-w-[92%] sm:max-w-[78%] rounded-xl px-3 py-1.5 bg-amber-50/90 dark:bg-amber-950/50 border border-amber-300/70 dark:border-amber-700/60 text-[11px] text-amber-900 dark:text-amber-200 leading-snug"
        >
          Live translation endpoint is currently unreachable for {getDisasterAlertLanguageMeta(alertLang).name}; showing original official text.
        </div>
      )}
      {relevantAlerts.map((alert, idx) => {
        const dayKey = getMessengerAlertDayKey(alert.createdAt, alert.issuedAt);
        const prevDayKey =
          idx > 0
            ? getMessengerAlertDayKey(relevantAlerts[idx - 1].createdAt, relevantAlerts[idx - 1].issuedAt)
            : null;
        const showDateSeparator = idx === 0 || dayKey !== prevDayKey;
        const exactDateTimeLabel = formatMessengerAlertDateTimeLabel(alert.createdAt, alert.issuedAt);
        const categoryMeta = getEmergencyAlertCategoryLabel(alert, alertLang);
        const warningMeta = getOfficialWarningLevelMeta(alert.severity);
        const cacheKey = `${alert.id}::${alertLang}`;
        const preTranslated =
          alertLang === 'en' || alertLang === 'ta' || alertLang === 'si'
            ? alert.translations?.[alertLang]
            : undefined;
        const cached = translationCache[cacheKey];
        const displayTitle = preTranslated?.title || cached?.title || alert.title;
        const displayDescription =
          preTranslated?.description || cached?.description || alert.description;
        const isTranslating = Boolean(translatingKeys[cacheKey]);

        const affectedPlace =
          [alert.region, alert.country]
            .filter((part, idx, arr) => {
              const clean = (part || '').trim();
              if (!clean) return false;
              return idx === 0 || !arr[0].toLowerCase().includes(clean.toLowerCase());
            })
            .join(', ') || resolvedLocation.country || 'Affected Area';

        const verifiedGovUrl = isSafeOfficialGovHref(alert.sourceUrl) ? alert.sourceUrl : undefined;
        const helplines =
          alert.customHelplines && alert.customHelplines.length > 0
            ? alert.customHelplines
            : getOfficialEmergencyHelplinesForAlert(
                alert,
                resolvedLocation.country,
                resolvedLocation.countryCode
              );
        const isExtreme = warningMeta.level === 'extreme';
        const isWarning = warningMeta.level === 'warning';

        const severityTagClass = isExtreme
          ? 'text-rose-700 dark:text-rose-300'
          : isWarning
            ? 'text-amber-700 dark:text-amber-300'
            : 'text-[#0369a1] dark:text-[#38bdf8]';

        const shortDesc =
          displayDescription && displayDescription !== displayTitle
            ? displayDescription.length > 260
              ? `${displayDescription.slice(0, 257).trimEnd()}...`
              : displayDescription
            : '';

        return (
          <React.Fragment key={alert.id}>
            {showDateSeparator && (
              <div className="w-full flex justify-center my-0.5">
                <span className="px-3 py-0.5 rounded-full bg-[#e0f2fe]/95 dark:bg-[#182229]/95 border border-[#7dd3fc]/80 dark:border-slate-700 text-[11px] font-semibold text-[#000000] dark:text-[#d1d7db] shadow-2xs">
                  {formatMessengerAlertDateSeparator(alert.createdAt, alert.issuedAt)}
                </span>
              </div>
            )}
            <article
              data-verified-official="verifiedOfficial"
              className="w-fit max-w-[92%] sm:max-w-[78%] rounded-[14px] rounded-tl-[4px] px-3 py-2 pk-received-bubble-glass text-[#000000] dark:text-[#e9edef] space-y-1.5"
            >
            {/* Compact Sender Line + Inline Language Globe */}
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold text-[#0369a1] dark:text-[#38bdf8] flex items-center gap-1.5 min-w-0 truncate">
                <PkGlobalAlertOfficialAvatar size="xs" />
                <span className="truncate">{PK_GLOBAL_ALERT_OFFICIAL_NAME}</span>
                <span className={`font-extrabold ${severityTagClass}`}>
                  · {categoryMeta.emoji}
                </span>
                {TEMP_TEST_CHAT_ENABLED && alert.isTestDrill && (
                  <span className="text-[10px] font-extrabold uppercase tracking-wide text-amber-700 dark:text-amber-300 shrink-0">
                    [TEST DRILL]
                  </span>
                )}
              </p>

              <AlertLanguageDropdown
                selectedCode={alertLang}
                onSelect={handleLanguageSelect}
                variant="bubble"
                ariaLabel="Translate official alert"
              />
            </div>

            {/* Concise Official Alert Text */}
            <p className="text-[13px] font-bold leading-snug text-[#000000] dark:text-white break-words">
              {displayTitle}
            </p>
            {shortDesc && (
              <p className="text-[12.5px] leading-snug text-[#000000] dark:text-[#e9edef] break-words">
                {shortDesc}
              </p>
            )}
            {isTranslating && (
              <p className="text-[10.5px] italic text-[#0369a1] dark:text-[#38bdf8]">
                {alertLang === 'ta' || alertLang === 'si'
                  ? TRANSLATING_LABEL[primaryLangKey]
                  : `Translating to ${getDisasterAlertLanguageMeta(alertLang).name}...`}
              </p>
            )}

            {/* Compact Area + Official Source */}
            <p className="text-[11px] text-[#000000]/80 dark:text-[#aebac1] leading-snug">
              📍 {affectedPlace}
              {typeof alert.distanceKm === 'number' ? ` (${Math.round(alert.distanceKm)} km)` : ''} · 🏛️{' '}
              {verifiedGovUrl ? (
                <a
                  href={verifiedGovUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[#0369a1] dark:text-[#38bdf8] hover:underline inline-flex items-center gap-0.5"
                >
                  <span>{alert.source}</span>
                  <ExternalLink className="w-2.5 h-2.5 inline" />
                </a>
              ) : (
                <span className="font-semibold">{alert.source}</span>
              )}
            </p>

            {/* Clickable Official Government Emergency Helplines */}
            {helplines.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] pt-0.5">
                <span className="font-semibold text-[#000000] dark:text-slate-200 inline-flex items-center gap-1">
                  <PhoneCall className="w-3 h-3 text-[#0284c7] dark:text-[#38bdf8] shrink-0" />
                  <span>Official Helpline:</span>
                </span>
                {helplines.map((h) => (
                  <a
                    key={`${alert.id}_${h.number}`}
                    href={`tel:${h.number.replace(/[^0-9+]/g, '')}`}
                    className="font-bold text-[#0369a1] dark:text-[#38bdf8] underline decoration-[#0284c7]/50 hover:text-[#0284c7] tabular-nums"
                  >
                    {h.label} ({h.number})
                  </a>
                ))}
              </div>
            )}

            {/* Mandatory Official Closing Sign-off + Exact Alert Date & Time */}
            <div className="pt-1 border-t border-sky-200/70 dark:border-white/10 space-y-1">
              <p className="text-[11.5px] leading-snug text-[#000000] dark:text-[#d1d7db] font-medium">
                {PK_GLOBAL_ALERT_SIGN_OFF}
              </p>
              <div className="flex justify-end">
                <time
                  dateTime={String(alert.createdAt || alert.issuedAt || '')}
                  className="text-[10.5px] font-semibold text-[#000000] dark:text-[#d1d7db] tabular-nums whitespace-nowrap"
                >
                  {exactDateTimeLabel}
                </time>
              </div>
            </div>
            </article>
          </React.Fragment>
        );
      })}
    </div>
  );
}

export default MessengerDisasterAlerts;
