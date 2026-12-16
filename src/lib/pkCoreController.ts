/**
 * PK Chat - Unified Core Engine & Business Track Controller
 * Single Source of Truth for Mobile & Play Store Readiness
 */

export const PK_CONFIG = Object.freeze({
  brandName: 'PK Chat',
  theme: {
    primaryBlue: '#0B5ED7',
    lightBlueSurface: '#EAF2FF',
    surfaceWhite: '#FFFFFF',
    ecgWaveColor: '#FFFFFF',
    ecgContainerBlue: '#084298',
  },
  billing: {
    trialDays: 365,
    annualSubscriptionUSD: 5,
    ads: {
      smallUSD: 5,
      largeUSD: 10,
      unlimited2MonthsUSD: 100,
      unlimitedDurationDays: 60,
      unlimitedAnnualUSD: 100,
    },
  },
  // No hardcoded VIP or founder phone numbers — standard Google Play Billing applies to all users
  vipNumbersNormalized: new Set<string>(),
  adminNumbersNormalized: new Set<string>(),
  navigationTabs: ['Home', 'Chats', 'Updates', 'Calls'] as const,
  supportedLanguages: ['Tamil', 'Tanglish', 'English', '130+ Global Languages'] as const,
  bannedTermsInUI: ['ai', 'gemini', 'robot', 'bot', 'assistant', 'auto-generated', 'openai', 'claude'] as const,
});

export interface PKAccessProfile {
  phoneDigits: string;
  isVip: boolean;
  isAdmin: boolean;
  hasLifetimeFreeAccess: boolean;
  isExemptFromAdFees: boolean;
  isExemptFromStatusLimits: boolean;
  trialDays: number;
  annualFeeUSD: number;
}

export type PKBusinessAdPackage = 'small' | 'large' | 'unlimited_2m' | 'unlimited_annual';

export interface PKUnifiedBusinessAd {
  id: string;
  mode: 'General' | 'Business';
  advertiser: {
    name: string;
    phoneDigits: string;
    verified: boolean;
  };
  targeting: {
    targetScope: 'ALL_COUNTRIES' | 'SELECTED_COUNTRIES';
    allCountries: boolean;
    countries: string[];
  };
  pricing: {
    packageType: PKBusinessAdPackage;
    chargedUSD: number;
    waivedByPrivileges: boolean;
  };
  content: {
    headline: string;
    description: string;
    directCallEnabled: boolean;
  };
  statusVisible: boolean;
  createdAt: string;
}

export interface PKReadinessReport {
  readyForPlayStorePreparation: boolean;
  checkedAt: string;
  configSummary: {
    brand: string;
    theme: string;
    trialDays: number;
    annualFeeUSD: number;
    adPackagesUSD: {
      smallUSD: number;
      largeUSD: number;
      unlimited2MonthsUSD: number;
      unlimitedDurationDays: number;
      unlimitedAnnualUSD: number;
    };
  };
  issues: string[];
}

/**
 * Normalizes any phone number to digits-only format so local and international
 * representations map cleanly without duplicates.
 */
export function normalizePhoneNumber(rawPhone = ''): string {
  return String(rawPhone ?? '').replace(/\D/g, '');
}

/**
 * Resolves user access profile. No hardcoded VIP or founder phone bypasses exist:
 * all accounts follow the 1-year (365-day) free window, then $5/year via Google Play Billing,
 * and Paid Ad Status packages always require Google Play Billing checkout.
 */
export function resolveAccessProfile(rawPhone = ''): PKAccessProfile {
  const digits = normalizePhoneNumber(rawPhone);
  return {
    phoneDigits: digits,
    isVip: false,
    isAdmin: false,
    hasLifetimeFreeAccess: false,
    isExemptFromAdFees: false,
    isExemptFromStatusLimits: false,
    trialDays: PK_CONFIG.billing.trialDays,
    annualFeeUSD: PK_CONFIG.billing.annualSubscriptionUSD,
  };
}

/**
 * Preserved signature for backward compatibility; always returns an empty Set
 * so no phone number bypasses Google Play Billing.
 */
export function parseVipNumbersCsv(_rawCsv?: string | null): Set<string> {
  return new Set<string>();
}

export function resolveServerAccessProfile(
  rawPhone = '',
  _envVipCsv?: string | null
): PKAccessProfile {
  return resolveAccessProfile(rawPhone);
}

/**
 * Business Track Ad Builder
 * Supports Public / All Countries selection or specific countries.
 */
