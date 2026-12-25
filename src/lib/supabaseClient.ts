import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const VOICE_MESSAGES_BUCKET = 'voice-messages';
export const CHAT_MEDIA_BUCKET = 'chat-media';
export const MEDIA_BUCKET = 'media';
export const PROFILE_PHOTOS_BUCKET = 'profile-photos';
export const EYE_VERIFICATION_BUCKET = 'eye-verification';
export const STATUSES_BUCKET = 'statuses';

function readStaticViteEnv(key: string): string | undefined {
  if (typeof import.meta === 'undefined' || !import.meta.env) return undefined;
  switch (key) {
    case 'VITE_SUPABASE_URL':
      return import.meta.env.VITE_SUPABASE_URL;
    case 'VITE_SUPABASE_PUBLISHABLE_KEY':
      return import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    case 'VITE_SUPABASE_ANON_KEY':
      return import.meta.env.VITE_SUPABASE_ANON_KEY;
    default:
      return (import.meta.env as Record<string, string | undefined>)[key];
  }
}

function readOptionalEnv(key: string): string {
  const metaVal = readStaticViteEnv(key);
  const procEnv =
    typeof process !== 'undefined' && process?.env
      ? (process.env as Record<string, string | undefined>)
      : {};
  return (metaVal || procEnv[key] || '').trim();
}

export interface SupabaseConfigStatus {
  url: string;
  anonKey: string;
  hasExplicitEnv: boolean;
  error: string | null;
}

let missingConfigWarned = false;

export function getSupabaseConfigStatus(): SupabaseConfigStatus {
  const envUrl = readOptionalEnv('VITE_SUPABASE_URL') || readOptionalEnv('SUPABASE_URL');
  const envKey =
    readOptionalEnv('VITE_SUPABASE_PUBLISHABLE_KEY') ||
    readOptionalEnv('VITE_SUPABASE_ANON_KEY') ||
    readOptionalEnv('SUPABASE_ANON_KEY') ||
    readOptionalEnv('SUPABASE_PUBLISHABLE_KEY');
  const hasExplicitEnv = Boolean(envUrl && envKey);

  const rawUrl = envUrl;
  const rawKey = envKey;

  let safeUrl = '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      safeUrl = parsed.origin;
    }
  } catch {
    safeUrl = '';
  }

  const resolvedKey = (rawKey || '').trim();
  if (!safeUrl || !resolvedKey) {
    const msg =
      'Supabase configuration missing: set VITE_SUPABASE_URL / SUPABASE_URL and VITE_SUPABASE_ANON_KEY / SUPABASE_ANON_KEY.';
    if (!missingConfigWarned && typeof window !== 'undefined') {
      missingConfigWarned = true;
      console.warn('[PKCHAT Auth]', msg);
    }
    return { url: safeUrl, anonKey: resolvedKey, hasExplicitEnv, error: msg };
  }

  return {
    url: safeUrl,
    anonKey: resolvedKey,
    hasExplicitEnv,
    error: null,
  };
}

export function isSupabaseConfigured(): boolean {
  const status = getSupabaseConfigStatus();
  return Boolean(status.url && status.anonKey && !status.error);
}

export function getSupabaseConfig(): { url: string; anonKey: string; publishableKey: string } {
  const status = getSupabaseConfigStatus();
  return {
    url: status.url,
    anonKey: status.anonKey,
    publishableKey: status.anonKey,
  };
}

function readJwtIssuerOrigin(token: string | undefined | null): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : '';
    if (!decoded) return null;
    const payload = JSON.parse(decoded) as { iss?: unknown };
    if (typeof payload.iss !== 'string' || !payload.iss) return null;
    return new URL(payload.iss).origin;
  } catch {
    return null;
  }
}

export function isAccessTokenForCurrentProject(accessToken: string | undefined | null): boolean {
  const issOrigin = readJwtIssuerOrigin(accessToken);
  if (!issOrigin) return true; // non-JWT or opaque token — let Supabase server verify
  try {
    const currentOrigin = new URL(getSupabaseConfig().url).origin;
    return issOrigin === currentOrigin;
  } catch {
    return true;
  }
}

