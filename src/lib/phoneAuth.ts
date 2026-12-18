import { isStaticHostedWithoutApi, resolveApiUrl } from './api';

export type RecaptchaMode = 'invisible' | 'normal';

export const WEB_PREVIEW_TEST_PHONE = '+94717868693';
export const WEB_PREVIEW_TEST_OTP = '123456';

export interface LocalOtpConfirmationResult {
  verificationId: string;
  confirm: (code: string) => Promise<{ user: { uid: string; phoneNumber: string } }>;
}

export function isWebPreviewTestPhoneBypass(phoneE164: string): boolean {
  const normalized = normalizePhoneToE164(phoneE164);
  if (normalized !== WEB_PREVIEW_TEST_PHONE) return false;
  if (typeof window === 'undefined') return false;
  const host = (window.location?.hostname || '').toLowerCase();
  const isLocalhost = host === 'localhost' || host === '127.0.0.1';
  const isDevEnv =
    typeof import.meta !== 'undefined' &&
    Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
  return isLocalhost && isDevEnv;
}

export interface MappedPhoneAuthError {
  code: string;
  message: string;
  sessionInvalidated: boolean;
}

export function detectInitialCountryCodeFromLocale(localeOverride?: string): string {
  const candidates: string[] = [];
  if (localeOverride) {
    candidates.push(localeOverride);
  } else if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages)) {
      candidates.push(...navigator.languages);
    }
    if (navigator.language) {
      candidates.push(navigator.language);
    }
  }

  for (const tag of candidates) {
    const parts = tag.replace(/_/g, '-').split('-');
    if (parts.length >= 2) {
      const region = parts[parts.length - 1].toUpperCase();
      if (/^[A-Z]{2}$/.test(region)) {
        return region;
      }
    }
  }
  return 'LK';
}

export function normalizePhoneToE164(rawInput: string, defaultDialCode = '+94'): string {
  const trimmed = rawInput.trim();
  if (trimmed.startsWith('+')) {
    return '+' + trimmed.replace(/\D/g, '');
  }
  const digits = trimmed.replace(/\D/g, '').replace(/^0+/, '');
  const dialDigits = defaultDialCode.replace(/\D/g, '');
  if (digits.startsWith(dialDigits) && digits.length > dialDigits.length + 5) {
    return `+${digits}`;
  }
  return `${defaultDialCode}${digits}`;
}

export interface OperatingCountryContext {
  countryCode: string;
  dialCode: string;
  countryName: string;
  source: 'gps' | 'ip' | 'timezone' | 'locale' | 'default';
}

export interface MultiLayerCountryResult {
  countryCode: string;
  dialCode: string;
  countryName: string;
  primarySource: 'gps' | 'ip' | 'timezone' | 'locale' | 'default';
  layers: {
    ip?: { countryCode: string; countryName: string; dialCode: string; isServerFallback?: boolean; isProxySuspected?: boolean };
    gps?: { countryCode: string; countryName: string; dialCode: string; latitude: number; longitude: number };
    timezone?: { timeZone: string; countryCode: string; countryName: string; dialCode: string };
    locale?: { countryCode: string; countryName: string; dialCode: string };
  };
  vpnOrMismatchDetected: boolean;
  mismatchReason?: string;
}

const TIMEZONE_TO_COUNTRY: Record<
  string,
  { countryCode: string; dialCode: string; countryName: string }
