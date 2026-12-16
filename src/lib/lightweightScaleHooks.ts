/**
 * Step 6: Lightweight server/realtime payload & media-reference sanitizer
 * + non-intrusive scalable capability/plan hooks for future growth & monetization.
 *
 * Guarantees:
 * - Server/Realtime payloads stay compact by passing direct URLs/references instead of raw files or heavy base64 blobs.
 * - Local device storage/cache is NEVER modified or restricted.
 * - Existing/free users keep 100% of core messaging, calling, media, Status, and backup/restore flows intact.
 */

export const MAX_SERVER_MEDIA_URL_LENGTH = 2048;
export const DEFAULT_MAX_INLINE_DATA_URL_BYTES = 120_000; // ~120 KB hard cap only when tiny inline fallback is explicitly opted-in

const HEAVY_BLOB_FIELD_NAMES = new Set([
  'rawFile',
  'fileBlob',
  'mediaBlob',
  'audioBlob',
  'videoBlob',
  'rawBytes',
  'base64Data',
  'fileBuffer',
]);

export function estimatePayloadBytes(payload: unknown): number {
  try {
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
    if (!serialized) return 0;
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(serialized).length;
    }
    return serialized.length * 2;
  } catch {
    return 0;
  }
}

/**
 * Returns true strictly for lightweight direct URLs/references (HTTPS/HTTP/app-relative path),
 * and false for ephemeral blob: URLs or raw base64 data: payloads.
 */
export function isLightweightMediaRef(url: string | null | undefined): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > MAX_SERVER_MEDIA_URL_LENGTH) return false;
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return false;
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  );
}

/**
 * Sanitizes a media URL before placing it in a server DB row or Realtime broadcast.
 * Direct HTTPS URLs pass untouched; heavy base64/blob payloads are stripped so server rows stay lightweight
 * while local device caching retains full media fidelity.
 */
export function sanitizeServerMediaRef(
  mediaUrl: string | null | undefined,
  options?: {
    allowSmallImageDataUrl?: boolean;
    allowSmallAudioDataUrl?: boolean;
    maxDataUrlBytes?: number;
  }
): string | null {
  if (typeof mediaUrl !== 'string') return null;
  const trimmed = mediaUrl.trim();
  if (!trimmed) return null;

  if (isLightweightMediaRef(trimmed)) {
    return trimmed;
  }

  const maxBytes = options?.maxDataUrlBytes ?? DEFAULT_MAX_INLINE_DATA_URL_BYTES;

  if (
    options?.allowSmallImageDataUrl &&
    trimmed.startsWith('data:image/') &&
    trimmed.length <= maxBytes
  ) {
    return trimmed;
  }

  if (
    options?.allowSmallAudioDataUrl &&
    trimmed.startsWith('data:audio/') &&
    trimmed.length <= maxBytes
  ) {
    return trimmed;
  }

  return null;
}

/**
 * Returns a clean shallow copy of a server/realtime payload stripped of heavy binary/base64 fields
 * without mutating the caller's local-device record.
 */
export function buildLightweightServerPayload<T extends Record<string, unknown>>(
  payload: T,
  options?: {
    allowSmallImageDataUrl?: boolean;
    allowSmallAudioDataUrl?: boolean;
    maxDataUrlBytes?: number;
  }
): T {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload || {})) {
    if (HEAVY_BLOB_FIELD_NAMES.has(key)) continue;
    if (
      typeof File !== 'undefined' &&
      value instanceof File
    ) {
      continue;
    }
    if (
      typeof Blob !== 'undefined' &&
      value instanceof Blob
    ) {
      continue;
    }
    if (
      (key === 'media_url' || key === 'mediaUrl' || key === 'mediaPreviewData') &&
      typeof value === 'string'
    ) {
      clean[key] = sanitizeServerMediaRef(value, options);
      continue;
    }
    if (
      typeof value === 'string' &&
      (value.startsWith('blob:') ||
        (value.startsWith('data:') &&
          value.length > (options?.maxDataUrlBytes ?? DEFAULT_MAX_INLINE_DATA_URL_BYTES)))
    ) {
      clean[key] = null;
      continue;
    }
    clean[key] = value;
  }
  return clean as T;
}

