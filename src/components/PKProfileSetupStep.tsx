import React, { useMemo, useState } from 'react';
import { ArrowRight, Eye, ShieldCheck } from 'lucide-react';
import { COUNTRIES } from '../data/constants';
import { detectExplicitSexualContent } from '../lib/securityShield';
import { UserAvatar } from './UserAvatar';

export type OnboardingStage =
  | 'welcome_email'
  | 'verify_otp'
  | 'profile_setup'
  | 'home';

export interface PKUserProfile {
  uid: string;
  /** Optional private auth reference only; never render or copy to public.profiles. */
  email?: string;
  displayName: string;
  countryCode: string;     // User-selected dial code (e.g. "+971", "+44", "+94")
  phoneLocal: string;      // Local digits (contact display format)
  phoneNormalized: string; // Full routing digits (e.g. "971501234567")
  dateOfBirth: string;     // YYYY-MM-DD
  avatarUrl?: string;
  profileCompleted: boolean;
}

export function normalizeByCountry(countryCode: string, rawPhone: string): {
  ccDigits: string;
  localNumber: string;
  phoneNormalized: string;
} {
  const ccDigits = countryCode.replace(/\D/g, '');
  const digits = rawPhone.replace(/\D/g, '');

  const localNumber =
    ccDigits && digits.startsWith(ccDigits) && digits.length > ccDigits.length + 5
      ? digits.slice(ccDigits.length)
      : digits.replace(/^0+/, '');

  return {
    ccDigits,
    localNumber,
    phoneNormalized: `${ccDigits}${localNumber}`,
  };
}

export function getNextOnboardingStage(params: {
  emailSubmitted: boolean;
  otpVerified: boolean;
  profile?: Partial<PKUserProfile> | null;
}): OnboardingStage {
  if (!params.emailSubmitted) return 'welcome_email';
  if (!params.otpVerified) return 'verify_otp';

  const isComplete = Boolean(
    params.profile?.profileCompleted &&
      params.profile.displayName?.trim() &&
      params.profile.phoneNormalized?.trim() &&
      params.profile.dateOfBirth?.trim()
  );

  return isComplete ? 'home' : 'profile_setup';
}