> = {
  'Asia/Colombo': { countryCode: 'LK', dialCode: '+94', countryName: 'Sri Lanka' },
  'Asia/Kolkata': { countryCode: 'IN', dialCode: '+91', countryName: 'India' },
  'Asia/Calcutta': { countryCode: 'IN', dialCode: '+91', countryName: 'India' },
  'Europe/London': { countryCode: 'GB', dialCode: '+44', countryName: 'United Kingdom' },
  'America/New_York': { countryCode: 'US', dialCode: '+1', countryName: 'United States' },
  'America/Chicago': { countryCode: 'US', dialCode: '+1', countryName: 'United States' },
  'America/Denver': { countryCode: 'US', dialCode: '+1', countryName: 'United States' },
  'America/Los_Angeles': { countryCode: 'US', dialCode: '+1', countryName: 'United States' },
  'America/Phoenix': { countryCode: 'US', dialCode: '+1', countryName: 'United States' },
  'America/Toronto': { countryCode: 'CA', dialCode: '+1', countryName: 'Canada' },
  'America/Vancouver': { countryCode: 'CA', dialCode: '+1', countryName: 'Canada' },
  'Asia/Singapore': { countryCode: 'SG', dialCode: '+65', countryName: 'Singapore' },
  'Asia/Kuala_Lumpur': { countryCode: 'MY', dialCode: '+60', countryName: 'Malaysia' },
  'Asia/Dubai': { countryCode: 'AE', dialCode: '+971', countryName: 'United Arab Emirates' },
  'Asia/Riyadh': { countryCode: 'SA', dialCode: '+966', countryName: 'Saudi Arabia' },
  'Australia/Sydney': { countryCode: 'AU', dialCode: '+61', countryName: 'Australia' },
  'Australia/Melbourne': { countryCode: 'AU', dialCode: '+61', countryName: 'Australia' },
  'Australia/Perth': { countryCode: 'AU', dialCode: '+61', countryName: 'Australia' },
  'Pacific/Auckland': { countryCode: 'NZ', dialCode: '+64', countryName: 'New Zealand' },
  'Europe/Paris': { countryCode: 'FR', dialCode: '+33', countryName: 'France' },
  'Europe/Berlin': { countryCode: 'DE', dialCode: '+49', countryName: 'Germany' },
  'Europe/Madrid': { countryCode: 'ES', dialCode: '+34', countryName: 'Spain' },
  'Europe/Zurich': { countryCode: 'CH', dialCode: '+41', countryName: 'Switzerland' },
  'Asia/Tokyo': { countryCode: 'JP', dialCode: '+81', countryName: 'Japan' },
  'Asia/Seoul': { countryCode: 'KR', dialCode: '+82', countryName: 'South Korea' },
  'America/Sao_Paulo': { countryCode: 'BR', dialCode: '+55', countryName: 'Brazil' },
};

const COUNTRY_DIAL_MAP: Record<string, { dialCode: string; countryName: string }> = {
  LK: { dialCode: '+94', countryName: 'Sri Lanka' },
  IN: { dialCode: '+91', countryName: 'India' },
  GB: { dialCode: '+44', countryName: 'United Kingdom' },
  US: { dialCode: '+1', countryName: 'United States' },
  CA: { dialCode: '+1', countryName: 'Canada' },
  SG: { dialCode: '+65', countryName: 'Singapore' },
  MY: { dialCode: '+60', countryName: 'Malaysia' },
  AE: { dialCode: '+971', countryName: 'United Arab Emirates' },
  SA: { dialCode: '+966', countryName: 'Saudi Arabia' },
  AU: { dialCode: '+61', countryName: 'Australia' },
  NZ: { dialCode: '+64', countryName: 'New Zealand' },
  FR: { dialCode: '+33', countryName: 'France' },
  DE: { dialCode: '+49', countryName: 'Germany' },
  ES: { dialCode: '+34', countryName: 'Spain' },
  CH: { dialCode: '+41', countryName: 'Switzerland' },
  JP: { dialCode: '+81', countryName: 'Japan' },
  KR: { dialCode: '+82', countryName: 'South Korea' },
  BR: { dialCode: '+55', countryName: 'Brazil' },
};

export function lookupCountryMetaByCode(
  countryCode: string,
  fallbackName?: string,
  fallbackDialCode?: string
): { countryCode: string; dialCode: string; countryName: string } {
  const code = String(countryCode || '').trim().toUpperCase();
  const known = COUNTRY_DIAL_MAP[code];
  if (known) {
    return {
      countryCode: code,
      dialCode: known.dialCode,
      countryName: known.countryName,
    };
  }
  return {
    countryCode: code || 'LK',
    dialCode: fallbackDialCode || '+94',
    countryName: fallbackName || code || 'Sri Lanka',
  };
}

export function isValidVerifiedPhone(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('@')) return false;
  if (/secure\s*line|pk\s*chat/i.test(trimmed)) return false;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}

export function detectOperatingCountryContext(
  timezoneOverride?: string,
  localeOverride?: string
): OperatingCountryContext {
  let tz = timezoneOverride || '';
  if (!tz && typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      tz = '';
    }
  }
  if (tz && TIMEZONE_TO_COUNTRY[tz]) {
    return { ...TIMEZONE_TO_COUNTRY[tz], source: 'timezone' };
  }

  const localeCountry = detectInitialCountryCodeFromLocale(localeOverride);
  if (localeCountry && COUNTRY_DIAL_MAP[localeCountry]) {
    return {
      countryCode: localeCountry,
      dialCode: COUNTRY_DIAL_MAP[localeCountry].dialCode,
      countryName: COUNTRY_DIAL_MAP[localeCountry].countryName,
      source: 'locale',
    };
  }

  return {
    countryCode: 'LK',
    dialCode: '+94',
    countryName: 'Sri Lanka',
    source: 'default',
  };
}