// ============================================================================
// Scalable Plan Tier & Feature Capability Hooks (Non-Intrusive Future Growth)
// ============================================================================

export type PkPlanTier = 'free' | 'plus' | 'pro' | 'business' | 'enterprise';

export interface PkPlanCapabilities {
  tier: PkPlanTier;
  // Core capabilities — always enabled for ALL tiers including free
  unlimitedMessaging: boolean;
  audioVideoCalling: boolean;
  localBackupAndRestore: boolean;
  multiSelectShareLimit: number;
  maxGalleryVideoHours: number;
  // Scalable growth & monetization capabilities
  maxGroupParticipants: number;
  maxBroadcastLists: number;
  maxLinkedDevices: number;
  priorityTurnRelay: boolean;
  cloudArchiveDays: number;
  businessCatalogLimit: number;
  verifiedBusinessBadge: boolean;
  advancedAnalytics: boolean;
  customThemesAndStickers: boolean;
}

const DEFAULT_PLAN_CAPABILITIES: Record<PkPlanTier, PkPlanCapabilities> = {
  free: {
    tier: 'free',
    unlimitedMessaging: true,
    audioVideoCalling: true,
    localBackupAndRestore: true,
    multiSelectShareLimit: 250,
    maxGalleryVideoHours: 4,
    maxGroupParticipants: 256,
    maxBroadcastLists: 5,
    maxLinkedDevices: 4,
    priorityTurnRelay: false,
    cloudArchiveDays: 0,
    businessCatalogLimit: 20,
    verifiedBusinessBadge: false,
    advancedAnalytics: false,
    customThemesAndStickers: true,
  },
  plus: {
    tier: 'plus',
    unlimitedMessaging: true,
    audioVideoCalling: true,
    localBackupAndRestore: true,
    multiSelectShareLimit: 500,
    maxGalleryVideoHours: 4,
    maxGroupParticipants: 512,
    maxBroadcastLists: 20,
    maxLinkedDevices: 6,
    priorityTurnRelay: true,
    cloudArchiveDays: 90,
    businessCatalogLimit: 100,
    verifiedBusinessBadge: false,
    advancedAnalytics: false,
    customThemesAndStickers: true,
  },
  pro: {
    tier: 'pro',
    unlimitedMessaging: true,
    audioVideoCalling: true,
    localBackupAndRestore: true,
    multiSelectShareLimit: 1000,
    maxGalleryVideoHours: 4,
    maxGroupParticipants: 1024,
    maxBroadcastLists: 50,
    maxLinkedDevices: 10,
    priorityTurnRelay: true,
    cloudArchiveDays: 365,
    businessCatalogLimit: 500,
    verifiedBusinessBadge: true,
    advancedAnalytics: true,
    customThemesAndStickers: true,
  },
  business: {
    tier: 'business',
    unlimitedMessaging: true,
    audioVideoCalling: true,
    localBackupAndRestore: true,
    multiSelectShareLimit: 2500,
    maxGalleryVideoHours: 4,
    maxGroupParticipants: 2048,
    maxBroadcastLists: 200,
    maxLinkedDevices: 20,
    priorityTurnRelay: true,
    cloudArchiveDays: 730,
    businessCatalogLimit: 2000,
    verifiedBusinessBadge: true,
    advancedAnalytics: true,
    customThemesAndStickers: true,
  },
  enterprise: {
    tier: 'enterprise',
    unlimitedMessaging: true,
    audioVideoCalling: true,
    localBackupAndRestore: true,
    multiSelectShareLimit: 10000,
    maxGalleryVideoHours: 4,
    maxGroupParticipants: 5000,
    maxBroadcastLists: 1000,
    maxLinkedDevices: 50,
    priorityTurnRelay: true,
    cloudArchiveDays: 1825,
    businessCatalogLimit: 10000,
    verifiedBusinessBadge: true,
    advancedAnalytics: true,
    customThemesAndStickers: true,
  },
};

