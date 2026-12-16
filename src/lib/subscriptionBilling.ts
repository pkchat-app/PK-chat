import type { PkChatUserMode, SubscriptionRecord } from '../types/pkchat';
import {
  PK_CONFIG,
  normalizePhoneNumber,
  resolveAccessProfile,
} from './pkCoreController';

export {
  parseVipNumbersCsv,
  resolveAccessProfile,
  resolveServerAccessProfile,
} from './pkCoreController';

/**
 * PK CHAT - Subscription & Google Play Billing Policy
 * No hardcoded VIP or founder phone numbers are included.
 * All users receive 1 year (365 days) of usage after download/start,
 * followed by $5/year billed through Google Play Billing (card linked to Google Play account).
 * Paid Ad Status packages ($5 / $10 / $100 for 2 months unlimited) always bill via Google Play Billing
 * both within and after the 1-year period.
 */
export const VIP_FOUNDER_FREE_ACCESS_NUMBERS = [] as const;

export const STANDARD_FREE_TRIAL_DAYS = PK_CONFIG.billing.trialDays; // 1 year (365 days)
export const STANDARD_ANNUAL_RENEWAL_DAYS = 365; // 12 months (1 year)
export const STANDARD_ANNUAL_PRICE_USD = PK_CONFIG.billing.annualSubscriptionUSD; // $5/year
export const UNLIMITED_ADS_2MONTH_PRICE_USD = PK_CONFIG.billing.ads.unlimited2MonthsUSD; // $100
export const UNLIMITED_ADS_ANNUAL_PRICE_USD = UNLIMITED_ADS_2MONTH_PRICE_USD; // compatibility alias
export const UNLIMITED_ADS_DURATION_DAYS = PK_CONFIG.billing.ads.unlimitedDurationDays; // 60 days (2 months)

export const GOOGLE_PLAY_BILLING_CONFIG = {
  billingLibraryVersion: '8.0.0',
  supportedLibraryRange: '8.0.0+ / 9.x',
  annualSubscriptionSku: 'pk_pro_annual_5usd',
  smallAdPublishSku: 'pk_ad_single_5usd',
  largeAdPublishSku: 'pk_ad_pack2_10usd',
  unlimitedAdsAnnualSku: 'pk_ad_unlimited_2m_100usd',
  unlimitedAds2MonthSku: 'pk_ad_unlimited_2m_100usd',
  defaultSmallAdPriceUsd: 5,
  defaultLargeAdPriceUsd: 10,
  defaultUnlimitedAdPriceUsd: UNLIMITED_ADS_2MONTH_PRICE_USD,
  generalSubscription: {
    sku: 'pk_pro_annual_5usd',
    priceUsd: STANDARD_ANNUAL_PRICE_USD,
    trialDays: STANDARD_FREE_TRIAL_DAYS,
    renewalDays: STANDARD_ANNUAL_RENEWAL_DAYS,
  },
  adTiers: {
    small: {
      sku: 'pk_ad_single_5usd',
      priceUsd: 5,
      units: 1,
      maxVideoSeconds: 30,
      label: '$5 Single Ad Status (up to 30s)',
    },
    large: {
      sku: 'pk_ad_pack2_10usd',
      priceUsd: 10,
      units: 2,
      maxVideoSeconds: 60,
      label: '$10 Two-Ad Status Pack (or 31–60s video)',
    },
  },
  unlimitedPackage: {
    sku: 'pk_ad_unlimited_2m_100usd',
    priceUsd: UNLIMITED_ADS_2MONTH_PRICE_USD,
    durationDays: UNLIMITED_ADS_DURATION_DAYS,
    label: '$100 Unlimited Ad Statuses (2 Months / 60 Days)',
  },
} as const;

export const USER_MODE_STORAGE_KEY = 'pk_chat_user_mode_v1';
export const USER_MODE_CHANGED_EVENT = 'pkchat-user-mode-changed';

export function getActiveUserMode(uid?: string): PkChatUserMode {
  try {
    if (typeof localStorage === 'undefined') return 'general';
    const key = uid ? `${USER_MODE_STORAGE_KEY}_${uid}` : USER_MODE_STORAGE_KEY;
    const raw = localStorage.getItem(key) || localStorage.getItem(USER_MODE_STORAGE_KEY);
    return raw === 'business' ? 'business' : 'general';
  } catch {
    return 'general';
  }
}

export function setActiveUserMode(mode: PkChatUserMode, uid?: string): PkChatUserMode {
  const clean: PkChatUserMode = mode === 'business' ? 'business' : 'general';
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(USER_MODE_STORAGE_KEY, clean);
      if (uid) {
        localStorage.setItem(`${USER_MODE_STORAGE_KEY}_${uid}`, clean);
      }
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(USER_MODE_CHANGED_EVENT, { detail: clean }));
    }
  } catch {
    // Safe fallback under restricted iframe storage
  }
  return clean;
}

