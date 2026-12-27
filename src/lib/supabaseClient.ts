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

const REALTIME_SUBSCRIBE_TIMEOUT_MS = 20_000;
const REALTIME_HEARTBEAT_INTERVAL_MS = 15_000;
const REALTIME_BACKOFF_STEPS_MS = [1_500, 3_000, 6_000, 12_000, 20_000, 30_000] as const;

const realtimeLogCooldownMs = new Map<string, number>();
const REALTIME_LOG_DEDUPE_WINDOW_MS = 30_000;

function createQuietRealtimeLogger(): (kind: string, msg: string, data?: unknown) => void {
  return (kind: string, msg: string, data?: unknown) => {
    const cleanKind = String(kind || '').toLowerCase();
    const cleanMsg = String(msg || '');
    const isTransientWsNoise =
      /closed before the connection is established|timed_out|channel_error|connection error|transport/i.test(
        `${cleanKind} ${cleanMsg}`
      );
    if (!isTransientWsNoise && cleanKind !== 'error') {
      return;
    }
    const key = `${cleanKind}|${cleanMsg.slice(0, 80)}`;
    const now = Date.now();
    const lastAt = realtimeLogCooldownMs.get(key) || 0;
    if (now - lastAt < REALTIME_LOG_DEDUPE_WINDOW_MS) {
      return;
    }
    if (realtimeLogCooldownMs.size > 100) {
      realtimeLogCooldownMs.clear();
    }
    realtimeLogCooldownMs.set(key, now);
    console.info('[PKCHAT Realtime] Transient connection retry (backoff active):', {
      kind: cleanKind,
      message: cleanMsg.slice(0, 140),
      ...(data && typeof data === 'object' ? { status: (data as { status?: unknown }).status } : {}),
    });
  };
}

const PROFILES_UPSERT_UNAVAILABLE_SESSION_KEY = 'pkchat_profiles_upsert_unavailable_session_v1';
const SAFE_PROFILES_COLUMNS = new Set<string>([
  'id',
  'email',
  'display_name',
  'full_name',
  'phone',
  'phone_number',
  'phone_country_code',
  'detected_country',
  'avatar_url',
  'iris_verified',
  'eye_verified',
  'photo_verified_at',
  'verification_metadata',
  'about',
  'bio',
  'status_message',
  'country',
  'dial_code',
  'preferred_language',
  'preferred_language_name',
  'date_of_birth',
  'discoverable',
  'last_seen',
  'created_at',
  'updated_at',
]);

let profilesUpsertUnavailableForSession = false;
let profilesUpsertNoticeLogged = false;

function readProfilesUpsertUnavailableForSession(): boolean {
  if (profilesUpsertUnavailableForSession) return true;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (window.sessionStorage.getItem(PROFILES_UPSERT_UNAVAILABLE_SESSION_KEY) === '1') {
        profilesUpsertUnavailableForSession = true;
        return true;
      }
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function markProfilesUpsertUnavailableForSession(reason: string): void {
  profilesUpsertUnavailableForSession = true;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(PROFILES_UPSERT_UNAVAILABLE_SESSION_KEY, '1');
    }
  } catch {
    // ignore storage errors
  }
  if (!profilesUpsertNoticeLogged) {
    profilesUpsertNoticeLogged = true;
    console.info(
      '[PKCHAT Profiles] Remote profiles write returned 400; skipped further profiles POST retries for this session and using local fallback:',
      { reason }
    );
  }
}

export function isProfilesUpsertRemoteAvailable(): boolean {
  return !readProfilesUpsertUnavailableForSession();
}

