export interface AuthRequiredEventDetail {
  reason?: string;
  actionLabel?: string;
  messageId?: string;
  forceOpen?: boolean;
}

export const AUTH_REQUIRED_EVENT = 'pkchat-auth-required';
export const AUTH_RECOVERED_EVENT = 'pkchat-auth-recovered';
export const AUTH_DISMISSED_EVENT = 'pkchat-auth-dismissed';

type PendingActionCallback = () => void | Promise<unknown>;

let refreshInFlight: Promise<{
  ok: boolean;
  sessionUid: string;
  accessToken: string;
  error?: string;
}> | null = null;
let autoRefreshAttemptedOnce = false;

export function isSessionExpired(): boolean {
  return false;
}

export function isAuthModalDismissedByUser(): boolean {
  return true;
}

export function hasAutoRefreshAttemptedOnce(): boolean {
  return autoRefreshAttemptedOnce;
}

export function resetAuthLoopGuardsOnSignIn(): void {
  autoRefreshAttemptedOnce = false;
  refreshInFlight = null;
}

export function enqueuePendingAction(_key: string, _run: PendingActionCallback): void {
  // Silent background sync mode — no modal queue needed.
}

export function flushPendingActionQueue(): number {
  return 0;
}

export function clearPendingActionsAndDismiss(): void {
  autoRefreshAttemptedOnce = false;
  refreshInFlight = null;
}

/**
 * Deduplicates concurrent silent background refresh attempts without
 * looping or surfacing any Session Expired UI modal.
 */
export async function runGuardedSessionRefresh(
  runner: () => Promise<{
    ok: boolean;
    sessionUid: string;
    accessToken: string;
    error?: string;
  }>,
  options?: { manual?: boolean }
): Promise<{
  ok: boolean;
  sessionUid: string;
  accessToken: string;
  error?: string;
  skipped?: boolean;
}> {
  if (options?.manual !== true && autoRefreshAttemptedOnce) {
    return {
      ok: false,
      sessionUid: '',
      accessToken: '',
      skipped: true,
    };
  }
  if (refreshInFlight) {
    return refreshInFlight;
  }
  if (options?.manual !== true) {
    autoRefreshAttemptedOnce = true;
  }
  refreshInFlight = (async () => {
    try {
      const result = await runner();
      if (result.ok) {
        autoRefreshAttemptedOnce = false;
      }
      return result;
    } catch {
      return { ok: false, sessionUid: '', accessToken: '' };
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export function dispatchAuthRequiredEvent(_detail: AuthRequiredEventDetail): void {
  // Disabled: PKCHAT sends messages optimistically and syncs Supabase silently in the background.
}

export function dispatchAuthRecoveredEvent(): void {
  resetAuthLoopGuardsOnSignIn();
}

export function AuthReloginModal() {
  return null;
}
