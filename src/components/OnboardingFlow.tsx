import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  Globe,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { BRAND_LOGO_URL, COUNTRIES, LANGUAGES } from '../data/constants';
import { usePkChat } from '../context/PkChatContext';
import {
  MultiLayerCountryResult,
  detectMultiLayerCountryContext,
  detectOperatingCountryContext,
  validatePhoneMatchesOperatingCountry,
} from '../lib/phoneAuth';
import { detectExplicitSexualContent } from '../lib/securityShield';
import { PK_APP_EXPERIENCE } from '../lib/pkExperienceController';
import {
  isPlaceholderOrHandleDisplayName,
  loadLocalProfileSnapshot,
} from '../lib/pkLocalProfile';
import { getPublicPrivacyPolicyUrl } from '../lib/appVersion';
import AuthStepOne from './AuthStepOne';
import { GlobalSecurityOverlay } from './GlobalSecurityOverlay';
import { UserAvatar } from './UserAvatar';

export function OnboardingFlow() {
  const {
    activeScreen,
    setActiveScreen,
    selectedCountry,
    setSelectedCountry,
    pendingPhone,
    setPendingPhone,
    supabaseUser,
    userAccount,
    userProfile,
    linkPhoneForDiscovery,
    completeOnboardingProfile,
    globalSecurityState,
  } = usePkChat();

  const isLockedDown = globalSecurityState.status === 'LOCKDOWN';

  // Multi-layer country detection & phone registration (used if phone_register screen is opened directly)
  const fallbackOperatingCountry = React.useMemo(() => detectOperatingCountryContext(), []);
  const [multiCountry, setMultiCountry] = useState<MultiLayerCountryResult | null>(null);
  const [phoneLocal, setPhoneLocal] = useState('');

  // Profile & Language fields
  const [fullName, setFullName] = useState(() => {
    const localSnap = loadLocalProfileSnapshot();
    const candidate =
      userProfile?.fullName?.trim() || (localSnap.hasCustomName ? localSnap.fullName.trim() : '');
    if (
      candidate &&
      !isPlaceholderOrHandleDisplayName(candidate, supabaseUser?.email, {
        allowConfirmedCustom: Boolean(localSnap.hasCustomName),
      })
    ) {
      return candidate;
    }
    return '';
  });
  const [avatarUrl] = useState(userProfile?.avatarUrl || '');
  const [chosenLangCode, setChosenLangCode] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('pk_chat_language');
      if (saved === 'Tanglish' || saved === 'Tanglish (தக் இங்கிலீஷ்)') return 'tanglish';
      if (saved === 'தமிழ்' || saved === 'Tamil') return 'ta';
      if (saved && saved !== 'English') {
        const match = LANGUAGES.find((l) => l.name === saved || l.code === saved);
        if (match && match.supported) return match.code;
      }
    } catch {
      // Safe fallback
    }
    const candidate = PK_APP_EXPERIENCE.defaultLanguage || 'en';
    return LANGUAGES.some((l) => l.code === candidate && l.supported) ? candidate : 'en';
  });
  const [langSearch, setLangSearch] = useState('');
  const [birthDate, setBirthDate] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem('pk_user_dob') || '';
      return /^\d{4}-\d{2}-\d{2}$/.test(saved) ? saved : '';
    } catch {
      return '';
    }
  });

  const [authBusy, setAuthBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const seededUidRef = useRef<string | null>(null);

  useEffect(() => {
    const uid = supabaseUser?.id || null;
    if (!uid) {
      seededUidRef.current = null;
      return;
    }
    if (seededUidRef.current === uid) return;
    seededUidRef.current = uid;
    const localSnap = loadLocalProfileSnapshot();
    const savedCustom =
      localSnap.uid === uid &&
      localSnap.hasCustomName &&
      !isPlaceholderOrHandleDisplayName(localSnap.fullName, supabaseUser?.email || '', {
        allowConfirmedCustom: true,
      })
        ? localSnap.fullName.trim()
        : '';
    if (savedCustom) {
      setFullName((prev) => prev || savedCustom);
    }
  }, [supabaseUser]);

  const runMultiLayerCountryDetection = useCallback(
    async (requestGps = true) => {
      try {
        const result = await detectMultiLayerCountryContext({ requestGps });
        setMultiCountry(result);
        const match = COUNTRIES.find((c) => c.code === result.countryCode);
        if (match) {
          setSelectedCountry(match);
        }
      } catch {
        // Non-fatal fallback
      }
    },
    [setSelectedCountry]
  );

  useEffect(() => {
    if (activeScreen === 'phone_register') {
      void runMultiLayerCountryDetection(true);
    }
  }, [activeScreen, runMultiLayerCountryDetection]);

  const resolveLanguagePayload = (choice: string): { code: string; name: string } => {
    const found = LANGUAGES.find((l) => l.code === choice && l.supported);
    if (found) return { code: found.code, name: found.name };
    return { code: 'en', name: 'English' };
  };

  const computeAgeFromDob = (dobStr: string): number | null => {
    if (!dobStr) return null;
    const parsed = new Date(dobStr);
    if (Number.isNaN(parsed.getTime())) return null;
    const now = new Date();
    let age = now.getFullYear() - parsed.getFullYear();
    const monthDiff = now.getMonth() - parsed.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < parsed.getDate())) {
      age -= 1;
    }
    return age;
  };

  const filteredLanguages = LANGUAGES.filter(
    (l) =>
      l.name.toLowerCase().includes(langSearch.toLowerCase()) ||
      l.nativeName.toLowerCase().includes(langSearch.toLowerCase()) ||
      l.code.toLowerCase().includes(langSearch.toLowerCase())
  );

  const handleAuthSuccess = (info?: {
    email: string;
    mode: 'signin' | 'signup';
    userId?: string;
    onboardingCompleted?: boolean;
  }) => {
    try {
      window.sessionStorage.removeItem('pk_onboarding_3step_active');
      window.sessionStorage.removeItem('pk_old_user_iris_active');
      window.localStorage.setItem('pk_welcome_agreed', '1');
      if (info?.userId) {
        window.localStorage.setItem(`pk_seq_onboarding_done_${info.userId}`, '1');
      }
    } catch {
      // Non-fatal storage restriction
    }
    setActiveScreen('chat_list');
  };

  // ============================================================================
  // SCREEN A: Classic Blue Frosted-Glass Login Screen
  // Email + Password, Continue / Sign In / Sign Up, Forgot Email, Forgot Password
  // ============================================================================
  if (activeScreen === 'splash' || activeScreen === 'welcome') {
    return (
      <div
        data-pk-welcome-screen="true"
        className="min-h-[100dvh] flex flex-col items-center justify-between bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff] px-5 py-8 sm:py-10"
      >
        <GlobalSecurityOverlay />

        <div className="h-4" aria-hidden="true" />

        <div className="my-auto w-full max-w-sm rounded-3xl p-8 sm:p-10 bg-white/78 backdrop-blur-2xl border border-white/95 shadow-[0_24px_56px_rgba(11,87,208,0.16)] flex flex-col items-center text-center">
          <div className="relative mb-6">
            <div
              className="absolute -inset-2.5 rounded-full bg-gradient-to-tr from-[#0B57D0]/30 via-[#38bdf8]/35 to-[#1d4ed8]/25 blur-xl"
              aria-hidden="true"
            />
            <div className="relative w-24 h-24 sm:w-28 sm:h-28 aspect-square rounded-[22px] overflow-hidden bg-black shadow-[0_10px_28px_rgba(11,87,208,0.32)]">
              <img
                src={BRAND_LOGO_URL}
                alt="PK Chat logo"
                className="w-full h-full object-contain"
                referrerPolicy="no-referrer"
              />
            </div>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
            Welcome to PK Chat
          </h1>

          {isLockedDown && (
            <div className="mt-4 w-full p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              Emergency Security Lockdown is active. Sign-ins are temporarily paused.
            </div>
          )}

          <div className="mt-7 w-full">
            <AuthStepOne
              defaultMode="signin"
              disabled={isLockedDown}
              onSuccess={handleAuthSuccess}
            />
          </div>
        </div>

        <div className="flex flex-col items-center gap-1.5 text-center">
          <a
            href={getPublicPrivacyPolicyUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-semibold text-[#0B57D0] hover:underline"
          >
            Privacy Policy · Data Safety
          </a>
          <p className="text-[11px] font-medium text-slate-500 text-center" translate="no">
            — PRASANTH KERANSIYA
          </p>
        </div>
      </div>
    );
  }

  // ============================================================================
  // SCREEN B: Direct Phone Register Screen (Country-Locked E.164 Validation)
  // ============================================================================
  if (activeScreen === 'phone_register') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff] flex items-center justify-center p-4">
        <GlobalSecurityOverlay />
        <div className="max-w-md w-full rounded-3xl bg-white/82 backdrop-blur-2xl border border-white/90 shadow-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setActiveScreen('welcome')}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#eef6ff] text-[#0B57D0]"
              aria-label="Back to Welcome"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <span className="text-xs font-bold text-[#0B57D0]">Country-Verified Phone Setup</span>
          </div>

          <h2 className="text-xl font-bold text-slate-900">Verify Your Calling Number</h2>
          <p className="text-xs text-slate-600">
            Detected country:{' '}
            <strong>{multiCountry?.countryName || fallbackOperatingCountry.countryName}</strong> (
            {multiCountry?.dialCode || fallbackOperatingCountry.dialCode}). PK Chat blocks
            mismatched foreign codes.
          </p>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setLocalError(null);
              const check = validatePhoneMatchesOperatingCountry({
                rawPhone: phoneLocal,
                selectedCountryCode: selectedCountry.code,
                selectedDialCode: selectedCountry.dialCode,
                operatingContext: fallbackOperatingCountry,
                multiLayerContext: multiCountry,
              });
              if (!check.valid) {
                setLocalError(check.reason || 'Invalid or mismatched phone number.');
                return;
              }
              setAuthBusy(true);
              try {
                setPendingPhone(check.e164);
                if (supabaseUser) {
                  await linkPhoneForDiscovery(check.e164, true, selectedCountry.dialCode);
                }
                setActiveScreen('profile_create');
              } catch (err) {
                setLocalError(err instanceof Error ? err.message : 'Unable to save phone number.');
              } finally {
                setAuthBusy(false);
              }
            }}
            className="space-y-4"
          >
            <select
              value={selectedCountry.code}
              disabled={Boolean(multiCountry?.countryCode)}
              aria-readonly={Boolean(multiCountry?.countryCode)}
              onChange={(e) => {
                if (multiCountry?.countryCode) return;
                const found = COUNTRIES.find((c) => c.code === e.target.value);
                if (found) setSelectedCountry(found);
              }}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm font-semibold text-slate-900 disabled:opacity-80 disabled:cursor-not-allowed"
            >
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.name} ({c.dialCode})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-3">
              <span className="min-w-[60px] pb-2 border-b-2 border-[#0B57D0] text-base font-mono font-bold text-[#0B57D0] text-center">
                {selectedCountry.dialCode}
              </span>
              <input
                id="pk-phone-register-input"
                name="tel-national"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                required
                value={phoneLocal}
                onChange={(e) => setPhoneLocal(e.target.value)}
                placeholder="Mobile number"
                className="flex-1 pb-2 bg-transparent border-b-2 border-[#0B57D0] text-base font-mono text-slate-900 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy || !phoneLocal.trim() || Boolean(multiCountry?.vpnOrMismatchDetected)}
              className="w-full min-h-[46px] py-2.5 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-sm font-bold"
            >
              {authBusy ? 'Verifying...' : 'Continue'}
            </button>

            {localError && (
              <p className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-800">
                {localError}
              </p>
            )}
          </form>
        </div>
      </div>
    );
  }

  // ============================================================================
  // SCREEN C: Profile Creation Screen
  // ============================================================================
  if (activeScreen === 'profile_create') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff] py-8 px-4">
        <div className="max-w-lg mx-auto bg-white/82 backdrop-blur-2xl border border-white/90 rounded-3xl p-6 sm:p-8 shadow-xl space-y-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#0B57D0] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              Verified Account
            </span>
            <span className="text-xs font-medium text-slate-500">Profile Setup</span>
          </div>

          <h2 className="text-2xl font-bold text-slate-900">Set up your PK Chat profile</h2>

          <div className="flex items-center gap-3">
            <UserAvatar src={avatarUrl} name={fullName} size="lg" />
            <div className="flex-1">
              <label className="block text-xs font-bold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Enter your full name"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
              />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#f4faff] border border-[#bfdbfe] space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Eye className="w-4 h-4 text-[#0B57D0]" />
                <span>Date of Birth &amp; Minor Safety Mode</span>
              </p>
              {(() => {
                const age = computeAgeFromDob(birthDate);
                if (age === null) return null;
                return (
                  <span className="text-[11px] font-bold text-[#0B57D0]">
                    Age {age} · {age < 18 ? 'Minor Shield' : '18+ Verified'}
                  </span>
                );
              })()}
            </div>
            <input
              type="date"
              value={birthDate}
              max={new Date().toISOString().split('T')[0]}
              onChange={(e) => {
                const nextDob = e.target.value;
                setBirthDate(nextDob);
                const age = computeAgeFromDob(nextDob);
                const isMinor = age !== null && age < 18;
                try {
                  window.localStorage.setItem('pk_user_dob', nextDob);
                  window.localStorage.setItem('pk_minor_safety_mode', isMinor ? 'true' : 'false');
                } catch {
                  // ignore
                }
              }}
              className="w-full px-3.5 py-2 rounded-xl bg-white border border-[#93c5fd] text-xs font-mono text-slate-900"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              if (!fullName.trim()) {
                setLocalError('Please enter your full name.');
                return;
              }
              const safety = detectExplicitSexualContent(fullName);
              if (!safety.safe) {
                setLocalError(
                  safety.blockedReason || 'Profile name blocked by PK Chat Safety Shield.'
                );
                return;
              }
              setLocalError(null);
              setActiveScreen('language_select');
            }}
            className="w-full py-3 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] text-white text-sm font-bold flex items-center justify-center gap-2"
          >
            <span>Next: Choose Language</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          {localError && <p className="text-xs text-rose-600">{localError}</p>}
        </div>
      </div>
    );
  }

  // ============================================================================
  // SCREEN D: Preferred Language Selection Screen
  // ============================================================================
  return (
    <div className="min-h-screen bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff] py-8 px-4">
      <div className="max-w-2xl mx-auto bg-white/84 backdrop-blur-2xl border border-white/90 rounded-3xl p-6 sm:p-8 shadow-xl">
        <div className="flex items-center justify-between mb-6">
          <button
            type="button"
            onClick={() => setActiveScreen('profile_create')}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#eef6ff] text-[#0B57D0]"
            aria-label="Back to Profile Creation"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-xs font-bold text-[#0B57D0] flex items-center gap-1.5">
            <Globe className="w-4 h-4" />
            <span>Preferred Language</span>
          </span>
        </div>

        <h2 className="text-2xl font-bold text-slate-900">Choose your preferred language</h2>
        <p className="mt-1 text-sm text-slate-600">
          Pick the exact language you want to read and hear all incoming messages and live
          translated calls in.
        </p>

        <div className="mt-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={langSearch}
            onChange={(e) => setLangSearch(e.target.value)}
            placeholder="Search language (e.g. Tamil, English, Sinhala, Hindi)"
            className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
          />
        </div>

        <div className="mt-4 grid sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto pr-1">
          {filteredLanguages.map((lang) => {
            const isSelected = chosenLangCode === lang.code;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => {
                  setChosenLangCode(lang.code);
                  setLocalError(
                    lang.supported
                      ? null
                      : `"${lang.name}" is not currently supported for automatic translation.`
                  );
                }}
                className={`p-3.5 rounded-2xl border text-left transition-colors flex items-center justify-between ${
                  isSelected
                    ? lang.supported
                      ? 'border-[#0B57D0] bg-[#dbeafe]'
                      : 'border-amber-500 bg-amber-50'
                    : 'border-[#bfdbfe] bg-[#f4faff] hover:bg-[#e0efff]'
                }`}
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900">{lang.name}</p>
                  <p className="text-xs text-slate-500">
                    {lang.nativeName} · {lang.supported ? 'Supported' : 'Unsupported'}
                  </p>
                </div>
                {isSelected &&
                  (lang.supported ? (
                    <Check className="w-4 h-4 text-[#0B57D0] shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  ))}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={authBusy}
          onClick={async () => {
            const resolvedLang = resolveLanguagePayload(chosenLangCode);
            setAuthBusy(true);
            setLocalError(null);
            try {
              await completeOnboardingProfile({
                fullName: fullName.trim(),
                avatarUrl,
                country: selectedCountry,
                preferredLanguageCode: resolvedLang.code,
                preferredLanguageName: resolvedLang.name,
                trusted: true,
                phoneNumber: pendingPhone || userAccount?.phoneNumber || undefined,
                phoneCountryCode: selectedCountry.dialCode,
                detectedCountry: multiCountry?.countryName || selectedCountry.name,
                dateOfBirth: /^\d{4}-\d{2}-\d{2}$/.test(birthDate) ? birthDate : undefined,
                irisVerified: Boolean(avatarUrl),
                allowPhoneDiscovery: true,
                userMode: 'general',
                allowLocalFallback: true,
              });
            } catch (err) {
              setLocalError(err instanceof Error ? err.message : 'Unable to save profile.');
            } finally {
              setAuthBusy(false);
            }
          }}
          className="mt-6 w-full py-3 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-sm font-bold flex items-center justify-center gap-2"
        >
          <span>{authBusy ? 'Opening PK Chat...' : 'Finish & Enter PK Chat'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        {localError && <p className="mt-3 text-xs text-rose-600">{localError}</p>}
      </div>
    </div>
  );
}