export function createBusinessAd({
  advertiserPhone,
  advertiserName,
  mode = 'Business',
  adPackage = 'small',
  selectAllCountries = true,
  selectedCountries = [],
  headline = '',
  description = '',
  directCallEnabled = true,
}: {
  advertiserPhone?: string;
  advertiserName: string;
  mode?: 'General' | 'Business';
  adPackage?: PKBusinessAdPackage;
  selectAllCountries?: boolean;
  selectedCountries?: string[];
  headline?: string;
  description?: string;
  directCallEnabled?: boolean;
}): PKUnifiedBusinessAd {
  const access = resolveAccessProfile(advertiserPhone || '');

  const packagePrices: Record<PKBusinessAdPackage, number> = {
    small: PK_CONFIG.billing.ads.smallUSD,
    large: PK_CONFIG.billing.ads.largeUSD,
    unlimited_2m: PK_CONFIG.billing.ads.unlimited2MonthsUSD,
    unlimited_annual: PK_CONFIG.billing.ads.unlimited2MonthsUSD,
  };

  const finalChargeUSD = packagePrices[adPackage] ?? PK_CONFIG.billing.ads.smallUSD;

  const targetScope = selectAllCountries ? 'ALL_COUNTRIES' : 'SELECTED_COUNTRIES';
  const normalizedCountries = selectAllCountries
    ? ['ALL']
    : [
        ...new Set(
          (selectedCountries || []).map((c) => String(c).trim().toUpperCase()).filter(Boolean)
        ),
      ];

  return {
    id: `pk_ad_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    mode,
    advertiser: {
      name: sanitizePublicText(advertiserName, 'PK Business'),
      phoneDigits: access.phoneDigits,
      verified: true,
    },
    targeting: {
      targetScope,
      allCountries: selectAllCountries,
      countries: normalizedCountries,
    },
    pricing: {
      packageType: adPackage,
      chargedUSD: finalChargeUSD,
      waivedByPrivileges: false,
    },
    content: {
      headline: sanitizePublicText(headline, 'PK Chat Business'),
      description: sanitizePublicText(description, 'Verified Business Listing'),
      directCallEnabled,
    },
    statusVisible: true,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Filters ads cleanly for a user's country while ensuring "ALL_COUNTRIES"
 * ads always appear everywhere without friction.
 */
export function getAdsForUserCountry<
  T extends {
    statusVisible?: boolean;
    targeting?: {
      allCountries?: boolean;
      targetScope?: string;
      countries?: string[];
    };
  },
>(adsList: T[] = [], userCountryCode = ''): T[] {
  const userCode = String(userCountryCode).trim().toUpperCase();
  return adsList.filter((ad) => {
    if (!ad || ad.statusVisible === false) return false;
    if (ad.targeting?.allCountries || ad.targeting?.targetScope === 'ALL_COUNTRIES') {
      return true;
    }
    const list = (ad.targeting?.countries || []).map((c) => String(c).trim().toUpperCase());
    if (list.includes('ALL') || list.includes('ALL_COUNTRIES') || list.includes('ALL COUNTRY') || list.includes('GLOBAL')) {
      return true;
    }
    return userCode ? list.includes(userCode) : true;
  });
}

/**
 * Ensures zero external AI wording or branding leaks into user-facing text.
 */
export function sanitizePublicText(text = '', fallback = 'PK Chat'): string {
  let clean = String(text ?? '');
  for (const term of PK_CONFIG.bannedTermsInUI) {
    const regex = new RegExp(`\\b${term}\\b`, 'gi');
    clean = clean.replace(regex, 'PK');
  }
  clean = clean.replace(/\bPK\s+PK\b/gi, 'PK');
  clean = clean.replace(/\s{2,}/g, ' ').trim();
  return clean || fallback;
}

/**
 * Full System Self-Check for Play Store & Mobile Readiness Verification.
 */
export function runPKChatReadinessCheck(sampleAds: PKUnifiedBusinessAd[] = []): PKReadinessReport {
  const issues: string[] = [];

  // 1. Verify no hardcoded VIP or founder phone exemptions exist
  const sampleProfile = resolveAccessProfile('+15550100000');
  if (sampleProfile.isVip || sampleProfile.isExemptFromAdFees || sampleProfile.trialDays !== 365) {
    issues.push('Standard 1-year billing profile verification failed.');
  }

  // 2. Verify All Countries behavior & paid checkout pricing
  const globalAd = createBusinessAd({
    advertiserName: 'PK Chat Launch Partner',
    adPackage: 'unlimited_2m',
    selectAllCountries: true,
    headline: 'PK Chat Global Launch',
    description: 'Available across all countries.',
  });
  const matchedElsewhere = getAdsForUserCountry([globalAd, ...sampleAds], 'GB');
  if (!matchedElsewhere.some((a) => a.id === globalAd.id) || globalAd.pricing.chargedUSD !== 100) {
    issues.push('All Countries ad visibility or paid package pricing check failed.');
  }

  // 3. Verify billing schedule: 365-day free window -> $5/year; Ads $5 / $10 / $100 (2 months)
  if (
    PK_CONFIG.billing.trialDays !== 365 ||
    PK_CONFIG.billing.annualSubscriptionUSD !== 5 ||
    PK_CONFIG.billing.ads.smallUSD !== 5 ||
    PK_CONFIG.billing.ads.largeUSD !== 10 ||
    PK_CONFIG.billing.ads.unlimited2MonthsUSD !== 100 ||
    PK_CONFIG.billing.ads.unlimitedDurationDays !== 60
  ) {
    issues.push('Subscription 1-year/$5 annual or ad pricing mismatch.');
  }

  return {
    readyForPlayStorePreparation: issues.length === 0,
    checkedAt: new Date().toISOString(),
    configSummary: {
      brand: PK_CONFIG.brandName,
      theme: PK_CONFIG.theme.primaryBlue,
      trialDays: PK_CONFIG.billing.trialDays,
      annualFeeUSD: PK_CONFIG.billing.annualSubscriptionUSD,
      adPackagesUSD: PK_CONFIG.billing.ads,
    },
    issues,
  };
}
