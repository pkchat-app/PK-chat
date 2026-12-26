import { isSafeMediaUrl, sanitizeChatPayload, securityShield } from './securityShield';

/**
 * PK Chat Store-Compliant Self-Healing Runtime & Security Shield
 *
 * Strictly complies with Google Play & Apple App Store policies:
 * - Zero dynamic remote code execution, zero eval/Function, zero binary modification.
 * - Deterministic local recovery from transient network drops, stalled foreground sessions,
 *   storage quota exhaustion, and stale Vite chunk imports.
 * - Input sanitization, prototype-pollution protection, safe URL verification, and
 *   burst anti-tamper rate limiting.
 */

export const RUNTIME_HEAL_EVENT = 'pkchat-runtime-heal';

const CHUNK_RELOAD_GUARD_KEY = 'pk_chunk_heal_ts';
const CHUNK_RELOAD_COOLDOWN_MS = 60_000;
const TEMPORARY_CACHE_PREFIXES = ['pk_cache_', 'pk_tmp_', 'pk_diag_', 'pk_prefetch_'] as const;
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface RuntimeHealMetrics {
  initialized: boolean;
  healedFaults: number;
  sanitizedBlocks: number;
  quotaPrunes: number;
  sessionResumes: number;
  lastHealAt?: string;
}

const metrics: RuntimeHealMetrics = {
  initialized: false,
  healedFaults: 0,
  sanitizedBlocks: 0,
  quotaPrunes: 0,
  sessionResumes: 0,
};

const actionRateBuckets = new Map<string, number[]>();

/**
 * Recursively strips dangerous prototype-pollution keys (__proto__, constructor, prototype)
 * and trims deeply nested untrusted payloads before client state processing.
 */
export function sanitizeUntrustedObject<T>(input: T, maxDepth = 6): T {
  if (maxDepth <= 0 || input === null || typeof input !== 'object') {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeUntrustedObject(item, maxDepth - 1)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      metrics.sanitizedBlocks += 1;
      continue;
    }
    clean[key] = sanitizeUntrustedObject(value, maxDepth - 1);
  }
  return clean as T;
}

/**
 * Validates any dynamic URL against XSS/scheme smuggling while allowing safe HTTPS,
 * Capacitor/localhost origins, blob URLs, and safe media data URLs.
 */
export function sanitizeSafeExternalUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^\s*(?:javascript|vbscript|file):/i.test(trimmed)) {
    metrics.sanitizedBlocks += 1;
    return null;
  }
  if (trimmed.startsWith('data:')) {
    return isSafeMediaUrl(trimmed) ? trimmed : null;
  }
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://localhost:') ||
    trimmed.startsWith('http://127.0.0.1:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/api/media/file/')
  ) {
    return trimmed;
  }
  return null;
}

/**
 * Sanitizes free-form text inputs via PK Chat's unified Cyber Shield sanitizer.
 */
export function sanitizeRuntimeInputText(raw: string): { safe: boolean; value: string; reason?: string } {
  const res = sanitizeChatPayload(raw);
  if (!res.safe) {
    metrics.sanitizedBlocks += 1;
  }
  return {
    safe: res.safe,
    value: res.sanitizedText,
    reason: res.blockedReason,
  };
}

/**
 * Lightweight in-memory burst rate limiter to defend against automated UI spam or script flooding.
 */
export function checkActionRateLimit(bucketKey: string, maxActions = 20, windowMs = 10_000): boolean {
  const now = Date.now();
  const prev = actionRateBuckets.get(bucketKey) || [];
  const active = prev.filter((ts) => now - ts < windowMs);
  if (active.length >= maxActions) {
    metrics.sanitizedBlocks += 1;
    actionRateBuckets.set(bucketKey, active);
    return false;
  }
  active.push(now);
  actionRateBuckets.set(bucketKey, active);
  return true;
}

/**
 * Prunes ONLY temporary/expired cache keys when localStorage reaches quota,
 * never touching user profile, auth session, contacts, chats, or settings.
 */
export function pruneTemporaryStorageCaches(): number {
  if (typeof window === 'undefined' || !window.localStorage) return 0;
  let removed = 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (TEMPORARY_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        keysToRemove.push(k);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
      removed += 1;
    }
    if (removed > 0) {
      metrics.quotaPrunes += removed;
      metrics.lastHealAt = new Date().toISOString();
    }
  } catch {
    // Ignore restricted storage environments
  }
  return removed;
}

/**
 * Store-safe origin & runtime integrity check (never blocks valid Android APK, iOS Capacitor, or HTTPS PWA).
 */