/**
 * Multi-layer real country detection across mobile GPS, Chromebook/laptop/desktop IP geolocation,
 * and system timezone/locale with VPN/spoofing mismatch detection.
 */
export async function detectMultiLayerCountryContext(options?: {
  requestGps?: boolean;
}): Promise<MultiLayerCountryResult> {
  const layers: MultiLayerCountryResult['layers'] = {};

  // Layer C: System Timezone & Locale (instant, works offline & on Chromebooks/Laptops)
  let detectedTz = '';
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    try {
      detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      detectedTz = '';
    }
  }
  if (detectedTz && TIMEZONE_TO_COUNTRY[detectedTz]) {
    layers.timezone = {
      timeZone: detectedTz,
      ...TIMEZONE_TO_COUNTRY[detectedTz],
    };
  }
  const localeCode = detectInitialCountryCodeFromLocale();
  if (localeCode && COUNTRY_DIAL_MAP[localeCode]) {
    layers.locale = {
      countryCode: localeCode,
      ...COUNTRY_DIAL_MAP[localeCode],
    };
  }

  // Layer A: Server IP Geolocation (universal for Chromebook / Laptop / Desktop / Mobile)
  if (typeof fetch === 'function' && !isStaticHostedWithoutApi()) {
    const ipController = new AbortController();
    const ipTimer = globalThis.setTimeout(() => ipController.abort(), 5000);
    try {
      const ipRes = await fetch(resolveApiUrl('/api/geo/country'), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: ipController.signal,
      });
      if (ipRes.ok) {
        const data = (await ipRes.json()) as {
          ok?: boolean;
          countryCode?: string;
          countryName?: string;
          dialCode?: string;
          isServerFallback?: boolean;
          isProxySuspected?: boolean;
        };
        if (data.ok && data.countryCode) {
          const meta = lookupCountryMetaByCode(data.countryCode, data.countryName, data.dialCode);
          layers.ip = {
            ...meta,
            isServerFallback: Boolean(data.isServerFallback),
            isProxySuspected: Boolean(data.isProxySuspected),
          };
        }
      }
    } catch {
      // Graceful fallback to GPS / timezone layers
    } finally {
      globalThis.clearTimeout(ipTimer);
    }
  }

  // Layer B: Browser GPS / Wi-Fi Geolocation API when permitted
  if (
    options?.requestGps !== false &&
    typeof navigator !== 'undefined' &&
    navigator.geolocation &&
    typeof navigator.geolocation.getCurrentPosition === 'function'
  ) {
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          timeout: 5000,
          maximumAge: 300000,
        });
      });
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      if (Number.isFinite(lat) && Number.isFinite(lng) && typeof fetch === 'function') {
        const gpsController = new AbortController();
        const gpsTimer = globalThis.setTimeout(() => gpsController.abort(), 5000);
        try {
          const gpsRes = await fetch(
            resolveApiUrl(
              `/api/geo/country?lat=${encodeURIComponent(lat.toFixed(4))}&lng=${encodeURIComponent(lng.toFixed(4))}`
            ),
            { headers: { Accept: 'application/json' }, signal: gpsController.signal }
          );
          if (gpsRes.ok) {
            const data = (await gpsRes.json()) as {
              ok?: boolean;
              countryCode?: string;
              countryName?: string;
            };
            if (data.ok && data.countryCode) {
              const meta = lookupCountryMetaByCode(data.countryCode, data.countryName);
              layers.gps = {
                ...meta,
                latitude: lat,
                longitude: lng,
              };
            }
          }
        } finally {
          globalThis.clearTimeout(gpsTimer);
        }
      }
    } catch {
      // GPS denied or unavailable on desktop/Chromebook — IP + Timezone layers remain active
    }
  }

  // Resolve primary authoritative country
  let primarySource: MultiLayerCountryResult['primarySource'] = 'default';
  let resolved = { countryCode: 'LK', dialCode: '+94', countryName: 'Sri Lanka' };
  if (layers.gps) {
    primarySource = 'gps';
    resolved = {
      countryCode: layers.gps.countryCode,
      dialCode: layers.gps.dialCode,
      countryName: layers.gps.countryName,
    };
  } else if (layers.ip && !layers.ip.isServerFallback) {
    primarySource = 'ip';
    resolved = {
      countryCode: layers.ip.countryCode,
      dialCode: layers.ip.dialCode,
      countryName: layers.ip.countryName,
    };
  } else if (layers.timezone) {
    primarySource = 'timezone';
    resolved = {
      countryCode: layers.timezone.countryCode,
      dialCode: layers.timezone.dialCode,
      countryName: layers.timezone.countryName,
    };
  } else if (layers.ip) {
    primarySource = 'ip';
    resolved = {
      countryCode: layers.ip.countryCode,
      dialCode: layers.ip.dialCode,
      countryName: layers.ip.countryName,
    };
  } else if (layers.locale) {
    primarySource = 'locale';
    resolved = {
      countryCode: layers.locale.countryCode,
      dialCode: layers.locale.dialCode,
      countryName: layers.locale.countryName,
    };
  }

  // Anti-scam VPN / proxy / location spoofing cross-check
  let vpnOrMismatchDetected = false;
  let mismatchReason: string | undefined;

  const isSameNorthAmericaRegion = (a: string, b: string) =>
    (a === 'US' && b === 'CA') || (a === 'CA' && b === 'US');

  if (layers.ip?.isProxySuspected && !layers.ip.isServerFallback) {
    vpnOrMismatchDetected = true;
    mismatchReason =
      'VPN, Proxy, or Tor network detected. Disable VPN/Proxy so PK Chat can verify your real country phone code.';
  } else if (
    layers.gps &&
    layers.ip &&
    !layers.ip.isServerFallback &&
    layers.gps.countryCode !== layers.ip.countryCode
  ) {
    vpnOrMismatchDetected = true;
    mismatchReason = `Location mismatch detected: GPS shows ${layers.gps.countryName} (${layers.gps.dialCode}), while your network IP shows ${layers.ip.countryName} (${layers.ip.dialCode}). Disable VPN/Proxy and retry.`;
  } else if (
    layers.ip &&
    !layers.ip.isServerFallback &&
    layers.timezone &&
    layers.ip.countryCode !== layers.timezone.countryCode &&
    !isSameNorthAmericaRegion(layers.ip.countryCode, layers.timezone.countryCode)
  ) {
    vpnOrMismatchDetected = true;
    mismatchReason = `VPN / Country mismatch detected: Network IP is in ${layers.ip.countryName} (${layers.ip.dialCode}), while your device timezone (${layers.timezone.timeZone}) is ${layers.timezone.countryName} (${layers.timezone.dialCode}). Disable VPN/Proxy or align your device region.`;
  } else if (
    layers.gps &&
    layers.timezone &&
    layers.gps.countryCode !== layers.timezone.countryCode &&
    !isSameNorthAmericaRegion(layers.gps.countryCode, layers.timezone.countryCode)
  ) {
    vpnOrMismatchDetected = true;
    mismatchReason = `Region mismatch detected: GPS shows ${layers.gps.countryName} (${layers.gps.dialCode}), while your device timezone (${layers.timezone.timeZone}) is ${layers.timezone.countryName} (${layers.timezone.dialCode}).`;
  }

  return {
    ...resolved,
    primarySource,
    layers,
    vpnOrMismatchDetected,
    mismatchReason,
  };
}

