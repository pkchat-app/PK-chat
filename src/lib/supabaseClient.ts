import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://qhyicdzlwtfhpaeglxfs.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable__eLJklMSBFXq_jXt42hZvA_Xwb9MaGn';

export const VOICE_MESSAGES_BUCKET = 'voice-messages';
export const CHAT_MEDIA_BUCKET = 'chat-media';
export const PROFILE_PHOTOS_BUCKET = 'profile-photos';
export const EYE_VERIFICATION_BUCKET = 'eye-verification';
export const STATUSES_BUCKET = 'statuses';

function readOptionalEnv(key: string): string {
  const metaEnv =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
  const procEnv =
    typeof process !== 'undefined' && process?.env
      ? (process.env as Record<string, string | undefined>)
      : {};
  return (metaEnv[key] || procEnv[key] || '').trim();
}

export function getSupabaseConfig(): { url: string; anonKey: string; publishableKey: string } {
  const rawUrl = readOptionalEnv('VITE_SUPABASE_URL') || DEFAULT_SUPABASE_URL;
  const rawKey =
    readOptionalEnv('VITE_SUPABASE_PUBLISHABLE_KEY') ||
    readOptionalEnv('VITE_SUPABASE_ANON_KEY') ||
    DEFAULT_SUPABASE_PUBLISHABLE_KEY;

  let safeUrl = DEFAULT_SUPABASE_URL;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') {
      safeUrl = parsed.origin;
    }
  } catch {
    safeUrl = DEFAULT_SUPABASE_URL;
  }

  const resolvedKey = rawKey || DEFAULT_SUPABASE_PUBLISHABLE_KEY;
  return {
    url: safeUrl,
    anonKey: resolvedKey,
    publishableKey: resolvedKey,
  };
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;
  const { url, anonKey } = getSupabaseConfig();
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
  cachedClient = createClient(url, anonKey, {
    auth: {
      storageKey: 'pkchat_supabase_auth_v1',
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

export const supabase: SupabaseClient = getSupabaseClient();