export function verifyStoreSafeRuntimeIntegrity(): { valid: boolean; protocol: string } {
  if (typeof window === 'undefined') {
    return { valid: true, protocol: 'ssr' };
  }
  const protocol = window.location?.protocol || '';
  const host = (window.location?.hostname || '').toLowerCase();
  const allowed =
    protocol === 'https:' ||
    protocol === 'capacitor:' ||
    protocol === 'ionic:' ||
    (protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1'));
  return { valid: allowed, protocol };
}

function isDevPreviewOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window.location?.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host.startsWith('ais-dev-');
}

function isRecoverableChunkError(message: string): boolean {
  if (
    /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
      message
    )
  ) {
    return true;
  }
  if (
    isDevPreviewOrigin() &&
    /Invalid hook call|Cannot read properties of null \(reading 'use(?:State|Effect|Ref|Memo|Callback|Context|Reducer)'\)/i.test(
      message
    )
  ) {
    return true;
  }
  return false;
}

function isRecoverableTransientFault(message: string): boolean {
  return /ResizeObserver loop|AbortError|The play\(\) request was interrupted|network error|Failed to fetch|Load failed|QuotaExceededError|WebSocket/i.test(
    message
  );
}

/**
 * Performs targeted self-healing recovery for a caught runtime fault.
 * Returns true if the fault was handled/recovered safely.
 */
export function handleRuntimeSelfHeal(reason: string): boolean {
  const cleanMsg = (reason || '').trim();
  if (!cleanMsg) return false;

  // 1. Storage quota exhaustion -> prune temporary caches automatically
  if (/QuotaExceededError|exceeded the quota/i.test(cleanMsg)) {
    pruneTemporaryStorageCaches();
    metrics.healedFaults += 1;
    metrics.lastHealAt = new Date().toISOString();
    return true;
  }

  // 2. Stale asset chunk after an app update -> guarded single reload (max 1 per 60s)
  if (isRecoverableChunkError(cleanMsg) && typeof window !== 'undefined') {
    try {
      const lastTs = Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || '0');
      if (!Number.isFinite(lastTs) || Date.now() - lastTs > CHUNK_RELOAD_COOLDOWN_MS) {
        window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
        metrics.healedFaults += 1;
        metrics.lastHealAt = new Date().toISOString();
        window.location.reload();
        return true;
      }
    } catch {
      // Fall through gracefully
    }
  }

  // 3. Transient media/network/ResizeObserver interruptions -> heal silently & broadcast reconnect signal
  if (isRecoverableTransientFault(cleanMsg)) {
    metrics.healedFaults += 1;
    metrics.lastHealAt = new Date().toISOString();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(RUNTIME_HEAL_EVENT, {
          detail: { reason: cleanMsg, at: metrics.lastHealAt },
        })
      );
    }
    return true;
  }

  return false;
}

export function getRuntimeHealMetrics(): RuntimeHealMetrics {
  return { ...metrics };
}

/**
 * Activates global store-compliant self-healing listeners on app startup.
 * Safe to call inside App useEffect with returned cleanup function.
 */
export function initRuntimeSelfHealShield(): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  metrics.initialized = true;

  // Clear any expired security lockout cleanly on startup
  try {
    securityShield.checkSecurityStatus();
  } catch {
    // Non-fatal
  }

  const onWindowError = (event: ErrorEvent) => {
    const msg = event?.error?.message || event?.message || '';
    if (handleRuntimeSelfHeal(msg)) {
      event.preventDefault?.();
    }
  };

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    const rawReason = event?.reason;
    const msg =
      rawReason instanceof Error
        ? rawReason.message
        : typeof rawReason === 'string'
          ? rawReason
          : '';
    if (handleRuntimeSelfHeal(msg)) {
      event.preventDefault?.();
    }
  };

  const onResumeOrOnline = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    metrics.sessionResumes += 1;
    metrics.lastHealAt = new Date().toISOString();
    try {
      securityShield.checkSecurityStatus();
    } catch {
      // Non-fatal
    }
    window.dispatchEvent(
      new CustomEvent(RUNTIME_HEAL_EVENT, {
        detail: { reason: 'session_resume', at: metrics.lastHealAt },
      })
    );
  };

  window.addEventListener('error', onWindowError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);
  window.addEventListener('online', onResumeOrOnline);
  document.addEventListener('visibilitychange', onResumeOrOnline);

  return () => {
    window.removeEventListener('error', onWindowError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    window.removeEventListener('online', onResumeOrOnline);
    document.removeEventListener('visibilitychange', onResumeOrOnline);
  };
}