export interface CountryPhoneValidationResult {
  valid: boolean;
  e164: string;
  reason?: string;
}

export function validatePhoneMatchesOperatingCountry(params: {
  rawPhone: string;
  selectedCountryCode: string;
  selectedDialCode: string;
  operatingContext?: OperatingCountryContext;
  multiLayerContext?: MultiLayerCountryResult | null;
}): CountryPhoneValidationResult {
  const raw = params.rawPhone.trim();
  const selectedDial = params.selectedDialCode.trim();
  const e164 = normalizePhoneToE164(raw, selectedDial);
  const digits = e164.replace(/\D/g, '');

  if (digits.length < 8 || digits.length > 15) {
    return {
      valid: false,
      e164,
      reason: 'Enter a valid mobile number (8 to 15 digits including country code).',
    };
  }

  if (isWebPreviewTestPhoneBypass(e164)) {
    return { valid: true, e164 };
  }

  const dialDigits = selectedDial.replace(/\D/g, '');
  if (raw.startsWith('+') && !digits.startsWith(dialDigits)) {
    return {
      valid: false,
      e164,
      reason: `Entered international prefix does not match selected country code (${selectedDial}).`,
    };
  }

  // Enforce multi-layer anti-scam VPN & country match when available
  const multi = params.multiLayerContext;
  if (multi) {
    if (multi.vpnOrMismatchDetected) {
      return {
        valid: false,
        e164,
        reason:
          multi.mismatchReason ||
          'VPN or location spoofing mismatch detected. Disable VPN/Proxy to save your verified phone number.',
      };
    }
    if (
      multi.primarySource !== 'default' &&
      (params.selectedCountryCode !== multi.countryCode || selectedDial !== multi.dialCode)
    ) {
      return {
        valid: false,
        e164,
        reason: `Anti-Scam Country Lock: Detected location is ${multi.countryName} (${multi.dialCode}), which does not match selected country ${params.selectedCountryCode} (${selectedDial}).`,
      };
    }
  } else {
    const operating = params.operatingContext;
    if (
      operating &&
      (operating.source === 'timezone' || operating.source === 'gps' || operating.source === 'ip') &&
      params.selectedCountryCode !== operating.countryCode
    ) {
      return {
        valid: false,
        e164,
        reason: `Please verify with a phone number from your operating country/network (${operating.countryName} ${operating.dialCode}), not a mismatched foreign code (${selectedDial}).`,
      };
    }
  }

  if (selectedDial === '+94') {
    const national = digits.slice(2);
    if (!/^7\d{8}$/.test(national)) {
      return {
        valid: false,
        e164,
        reason: 'Enter a valid 9-digit Sri Lanka (+94) mobile number starting with 7 (e.g. 77 123 4567).',
      };
    }
  } else if (selectedDial === '+91') {
    const national = digits.slice(2);
    if (!/^[6-9]\d{9}$/.test(national)) {
      return {
        valid: false,
        e164,
        reason: 'Enter a valid 10-digit India (+91) mobile number starting with 6–9.',
      };
    }
  }

  return { valid: true, e164 };
}

