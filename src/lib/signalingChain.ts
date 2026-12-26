/**
 * PK Chat (com.pkset.app) 5-Step Call Signaling Failover Chain & callId Lock
 *
 * Default configuration:
 *   SIGNALING_CHAIN=1:SUPABASE_URL|1:SUPABASE_ANON_KEY|2:NONE|3:NONE|4:NONE|5:NONE
 *   SIGNALING_TIMEOUT_MS=2500
 *   SIGNALING_LOCK_BY_CALL_ID=true
 *   KEEP_MEDIA_ALIVE_ON_SIGNALING_DROP=true
 *
 * Rules enforced:
 *  1. Strictly try slots 1 -> 2 -> 3 -> 4 -> 5 in order; skip NONE / unconfigured slots.
 *  2. When a slot fails or times out, fully close its connection and timer BEFORE trying the next slot with the same callId.
 *  3. Global callId lock prevents duplicate ringtones or duplicate call screens across parallel signaling paths.
 *  4. When signaling drops while media is active, NEVER end the call or stop media tracks — reconnect silently in background.
 */

export const DEFAULT_SIGNALING_CHAIN =
  '1:SUPABASE_URL|1:SUPABASE_ANON_KEY|2:NONE|3:NONE|4:NONE|5:NONE';
export const DEFAULT_SIGNALING_TIMEOUT_MS = 2500;
export const DEFAULT_SIGNALING_LOCK_BY_CALL_ID = true;
export const DEFAULT_KEEP_MEDIA_ALIVE_ON_SIGNALING_DROP = true;

export type SignalingSlotNumber = 1 | 2 | 3 | 4 | 5;
const SLOT_ORDER: readonly SignalingSlotNumber[] = [1, 2, 3, 4, 5];

export interface SignalingChainSlot {
  slot: SignalingSlotNumber;
  label: string;
  configured: boolean;
  skippedReason?: 'NONE' | 'MISSING_ENV' | 'INVALID_URL';
  rawTokens: string[];
  urlKey?: string;
  anonKeyName?: string;
  url: string;
  anonKey: string;
}

export interface SignalingSlotAttemptResult {
  slot: SignalingSlotNumber;
  ok: boolean;
  skipped?: boolean;
  timedOut?: boolean;
  error?: string;
  elapsedMs: number;
}

export interface SignalingChainResult<T> {
  ok: boolean;
  callId: string;
  activeSlot?: SignalingSlotNumber;
  value?: T;
  error?: string;
  attempts: SignalingSlotAttemptResult[];
}

function readRuntimeEnv(key: string): string {
  const cleanKey = String(key || '').trim();
  if (!cleanKey) return '';

  // Static Vite env reads so bundler replaces standard keys reliably
  if (typeof import.meta !== 'undefined' && import.meta.env) {
    const env = import.meta.env as Record<string, string | undefined>;
    switch (cleanKey) {
      case 'VITE_SUPABASE_URL':
        if (env.VITE_SUPABASE_URL) return env.VITE_SUPABASE_URL.trim();
        break;
      case 'VITE_SUPABASE_PUBLISHABLE_KEY':
        if (env.VITE_SUPABASE_PUBLISHABLE_KEY) return env.VITE_SUPABASE_PUBLISHABLE_KEY.trim();
        break;
      case 'VITE_SUPABASE_ANON_KEY':
        if (env.VITE_SUPABASE_ANON_KEY) return env.VITE_SUPABASE_ANON_KEY.trim();
        break;
      case 'VITE_SIGNALING_CHAIN':
        if (env.VITE_SIGNALING_CHAIN) return env.VITE_SIGNALING_CHAIN.trim();
        break;
      case 'VITE_SIGNALING_TIMEOUT_MS':
        if (env.VITE_SIGNALING_TIMEOUT_MS) return env.VITE_SIGNALING_TIMEOUT_MS.trim();
        break;
      case 'VITE_SIGNALING_LOCK_BY_CALL_ID':
        if (env.VITE_SIGNALING_LOCK_BY_CALL_ID) return env.VITE_SIGNALING_LOCK_BY_CALL_ID.trim();
        break;
      case 'VITE_KEEP_MEDIA_ALIVE_ON_SIGNALING_DROP':
        if (env.VITE_KEEP_MEDIA_ALIVE_ON_SIGNALING_DROP) {
          return env.VITE_KEEP_MEDIA_ALIVE_ON_SIGNALING_DROP.trim();
        }
        break;
      default:
        if (env[cleanKey]) return String(env[cleanKey]).trim();
        break;
    }
  }

  if (typeof process !== 'undefined' && process?.env) {
    const procEnv = process.env as Record<string, string | undefined>;
    if (procEnv[cleanKey]) return String(procEnv[cleanKey]).trim();
  }
  return '';
}