function getScopedAuthStorageKey(projectUrl: string): string {
  try {
    const ref = new URL(projectUrl).hostname.split('.')[0].replace(/[^a-zA-Z0-9_-]/g, '');
    if (ref) return `pkchat_supabase_auth_${ref}_v1`;
  } catch {
    // fallback below
  }
  return 'pkchat_supabase_auth_v1';
}

function reconcileLegacyAuthStorage(targetUrl: string, scopedKey: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const legacyKey = 'pkchat_supabase_auth_v1';
  if (scopedKey === legacyKey) return;
  try {
    const legacyRaw = window.localStorage.getItem(legacyKey);
    if (!legacyRaw) return;
    const parsed = JSON.parse(legacyRaw) as { access_token?: string; currentSession?: { access_token?: string } };
    const token = parsed?.access_token || parsed?.currentSession?.access_token || '';
    const issOrigin = readJwtIssuerOrigin(token);
    const targetOrigin = new URL(targetUrl).origin;
    if (issOrigin && issOrigin === targetOrigin && !window.localStorage.getItem(scopedKey)) {
      window.localStorage.setItem(scopedKey, legacyRaw);
      console.log('[PKCHAT Auth] Migrated matching session to project-scoped storage key:', scopedKey);
    } else if (issOrigin && issOrigin !== targetOrigin) {
      console.warn(
        '[PKCHAT Auth] Purged stale session from previous Supabase project:',
        issOrigin,
        '→ active project:',
        targetOrigin
      );
    }
    window.localStorage.removeItem(legacyKey);
  } catch {
    try {
      window.localStorage.removeItem(legacyKey);
    } catch {
      // ignore
    }
  }
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;
  const status = getSupabaseConfigStatus();
  const url = status.url;
  const anonKey = status.anonKey;
  const storageKey = getScopedAuthStorageKey(url);
  reconcileLegacyAuthStorage(url, storageKey);
  const safeStorage =
    typeof window !== 'undefined'
      ? {
          getItem: (key: string): string | null => {
            try {
              return window.localStorage ? window.localStorage.getItem(key) : null;
            } catch {
              return null;
            }
          },
          setItem: (key: string, value: string): void => {
            try {
              if (window.localStorage) window.localStorage.setItem(key, value);
            } catch {
              // ignore storage quota/restrictions
            }
          },
          removeItem: (key: string): void => {
            try {
              if (window.localStorage) window.localStorage.removeItem(key);
            } catch {
              // ignore storage access restrictions
            }
          },
        }
      : undefined;
  cachedClient = createClient(
    url || 'https://placeholder.invalid',
    anonKey || 'missing-supabase-anon-key',
    {
    auth: {
      storageKey,
      storage: safeStorage,
      flowType: 'pkce',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 20,
      },
    },
  });
  return cachedClient;
}

const alternateClients = new Map<string, SupabaseClient>();

/**
 * Returns the primary Supabase client when credentials match slot 1, or a cached
 * dedicated client for alternate signaling chain slots (2-5) without interfering
 * with primary auth session storage.
 */
export function getSupabaseClientForCredentials(url: string, anonKey: string): SupabaseClient {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  const cleanKey = String(anonKey || '').trim();
  const primary = getSupabaseConfigStatus();
  if (
    !cleanUrl ||
    !cleanKey ||
    (primary.url && cleanUrl === primary.url.replace(/\/+$/, '') && cleanKey === primary.anonKey)
  ) {
    return getSupabaseClient();
  }
  const cacheKey = `${cleanUrl}::${cleanKey.slice(0, 16)}::${cleanKey.length}`;
  const existing = alternateClients.get(cacheKey);
  if (existing) return existing;
  const altClient = createClient(cleanUrl, cleanKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: {
      params: {
        eventsPerSecond: 20,
      },
    },
  });
  alternateClients.set(cacheKey, altClient);
  return altClient;
}

export const supabase: SupabaseClient = getSupabaseClient();