export async function sendLocalPhoneOtp(params: {
  phoneE164: string;
  containerId: string;
  recaptchaSize: RecaptchaMode;
  trustDevice: boolean;
  previousVerifier?: unknown;
  onExpired?: () => void;
  onError?: () => void;
}): Promise<{ confirmationResult: LocalOtpConfirmationResult; verifier: null }> {
  return {
    confirmationResult: {
      verificationId: `local_${Date.now()}`,
      confirm: async () => ({
        user: { uid: 'pkchat_local_user', phoneNumber: params.phoneE164 },
      }),
    },
    verifier: null,
  };
}

export async function confirmLocalPhoneOtp(
  confirmationResult: LocalOtpConfirmationResult,
  code: string
): Promise<{ user: { uid: string; phoneNumber: string } }> {
  return confirmationResult.confirm(code.trim());
}

export function mapPhoneAuthError(
  err: unknown,
  phoneE164?: string
): MappedPhoneAuthError {
  const authErr = err as { code?: string; message?: string };
  const code = authErr?.code || 'auth/unknown';
  let message = authErr?.message || 'Phone verification error.';
  let sessionInvalidated = false;

  switch (code) {
    case 'auth/invalid-phone-number':
      message = `Invalid phone number format (${phoneE164 || ''}). Verify country code and remove any leading 0.`;
      break;
    case 'auth/invalid-verification-code':
      message = 'Incorrect 6-digit code. Please check and try again.';
      break;
    case 'auth/code-expired':
    case 'auth/session-expired':
      message = 'This verification session has expired. Please retry.';
      sessionInvalidated = true;
      break;
    case 'auth/too-many-requests':
    case 'auth/quota-exceeded':
      message = 'Too many attempts. Wait briefly before retrying.';
      break;
  }

  return { code, message, sessionInvalidated };
}

export async function hashPhoneE164(phoneE164: string): Promise<string> {
  const clean = phoneE164.trim();
  const data = new TextEncoder().encode(`pkchat_phone_v1:${clean}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function shouldFallbackToRedirect(err: unknown): boolean {
  const authErr = err as { code?: string; message?: string };
  const code = String(authErr?.code || '').trim();
  const msg = String(authErr?.message || '').toLowerCase();
  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/web-storage-unsupported'
  ) {
    return true;
  }
  return (
    msg.includes('popup') ||
    msg.includes('not supported in this environment') ||
    msg.includes('cross-origin') ||
    msg.includes('third-party')
  );
}

export function mapOAuthSignInError(err: unknown, providerName: 'Google' | 'Apple'): string {
  const authErr = err as { code?: string; message?: string };
  const code = String(authErr?.code || 'auth/unknown').trim();
  const rawMessage = String(authErr?.message || `${providerName} sign-in failed.`).trim();
  return `${providerName} sign-in note: [${code}] ${rawMessage}`;
}

export function mapEmailAuthError(err: unknown): string {
  const authErr = err as { message?: string };
  return authErr?.message || 'Sign-in failed. Please try again.';
}