function readBoolConfig(keys: string[], fallback: boolean): boolean {
  for (const key of keys) {
    const raw = readRuntimeEnv(key).toLowerCase();
    if (raw === 'true' || raw === '1' || raw === 'yes') return true;
    if (raw === 'false' || raw === '0' || raw === 'no') return false;
  }
  return fallback;
}

export function getSignalingTimeoutMs(rawOverride?: string | number): number {
  const raw =
    rawOverride !== undefined
      ? String(rawOverride).trim()
      : readRuntimeEnv('VITE_SIGNALING_TIMEOUT_MS') || readRuntimeEnv('SIGNALING_TIMEOUT_MS');
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.max(500, Math.min(15_000, Math.floor(parsed)));
  }
  return DEFAULT_SIGNALING_TIMEOUT_MS;
}

export function isSignalingLockByCallIdEnabled(): boolean {
  return readBoolConfig(
    ['VITE_SIGNALING_LOCK_BY_CALL_ID', 'SIGNALING_LOCK_BY_CALL_ID'],
    DEFAULT_SIGNALING_LOCK_BY_CALL_ID
  );
}

export function isKeepMediaAliveOnSignalingDropEnabled(): boolean {
  return readBoolConfig(
    ['VITE_KEEP_MEDIA_ALIVE_ON_SIGNALING_DROP', 'KEEP_MEDIA_ALIVE_ON_SIGNALING_DROP'],
    DEFAULT_KEEP_MEDIA_ALIVE_ON_SIGNALING_DROP
  );
}

function isLiteralHttpUrl(token: string): boolean {
  return /^https?:\/\//i.test(token.trim());
}

function isLiteralPublicKey(token: string): boolean {
  const clean = token.trim();
  return /^sb_publishable_[A-Za-z0-9_-]+/.test(clean) || /^eyJ[A-Za-z0-9_.-]+/.test(clean);
}

function resolveEnvValueForToken(token: string, slot: SignalingSlotNumber): string {
  const upper = token.trim();
  if (!upper || upper.toUpperCase() === 'NONE') return '';

  // Allow direct literal public URL / publishable key values in SIGNALING_CHAIN
  if (isLiteralHttpUrl(upper) || isLiteralPublicKey(upper)) {
    return upper;
  }

  // For Supabase URL/key tokens, check both VITE_* and plain env names (and publishable key alias)
  if (upper === 'SUPABASE_URL' || upper === 'VITE_SUPABASE_URL') {
    return readRuntimeEnv('VITE_SUPABASE_URL') || readRuntimeEnv('SUPABASE_URL');
  }
  if (
    upper === 'SUPABASE_ANON_KEY' ||
    upper === 'VITE_SUPABASE_ANON_KEY' ||
    upper === 'SUPABASE_PUBLISHABLE_KEY' ||
    upper === 'VITE_SUPABASE_PUBLISHABLE_KEY'
  ) {
    return (
      readRuntimeEnv('VITE_SUPABASE_PUBLISHABLE_KEY') ||
      readRuntimeEnv('VITE_SUPABASE_ANON_KEY') ||
      readRuntimeEnv('SUPABASE_ANON_KEY') ||
      readRuntimeEnv('SUPABASE_PUBLISHABLE_KEY')
    );
  }

  // Slot-specific alternate env keys (e.g., SUPABASE_URL_2 / VITE_SUPABASE_URL_2)
  const direct = readRuntimeEnv(upper) || readRuntimeEnv(`VITE_${upper}`);
  if (direct) return direct;
  if (slot > 1 && !upper.endsWith(`_${slot}`)) {
    return readRuntimeEnv(`${upper}_${slot}`) || readRuntimeEnv(`VITE_${upper}_${slot}`);
  }
  return '';
}