export function resetProfilesUpsertAvailability(): void {
  profilesUpsertUnavailableForSession = false;
  profilesUpsertNoticeLogged = false;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(PROFILES_UPSERT_UNAVAILABLE_SESSION_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function sanitizeProfilesPayload(
  payload: unknown
): { sanitized: unknown; droppedKeys: string[]; hasAnyField: boolean } {
  const droppedSet = new Set<string>();
  const cleanObject = (obj: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      if (!SAFE_PROFILES_COLUMNS.has(k)) {
        droppedSet.add(k);
        continue;
      }
      out[k] = v;
    }
    return out;
  };
  if (Array.isArray(payload)) {
    const cleaned = payload
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      .map(cleanObject)
      .filter((item) => Object.keys(item).length > 0);
    return {
      sanitized: cleaned,
      droppedKeys: Array.from(droppedSet),
      hasAnyField: cleaned.length > 0,
    };
  }
  if (payload && typeof payload === 'object') {
    const cleaned = cleanObject(payload as Record<string, unknown>);
    return {
      sanitized: cleaned,
      droppedKeys: Array.from(droppedSet),
      hasAnyField: Object.keys(cleaned).length > 0,
    };
  }
  return { sanitized: payload, droppedKeys: [], hasAnyField: true };
}

function buildProfilesFallbackResponse(headers?: HeadersInit): Response {
  let prefer = '';
  try {
    prefer = new Headers(headers).get('prefer') || '';
  } catch {
    prefer = '';
  }
  if (/return=representation/i.test(prefer)) {
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  return new Response(null, { status: 204 });
}

function isProfilesWriteRequest(input: RequestInfo | URL, init?: RequestInit): {
  isMatch: boolean;
  method: string;
} {
  const rawUrl =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const method = String(
    init?.method || (typeof input !== 'string' && !(input instanceof URL) ? input.method : 'GET')
  ).toUpperCase();
  if (method !== 'POST' && method !== 'PATCH' && method !== 'PUT') {
    return { isMatch: false, method };
  }
  try {
    const parsed = new URL(rawUrl);
    return {
      isMatch: /\/rest\/v1\/profiles\/?$/i.test(parsed.pathname),
      method,
    };
  } catch {
    return {
      isMatch: /\/rest\/v1\/profiles(?:\?|$|\/)/i.test(rawUrl),
      method,
    };
  }
}

function createProfilesSafeFetch(): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const { isMatch, method } = isProfilesWriteRequest(input, init);
    if (!isMatch) {
      return globalThis.fetch(input, init);
    }

    const reqHeaders =
      init?.headers || (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined);

    if (!isProfilesUpsertRemoteAvailable()) {
      return buildProfilesFallbackResponse(reqHeaders);
    }

    let nextInit: RequestInit | undefined = init;
    if (typeof init?.body === 'string' && init.body.trim().startsWith('{') || (typeof init?.body === 'string' && init.body.trim().startsWith('['))) {
      try {
        const parsedBody = JSON.parse(init.body);
        const { sanitized, droppedKeys, hasAnyField } = sanitizeProfilesPayload(parsedBody);
        if (!hasAnyField) {
          return buildProfilesFallbackResponse(reqHeaders);
        }
        if (droppedKeys.length > 0) {
          nextInit = { ...init, body: JSON.stringify(sanitized) };
        }
      } catch {
        // leave body intact if not valid JSON
      }
    }

    const response = await globalThis.fetch(input, nextInit);
    if (response.status === 400) {
      let detail = `${method} 400`;
      try {
        const errJson = (await response.clone().json()) as { code?: string; message?: string };
        if (errJson?.code || errJson?.message) {
          detail = `${errJson.code || '400'}: ${String(errJson.message || '').slice(0, 120)}`;
        }
      } catch {
        // ignore JSON parse error on error body
      }
      markProfilesUpsertUnavailableForSession(detail);
      return buildProfilesFallbackResponse(reqHeaders);
    }
    return response;
  };
}

function computeRealtimeReconnectDelayMs(tries: number): number {
  const idx = Math.max(0, Math.min(REALTIME_BACKOFF_STEPS_MS.length - 1, Math.floor(tries) - 1));
  const base = REALTIME_BACKOFF_STEPS_MS[idx];
  const jitter = Math.floor(Math.random() * Math.min(1_000, Math.round(base * 0.2)));
  return base + jitter;
}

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
    global: {
      fetch: createProfilesSafeFetch(),
    },
    auth: {
      storageKey,
      storage: safeStorage,
      flowType: 'pkce',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      timeout: REALTIME_SUBSCRIBE_TIMEOUT_MS,
      heartbeatIntervalMs: REALTIME_HEARTBEAT_INTERVAL_MS,
      reconnectAfterMs: computeRealtimeReconnectDelayMs,
      logger: createQuietRealtimeLogger(),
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
      timeout: REALTIME_SUBSCRIBE_TIMEOUT_MS,
      heartbeatIntervalMs: REALTIME_HEARTBEAT_INTERVAL_MS,
      reconnectAfterMs: computeRealtimeReconnectDelayMs,
      logger: createQuietRealtimeLogger(),
      params: {
        eventsPerSecond: 20,
      },
    },
  });
  alternateClients.set(cacheKey, altClient);
  return altClient;
}

export const supabase: SupabaseClient = getSupabaseClient();