export function normalizePhoneDigits(phone?: string | null): string {
  return normalizePhoneNumber(phone || '');
}

/**
 * Always returns false — no hardcoded VIP or founder phone bypasses exist.
 */
export function isVipFounderFreeNumber(_phone?: string | null): boolean {
  return false;
}

export function isAdminPrivilegedNumber(_phone?: string | null): boolean {
  return false;
}

export function hasFreeVipStatusAndAdAccess(_phone?: string | null): boolean {
  return false;
}

/**
 * Subscription Check Logic:
 * - All users: 1-year (365-day) free usage window after download/start,
 *   then $5/year via Google Play Billing (card linked to user's Google Play account).
 */
export function verifyUserSubscriptionBilling(
  _userPhoneNumber: string | null | undefined,
  trialDaysCompleted: number
): boolean {
  const safeDays = Number.isFinite(trialDaysCompleted) ? Math.max(0, trialDaysCompleted) : 0;
  return safeDays <= STANDARD_FREE_TRIAL_DAYS;
}

function toTimestampMs(value: unknown): number | null {
  if (!value) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value === 'object') {
    const maybeTs = value as { toDate?: () => Date; seconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      const d = maybeTs.toDate();
      return d instanceof Date ? d.getTime() : null;
    }
    if (typeof maybeTs.seconds === 'number') {
      return maybeTs.seconds * 1000;
    }
  }
  return null;
}

export function computeTrialDaysCompleted(
  trialStartAt?: unknown,
  nowMs = Date.now()
): number {
  const startMs = toTimestampMs(trialStartAt);
  if (startMs === null || nowMs <= startMs) return 0;
  return Math.floor((nowMs - startMs) / (24 * 60 * 60 * 1000));
}

export interface SubscriptionEntitlement {
  isVipFounder: boolean;
  hasAccess: boolean;
  requiresPaidSubscription: boolean;
  trialDaysCompleted: number;
  trialDaysRemaining: number;
  annualPriceUsd: number;
  badgeLabel: string;
  summaryText: string;
}

export function getSubscriptionEntitlement(params: {
  phoneNumber?: string | null;
  subscription?: SubscriptionRecord | null;
  nowMs?: number;
}): SubscriptionEntitlement {
  const { phoneNumber, subscription, nowMs = Date.now() } = params;

  const trialDaysCompleted = computeTrialDaysCompleted(subscription?.trialStartAt, nowMs);
  const trialDaysRemaining = Math.max(0, STANDARD_FREE_TRIAL_DAYS - trialDaysCompleted);

  const periodEndMs = toTimestampMs(subscription?.currentPeriodEnd);
  const hasPaidPeriod =
    subscription?.plan === 'pro_monthly' &&
    subscription?.status === 'active' &&
    (periodEndMs === null || periodEndMs >= nowMs);

  const trialValid =
    subscription?.status !== 'expired' &&
    verifyUserSubscriptionBilling(phoneNumber, trialDaysCompleted);

  if (hasPaidPeriod) {
    return {
      isVipFounder: false,
      hasAccess: true,
      requiresPaidSubscription: false,
      trialDaysCompleted,
      trialDaysRemaining: 0,
      annualPriceUsd: STANDARD_ANNUAL_PRICE_USD,
      badgeLabel: 'Active · $5/year (Google Play Billing)',
      summaryText:
        'PK CHAT Annual Subscription active ($5.00/year billed via the payment card on your Google Play account). Paid Ad Status packages bill separately via Google Play Billing.',
    };
  }

  if (trialValid) {
    return {
      isVipFounder: false,
      hasAccess: true,
      requiresPaidSubscription: false,
      trialDaysCompleted,
      trialDaysRemaining,
      annualPriceUsd: STANDARD_ANNUAL_PRICE_USD,
      badgeLabel: `1-Year Free Usage · ${trialDaysRemaining}d left`,
      summaryText: `1-year (365-day) free app usage active (${trialDaysRemaining} days remaining), then $5.00/year via Google Play Billing (payment card on your Google Play account). Paid Ad Status packages ($5 / $10 / $100 for 2 months) use Google Play Billing anytime.`,
    };
  }

  return {
    isVipFounder: false,
    hasAccess: false,
    requiresPaidSubscription: true,
    trialDaysCompleted,
    trialDaysRemaining: 0,
    annualPriceUsd: STANDARD_ANNUAL_PRICE_USD,
    badgeLabel: '1-Year Window Ended · $5/year Required',
    summaryText:
      'Your 1-year free app usage window has completed. Activate the $5.00/year subscription via Google Play Billing (using the card linked to your Google Play account) to continue.',
  };
}