export function computeAgeFromDob(dobStr: string): number | null {
  if (!dobStr || !/^\d{4}-\d{2}-\d{2}$/.test(dobStr)) return null;
  const parsed = new Date(`${dobStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - parsed.getFullYear();
  const monthDiff = now.getMonth() - parsed.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < parsed.getDate())) {
    age -= 1;
  }
  return age;
}

interface CountryDialOption {
  dialCode: string;
  label: string;
}

const PRIORITY_DIAL_OPTIONS: CountryDialOption[] = [
  { dialCode: '+94', label: 'LK +94' },
  { dialCode: '+91', label: 'IN +91' },
  { dialCode: '+971', label: 'UAE +971' },
  { dialCode: '+44', label: 'UK +44' },
  { dialCode: '+1', label: 'US/CA +1' },
  { dialCode: '+65', label: 'SG +65' },
];

export interface PKProfileSetupStepProps {
  uid: string;
  initialDisplayName?: string;
  initialCountryCode?: string;
  initialPhoneLocal?: string;
  initialDateOfBirth?: string;
  avatarUrl?: string;
  onComplete: (profile: PKUserProfile) => Promise<void> | void;
}

export const PKProfileSetupStep: React.FC<PKProfileSetupStepProps> = ({
  uid,
  initialDisplayName = '',
  initialCountryCode = '+94',
  initialPhoneLocal = '',
  initialDateOfBirth = '',
  avatarUrl = '',
  onComplete,
}) => {
  const countryOptions = useMemo<CountryDialOption[]>(() => {
    const seen = new Set<string>();
    const list: CountryDialOption[] = [];

    for (const opt of PRIORITY_DIAL_OPTIONS) {
      const matching = COUNTRIES.find((c) => c.dialCode === opt.dialCode);
      const label = matching ? `${matching.flag} ${matching.code} (${opt.dialCode})` : opt.label;
      if (!seen.has(opt.dialCode)) {
        seen.add(opt.dialCode);
        list.push({ dialCode: opt.dialCode, label });
      }
    }

    for (const c of COUNTRIES) {
      if (c.dialCode && !seen.has(c.dialCode)) {
        seen.add(c.dialCode);
        list.push({
          dialCode: c.dialCode,
          label: `${c.flag} ${c.name} (${c.dialCode})`,
        });
      }
    }

    return list;
  }, []);

  const resolvedInitialCountry = useMemo(() => {
    if (initialCountryCode && countryOptions.some((o) => o.dialCode === initialCountryCode)) {
      return initialCountryCode;
    }
    return '+94';
  }, [countryOptions, initialCountryCode]);

  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [countryCode, setCountryCode] = useState(resolvedInitialCountry);
  const [phoneInput, setPhoneInput] = useState(initialPhoneLocal);
  const [dateOfBirth, setDateOfBirth] = useState(
    /^\d{4}-\d{2}-\d{2}$/.test(initialDateOfBirth) ? initialDateOfBirth : ''
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const todayIso = useMemo(() => new Date().toISOString().split('T')[0], []);
  const calculatedAge = computeAgeFromDob(dateOfBirth);

  const persistDobLocally = (nextDob: string) => {
    const age = computeAgeFromDob(nextDob);
    const isMinor = age !== null && age < 18;
    try {
      window.localStorage.setItem('pk_user_dob', nextDob);
      window.localStorage.setItem('pk_minor_safety_mode', isMinor ? 'true' : 'false');
    } catch {
      // Non-fatal storage restriction
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanName = displayName.trim();
    if (!cleanName) {
      setError('பெயரை உள்ளிடவும்.');
      return;
    }

    const safety = detectExplicitSexualContent(cleanName);
    if (!safety.safe) {
      setError(safety.blockedReason || 'Profile name blocked by PK Chat Safety Shield.');
      return;
    }

    const { ccDigits, localNumber, phoneNormalized } = normalizeByCountry(countryCode, phoneInput);
    if (!ccDigits || localNumber.length < 6) {
      setError('நாட்டுக் குறியீடு மற்றும் சரியான தொலைபேசி எண்ணை உள்ளிடவும்.');
      return;
    }

    if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      setError('Date of Birth தேர்ந்தெடுக்கவும்.');
      return;
    }

    const age = computeAgeFromDob(dateOfBirth);
    if (age === null || age < 0) {
      setError('சரியான Date of Birth தேர்ந்தெடுக்கவும்.');
      return;
    }

    if (age < 13) {
      setError('PK Chat-ஐப் பயன்படுத்த குறைந்தபட்சம் 13 வயது இருக்க வேண்டும்.');
      return;
    }

    persistDobLocally(dateOfBirth);

    setSaving(true);
    try {
      await onComplete({
        uid,
        displayName: cleanName,
        countryCode: `+${ccDigits}`,
        phoneLocal: localNumber,
        phoneNormalized,
        dateOfBirth,
        ...(avatarUrl ? { avatarUrl } : {}),
        profileCompleted: true,
      });
    } catch {
      setError('சேமிக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff] py-8 px-4">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="max-w-lg w-full bg-white/82 backdrop-blur-2xl border border-white/95 rounded-3xl p-6 sm:p-8 shadow-[0_24px_56px_rgba(11,87,208,0.16)] space-y-5"
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-[#0B57D0] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4" />
            Verified Account
          </span>
          <span className="text-xs font-medium text-slate-500">Profile Setup</span>
        </div>

        <h2 className="text-2xl font-bold text-slate-900">உங்கள் Profile விவரங்களை நிறைவு செய்யவும்</h2>

        <div className="flex items-center gap-3">
          <UserAvatar src={avatarUrl} name={displayName} size="lg" />
          <label className="flex-1 block space-y-1">
            <span className="text-xs font-bold text-slate-700">Name</span>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="உங்கள் பெயர்"
              autoComplete="name"
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
            />
          </label>
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-bold text-slate-700">
            Country Code &amp; Phone Number
          </span>
          <div className="flex gap-2">
            <select
              aria-label="Country Code"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className="min-h-[44px] max-w-[148px] px-2.5 py-2.5 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
            >
              {countryOptions.map((c) => (
                <option key={c.dialCode} value={c.dialCode}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="தொலைபேசி எண்"
              className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
            />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#f4faff] border border-[#bfdbfe] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-[#0B57D0]" />
              <span>Date of Birth &amp; Minor Safety Mode</span>
            </span>
            {calculatedAge !== null && calculatedAge >= 0 && (
              <span className="text-[11px] font-bold text-[#0B57D0] shrink-0">
                Age {calculatedAge} · {calculatedAge < 18 ? 'Minor Shield' : '18+ Verified'}
              </span>
            )}
          </div>
          <input
            type="date"
            aria-label="Date of Birth"
            value={dateOfBirth}
            max={todayIso}
            onChange={(e) => {
              const nextDob = e.target.value;
              setDateOfBirth(nextDob);
              persistDobLocally(nextDob);
            }}
            className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-[#93c5fd] text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
          />
        </div>

        {error && (
          <p
            role="alert"
            className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="w-full min-h-[46px] py-3 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
        >
          <span>{saving ? 'சேமிக்கிறது...' : 'Continue'}</span>
          {!saving && <ArrowRight className="w-4 h-4" />}
        </button>
      </form>
    </div>
  );
};