const runtimeCapabilityOverrides: Partial<Record<PkPlanTier, Partial<PkPlanCapabilities>>> = {};

export function normalizePlanTier(plan?: string | null): PkPlanTier {
  const raw = String(plan || 'free').trim().toLowerCase();
  if (raw === 'enterprise') return 'enterprise';
  if (raw === 'business') return 'business';
  if (raw === 'pro' || raw === 'pro_monthly' || raw === 'trial') return 'pro';
  if (raw === 'plus') return 'plus';
  return 'free';
}

export function registerCapabilityOverride(
  plan: PkPlanTier,
  overrides: Partial<PkPlanCapabilities>
): void {
  runtimeCapabilityOverrides[plan] = {
    ...(runtimeCapabilityOverrides[plan] || {}),
    ...overrides,
    tier: plan,
  };
}

export function getPlanCapabilities(plan?: PkPlanTier | string | null): PkPlanCapabilities {
  const tier = normalizePlanTier(plan);
  return {
    ...DEFAULT_PLAN_CAPABILITIES[tier],
    ...(runtimeCapabilityOverrides[tier] || {}),
    tier,
  };
}

export function hasCapability(
  capabilityKey: keyof PkPlanCapabilities,
  plan?: PkPlanTier | string | null
): boolean {
  const caps = getPlanCapabilities(plan);
  const value = caps[capabilityKey];
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value > 0;
  return Boolean(value);
}

export type PkNumericUsageMetric =
  | 'multiSelectShareLimit'
  | 'maxGroupParticipants'
  | 'maxBroadcastLists'
  | 'maxLinkedDevices'
  | 'businessCatalogLimit';

export function evaluateUsageLimit(
  metric: PkNumericUsageMetric,
  currentCount: number,
  plan?: PkPlanTier | string | null
): {
  allowed: boolean;
  limit: number;
  remaining: number;
  tier: PkPlanTier;
  upgradeHint?: PkPlanTier;
} {
  const caps = getPlanCapabilities(plan);
  const limit = Number(caps[metric] || 0);
  const safeCount = Math.max(0, Math.floor(Number(currentCount) || 0));
  const remaining = Math.max(0, limit - safeCount);
  const allowed = safeCount <= limit;
  const upgradeOrder: PkPlanTier[] = ['free', 'plus', 'pro', 'business', 'enterprise'];
  const idx = upgradeOrder.indexOf(caps.tier);
  const nextTier = idx >= 0 && idx + 1 < upgradeOrder.length ? upgradeOrder[idx + 1] : undefined;
  return {
    allowed,
    limit,
    remaining,
    tier: caps.tier,
    ...(allowed || !nextTier ? {} : { upgradeHint: nextTier }),
  };
}

declare global {
  interface Window {
    __pkScaleHooksInit?: boolean;
    pkBuildLightweightPayload?: typeof buildLightweightServerPayload;
    pkSanitizeServerMediaRef?: typeof sanitizeServerMediaRef;
    pkGetPlanCapabilities?: typeof getPlanCapabilities;
    pkHasCapability?: typeof hasCapability;
    pkEvaluateUsageLimit?: typeof evaluateUsageLimit;
  }
}

if (typeof window !== 'undefined' && !window.__pkScaleHooksInit) {
  window.__pkScaleHooksInit = true;
  window.pkBuildLightweightPayload = buildLightweightServerPayload;
  window.pkSanitizeServerMediaRef = sanitizeServerMediaRef;
  window.pkGetPlanCapabilities = getPlanCapabilities;
  window.pkHasCapability = hasCapability;
  window.pkEvaluateUsageLimit = evaluateUsageLimit;
}