function normalizeHttpOrigin(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // invalid URL
  }
  return '';
}

/**
 * Parses SIGNALING_CHAIN strictly into ordered slots 1 -> 2 -> 3 -> 4 -> 5.
 * Any slot marked NONE or missing credentials is preserved in the list with configured=false
 * so callers skip it deterministically without fabricating endpoints.
 */
export function parseSignalingChain(rawOverride?: string): SignalingChainSlot[] {
  const rawChain = (
    rawOverride !== undefined
      ? rawOverride
      : readRuntimeEnv('VITE_SIGNALING_CHAIN') ||
        readRuntimeEnv('SIGNALING_CHAIN') ||
        DEFAULT_SIGNALING_CHAIN
  ).trim();

  const grouped = new Map<SignalingSlotNumber, string[]>();
  for (const s of SLOT_ORDER) {
    grouped.set(s, []);
  }

  for (const entry of rawChain.split('|')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) continue;
    const slotNum = Number(trimmed.slice(0, colonIdx).trim()) as SignalingSlotNumber;
    const value = trimmed.slice(colonIdx + 1).trim();
    if (!SLOT_ORDER.includes(slotNum)) continue;
    grouped.get(slotNum)?.push(value);
  }

  return SLOT_ORDER.map((slot) => {
    const rawTokens = grouped.get(slot) || [];
    const nonEmptyTokens = rawTokens.filter((t) => t && t.toUpperCase() !== 'NONE');

    if (nonEmptyTokens.length === 0) {
      return {
        slot,
        label: `slot_${slot}:NONE`,
        configured: false,
        skippedReason: 'NONE' as const,
        rawTokens,
        url: '',
        anonKey: '',
      };
    }

    const urlToken = nonEmptyTokens.find((t) => isLiteralHttpUrl(t) || /URL/i.test(t));
    const keyToken = nonEmptyTokens.find(
      (t) => isLiteralPublicKey(t) || /KEY|TOKEN|ANON|PUBLISHABLE/i.test(t)
    );

    const resolvedUrlRaw = urlToken ? resolveEnvValueForToken(urlToken, slot) : '';
    const resolvedKey = keyToken ? resolveEnvValueForToken(keyToken, slot) : '';
    const safeUrl = normalizeHttpOrigin(resolvedUrlRaw);
    const displayUrlLabel =
      urlToken && isLiteralHttpUrl(urlToken) ? safeUrl || 'LITERAL_URL' : urlToken || 'SUPABASE_URL';

    if (!resolvedUrlRaw || !resolvedKey) {
      return {
        slot,
        label: `slot_${slot}:${displayUrlLabel}`,
        configured: false,
        skippedReason: 'MISSING_ENV' as const,
        rawTokens,
        urlKey: urlToken,
        anonKeyName: keyToken,
        url: safeUrl,
        anonKey: resolvedKey,
      };
    }

    if (!safeUrl) {
      return {
        slot,
        label: `slot_${slot}:${displayUrlLabel}`,
        configured: false,
        skippedReason: 'INVALID_URL' as const,
        rawTokens,
        urlKey: urlToken,
        anonKeyName: keyToken,
        url: '',
        anonKey: resolvedKey,
      };
    }

    return {
      slot,
      label: `slot_${slot}:${displayUrlLabel}`,
      configured: true,
      rawTokens,
      urlKey: urlToken,
      anonKeyName: keyToken,
      url: safeUrl,
      anonKey: resolvedKey,
    };
  });
}

export function getActiveSignalingSlots(rawOverride?: string): SignalingChainSlot[] {
  return parseSignalingChain(rawOverride).filter((s) => s.configured);
}

/**
 * Runs an async signaling operation strictly across slots 1 -> 2 -> 3 -> 4 -> 5.
 * Skips NONE/unconfigured slots.
 * On each failure/timeout, invokes cleanup() completely BEFORE moving to the next slot
 * with the exact same callId.
 */
export async function runSignalingChainAttempt<T>(params: {
  callId: string;
  operation: string;
  timeoutMs?: number;
  slots?: SignalingChainSlot[];
  attempt: (
    slot: SignalingChainSlot,
    signal: AbortSignal,
    registerCleanup: (cleanupFn: () => void | Promise<void>) => void
  ) => Promise<{ ok: boolean; value?: T; error?: string }>;
}): Promise<SignalingChainResult<T>> {
  const timeoutMs = getSignalingTimeoutMs(params.timeoutMs);
  const allSlots = params.slots || parseSignalingChain();
  const attempts: SignalingSlotAttemptResult[] = [];

  for (const slot of allSlots) {
    if (!slot.configured) {
      attempts.push({
        slot: slot.slot,
        ok: false,
        skipped: true,
        error: slot.skippedReason || 'NONE',
        elapsedMs: 0,
      });
      continue;
    }

    const startMs = Date.now();
    const controller = new AbortController();
    const cleanups: Array<() => void | Promise<void>> = [];
    let cleanedUp = false;
    let timer: ReturnType<typeof globalThis.setTimeout> | null = null;

    const runCleanups = async () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (timer !== null) {
        globalThis.clearTimeout(timer);
        timer = null;
      }
      if (!controller.signal.aborted) {
        try {
          controller.abort();
        } catch {
          // ignore abort errors
        }
      }
      while (cleanups.length > 0) {
        const fn = cleanups.pop();
        if (!fn) continue;
        try {
          await fn();
        } catch {
          // ignore per-slot cleanup errors so failover always proceeds
        }
      }
    };

    const registerCleanup = (fn: () => void | Promise<void>) => {
      if (cleanedUp) {
        try {
          void fn();
        } catch {
          // ignore
        }
        return;
      }
      cleanups.push(fn);
    };

    let timedOut = false;
    try {
      const outcome = await Promise.race<{ ok: boolean; value?: T; error?: string }>([
        params.attempt(slot, controller.signal, registerCleanup),
        new Promise<{ ok: boolean; error: string }>((resolve) => {
          timer = globalThis.setTimeout(() => {
            timedOut = true;
            timer = null;
            resolve({
              ok: false,
              error: `Signaling slot ${slot.slot} timed out after ${timeoutMs}ms (${params.operation})`,
            });
          }, timeoutMs);
        }),
      ]);

      if (timer !== null) {
        globalThis.clearTimeout(timer);
        timer = null;
      }

      if (outcome.ok) {
        attempts.push({
          slot: slot.slot,
          ok: true,
          elapsedMs: Date.now() - startMs,
        });
        return {
          ok: true,
          callId: params.callId,
          activeSlot: slot.slot,
          value: outcome.value,
          attempts,
        };
      }

      await runCleanups();
      const errMsg =
        outcome.error || `Signaling slot ${slot.slot} failed (${params.operation})`;
      attempts.push({
        slot: slot.slot,
        ok: false,
        timedOut,
        error: errMsg,
        elapsedMs: Date.now() - startMs,
      });
      console.warn(
        `[PKCHAT SignalingChain] callId=${params.callId} op=${params.operation} slot=${slot.slot} failed (${timedOut ? 'TIMEOUT' : 'ERROR'}): ${errMsg} -> trying next slot`
      );
    } catch (err) {
      await runCleanups();
      const errMsg =
        err instanceof Error
          ? err.message
          : `Signaling slot ${slot.slot} threw (${params.operation})`;
      attempts.push({
        slot: slot.slot,
        ok: false,
        timedOut,
        error: errMsg,
        elapsedMs: Date.now() - startMs,
      });
      console.warn(
        `[PKCHAT SignalingChain] callId=${params.callId} op=${params.operation} slot=${slot.slot} error: ${errMsg} -> trying next slot`
      );
    }
  }

  const lastFailure = [...attempts].reverse().find((a) => !a.skipped);
  return {
    ok: false,
    callId: params.callId,
    error:
      lastFailure?.error ||
      `No configured signaling slot succeeded for callId=${params.callId} (${params.operation}).`,
    attempts,
  };
}

export interface ManagedChainSubscriptionOptions {
  callId: string;
  timeoutMs?: number;
  slots?: SignalingChainSlot[];
  onConnected?: (slot: SignalingChainSlot) => void;
  onAllFailed?: (summary: string) => void;
  onReconnecting?: (slot: SignalingChainSlot, attempt: number) => void;
  connectSlot: (
    slot: SignalingChainSlot,
    controls: {
      isCurrent: () => boolean;
      reportReady: () => void;
      reportFailed: (error?: string, droppedAfterReady?: boolean) => void;
    }
  ) => () => void;
}

/**
 * Coordinates a persistent call signaling subscription across slots 1 -> 2 -> 3 -> 4 -> 5.
 *  - Skips NONE / unconfigured slots strictly in order.
 *  - Fully closes the failed slot's connection & timeout timer before moving to the next slot with the same callId.
 *  - When a connected slot drops mid-call, keeps media alive (never calls hangup) and reconnects silently in background.
 */
export function subscribeWithSignalingChain(
  options: ManagedChainSubscriptionOptions
): () => void {
  const timeoutMs = getSignalingTimeoutMs(options.timeoutMs);
  const allSlots = options.slots || parseSignalingChain();
  const activeSlots = allSlots.filter((s) => s.configured);

  let disposed = false;
  let slotCursor = 0;
  let attemptGen = 0;
  let reconnectAttempts = 0;
  let currentCleanup: (() => void) | null = null;
  let currentSlotTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let retryBackoffTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let reportedInitialOutcome = false;

  const clearSlotResources = () => {
    if (currentSlotTimer !== null) {
      globalThis.clearTimeout(currentSlotTimer);
      currentSlotTimer = null;
    }
    if (currentCleanup) {
      const fn = currentCleanup;
      currentCleanup = null;
      try {
        fn();
      } catch {
        // ignore close errors during slot failover
      }
    }
  };

  const clearRetryTimer = () => {
    if (retryBackoffTimer !== null) {
      globalThis.clearTimeout(retryBackoffTimer);
      retryBackoffTimer = null;
    }
  };

  const scheduleBackgroundRestart = (delayMs: number) => {
    if (disposed || retryBackoffTimer !== null) return;
    retryBackoffTimer = globalThis.setTimeout(() => {
      retryBackoffTimer = null;
      if (disposed) return;
      slotCursor = 0;
      connectNextSlot();
    }, delayMs);
  };

  const connectNextSlot = () => {
    if (disposed) return;
    clearSlotResources();
    clearRetryTimer();

    if (activeSlots.length === 0) {
      if (!reportedInitialOutcome) {
        reportedInitialOutcome = true;
        options.onAllFailed?.(
          `No configured signaling slots available for callId=${options.callId}.`
        );
      }
      return;
    }

    if (slotCursor >= activeSlots.length) {
      reconnectAttempts += 1;
      const msg = `All configured signaling slots failed for callId=${options.callId} (cycle ${reconnectAttempts}).`;
      console.warn(`[PKCHAT SignalingChain] ${msg} — keeping call media alive & retrying in background.`);
      if (!reportedInitialOutcome) {
        reportedInitialOutcome = true;
        options.onAllFailed?.(msg);
      }
      const backoffMs = Math.min(4000, 600 + reconnectAttempts * 450);
      scheduleBackgroundRestart(backoffMs);
      return;
    }

    const slot = activeSlots[slotCursor];
    slotCursor += 1;
    const gen = ++attemptGen;
    let settled = false;
    let wasReady = false;

    const isCurrent = () => !disposed && gen === attemptGen;

    const advanceAfterFailure = (reason: string, droppedAfterReady: boolean) => {
      if (!isCurrent()) return;
      settled = true;
      attemptGen += 1; // invalidate any late callbacks from the closing slot
      clearSlotResources();

      if (droppedAfterReady && isKeepMediaAliveOnSignalingDropEnabled()) {
        console.warn(
          `[PKCHAT SignalingChain] callId=${options.callId} slot=${slot.slot} dropped mid-call (${reason}) — keeping media alive & reconnecting in background`
        );
        options.onReconnecting?.(slot, reconnectAttempts + 1);
        // Retry strictly from slot 1 -> 2 -> 3 -> 4 -> 5 after a brief settle
        slotCursor = 0;
        scheduleBackgroundRestart(650);
        return;
      }

      console.warn(
        `[PKCHAT SignalingChain] callId=${options.callId} slot=${slot.slot} failed (${reason}) — closed slot & advancing with same callId`
      );
      connectNextSlot();
    };

    currentSlotTimer = globalThis.setTimeout(() => {
      currentSlotTimer = null;
      if (!isCurrent() || settled || wasReady) return;
      advanceAfterFailure(`timeout_${timeoutMs}ms`, false);
    }, timeoutMs);

    try {
      const cleanup = options.connectSlot(slot, {
        isCurrent,
        reportReady: () => {
          if (!isCurrent() || wasReady) return;
          wasReady = true;
          settled = true;
          reconnectAttempts = 0;
          if (currentSlotTimer !== null) {
            globalThis.clearTimeout(currentSlotTimer);
            currentSlotTimer = null;
          }
          reportedInitialOutcome = true;
          console.log(
            `[PKCHAT SignalingChain] callId=${options.callId} CONNECTED via slot=${slot.slot} (${slot.label})`
          );
          options.onConnected?.(slot);
        },
        reportFailed: (error, droppedAfterReady = false) => {
          if (!isCurrent()) return;
          advanceAfterFailure(error || 'channel_error', droppedAfterReady || wasReady);
        },
      });
      if (isCurrent()) {
        currentCleanup = cleanup;
      } else {
        try {
          cleanup();
        } catch {
          // ignore
        }
      }
    } catch (err) {
      advanceAfterFailure(
        err instanceof Error ? err.message : 'connect_exception',
        false
      );
    }
  };

  const handleOnline = () => {
    if (disposed) return;
    reconnectAttempts = 0;
    if (!currentCleanup) {
      slotCursor = 0;
      connectNextSlot();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
  }

  connectNextSlot();

  return () => {
    disposed = true;
    attemptGen += 1;
    clearRetryTimer();
    clearSlotResources();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
    }
  };
}

// ============================================================================
// Global callId Lock (Prevents Duplicate Ringtone & Duplicate Call Screen)
// ============================================================================

const MAX_HANDLED_CALL_IDS = 120;
const handledCallIds = new Set<string>();
const activeMediaCallIds = new Set<string>();
let activeRingtoneCallId: string | null = null;
let activeScreenCallId: string | null = null;
const inFlightActionCallIds = new Set<string>();

function normalizeCallId(callId?: string | null): string {
  return String(callId || '').trim().slice(0, 128);
}

export function markCallHandled(callId?: string | null): void {
  const id = normalizeCallId(callId);
  if (!id) return;
  handledCallIds.add(id);
  if (handledCallIds.size > MAX_HANDLED_CALL_IDS) {
    const oldest = handledCallIds.values().next().value;
    if (oldest) handledCallIds.delete(oldest);
  }
}

export function isCallHandled(callId?: string | null): boolean {
  const id = normalizeCallId(callId);
  if (!id) return false;
  return handledCallIds.has(id);
}

export function tryAcquireCallRingtoneLock(callId?: string | null): boolean {
  const id = normalizeCallId(callId);
  if (!id) return false;
  if (!isSignalingLockByCallIdEnabled()) {
    activeRingtoneCallId = id;
    return true;
  }
  if (handledCallIds.has(id) || activeMediaCallIds.has(id)) {
    return false;
  }
  // If this exact callId is already ringing, suppress duplicate ringtone restart
  if (activeRingtoneCallId === id) {
    return false;
  }
  // Do not interrupt another ringing call screen with a duplicate ringtone
  if (activeRingtoneCallId && activeRingtoneCallId !== id) {
    return false;
  }
  activeRingtoneCallId = id;
  return true;
}

export function isCallRingtoneLocked(callId?: string | null): boolean {
  const id = normalizeCallId(callId);
  if (!id) return false;
  return activeRingtoneCallId === id;
}

export function releaseCallRingtoneLock(callId?: string | null): void {
  const id = normalizeCallId(callId);
  if (!id || activeRingtoneCallId === id) {
    activeRingtoneCallId = null;
  }
}

export function tryAcquireCallScreenLock(callId?: string | null): boolean {
  const id = normalizeCallId(callId);
  if (!id) return false;
  if (!isSignalingLockByCallIdEnabled()) {
    activeScreenCallId = id;
    return true;
  }
  if (activeScreenCallId === id) {
    return true; // idempotent for the exact same call screen
  }
  if (activeScreenCallId && activeScreenCallId !== id) {
    return false;
  }
  activeScreenCallId = id;
  return true;
}

export function isCallScreenLockedByOther(callId?: string | null): boolean {
  const id = normalizeCallId(callId);
  if (!id || !isSignalingLockByCallIdEnabled()) return false;
  return Boolean(activeScreenCallId && activeScreenCallId !== id);
}

export function getActiveLockedCallScreenId(): string | null {
  return activeScreenCallId;
}

export function releaseCallScreenLock(callId?: string | null): void {
  const id = normalizeCallId(callId);
  if (!id || activeScreenCallId === id) {
    activeScreenCallId = null;
  }
}

export function tryAcquireCallActionLock(callId?: string | null): boolean {
  const id = normalizeCallId(callId);
  if (!id) return false;
  if (inFlightActionCallIds.has(id)) return false;
  inFlightActionCallIds.add(id);
  return true;
}

export function releaseCallActionLock(callId?: string | null): void {
  const id = normalizeCallId(callId);
  if (!id) return;
  inFlightActionCallIds.delete(id);
}

export function setCallMediaActive(callId?: string | null, active = true): void {
  const id = normalizeCallId(callId);
  if (!id) return;
  if (active) {
    activeMediaCallIds.add(id);
    // Once media is live, release any stale ringtone lock for this call
    releaseCallRingtoneLock(id);
  } else {
    activeMediaCallIds.delete(id);
  }
}

export function isCallMediaActive(callId?: string | null): boolean {
  const id = normalizeCallId(callId);
  if (!id) return false;
  return activeMediaCallIds.has(id);
}

export function hasAnyActiveCallMedia(): boolean {
  return activeMediaCallIds.size > 0;
}
export interface TurnIceConfigInput {
  stunUrls?: string[];
  turnUrls?: string[];
  username?: string;
  credential?: string;
}

export function buildPkRtcConfiguration(input: TurnIceConfigInput): RTCConfiguration {
  const iceServers: RTCIceServer[] = [];
  const stunUrls = (input.stunUrls || ['stun:stun.l.google.com:19302']).filter(Boolean);
  if (stunUrls.length > 0) {
    iceServers.push({ urls: stunUrls });
  }
  const turnUrls = (input.turnUrls || []).filter(Boolean);
  if (turnUrls.length > 0 && input.username && input.credential) {
    iceServers.push({
      urls: turnUrls,
      username: input.username,
      credential: input.credential,
    });
  }
  return {
    iceServers,
    iceTransportPolicy: 'all',
    bundlePolicy: 'max-bundle',
  };
}

export async function attachIceRecovery(
  pc: RTCPeerConnection,
  onRestartOffer: (offer: RTCSessionDescriptionInit) => Promise<void> | void,
  onNetworkDegraded?: (state: string) => void
): Promise<void> {
  let restarting = false;

  const triggerRestart = async (reason: string) => {
    if (restarting || pc.signalingState === 'closed') return;
    restarting = true;
    onNetworkDegraded?.(reason);
    try {
      if (typeof pc.restartIce === 'function') {
        pc.restartIce();
      }
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      if (pc.localDescription) {
        await onRestartOffer(pc.localDescription.toJSON());
      }
    } catch {
      // Ignore transient signaling errors during network switch
    } finally {
      window.setTimeout(() => {
        restarting = false;
      }, 2500);
    }
  };

  pc.addEventListener('iceconnectionstatechange', () => {
    const state = pc.iceConnectionState;
    if (state === 'failed' || state === 'disconnected') {
      void triggerRestart(`ice_${state}`);
    }
  });

  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed') {
      void triggerRestart('conn_failed');
    }
  });
}

export async function applyAdaptiveVideoBitrate(
  pc: RTCPeerConnection,
  networkHint?: string
): Promise<void> {
  const hint = (networkHint || '').toLowerCase();
  const isVerySlow = hint.includes('2g') || hint.includes('slow-2g') || hint.includes('3g');
  const maxBitrate = isVerySlow ? 150_000 : 900_000;

  for (const sender of pc.getSenders()) {
    if (sender.track?.kind !== 'video') continue;
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) continue;
    params.encodings = params.encodings.map((enc) => ({
      ...enc,
      maxBitrate,
      scaleResolutionDownBy: isVerySlow ? 3 : 1.5,
    }));
    try {
      await sender.setParameters(params);
    } catch {
      // Ignore if browser rejects parameter update
    }
  }
}

export async function toggleMidCallCamera(
  pc: RTCPeerConnection,
  localStream: MediaStream,
  sendSignal: (payload: { type: 'video-state'; enabled: boolean }) => void,
  onLocalVideo: (enabled: boolean) => void,
  networkHint?: string
): Promise<boolean> {
  const existingTrack = localStream.getVideoTracks()[0];

  if (existingTrack && existingTrack.enabled) {
    existingTrack.enabled = false;
    onLocalVideo(false);
    sendSignal({ type: 'video-state', enabled: false });
    return false;
  }

  const hint = (networkHint || '').toLowerCase();
  const lowBandwidth = hint.includes('2g') || hint.includes('slow-2g');

  const videoTrack =
    existingTrack ||
    (
      await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: lowBandwidth ? 320 : 640 },
          height: { ideal: lowBandwidth ? 240 : 480 },
          frameRate: { ideal: lowBandwidth ? 12 : 24, max: 30 },
        },
        audio: false,
      })
    ).getVideoTracks()[0];

  if (!existingTrack) {
    localStream.addTrack(videoTrack);
    const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (sender) {
      await sender.replaceTrack(videoTrack);
    } else {
      pc.addTrack(videoTrack, localStream);
    }
  } else {
    videoTrack.enabled = true;
  }

  await applyAdaptiveVideoBitrate(pc, networkHint);
  onLocalVideo(true);
  sendSignal({ type: 'video-state', enabled: true });
  return true;
}