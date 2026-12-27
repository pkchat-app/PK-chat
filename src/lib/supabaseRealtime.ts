import type { RealtimeChannel } from '@supabase/supabase-js';
import type {
  CallRecord,
  ChatMessage,
  PhoneDirectoryEntry,
  StatusReactionRecord,
  StatusUpdate,
  StatusViewerRecord,
} from '../types/pkchat';
import {
  CHAT_MEDIA_BUCKET,
  EYE_VERIFICATION_BUCKET,
  getSupabaseClient,
  getSupabaseClientForCredentials,
  isAccessTokenForCurrentProject,
  MEDIA_BUCKET,
  PROFILE_PHOTOS_BUCKET,
  STATUSES_BUCKET,
  VOICE_MESSAGES_BUCKET,
} from './supabaseClient';
import {
  getSignalingTimeoutMs,
  isCallMediaActive,
  isKeepMediaAliveOnSignalingDropEnabled,
  parseSignalingChain,
  runSignalingChainAttempt,
  subscribeWithSignalingChain,
  type SignalingChainSlot,
} from './signalingChain';
import { sanitizeLocalPhoneNumber } from './pkLocalProfile';
import { isVipFounderFreeNumber } from './subscriptionBilling';
import { isPreseededNonUserSosNumber } from './countryEmergencyCleanup';
import {
  isValidFaceDescriptor,
  type RegisteredPhotoAccount,
} from './photoFaceMatcher';
import {
  buildLightweightServerPayload,
  sanitizeServerMediaRef,
} from './lightweightScaleHooks';
import { resolveApiUrl } from './api';
import {
  dispatchAuthRequiredEvent,
  runGuardedSessionRefresh,
} from '../components/AuthReloginModal';

export async function refreshSupabaseSessionDetailed(options?: { manual?: boolean }): Promise<{
  ok: boolean;
  sessionUid: string;
  accessToken: string;
  error?: string;
  skipped?: boolean;
}> {
  return runGuardedSessionRefresh(
    async () => {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client.auth.refreshSession();
        const session = data?.session;
        if (error || !session?.user?.id || !session?.access_token) {
          const errText = error?.message || 'Unable to refresh Supabase session token.';
          console.warn('[PKCHAT Auth] refreshSession failed (max 1 auto-attempt):', errText);
          return { ok: false, sessionUid: '', accessToken: '', error: errText };
        }
        try {
          client.realtime.setAuth(session.access_token);
        } catch {
          // ignore realtime auth sync errors
        }
        console.log('[PKCHAT Auth] refreshSession succeeded; Realtime auth token updated for UID:', session.user.id);
        return { ok: true, sessionUid: session.user.id, accessToken: session.access_token };
      } catch (err) {
        const errText = err instanceof Error ? err.message : String(err || 'Session refresh failed.');
        console.warn('[PKCHAT Auth] refreshSession threw:', errText);
        return { ok: false, sessionUid: '', accessToken: '', error: errText };
      }
    },
    options
  );
}

export type SupabaseCallSignalEvent =
  | 'incoming-call'
  | 'call-ringing-ack'
  | 'call-accepted'
  | 'call-declined'
  | 'call-ended'
  | 'webrtc-offer'
  | 'webrtc-answer'
  | 'ice-candidate'
  | 'call-language-sync'
  | 'call-speech-turn';

export type ChatActivityKind = 'typing' | 'recording' | 'idle';

export interface ChatActivityEvent {
  chatId: string;
  userId: string;
  userName?: string;
  activity: ChatActivityKind;
  ts: number;
}

export interface SupabaseCallSpeechTurnPayload {
  turnId: string;
  sequenceId: number;
  senderId: string;
  speakerName: string;
  originalText: string;
  speakerLanguageCode?: string;
  sentAtIso?: string;
}

export interface SupabaseCallLanguageSyncPayload {
  senderId: string;
  languageCode: string;
  languageName?: string;
  country?: string;
  sentAtIso?: string;
}

export interface SupabaseCallSignalPayload {
  callId: string;
  senderId: string;
  callerId?: string;
  callerName?: string;
  callerPhone?: string;
  targetName?: string;
  targetPhone?: string;
  participantIds?: string[];
  callType?: 'audio' | 'video';
  sourceLanguage?: string;
  targetLanguage?: string;
  durationSeconds?: number;
  offerSdp?: string;
  answerSdp?: string;
  candidate?: string;
  languageCode?: string;
  languageName?: string;
  country?: string;
  turnId?: string;
  sequenceId?: number;
  originalText?: string;
  speakerName?: string;
  speakerLanguageCode?: string;
  sentAtIso?: string;
}

export interface SupabaseUserPhoneProfile {
  uid: string;
  phoneNumber: string;
  fullName: string;
  country: string;
  dialCode: string;
  preferredLanguage: string;
  preferredLanguageName: string;
  discoverable: boolean;
  updatedAtIso: string;
}

interface SupabaseMessageRow {
  message_id?: string;
  id?: string;
  chat_id?: string;
  room_id?: string | null;
  conversation_id?: string | null;
  chat_type?: string;
  participant_ids?: string[] | null;
  sender_id?: string;
  sender_name?: string;
  sender_language?: string;
  message_type?: string;
  msg_type?: string;
  original_text?: string;
  content?: string | null;
  text?: string | null;
  body?: string | null;
  message?: string | null;
  decrypted_text?: string | null;
  decryptedText?: string | null;
  effect?: string | null;
  metadata?: Record<string, unknown> | null;
  encrypted_payload?: string | null;
  iv?: string | null;
  sender_key_id?: string | null;
  recipient_key_id?: string | null;
  media_url?: string | null;
  audio_url?: string | null;
  storage_path?: string | null;
  storage_bucket?: string | null;
  media_name?: string | null;
  media_mime_type?: string | null;
  media_size?: number | null;
  media_duration?: number | null;
  thumbnail_url?: string | null;
  reply_to_id?: string | null;
  reply_to_text?: string | null;
  reply_to_sender?: string | null;
  occasion_key?: string | null;
  delivered_to?: string[] | null;
  read_by?: string[] | null;
  lat?: number | null;
  lng?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number | null;
  maps_url?: string | null;
  expires_at?: string | null;
  created_at?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  return UUID_REGEX.test(value.trim());
}

const resolvedConversationUuidCache = new Map<string, string>();

async function resolveConversationUuidFromSupabase(
  client: ReturnType<typeof getSupabaseClient>,
  params: {
    rawKey: string;
    sessionUid: string;
    participantIds: string[];
    chatType: 'direct' | 'group';
  }
): Promise<string | null> {
  const cleanKey = String(params.rawKey || '').trim();
  if (isValidUuid(cleanKey)) return cleanKey;

  const sortedParticipants = Array.from(
    new Set([params.sessionUid, ...params.participantIds].filter(Boolean))
  ).sort();
  const participantCacheKey = `${params.chatType}:${sortedParticipants.join('|')}`;

  if (cleanKey && resolvedConversationUuidCache.has(cleanKey)) {
    return resolvedConversationUuidCache.get(cleanKey)!;
  }
  if (resolvedConversationUuidCache.has(participantCacheKey)) {
    const cached = resolvedConversationUuidCache.get(participantCacheKey)!;
    if (cleanKey) resolvedConversationUuidCache.set(cleanKey, cached);
    return cached;
  }

  const cacheAndReturn = (uuid: string): string => {
    if (cleanKey) resolvedConversationUuidCache.set(cleanKey, uuid);
    resolvedConversationUuidCache.set(participantCacheKey, uuid);
    return uuid;
  };

  const extractUuidFromRow = (row: Record<string, unknown> | null | undefined): string | null => {
    if (!row || typeof row !== 'object') return null;
    for (const key of ['id', 'conversation_id', 'room_id']) {
      const val = row[key];
      if (typeof val === 'string' && isValidUuid(val)) return val.trim();
    }
    return null;
  };

  // 1. Lookup existing conversation row by participant_ids membership (avoids passing `chat_` into UUID columns)
  try {
    const { data, error } = await client
      .from('conversations')
      .select('*')
      .contains('participant_ids', [params.sessionUid])
      .limit(50);

    if (!error && Array.isArray(data)) {
      const matched = data.find((row) => {
        const rec = (row || {}) as Record<string, unknown>;
        const rowParts = Array.isArray(rec.participant_ids)
          ? rec.participant_ids.filter((p): p is string => typeof p === 'string').sort()
          : [];
        if (rowParts.length === sortedParticipants.length && rowParts.every((p, i) => p === sortedParticipants[i])) {
          return true;
        }
        return false;
      });
      const uuid = extractUuidFromRow(matched as Record<string, unknown> | undefined);
      if (uuid) return cacheAndReturn(uuid);
    } else if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
      return null;
    }
  } catch {
    // continue to fallback lookup / create
  }

  // 2. Fallback lookup for non-UUID text key column (`chat_id` or `slug`) when `conversations` table uses one
  if (cleanKey && !isValidUuid(cleanKey)) {
    try {
      const { data, error } = await client
        .from('conversations')
        .select('id')
        .eq('chat_id', cleanKey)
        .maybeSingle();
      if (!error && data) {
        const uuid = extractUuidFromRow(data as Record<string, unknown>);
        if (uuid) return cacheAndReturn(uuid);
      }
    } catch {
      // ignore if column missing or UUID-typed
    }
  }

  // 3. Create a canonical conversation row so DB generates a real UUID (strip unknown optional cols on PGRST204)
  try {
    const insertPayload: Record<string, unknown> = omitNullishFields({
      chat_type: params.chatType === 'group' ? 'group' : 'direct',
      is_group: params.chatType === 'group',
      participant_ids: sortedParticipants,
      created_by: params.sessionUid,
      updated_at: new Date().toISOString(),
    });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { data, error } = await client
        .from('conversations')
        .insert(insertPayload)
        .select('id')
        .single();
      if (!error && data) {
        const uuid = extractUuidFromRow(data as Record<string, unknown>);
        if (uuid) return cacheAndReturn(uuid);
        break;
      }
      if (error && (error.code === '42P01' || error.code === 'PGRST205' || error.code === '42501')) {
        return null;
      }
      if (error && (error.code === 'PGRST204' || error.code === '42703')) {
        const missingCol = extractMissingColumnName(String(error.message || ''));
        if (missingCol && missingCol in insertPayload) {
          delete insertPayload[missingCol];
          continue;
        }
      }
      break;
    }
  } catch {
    // ignore create error and let caller handle gracefully
  }

  return null;
}

function omitNullishFields<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === null || value === undefined) continue;
    clean[key] = value;
  }
  return clean as Partial<T>;
}

function extractMissingColumnName(errMsg: string): string | null {
  const pgrstMatch = errMsg.match(/Could not find the '([^']+)' column/i);
  if (pgrstMatch?.[1]) return pgrstMatch[1].trim();
  const pgMatch = errMsg.match(/column\s+"?([a-zA-Z0-9_]+)"?\s+of\s+relation/i);
  if (pgMatch?.[1]) return pgMatch[1].trim();
  const pgSimple = errMsg.match(/column\s+"?([a-zA-Z0-9_]+)"?\s+does not exist/i);
  if (pgSimple?.[1]) return pgSimple[1].trim();
  return null;
}

const MAX_VOICE_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_VOICE_MIME_TYPES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/aac',
]);

export function sanitizeSupabaseChannelKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);
}

export function isValidHttpsMediaUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeAudioMimeType(raw?: string, urlHint?: string): string {
  const base = String(raw || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (base === 'audio/mp4' || base === 'audio/x-m4a' || base === 'audio/m4a' || base === 'audio/aac') {
    return 'audio/mp4';
  }
  if (base === 'audio/webm' || base === 'video/webm') {
    return 'audio/webm';
  }
  if (base && base !== 'application/octet-stream' && ALLOWED_VOICE_MIME_TYPES.has(base)) {
    return base;
  }
  const cleanUrl = String(urlHint || '').split('?')[0].toLowerCase();
  if (cleanUrl.endsWith('.m4a') || cleanUrl.endsWith('.mp4') || cleanUrl.endsWith('.aac')) {
    return 'audio/mp4';
  }
  if (cleanUrl.endsWith('.ogg') || cleanUrl.endsWith('.opus')) {
    return 'audio/ogg';
  }
  if (cleanUrl.endsWith('.mp3')) {
    return 'audio/mpeg';
  }
  if (cleanUrl.endsWith('.wav')) {
    return 'audio/wav';
  }
  return 'audio/webm';
}

export function audioExtensionForMime(mime: string): string {
  if (mime === 'audio/ogg') return 'ogg';
  if (mime === 'audio/mp4' || mime === 'audio/aac') return 'm4a';
  if (mime === 'audio/mpeg') return 'mp3';
  if (mime === 'audio/wav') return 'wav';
  return 'webm';
}

/**
 * Syncs the user's phone number and basic profile to Supabase `user_profiles` table
 * (silently falling back to localStorage when offline or before table creation).
 */
export async function savePhoneProfileToSupabase(
  profile: SupabaseUserPhoneProfile
): Promise<{ synced: boolean }> {
  const cleanPhone = sanitizeLocalPhoneNumber(profile.phoneNumber);
  const safeUid = sanitizeSupabaseChannelKey(profile.uid);
  if (!safeUid || !cleanPhone) return { synced: false };

  const row = {
    uid: safeUid,
    phone_number: cleanPhone,
    full_name: String(profile.fullName || cleanPhone || 'Friend').trim().slice(0, 100),
    country: String(profile.country || 'Sri Lanka').trim().slice(0, 80),
    dial_code: String(profile.dialCode || '+94').trim().slice(0, 12),
    preferred_language: String(profile.preferredLanguage || 'en').trim().slice(0, 16),
    preferred_language_name: String(profile.preferredLanguageName || 'English').trim().slice(0, 64),
    discoverable: Boolean(profile.discoverable),
    updated_at: profile.updatedAtIso || new Date().toISOString(),
  };

  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('user_profiles')
      .upsert(row, { onConflict: 'uid' });
    // Also mirror phone & discoverable fields cleanly into unified `public.profiles`
    const { error: profErr } = await client.from('profiles').upsert(
      {
        id: safeUid,
        display_name: row.full_name,
        full_name: row.full_name,
        phone_number: cleanPhone,
        country: row.country,
        dial_code: row.dial_code,
        preferred_language: row.preferred_language,
        preferred_language_name: row.preferred_language_name,
        discoverable: row.discoverable,
        updated_at: row.updated_at,
      },
      { onConflict: 'id' }
    );
    return { synced: !error || !profErr };
  } catch {
    return { synced: false };
  }
}

/**
 * Fetches a previously saved phone profile from Supabase `user_profiles` (falling back cleanly to `profiles`).
 */
export async function fetchPhoneProfileFromSupabase(
  uid: string
): Promise<SupabaseUserPhoneProfile | null> {
  const safeUid = sanitizeSupabaseChannelKey(uid);
  if (!safeUid || safeUid === 'pkchat_local_user') return null;
  try {
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData?.session?.user?.id) return null;

    const { data, error } = await client
      .from('user_profiles')
      .select('uid,phone_number,full_name,country,dial_code,preferred_language,preferred_language_name,discoverable,updated_at')
      .eq('uid', safeUid)
      .maybeSingle();
    if (!error && data && typeof data.phone_number === 'string') {
      const cleanPhone = sanitizeLocalPhoneNumber(data.phone_number);
      if (cleanPhone) {
        return {
          uid: safeUid,
          phoneNumber: cleanPhone,
          fullName: String(data.full_name || cleanPhone || 'Friend').slice(0, 100),
          country: String(data.country || 'Sri Lanka').slice(0, 80),
          dialCode: String(data.dial_code || '+94').slice(0, 12),
          preferredLanguage: String(data.preferred_language || 'en').slice(0, 16),
          preferredLanguageName: String(data.preferred_language_name || 'English').slice(0, 64),
          discoverable: data.discoverable !== false,
          updatedAtIso: String(data.updated_at || new Date().toISOString()),
        };
      }
    }

    const { data: pData, error: pErr } = await client
      .from('profiles')
      .select('id,phone_number,display_name,country,dial_code,preferred_language,preferred_language_name,updated_at')
      .eq('id', safeUid)
      .maybeSingle();
    if (pErr || !pData || typeof pData.phone_number !== 'string') return null;
    const cleanPhone = sanitizeLocalPhoneNumber(pData.phone_number);
    if (!cleanPhone) return null;
    return {
      uid: safeUid,
      phoneNumber: cleanPhone,
      fullName: String(pData.display_name || cleanPhone || 'Friend').slice(0, 100),
      country: String(pData.country || 'Sri Lanka').slice(0, 80),
      dialCode: String(pData.dial_code || '+94').slice(0, 12),
      preferredLanguage: String(pData.preferred_language || 'en').slice(0, 16),
      preferredLanguageName: String(pData.preferred_language_name || 'English').slice(0, 64),
      discoverable: true,
      updatedAtIso: String(pData.updated_at || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export async function lookupPhoneProfileInSupabase(
  phoneRaw: string
): Promise<PhoneDirectoryEntry | null> {
  const cleanPhone = sanitizeLocalPhoneNumber(phoneRaw);
  if (!cleanPhone) return null;
  try {
    const client = getSupabaseClient();
    const { data, error } = await client.rpc('find_user_by_phone', {
      search_phone: cleanPhone,
    });
    if (error || !data) return null;
    const match = Array.isArray(data)
      ? (data[0] as { id?: string; display_name?: string } | undefined)
      : (data as { id?: string; display_name?: string });
    const matchedId = String(match?.id || '').trim();
    if (!matchedId) return null;
    return {
      phoneHash: sanitizeSupabaseChannelKey(cleanPhone),
      userId: matchedId,
      fullName: String(match?.display_name || cleanPhone || 'Friend').trim().slice(0, 100),
      country: '',
      preferredLanguage: 'en',
      preferredLanguageName: 'English',
      discoverable: true,
    };
  } catch {
    return null;
  }
}

export interface SupabaseProfileRecord {
  uid: string;
  displayName: string;
  email?: string;
  phoneNumber?: string;
  phoneCountryCode?: string;
  detectedCountry?: string;
  avatarUrl?: string;
  irisVerified?: boolean;
  eyeVerified?: boolean;
  eyePhotoUrl?: string;
  eyeDescriptor?: unknown;
  photoVerifiedAtIso?: string;
  verificationMetadata?: Record<string, unknown>;
  about?: string;
  bio?: string;
  statusMessage?: string;
  country?: string;
  dialCode?: string;
  preferredLanguage?: string;
  preferredLanguageName?: string;
  dateOfBirth?: string;
  faceScanUrl?: string;
  eyeHash?: string;
  phoneE164?: string;
  countryCodeLocked?: string;
  onboardingCompleted?: boolean;
  accountDeleted?: boolean;
  lastSeenIso?: string;
  updatedAtIso?: string;
}

export const DELETED_ACCOUNT_BLOCKS_STORAGE_KEY = 'pk_deleted_account_blocks_v1';

interface DeletedAccountBlockEntry {
  uid?: string;
  email?: string;
  deletedAtIso: string;
}

function readDeletedAccountBlocks(): DeletedAccountBlockEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(DELETED_ACCOUNT_BLOCKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DeletedAccountBlockEntry[]) : [];
  } catch {
    return [];
  }
}

export function recordDeletedAccountBlock(params: { uid?: string; email?: string }): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const uid = String(params.uid || '').trim();
  const email = String(params.email || '').trim().toLowerCase();
  if (!uid && !email) return;
  try {
    const existing = readDeletedAccountBlocks();
    const alreadyExists = existing.some(
      (entry) => (uid && entry.uid === uid) || (email && entry.email === email)
    );
    if (!alreadyExists) {
      const next = [
        ...existing,
        {
          ...(uid ? { uid } : {}),
          ...(email ? { email } : {}),
          deletedAtIso: new Date().toISOString(),
        },
      ].slice(-100);
      window.localStorage.setItem(DELETED_ACCOUNT_BLOCKS_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Non-fatal storage restriction
  }
}

export function isAccountPermanentlyDeleted(params: { uid?: string; email?: string }): boolean {
  const uid = String(params.uid || '').trim();
  const email = String(params.email || '').trim().toLowerCase();
  if (!uid && !email) return false;
  const blocks = readDeletedAccountBlocks();
  return blocks.some(
    (entry) => (uid && entry.uid === uid) || (email && entry.email === email)
  );
}

/**
 * Computes a deterministic, non-reversible SHA-256 hex digest of an eye descriptor
 * so `profiles.eye_hash` can be stored additively without exposing raw biometric vectors.
 */
export async function computeEyeHashHex(descriptor: unknown): Promise<string | undefined> {
  if (!descriptor || typeof descriptor !== 'object') return undefined;
  try {
    const canonical = JSON.stringify(descriptor);
    if (!canonical || canonical === '{}') return undefined;
    const enc = new TextEncoder().encode(canonical);
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', enc);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Non-fatal fallback
  }
  return undefined;
}

const PROFILE_PHOTO_BUCKETS = [PROFILE_PHOTOS_BUCKET, CHAT_MEDIA_BUCKET] as const;
const MAX_EYE_PHOTO_UPLOAD_BYTES = 2 * 1024 * 1024;
const ALLOWED_EYE_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DEFAULT_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const EYE_SIGNED_URL_TTL_SECONDS = 60 * 60; // 1 hour

const KNOWN_STORAGE_BUCKETS = [
  VOICE_MESSAGES_BUCKET,
  MEDIA_BUCKET,
  CHAT_MEDIA_BUCKET,
  STATUSES_BUCKET,
  PROFILE_PHOTOS_BUCKET,
  EYE_VERIFICATION_BUCKET,
] as const;

/**
 * Normalizes a Supabase Storage object path by removing leading slashes and
 * stripping any duplicate bucket name prefix(es).
 */
export function normalizeStoragePath(bucket: string, rawPath?: string | null): string {
  const cleanBucket = String(bucket || '').trim().replace(/^\/+|\/+$/g, '');
  let cleanPath = String(rawPath || '').trim().replace(/^\/+/, '');
  if (!cleanPath) return '';
  if (cleanBucket) {
    const prefix = `${cleanBucket}/`;
    while (cleanPath.startsWith(prefix)) {
      cleanPath = cleanPath.slice(prefix.length).replace(/^\/+/, '');
    }
  }
  return cleanPath;
}

export function parseSupabaseStorageRef(
  rawUrlOrPath?: string | null,
  fallbackBucket = VOICE_MESSAGES_BUCKET
): { bucket: string; path: string } | null {
  const raw = String(rawUrlOrPath || '').trim();
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return null;

  const urlMatch = raw.match(
    /\/storage\/v1\/object\/(?:sign|public|authenticated)\/([^/?#]+)\/([^?#]+)/i
  );
  if (urlMatch) {
    const bucket = decodeURIComponent(urlMatch[1]).trim();
    const rawObjectPath = decodeURIComponent(urlMatch[2]).trim();
    const path = normalizeStoragePath(bucket, rawObjectPath);
    return bucket && path ? { bucket, path } : null;
  }

  if (/^https?:\/\//i.test(raw)) {
    return null;
  }

  const trimmed = raw.replace(/^\/+/, '');
  for (const knownBucket of KNOWN_STORAGE_BUCKETS) {
    if (trimmed.startsWith(`${knownBucket}/`)) {
      return {
        bucket: knownBucket,
        path: normalizeStoragePath(knownBucket, trimmed),
      };
    }
  }

  const cleanBucket = String(fallbackBucket || VOICE_MESSAGES_BUCKET).trim();
  const cleanPath = normalizeStoragePath(cleanBucket, trimmed);
  return cleanBucket && cleanPath ? { bucket: cleanBucket, path: cleanPath } : null;
}

export async function createSignedStorageUrl(
  bucket: string,
  objectPath: string,
  expiresInSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS
): Promise<string | null> {
  const cleanBucket = String(bucket || '').trim().replace(/^\/+|\/+$/g, '');
  const cleanPath = normalizeStoragePath(cleanBucket, objectPath);
  if (!cleanBucket || !cleanPath) return null;
  try {
    const client = getSupabaseClient();
    const { data, error } = await client.storage
      .from(cleanBucket)
      .createSignedUrl(cleanPath, Math.max(60, Math.min(60 * 60 * 24 * 7, expiresInSeconds)));
    if (!error && data?.signedUrl && isValidHttpsMediaUrl(data.signedUrl)) {
      return data.signedUrl;
    }
    if (error) {
      console.warn('[PKCHAT Storage] createSignedUrl failed:', cleanBucket, cleanPath, error.message);
    }
  } catch {
    // Non-fatal
  }
  return null;
}

async function resolveUploadedStorageUrl(
  bucket: string,
  objectPath: string,
  expiresInSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS
): Promise<string | null> {
  const cleanBucket = String(bucket || '').trim().replace(/^\/+|\/+$/g, '');
  const cleanPath = normalizeStoragePath(cleanBucket, objectPath);
  if (!cleanBucket || !cleanPath) return null;
  const signed = await createSignedStorageUrl(cleanBucket, cleanPath, expiresInSeconds);
  if (signed) return signed;
  try {
    const client = getSupabaseClient();
    const { data } = client.storage.from(cleanBucket).getPublicUrl(cleanPath);
    if (data?.publicUrl && isValidHttpsMediaUrl(data.publicUrl)) {
      return data.publicUrl;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

/**
 * Returns audio_url directly if already a playable URL (https/http/data:audio/blob),
 * or resolves Supabase Storage public URL synchronously via getPublicUrl when given a path.
 */
export function getDirectVoiceAudioUrl(params: {
  audioUrl?: string | null;
  rawUrl?: string | null;
  storagePath?: string | null;
  storageBucket?: string | null;
}): string {
  const candidates = [params.audioUrl, params.rawUrl].map((v) => String(v || '').trim()).filter(Boolean);
  for (const candidate of candidates) {
    if (
      /^https?:\/\//i.test(candidate) ||
      candidate.startsWith('data:audio/') ||
      candidate.startsWith('blob:')
    ) {
      return candidate;
    }
  }

  const pathCandidate = String(params.storagePath || candidates[0] || '').trim();
  if (!pathCandidate) return '';

  const parsed = parseSupabaseStorageRef(
    pathCandidate,
    params.storageBucket || VOICE_MESSAGES_BUCKET
  );
  if (!parsed) return '';

  try {
    const client = getSupabaseClient();
    const { data } = client.storage.from(parsed.bucket).getPublicUrl(parsed.path);
    return data?.publicUrl && isValidHttpsMediaUrl(data.publicUrl) ? data.publicUrl : '';
  } catch {
    return '';
  }
}

/**
 * Generates a fresh signed URL for private buckets (or verified public URL for public buckets)
 * when playing or retrying a voice note. Handles expired signed URLs and duplicate bucket prefixes.
 */
export async function resolveFreshVoicePlaybackUrl(params: {
  rawUrl?: string | null;
  storagePath?: string | null;
  storageBucket?: string | null;
  expiresInSeconds?: number;
}): Promise<string | null> {
  const rawUrl = String(params.rawUrl || '').trim();
  if (rawUrl.startsWith('data:audio/') || rawUrl.startsWith('blob:')) {
    return rawUrl;
  }

  const parsedFromPath = parseSupabaseStorageRef(
    params.storagePath,
    params.storageBucket || VOICE_MESSAGES_BUCKET
  );
  const parsedFromUrl = parseSupabaseStorageRef(
    rawUrl,
    params.storageBucket || VOICE_MESSAGES_BUCKET
  );
  const ref = parsedFromPath || parsedFromUrl;

  if (!ref) {
    return isValidHttpsMediaUrl(rawUrl) ? rawUrl : null;
  }

  const ttl = params.expiresInSeconds ?? 60 * 60;
  const bucketsToTry = Array.from(
    new Set([ref.bucket, params.storageBucket || '', VOICE_MESSAGES_BUCKET, MEDIA_BUCKET, CHAT_MEDIA_BUCKET].filter(Boolean))
  );
  const client = getSupabaseClient();

  for (const bucket of bucketsToTry) {
    const cleanPath = normalizeStoragePath(bucket, ref.path);
    if (!cleanPath) continue;
    const signed = await createSignedStorageUrl(bucket, cleanPath, ttl);
    if (signed) return signed;
    try {
      const { data } = client.storage.from(bucket).getPublicUrl(cleanPath);
      const candidatePublic = data?.publicUrl;
      if (candidatePublic && isValidHttpsMediaUrl(candidatePublic)) {
        const probe = await fetch(candidatePublic, { method: 'HEAD' }).catch(() => null);
        if (probe && probe.ok) {
          return candidatePublic;
        }
      }
    } catch {
      // Try next bucket
    }
  }

  return isValidHttpsMediaUrl(rawUrl) ? rawUrl : null;
}

export function buildEyeVerificationStoragePath(uid: string): string {
  const safeUid = sanitizeSupabaseChannelKey(uid);
  return safeUid ? `${safeUid}/eye.jpg` : '';
}

function normalizeEyePhotoPathForDb(uid: string, raw?: string | null): string | undefined {
  const safeUid = sanitizeSupabaseChannelKey(uid);
  if (!safeUid) return undefined;
  const trimmed = String(raw || '').trim();
  if (!trimmed) return undefined;
  // Never store a public/signed HTTP URL or inline data URL in eye_verification.eye_photo_url;
  // always store ONLY the private storage object path `<uid>/eye.jpg`.
  if (trimmed.startsWith(`${safeUid}/`) && !trimmed.includes('..') && !/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith(`${EYE_VERIFICATION_BUCKET}/${safeUid}/`)) {
    return trimmed.slice(EYE_VERIFICATION_BUCKET.length + 1);
  }
  return buildEyeVerificationStoragePath(safeUid);
}

export async function getSignedEyeVerificationPhotoUrl(
  storagePath: string,
  expiresInSeconds = EYE_SIGNED_URL_TTL_SECONDS
): Promise<string | null> {
  const trimmed = String(storagePath || '').trim().replace(/^\/+/, '');
  if (!trimmed || /^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:')) return null;
  const cleanPath = trimmed.startsWith(`${EYE_VERIFICATION_BUCKET}/`)
    ? trimmed.slice(EYE_VERIFICATION_BUCKET.length + 1)
    : trimmed;
  return createSignedStorageUrl(EYE_VERIFICATION_BUCKET, cleanPath, expiresInSeconds);
}

/**
 * Uploads a live-captured Eye Verification photo EXCLUSIVELY to the private `eye-verification`
 * bucket at `<uid>/eye.jpg`. Never writes eye photos to `profile-photos` and never returns a
 * public URL (reads strictly via `createSignedUrl`).
 */
export async function uploadEyeVerificationPhotoToSupabase(params: {
  uid: string;
  dataUrl: string;
}): Promise<{ storagePath: string; signedUrl: string } | null> {
  const safeUid = sanitizeSupabaseChannelKey(params.uid);
  const raw = (params.dataUrl || '').trim();
  if (!safeUid || !raw) return null;

  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(raw);
  if (!match) return null;

  const normalizedMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  if (!ALLOWED_EYE_PHOTO_MIMES.has(normalizedMime)) return null;

  try {
    const binary = atob(match[2]);
    if (!binary.length || binary.length > MAX_EYE_PHOTO_UPLOAD_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    const storagePath = buildEyeVerificationStoragePath(safeUid);
    const client = getSupabaseClient();

    const { error } = await client.storage
      .from(EYE_VERIFICATION_BUCKET)
      .upload(storagePath, blob, {
        contentType: 'image/jpeg',
        cacheControl: '3600',
        upsert: true,
      });
    if (error) return null;

    const signedUrl = await getSignedEyeVerificationPhotoUrl(storagePath, EYE_SIGNED_URL_TTL_SECONDS);
    if (!signedUrl) return null;

    return {
      storagePath,
      signedUrl,
    };
  } catch {
    return null;
  }
}

export async function saveEyeVerificationToSupabase(params: {
  uid: string;
  eyeDescriptor?: unknown;
  eyePhotoPath?: string | null;
  photoVerifiedAtIso?: string;
  verificationMetadata?: Record<string, unknown>;
}): Promise<{ synced: boolean; storagePath?: string }> {
  const safeUid = sanitizeSupabaseChannelKey(params.uid);
  if (!safeUid) return { synced: false };

  const cleanPath = normalizeEyePhotoPathForDb(safeUid, params.eyePhotoPath);
  if (!params.eyeDescriptor && !cleanPath) return { synced: false };

  const nowIso = new Date().toISOString();
  const row: Record<string, unknown> = {
    user_id: safeUid,
    ...(params.eyeDescriptor ? { eye_descriptor: params.eyeDescriptor } : {}),
    ...(cleanPath ? { eye_photo_url: cleanPath } : {}),
    photo_verified_at: params.photoVerifiedAtIso || nowIso,
    ...(params.verificationMetadata ? { verification_metadata: params.verificationMetadata } : {}),
    updated_at: nowIso,
  };

  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('eye_verification')
      .upsert(row, { onConflict: 'user_id' });
    return { synced: !error, storagePath: cleanPath };
  } catch {
    return { synced: false, storagePath: cleanPath };
  }
}

export async function fetchEyeVerificationFromSupabase(uid: string): Promise<{
  userId: string;
  eyeDescriptor: unknown;
  eyePhotoPath?: string;
  signedPhotoUrl?: string;
  photoVerifiedAtIso?: string;
} | null> {
  const safeUid = sanitizeSupabaseChannelKey(uid);
  if (!safeUid) return null;
  try {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('eye_verification')
      .select('user_id, eye_descriptor, eye_photo_url, photo_verified_at')
      .eq('user_id', safeUid)
      .maybeSingle();
    if (error || !data) return null;
    const rawPath = typeof data.eye_photo_url === 'string' ? data.eye_photo_url.trim() : '';
    const eyePhotoPath = rawPath ? normalizeEyePhotoPathForDb(safeUid, rawPath) : undefined;
    const signedPhotoUrl = eyePhotoPath
      ? (await getSignedEyeVerificationPhotoUrl(eyePhotoPath, EYE_SIGNED_URL_TTL_SECONDS)) || undefined
      : undefined;
    return {
      userId: String(data.user_id || safeUid),
      eyeDescriptor: data.eye_descriptor ?? null,
      eyePhotoPath,
      signedPhotoUrl,
      photoVerifiedAtIso: typeof data.photo_verified_at === 'string' ? data.photo_verified_at : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Uploads Eye Verification photos strictly to private bucket `eye-verification` at `<uid>/eye.jpg`
 * (NEVER `profile-photos`), and uploads standard avatar/cover photos to private `profile-photos`
 * under `<uid>/<kind>_...` returning signed URLs via `createSignedUrl`.
 */
export async function uploadVerifiedEyePhotoToSupabaseStorage(params: {
  uid: string;
  dataUrl: string;
  kind?: 'eye' | 'avatar' | 'cover';
}): Promise<{ publicUrl: string; storagePath: string } | null> {
  const safeUid = sanitizeSupabaseChannelKey(params.uid);
  const raw = (params.dataUrl || '').trim();
  if (!safeUid || !raw) return null;

  if (!params.kind || params.kind === 'eye') {
    const eyeUpload = await uploadEyeVerificationPhotoToSupabase({
      uid: safeUid,
      dataUrl: raw,
    });
    if (!eyeUpload) return null;
    return {
      publicUrl: eyeUpload.signedUrl,
      storagePath: eyeUpload.storagePath,
    };
  }

  if (isValidHttpsMediaUrl(raw)) {
    return { publicUrl: raw, storagePath: '' };
  }

  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(raw);
  if (!match) return null;

  const normalizedMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  if (!ALLOWED_EYE_PHOTO_MIMES.has(normalizedMime)) return null;

  try {
    const binary = atob(match[2]);
    if (!binary.length || binary.length > MAX_EYE_PHOTO_UPLOAD_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: normalizedMime });
    const ext = normalizedMime === 'image/png' ? 'png' : normalizedMime === 'image/webp' ? 'webp' : 'jpg';
    const prefix = params.kind === 'cover' ? 'cover' : 'avatar';
    // Path starts with `<uid>/` so `(storage.foldername(name))[1] = auth.uid()::text` passes strictly
    const objectKey = `${safeUid}/${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
    const client = getSupabaseClient();

    for (const bucket of PROFILE_PHOTO_BUCKETS) {
      try {
        const { error } = await client.storage.from(bucket).upload(objectKey, blob, {
          contentType: normalizedMime,
          cacheControl: '3600',
          upsert: true,
        });
        if (error) continue;
        const signedUrl = await createSignedStorageUrl(bucket, objectKey, DEFAULT_SIGNED_URL_TTL_SECONDS);
        if (signedUrl) {
          return {
            publicUrl: signedUrl,
            storagePath: `${bucket}/${objectKey}`,
          };
        }
      } catch {
        // Try next bucket
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return null;
}

function sanitizeSafeAvatarForDb(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (isValidHttpsMediaUrl(trimmed)) return trimmed;
  if (trimmed.startsWith('data:image/') && trimmed.length <= 280000) return trimmed;
  return undefined;
}

function stripBiometricsFromMetadata(
  meta?: Record<string, unknown>
): Record<string, unknown> | undefined {
  if (!meta || typeof meta !== 'object') return undefined;
  const clean: Record<string, unknown> = { ...meta };
  delete clean.eyeDescriptor;
  delete clean.faceDescriptor;
  delete clean.eyePhotoUrl;
  delete clean.eye_descriptor;
  delete clean.eye_photo_url;
  return clean;
}

/**
 * Saves or updates a user's editable profile (Display Name, Phone Number, About, Photo)
 * to Supabase `profiles` table (with zero biometric columns), and stores `eye_descriptor` +
 * private path (`<uid>/eye.jpg`) strictly in the owner-only `eye_verification` table.
 */
export async function saveProfileToSupabase(
  profile: SupabaseProfileRecord
): Promise<{ synced: boolean }> {
  const safeUid = sanitizeSupabaseChannelKey(profile.uid);
  if (!safeUid) return { synced: false };

  const cleanPhone = profile.phoneNumber ? sanitizeLocalPhoneNumber(profile.phoneNumber) : '';
  const cleanName = String(profile.displayName || cleanPhone || 'Friend').trim().slice(0, 100);
  const safeAvatar = sanitizeSafeAvatarForDb(profile.avatarUrl);
  const nowIso = profile.updatedAtIso || new Date().toISOString();

  let synced = false;
  try {
    const client = getSupabaseClient();
    const cleanPhoneCountryCode = String(
      profile.phoneCountryCode || profile.dialCode || ''
    )
      .trim()
      .slice(0, 12);
    const cleanDetectedCountry = String(profile.detectedCountry || profile.country || '')
      .trim()
      .slice(0, 80);
    const cleanDob =
      typeof profile.dateOfBirth === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(profile.dateOfBirth.trim())
        ? profile.dateOfBirth.trim()
        : '';
    const baseSafeMetadata = stripBiometricsFromMetadata(profile.verificationMetadata);
    const cleanPhoneE164 = profile.phoneE164
      ? sanitizeLocalPhoneNumber(profile.phoneE164)
      : cleanPhone;
    const cleanCountryCodeLocked = String(
      profile.countryCodeLocked || cleanPhoneCountryCode || ''
    )
      .trim()
      .slice(0, 12);
    const cleanFaceScanUrl = profile.faceScanUrl
      ? normalizeEyePhotoPathForDb(safeUid, profile.faceScanUrl) ||
        sanitizeSafeAvatarForDb(profile.faceScanUrl)
      : profile.eyePhotoUrl
        ? normalizeEyePhotoPathForDb(safeUid, profile.eyePhotoUrl)
        : undefined;
    const cleanEyeHash =
      typeof profile.eyeHash === 'string' && /^[a-f0-9]{16,128}$/i.test(profile.eyeHash.trim())
        ? profile.eyeHash.trim().toLowerCase()
        : undefined;
    const safeMetadata: Record<string, unknown> | undefined =
      cleanDob ||
      cleanPhoneE164 ||
      cleanCountryCodeLocked ||
      cleanFaceScanUrl ||
      cleanEyeHash ||
      typeof profile.onboardingCompleted === 'boolean'
        ? {
            ...(baseSafeMetadata || {}),
            ...(cleanDob ? { private_dob: cleanDob } : {}),
            ...(cleanPhoneE164 ? { phone_e164: cleanPhoneE164 } : {}),
            ...(cleanCountryCodeLocked ? { country_code_locked: cleanCountryCodeLocked } : {}),
            ...(cleanFaceScanUrl ? { face_scan_url: cleanFaceScanUrl } : {}),
            ...(cleanEyeHash ? { eye_hash: cleanEyeHash } : {}),
            ...(typeof profile.onboardingCompleted === 'boolean'
              ? { onboarding_completed: profile.onboardingCompleted }
              : {}),
          }
        : baseSafeMetadata;
    const row: Record<string, unknown> = {
      id: safeUid,
      display_name: cleanName,
      full_name: cleanName,
      ...(cleanPhone ? { phone: cleanPhone, phone_number: cleanPhone } : {}),
      ...(cleanPhoneE164 ? { phone_e164: cleanPhoneE164 } : {}),
      ...(cleanPhoneCountryCode ? { phone_country_code: cleanPhoneCountryCode } : {}),
      ...(cleanCountryCodeLocked ? { country_code_locked: cleanCountryCodeLocked } : {}),
      ...(cleanDetectedCountry ? { detected_country: cleanDetectedCountry } : {}),
      ...(safeAvatar !== undefined ? { avatar_url: safeAvatar } : {}),
      ...(cleanFaceScanUrl ? { face_scan_url: cleanFaceScanUrl } : {}),
      ...(cleanEyeHash ? { eye_hash: cleanEyeHash } : {}),
      ...(typeof profile.onboardingCompleted === 'boolean'
        ? { onboarding_completed: profile.onboardingCompleted }
        : {}),
      ...(typeof profile.irisVerified === 'boolean' ? { iris_verified: profile.irisVerified } : {}),
      ...(typeof profile.eyeVerified === 'boolean'
        ? { eye_verified: profile.eyeVerified }
        : typeof profile.irisVerified === 'boolean'
          ? { eye_verified: profile.irisVerified }
          : {}),
      ...(profile.photoVerifiedAtIso ? { photo_verified_at: profile.photoVerifiedAtIso } : {}),
      ...(safeMetadata ? { verification_metadata: safeMetadata } : {}),
      ...(cleanDob ? { date_of_birth: cleanDob } : {}),
      ...(profile.about !== undefined ? { about: String(profile.about).slice(0, 140) } : {}),
      ...(profile.bio !== undefined ? { bio: String(profile.bio).slice(0, 300) } : {}),
      ...(profile.statusMessage !== undefined
        ? { status_message: String(profile.statusMessage).slice(0, 100) }
        : {}),
      ...(profile.country ? { country: String(profile.country).slice(0, 80) } : {}),
      ...(profile.dialCode ? { dial_code: String(profile.dialCode).slice(0, 12) } : {}),
      ...(profile.preferredLanguage
        ? { preferred_language: String(profile.preferredLanguage).slice(0, 16) }
        : {}),
      ...(profile.preferredLanguageName
        ? { preferred_language_name: String(profile.preferredLanguageName).slice(0, 64) }
        : {}),
      last_seen: profile.lastSeenIso || nowIso,
      updated_at: nowIso,
    };
    const optionalAdditiveCols = [
      'face_scan_url',
      'eye_hash',
      'phone_e164',
      'country_code_locked',
      'onboarding_completed',
      'date_of_birth',
    ] as const;
    let { error } = await client.from('profiles').upsert(row, { onConflict: 'id' });
    if (!error) {
      synced = true;
    } else {
      // Strictly additive compatibility: if remote `profiles` has not yet added any of the optional columns,
      // drop only the missing optional columns and retry upsert keyed by `id` (never alters tables/rows).
      const isMissingColumnErr =
        error.code === 'PGRST204' ||
        error.code === '42703' ||
        /could not find the ['"`]?[^'"`]+['"`]? column|column .* does not exist/i.test(
          error.message || ''
        );
      if (isMissingColumnErr) {
        const compatRow = { ...row };
        for (const col of optionalAdditiveCols) {
          delete compatRow[col];
        }
        const retry = await client.from('profiles').upsert(compatRow, { onConflict: 'id' });
        if (!retry.error) {
          synced = true;
        } else {
          error = retry.error;
        }
      }
    }
    if (!synced && error) {
      if (!synced) {
        const fallbackRow: Record<string, unknown> = {
          id: safeUid,
          display_name: cleanName,
          ...(cleanPhone ? { phone_number: cleanPhone } : {}),
          ...(safeAvatar !== undefined ? { avatar_url: safeAvatar } : {}),
          ...(profile.country ? { country: String(profile.country).slice(0, 80) } : {}),
          ...(profile.dialCode ? { dial_code: String(profile.dialCode).slice(0, 12) } : {}),
          ...(profile.preferredLanguage
            ? { preferred_language: String(profile.preferredLanguage).slice(0, 16) }
            : {}),
          ...(profile.preferredLanguageName
            ? { preferred_language_name: String(profile.preferredLanguageName).slice(0, 64) }
            : {}),
          last_seen: profile.lastSeenIso || nowIso,
          updated_at: nowIso,
        };
        const { error: fbErr } = await client
          .from('profiles')
          .upsert(fallbackRow, { onConflict: 'id' });
        if (!fbErr) {
          synced = true;
        } else {
          const minimalRow: Record<string, unknown> = {
            id: safeUid,
            display_name: cleanName,
            ...(safeAvatar !== undefined ? { avatar_url: safeAvatar } : {}),
            updated_at: nowIso,
          };
          const { error: minErr } = await client
            .from('profiles')
            .upsert(minimalRow, { onConflict: 'id' });
          if (!minErr) synced = true;
        }
      }
    }
  } catch {
    // Non-fatal fallback below
  }

  // Persist biometric eye_descriptor & private path (<uid>/eye.jpg) strictly in `eye_verification`
  if (profile.eyeDescriptor || profile.eyePhotoUrl) {
    const eyeSync = await saveEyeVerificationToSupabase({
      uid: safeUid,
      eyeDescriptor: profile.eyeDescriptor,
      eyePhotoPath: normalizeEyePhotoPathForDb(safeUid, profile.eyePhotoUrl),
      photoVerifiedAtIso: profile.photoVerifiedAtIso || nowIso,
      verificationMetadata: stripBiometricsFromMetadata(profile.verificationMetadata),
    });
    if (eyeSync.synced) synced = true;
  }

  if (cleanPhone) {
    const phoneSync = await savePhoneProfileToSupabase({
      uid: safeUid,
      phoneNumber: cleanPhone,
      fullName: cleanName,
      country: profile.country || 'Sri Lanka',
      dialCode: profile.dialCode || '+94',
      preferredLanguage: profile.preferredLanguage || 'en',
      preferredLanguageName: profile.preferredLanguageName || 'English',
      discoverable: true,
      updatedAtIso: nowIso,
    });
    if (phoneSync.synced) synced = true;
  }

  return { synced };
}

/**
 * Fetches a user's live profile safely:
 * - For the authenticated owner (`uid === auth.uid()`), reads full owner profile from `profiles`
 *   plus private eye verification metadata from `eye_verification`.
 * - For non-owners, reads ONLY the safe `public_profiles` view (`id, display_name, avatar_url, about, last_seen`).
 * - For phone lookups, uses the `SECURITY DEFINER` RPC `find_user_by_phone`.
 */
export async function fetchProfileFromSupabase(params: {
  uid?: string;
  email?: string;
  phoneNumber?: string;
}): Promise<SupabaseProfileRecord | null> {
  const safeUid = params.uid ? sanitizeSupabaseChannelKey(params.uid) : '';
  const cleanPhone = params.phoneNumber ? sanitizeLocalPhoneNumber(params.phoneNumber) : '';
  if (!safeUid && !cleanPhone) return null;

  try {
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession();
    const authUid = sessionData?.session?.user?.id || '';
    const isSelfUid = Boolean(safeUid && authUid && safeUid === authUid);

    let row: Record<string, unknown> | null = null;

    if (isSelfUid) {
      const targetUid = safeUid || authUid;
      const { data: extData, error: extErr } = await client
        .from('profiles')
        .select(
          'id, display_name, full_name, phone, phone_number, phone_e164, phone_country_code, country_code_locked, detected_country, avatar_url, face_scan_url, eye_hash, onboarding_completed, iris_verified, eye_verified, photo_verified_at, verification_metadata, date_of_birth, about, bio, status_message, country, dial_code, preferred_language, preferred_language_name, last_seen, updated_at'
        )
        .eq('id', targetUid)
        .maybeSingle();
      if (!extErr && extData) {
        row = extData as Record<string, unknown>;
      } else {
        const { data, error } = await client
          .from('profiles')
          .select(
            'id, display_name, full_name, phone, phone_number, phone_country_code, detected_country, avatar_url, iris_verified, eye_verified, photo_verified_at, verification_metadata, date_of_birth, about, bio, status_message, country, dial_code, preferred_language, preferred_language_name, last_seen, updated_at'
          )
          .eq('id', targetUid)
          .maybeSingle();
        if (!error && data) {
          row = data as Record<string, unknown>;
        } else {
          // Fallback for older Supabase schemas without `date_of_birth` column
          const { data: legacyData, error: legacyErr } = await client
            .from('profiles')
            .select(
              'id, display_name, full_name, phone, phone_number, phone_country_code, detected_country, avatar_url, iris_verified, eye_verified, photo_verified_at, verification_metadata, about, bio, status_message, country, dial_code, preferred_language, preferred_language_name, last_seen, updated_at'
            )
            .eq('id', targetUid)
            .maybeSingle();
          if (!legacyErr && legacyData) {
            row = legacyData as Record<string, unknown>;
          } else {
            // Minimal guaranteed column set fallback for older remote schemas
            const { data: minData, error: minErr } = await client
              .from('profiles')
              .select(
                'id, display_name, phone_number, avatar_url, country, dial_code, preferred_language, preferred_language_name, last_seen, updated_at'
              )
              .eq('id', targetUid)
              .maybeSingle();
            if (!minErr && minData) {
              row = minData as Record<string, unknown>;
            }
          }
        }
      }
    } else if (safeUid) {
      // Non-owner profile read: strictly use safe `public_profiles` view (NO email, phone, or eye_*)
      const { data, error } = await client
        .from('public_profiles')
        .select('id, display_name, avatar_url, about, last_seen')
        .eq('id', safeUid)
        .maybeSingle();
      if (!error && data) {
        row = data as Record<string, unknown>;
      }
    }

    if (row) {
      const resolvedUid = String(row.id || row.uid || safeUid || '').trim();
      const resolvedName = String(
        row.display_name || row.full_name || row.username || 'Friend'
      )
        .trim()
        .slice(0, 100);
      const metaObj =
        row.verification_metadata && typeof row.verification_metadata === 'object'
          ? (row.verification_metadata as Record<string, unknown>)
          : undefined;
      const rawPhoneField =
        (typeof row.phone_e164 === 'string' && row.phone_e164.trim() ? row.phone_e164 : '') ||
        (typeof metaObj?.phone_e164 === 'string' && metaObj.phone_e164.trim()
          ? metaObj.phone_e164
          : '') ||
        (typeof row.phone === 'string' && row.phone.trim() ? row.phone : '') ||
        (typeof row.phone_number === 'string' && row.phone_number.trim() ? row.phone_number : '');
      const resolvedPhone = rawPhoneField
        ? sanitizeLocalPhoneNumber(rawPhoneField)
        : cleanPhone || undefined;
      const resolvedAvatar =
        typeof row.avatar_url === 'string'
          ? sanitizeSafeAvatarForDb(row.avatar_url)
          : undefined;
      const resolvedPhoneCountryCode =
        typeof row.country_code_locked === 'string' && row.country_code_locked.trim()
          ? row.country_code_locked.trim().slice(0, 12)
          : typeof metaObj?.country_code_locked === 'string' && metaObj.country_code_locked.trim()
            ? metaObj.country_code_locked.trim().slice(0, 12)
            : typeof row.phone_country_code === 'string' && row.phone_country_code.trim()
              ? row.phone_country_code.trim().slice(0, 12)
              : typeof row.dial_code === 'string'
                ? row.dial_code.slice(0, 12)
                : undefined;
      const resolvedFaceScanUrl =
        typeof row.face_scan_url === 'string' && row.face_scan_url.trim()
          ? row.face_scan_url.trim()
          : typeof metaObj?.face_scan_url === 'string' && metaObj.face_scan_url.trim()
            ? metaObj.face_scan_url.trim()
            : undefined;
      const resolvedEyeHash =
        typeof row.eye_hash === 'string' && row.eye_hash.trim()
          ? row.eye_hash.trim()
          : typeof metaObj?.eye_hash === 'string' && metaObj.eye_hash.trim()
            ? metaObj.eye_hash.trim()
            : undefined;
      const resolvedOnboardingCompleted =
        typeof row.onboarding_completed === 'boolean'
          ? row.onboarding_completed
          : typeof metaObj?.onboarding_completed === 'boolean'
            ? metaObj.onboarding_completed
            : undefined;
      const resolvedAccountDeleted = Boolean(
        row.account_deleted === true ||
          row.is_deleted === true ||
          metaObj?.account_deleted === true
      );
      const resolvedDetectedCountry =
        typeof row.detected_country === 'string' && row.detected_country.trim()
          ? row.detected_country.trim().slice(0, 80)
          : undefined;
      return {
        uid: resolvedUid,
        displayName: resolvedName || resolvedPhone || 'Friend',
        ...(resolvedPhone ? { phoneNumber: resolvedPhone, phoneE164: resolvedPhone } : {}),
        ...(resolvedPhoneCountryCode
          ? { phoneCountryCode: resolvedPhoneCountryCode, countryCodeLocked: resolvedPhoneCountryCode }
          : {}),
        ...(resolvedDetectedCountry ? { detectedCountry: resolvedDetectedCountry } : {}),
        ...(resolvedAvatar ? { avatarUrl: resolvedAvatar } : {}),
        ...(resolvedFaceScanUrl ? { faceScanUrl: resolvedFaceScanUrl } : {}),
        ...(resolvedEyeHash ? { eyeHash: resolvedEyeHash } : {}),
        ...(typeof resolvedOnboardingCompleted === 'boolean'
          ? { onboardingCompleted: resolvedOnboardingCompleted }
          : {}),
        ...(resolvedAccountDeleted ? { accountDeleted: true } : {}),
        ...(typeof row.iris_verified === 'boolean' ? { irisVerified: row.iris_verified } : {}),
        ...(typeof row.eye_verified === 'boolean' ? { eyeVerified: row.eye_verified } : {}),
        ...(typeof row.photo_verified_at === 'string'
          ? { photoVerifiedAtIso: row.photo_verified_at }
          : {}),
        ...(metaObj ? { verificationMetadata: metaObj } : {}),
        ...(typeof row.about === 'string' ? { about: row.about.slice(0, 140) } : {}),
        ...(typeof row.bio === 'string' ? { bio: row.bio.slice(0, 300) } : {}),
        ...(typeof row.status_message === 'string'
          ? { statusMessage: row.status_message.slice(0, 100) }
          : {}),
        ...(typeof row.country === 'string' ? { country: row.country.slice(0, 80) } : {}),
        ...(typeof row.dial_code === 'string' ? { dialCode: row.dial_code.slice(0, 12) } : {}),
        ...(typeof row.preferred_language === 'string' && row.preferred_language.trim()
          ? { preferredLanguage: row.preferred_language.trim().slice(0, 16) }
          : {}),
        ...(typeof row.preferred_language_name === 'string' && row.preferred_language_name.trim()
          ? { preferredLanguageName: row.preferred_language_name.trim().slice(0, 64) }
          : {}),
        ...(isSelfUid
          ? (() => {
              const directDob =
                typeof row.date_of_birth === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date_of_birth.trim())
                  ? row.date_of_birth.trim()
                  : '';
              const metaDob =
                metaObj &&
                typeof metaObj.private_dob === 'string' &&
                /^\d{4}-\d{2}-\d{2}$/.test(String(metaObj.private_dob).trim())
                  ? String(metaObj.private_dob).trim()
                  : '';
              const resolvedDob = directDob || metaDob;
              return resolvedDob ? { dateOfBirth: resolvedDob } : {};
            })()
          : {}),
        ...(typeof row.last_seen === 'string' ? { lastSeenIso: row.last_seen } : {}),
        ...(typeof row.updated_at === 'string' ? { updatedAtIso: row.updated_at } : {}),
      };
    }

    // Owner fallback to user_profiles
    if (isSelfUid) {
      const legacy = await fetchPhoneProfileFromSupabase(safeUid);
      if (legacy) {
        return {
          uid: legacy.uid,
          displayName: legacy.fullName,
          phoneNumber: legacy.phoneNumber,
          country: legacy.country,
          dialCode: legacy.dialCode,
          preferredLanguage: legacy.preferredLanguage,
          preferredLanguageName: legacy.preferredLanguageName,
          updatedAtIso: legacy.updatedAtIso,
        };
      }
    }
    // Phone lookup strictly via SECURITY DEFINER RPC `find_user_by_phone`
    if (cleanPhone) {
      const byPhone = await lookupPhoneProfileInSupabase(cleanPhone);
      if (byPhone) {
        return {
          uid: byPhone.userId,
          displayName: byPhone.fullName,
          phoneNumber: cleanPhone,
          country: byPhone.country,
          preferredLanguage: byPhone.preferredLanguage,
          preferredLanguageName: byPhone.preferredLanguageName,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Fetches ONLY the authenticated owner's own verified eye descriptor and signed photo URL
 * from the strict owner-only `eye_verification` table (+ own `profiles` row).
 * Never queries other users' biometrics or `profiles` rows.
 */
export async function fetchRegisteredPhotoProfilesFromSupabase(): Promise<RegisteredPhotoAccount[]> {
  try {
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession();
    const authUid = sessionData?.session?.user?.id || '';
    if (!authUid) return [];

    const [eyeRec, ownProfile] = await Promise.all([
      fetchEyeVerificationFromSupabase(authUid),
      fetchProfileFromSupabase({ uid: authUid }),
    ]);

    if (
      ownProfile?.accountDeleted ||
      isAccountPermanentlyDeleted({
        uid: authUid,
        email: ownProfile?.email || sessionData?.session?.user?.email || undefined,
      })
    ) {
      return [];
    }

    const descriptor = isValidFaceDescriptor(eyeRec?.eyeDescriptor)
      ? eyeRec.eyeDescriptor
      : null;
    const resolvedPhotoUrl = eyeRec?.signedPhotoUrl || ownProfile?.avatarUrl;

    if (!descriptor && !resolvedPhotoUrl) return [];

    return [
      {
        uid: authUid,
        displayName: ownProfile?.displayName || ownProfile?.phoneNumber || 'Friend',
        email: ownProfile?.email,
        phoneNumber: ownProfile?.phoneNumber,
        phoneCountryCode: ownProfile?.phoneCountryCode || ownProfile?.dialCode,
        country: ownProfile?.country,
        dialCode: ownProfile?.dialCode,
        preferredLanguage: ownProfile?.preferredLanguage || 'en',
        preferredLanguageName: ownProfile?.preferredLanguageName || 'English',
        avatarUrl: resolvedPhotoUrl,
        faceDescriptor: descriptor,
        updatedAtIso: ownProfile?.updatedAtIso || eyeRec?.photoVerifiedAtIso,
      },
    ];
  } catch {
    return [];
  }
}

const STATUS_MEDIA_BUCKETS = [
  STATUSES_BUCKET,
  MEDIA_BUCKET,
  CHAT_MEDIA_BUCKET,
  VOICE_MESSAGES_BUCKET,
] as const;
const MAX_STATUS_IMAGE_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_STATUS_VIDEO_UPLOAD_BYTES = 100 * 1024 * 1024;

export async function uploadStatusMediaToSupabaseStorage(params: {
  uid: string;
  blob: Blob;
  mimeType: string;
  mediaType: 'image' | 'video';
  signal?: AbortSignal;
  onProgress?: (pct: number) => void;
  strictStatusesBucket?: boolean;
}): Promise<{ publicUrl: string; storagePath: string } | null> {
  const maxBytes =
    params.mediaType === 'image' ? MAX_STATUS_IMAGE_UPLOAD_BYTES : MAX_STATUS_VIDEO_UPLOAD_BYTES;
  if (!params.blob || params.blob.size === 0 || params.blob.size > maxBytes) {
    return null;
  }
  if (params.signal?.aborted) {
    throw new Error('Upload canceled by user.');
  }

  const safeUid = sanitizeSupabaseChannelKey(params.uid);
  if (!safeUid) return null;

  const baseMime = String(params.mimeType || params.blob.type || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const safeMime =
    params.mediaType === 'image'
      ? [
          'image/jpeg',
          'image/png',
          'image/webp',
          'image/gif',
          'image/avif',
          'image/bmp',
          'image/heic',
          'image/heif',
        ].includes(baseMime)
        ? baseMime
        : 'image/jpeg'
      : [
          'video/mp4',
          'video/webm',
          'video/quicktime',
          'video/x-m4v',
          'video/3gpp',
          'video/x-matroska',
          'video/ogg',
        ].includes(baseMime)
        ? baseMime
        : 'video/mp4';

  const ext =
    safeMime === 'image/png'
      ? 'png'
      : safeMime === 'image/webp'
        ? 'webp'
        : safeMime === 'image/gif'
          ? 'gif'
          : safeMime === 'image/avif'
            ? 'avif'
            : safeMime === 'image/bmp'
              ? 'bmp'
              : safeMime === 'image/heic'
                ? 'heic'
                : safeMime === 'image/heif'
                  ? 'heif'
                  : safeMime === 'video/webm'
                    ? 'webm'
                    : safeMime === 'video/quicktime'
                      ? 'mov'
                      : safeMime === 'video/x-m4v'
                        ? 'm4v'
                        : safeMime === 'video/3gpp'
                          ? '3gp'
                          : safeMime === 'video/x-matroska'
                            ? 'mkv'
                            : safeMime === 'video/ogg'
                              ? 'ogv'
                              : params.mediaType === 'video'
                                ? 'mp4'
                                : 'jpg';

  // First folder segment is `<uid>` so `(storage.foldername(name))[1] = auth.uid()::text` matches strictly
  const objectKey = `${safeUid}/status_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const client = getSupabaseClient();
  const bucketTimeoutMs = params.mediaType === 'video' ? 120_000 : 45_000;
  const bucketsToTry = params.strictStatusesBucket ? [STATUSES_BUCKET] : STATUS_MEDIA_BUCKETS;

  for (let bIdx = 0; bIdx < bucketsToTry.length; bIdx += 1) {
    const bucket = bucketsToTry[bIdx];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (params.signal?.aborted) {
        throw new Error('Upload canceled by user.');
      }
      params.onProgress?.(Math.min(88, 28 + bIdx * 12 + attempt * 8));
      try {
        let timeoutId: number | undefined;
        const uploadPromise = client.storage.from(bucket).upload(objectKey, params.blob, {
          contentType: safeMime,
          cacheControl: '86400',
          upsert: false,
        });
        const timeoutPromise = new Promise<{ error: Error }>((resolve) => {
          timeoutId = window.setTimeout(
            () => resolve({ error: new Error('Storage upload timed out') }),
            bucketTimeoutMs
          );
        });
        const result = (await Promise.race([uploadPromise, timeoutPromise]).finally(() => {
          if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        })) as {
          error?: { message?: string } | Error | null;
        };
        if (result?.error) {
          const msg = String(result.error.message || '');
          if (/not found|bucket|policy|permission|unauthorized|403|404/i.test(msg)) {
            break;
          }
          if (attempt === 0) {
            await new Promise((r) => window.setTimeout(r, 450));
          }
          continue;
        }
        const resolvedUrl = await resolveUploadedStorageUrl(bucket, objectKey, 60 * 60 * 24);
        if (resolvedUrl) {
          params.onProgress?.(96);
          return {
            publicUrl: resolvedUrl,
            storagePath: `${bucket}/${objectKey}`,
          };
        }
      } catch (err) {
        if (params.signal?.aborted) {
          throw err instanceof Error ? err : new Error('Upload canceled by user.');
        }
        if (attempt === 0) {
          await new Promise((r) => window.setTimeout(r, 450));
        }
      }
    }
  }
  return null;
}

interface SupabaseStatusRow {
  status_id?: string;
  id?: string;
  user_id?: string;
  author_name?: string;
  author_avatar?: string | null;
  media_type?: string;
  text_content?: string | null;
  background_color?: string | null;
  font_style?: string | null;
  media_url?: string | null;
  thumbnail_url?: string | null;
  media_mime_type?: string | null;
  storage_path?: string | null;
  caption?: string | null;
  trim_start?: number | null;
  trim_end?: number | null;
  original_file_size_bytes?: number | null;
  original_duration_sec?: number | null;
  privacy_mode?: string | null;
  authorized_viewer_ids?: string[] | null;
  excluded_viewer_ids?: string[] | null;
  allowed_viewer_ids?: string[] | null;
  viewed_by_uids?: string[] | null;
  viewers?: StatusViewerRecord[] | null;
  reactions?: StatusReactionRecord[] | null;
  created_at?: string;
  expires_at?: string;
}

function mapSupabaseRowToStatusUpdate(row: SupabaseStatusRow): StatusUpdate | null {
  const statusId = String(row.status_id || row.id || '').trim();
  const userId = String(row.user_id || '').trim();
  if (!statusId || !userId) return null;

  const rawType = String(row.media_type || 'text');
  const mediaType: StatusUpdate['mediaType'] =
    rawType === 'image' || rawType === 'video' ? rawType : 'text';
  const rawUrl = typeof row.media_url === 'string' ? row.media_url.trim() : '';
  const safeMediaUrl =
    isValidHttpsMediaUrl(rawUrl) || (rawUrl.startsWith('data:image/') && rawUrl.length <= 320000)
      ? rawUrl
      : undefined;
  const rawThumb = typeof row.thumbnail_url === 'string' ? row.thumbnail_url.trim() : '';
  const safeThumbnailUrl =
    isValidHttpsMediaUrl(rawThumb) || (rawThumb.startsWith('data:image/') && rawThumb.length <= 120000)
      ? rawThumb
      : undefined;

  const createdAt =
    typeof row.created_at === 'string' && row.created_at
      ? row.created_at
      : new Date().toISOString();
  const expiresAt =
    typeof row.expires_at === 'string' && row.expires_at
      ? row.expires_at
      : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const trimStartSec =
    typeof row.trim_start === 'number' && Number.isFinite(row.trim_start) && row.trim_start >= 0
      ? row.trim_start
      : undefined;
  const trimEndSec =
    typeof row.trim_end === 'number' && Number.isFinite(row.trim_end) && row.trim_end > 0
      ? row.trim_end
      : undefined;
  const originalFileSizeBytes =
    typeof row.original_file_size_bytes === 'number' &&
    Number.isFinite(row.original_file_size_bytes) &&
    row.original_file_size_bytes > 0
      ? row.original_file_size_bytes
      : undefined;
  const originalDurationSec =
    typeof row.original_duration_sec === 'number' &&
    Number.isFinite(row.original_duration_sec) &&
    row.original_duration_sec > 0
      ? row.original_duration_sec
      : undefined;

  return {
    statusId,
    userId,
    authorName: String(row.author_name || 'Friend').slice(0, 100),
    authorAvatar: sanitizeSafeAvatarForDb(row.author_avatar || undefined) || '',
    mediaType,
    ...(mediaType === 'text'
      ? {
          textContent: String(row.text_content || '').slice(0, 700),
          backgroundColor: String(row.background_color || '#0284c7').slice(0, 32),
          fontStyle:
            row.font_style === 'serif' || row.font_style === 'mono' ? row.font_style : 'sans',
        }
      : {
          mediaUrl: safeMediaUrl,
          ...(safeThumbnailUrl ? { thumbnailUrl: safeThumbnailUrl } : {}),
          mediaMimeType: row.media_mime_type ? String(row.media_mime_type).slice(0, 80) : undefined,
          storagePath: row.storage_path ? String(row.storage_path).slice(0, 260) : undefined,
          caption: row.caption ? String(row.caption).slice(0, 500) : undefined,
          ...(trimStartSec !== undefined ? { trimStartSec } : {}),
          ...(trimEndSec !== undefined ? { trimEndSec } : {}),
          ...(originalFileSizeBytes !== undefined ? { originalFileSizeBytes } : {}),
          ...(originalDurationSec !== undefined ? { originalDurationSec } : {}),
        }),
    privacyMode:
      row.privacy_mode === 'contacts_except' || row.privacy_mode === 'except'
        ? 'contacts_except'
        : row.privacy_mode === 'only_share_with' || row.privacy_mode === 'selected'
          ? 'only_share_with'
          : 'contacts',
    authorizedViewerIds: Array.isArray(row.authorized_viewer_ids)
      ? row.authorized_viewer_ids.filter((v): v is string => typeof v === 'string').slice(0, 200)
      : [userId],
    excludedViewerIds: Array.isArray(row.excluded_viewer_ids)
      ? row.excluded_viewer_ids.filter((v): v is string => typeof v === 'string').slice(0, 200)
      : [],
    allowedViewerIds: Array.isArray(row.allowed_viewer_ids)
      ? row.allowed_viewer_ids.filter((v): v is string => typeof v === 'string').slice(0, 200)
      : [],
    viewedByUids: Array.isArray(row.viewed_by_uids)
      ? row.viewed_by_uids.filter((v): v is string => typeof v === 'string').slice(0, 200)
      : [],
    viewers: Array.isArray(row.viewers) ? row.viewers.slice(0, 200) : [],
    reactions: Array.isArray(row.reactions) ? row.reactions.slice(0, 200) : [],
    createdAt,
    expiresAt,
  };
}

function mapStatusUpdateToSupabaseRow(status: StatusUpdate): SupabaseStatusRow {
  const toIso = (val: unknown, fallbackMs: number): string => {
    if (typeof val === 'string' && !Number.isNaN(Date.parse(val))) return val;
    if (typeof val === 'number' && Number.isFinite(val)) return new Date(val).toISOString();
    if (val && typeof val === 'object' && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
      return new Date((val as { toMillis: () => number }).toMillis()).toISOString();
    }
    return new Date(fallbackMs).toISOString();
  };

  const isLocalBlob = typeof status.mediaUrl === 'string' && status.mediaUrl.startsWith('blob:');

  return {
    status_id: status.statusId.slice(0, 128),
    user_id: status.userId.slice(0, 128),
    author_name: String(status.authorName || 'Friend').slice(0, 100),
    author_avatar: sanitizeSafeAvatarForDb(status.authorAvatar) || null,
    media_type: status.mediaType,
    text_content: status.textContent ? status.textContent.slice(0, 700) : null,
    background_color: status.backgroundColor ? status.backgroundColor.slice(0, 32) : null,
    font_style: status.fontStyle || null,
    media_url: isLocalBlob
      ? null
      : sanitizeServerMediaRef(status.mediaUrl, {
          allowSmallImageDataUrl: true,
          maxDataUrlBytes: 120_000,
        }),
    thumbnail_url: sanitizeServerMediaRef(status.thumbnailUrl, {
      allowSmallImageDataUrl: true,
      maxDataUrlBytes: 60_000,
    }),
    media_mime_type: status.mediaMimeType ? status.mediaMimeType.slice(0, 80) : null,
    storage_path: status.storagePath ? status.storagePath.slice(0, 260) : null,
    caption: status.caption ? status.caption.slice(0, 500) : null,
    ...(typeof status.trimStartSec === 'number' && Number.isFinite(status.trimStartSec)
      ? { trim_start: Number(status.trimStartSec.toFixed(2)) }
      : {}),
    ...(typeof status.trimEndSec === 'number' && Number.isFinite(status.trimEndSec)
      ? { trim_end: Number(status.trimEndSec.toFixed(2)) }
      : {}),
    ...(typeof status.originalFileSizeBytes === 'number' && Number.isFinite(status.originalFileSizeBytes)
      ? { original_file_size_bytes: Math.round(status.originalFileSizeBytes) }
      : {}),
    ...(typeof status.originalDurationSec === 'number' && Number.isFinite(status.originalDurationSec)
      ? { original_duration_sec: Number(status.originalDurationSec.toFixed(2)) }
      : {}),
    privacy_mode: status.privacyMode || 'contacts',
    authorized_viewer_ids: (status.authorizedViewerIds || [status.userId]).slice(0, 200),
    excluded_viewer_ids: (status.excludedViewerIds || []).slice(0, 200),
    allowed_viewer_ids: (status.allowedViewerIds || []).slice(0, 200),
    viewed_by_uids: (status.viewedByUids || []).slice(0, 200),
    viewers: (status.viewers || []).slice(0, 200),
    reactions: (status.reactions || []).slice(0, 200),
    created_at: toIso(status.createdAt, Date.now()),
    expires_at: toIso(status.expiresAt, Date.now() + 24 * 60 * 60 * 1000),
  };
}

const GLOBAL_STATUS_TOPIC = 'pkchat:statuses:live';

const OPTIONAL_STATUS_COLUMNS = [
  'trim_start',
  'trim_end',
  'original_file_size_bytes',
  'original_duration_sec',
  'thumbnail_url',
] as const;

export async function publishStatusToSupabase(status: StatusUpdate): Promise<boolean> {
  const row = mapStatusUpdateToSupabaseRow(status);
  let broadcastOk = false;
  try {
    const ch = await getOrJoinBroadcastChannel(GLOBAL_STATUS_TOPIC);
    if (ch) {
      await ch.send({ type: 'broadcast', event: 'new-status', payload: row });
      broadcastOk = true;
    }
  } catch {
    // Non-fatal
  }

  let dbOk = false;
  try {
    const client = getSupabaseClient();
    let payload: Record<string, unknown> = { ...row };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { error } = await client
        .from('statuses')
        .upsert(payload, { onConflict: 'status_id' });
      if (!error) {
        dbOk = true;
        break;
      }
      const errText = `${error.code || ''} ${error.message || ''}`;
      if (/PGRST204|42703|schema cache|column/i.test(errText)) {
        const nextPayload: Record<string, unknown> = { ...payload };
        let stripped = false;
        for (const col of OPTIONAL_STATUS_COLUMNS) {
          if (col in nextPayload && (errText.includes(col) || attempt >= 1)) {
            delete nextPayload[col];
            stripped = true;
          }
        }
        if (stripped) {
          payload = nextPayload;
          continue;
        }
      }
      break;
    }
  } catch {
    // Non-fatal
  }
  return dbOk || broadcastOk;
}

export async function updateStatusInSupabase(status: StatusUpdate): Promise<boolean> {
  const row = mapStatusUpdateToSupabaseRow(status);
  try {
    const ch = await getOrJoinBroadcastChannel(GLOBAL_STATUS_TOPIC);
    if (ch) {
      await ch.send({ type: 'broadcast', event: 'update-status', payload: row });
    }
  } catch {
    // Non-fatal
  }

  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('statuses')
      .update({
        privacy_mode: row.privacy_mode,
        authorized_viewer_ids: row.authorized_viewer_ids,
        excluded_viewer_ids: row.excluded_viewer_ids,
        allowed_viewer_ids: row.allowed_viewer_ids,
        viewed_by_uids: row.viewed_by_uids,
        viewers: row.viewers,
        reactions: row.reactions,
      })
      .eq('status_id', row.status_id);
    return !error;
  } catch {
    return false;
  }
}

export async function deleteStatusInSupabase(
  statusId: string,
  storagePath?: string
): Promise<boolean> {
  const cleanId = String(statusId || '').trim();
  if (!cleanId) return false;

  try {
    const ch = await getOrJoinBroadcastChannel(GLOBAL_STATUS_TOPIC);
    if (ch) {
      await ch.send({
        type: 'broadcast',
        event: 'delete-status',
        payload: { status_id: cleanId },
      });
    }
  } catch {
    // Non-fatal
  }

  try {
    const client = getSupabaseClient();
    if (storagePath && storagePath.includes('/')) {
      const slashIdx = storagePath.indexOf('/');
      const bucket = storagePath.slice(0, slashIdx);
      const pathInBucket = storagePath.slice(slashIdx + 1);
      if (
        (bucket === 'statuses' || bucket === CHAT_MEDIA_BUCKET || bucket === VOICE_MESSAGES_BUCKET) &&
        pathInBucket
      ) {
        await client.storage.from(bucket).remove([pathInBucket]).catch(() => {});
      }
    }
    const { error } = await client.from('statuses').delete().eq('status_id', cleanId);
    return !error;
  } catch {
    return false;
  }
}

function parseUnknownEpochMs(val: unknown): number {
  if (typeof val === 'string') return Date.parse(val);
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Number.NaN;
}

function isAuthorizedStatusForViewer(
  status: StatusUpdate,
  viewerUid: string,
  nowMs = Date.now()
): boolean {
  const cleanViewerUid = String(viewerUid || '').trim();
  if (!cleanViewerUid || cleanViewerUid === 'pkchat_local_user') return false;
  const expiresMs = parseUnknownEpochMs(status.expiresAt);
  if (Number.isFinite(expiresMs) && expiresMs <= nowMs) return false;
  if (status.userId === cleanViewerUid) return true;
  if (Array.isArray(status.excludedViewerIds) && status.excludedViewerIds.includes(cleanViewerUid)) {
    return false;
  }
  if (status.privacyMode === 'only_share_with') {
    const allowList =
      Array.isArray(status.allowedViewerIds) && status.allowedViewerIds.length > 0
        ? status.allowedViewerIds
        : status.authorizedViewerIds;
    return Array.isArray(allowList) && allowList.includes(cleanViewerUid);
  }
  return Array.isArray(status.authorizedViewerIds) && status.authorizedViewerIds.includes(cleanViewerUid);
}

export async function fetchActiveStatusesFromSupabase(
  limitCount = 100,
  beforeCreatedAt?: string
): Promise<StatusUpdate[]> {
  const safeLimit = Math.max(1, Math.min(120, limitCount));
  return withSupabaseRetry(
    async () => {
      const client = getSupabaseClient();
      const { data: sessionData } = await client.auth.getSession();
      const sessionUid = sessionData?.session?.user?.id;
      if (!sessionUid || sessionUid === 'pkchat_local_user') return [];

      let q = client
        .from('statuses')
        .select('*')
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(safeLimit);
      if (beforeCreatedAt) {
        q = q.lt('created_at', beforeCreatedAt);
      }
      const { data, error } = await q;
      if (error || !Array.isArray(data)) return [];
      const nowMs = Date.now();
      return data
        .map((r) => mapSupabaseRowToStatusUpdate(r as SupabaseStatusRow))
        .filter((s): s is StatusUpdate => s !== null && isAuthorizedStatusForViewer(s, sessionUid, nowMs))
        .reverse();
    },
    []
  );
}

export function subscribeStatusesFromSupabase(handlers: {
  onUpsert: (status: StatusUpdate) => void;
  onDelete: (statusId: string) => void;
  viewerUid?: string;
}): () => void {
  const client = getSupabaseClient();
  let activeSessionUid =
    handlers.viewerUid && handlers.viewerUid !== 'pkchat_local_user'
      ? handlers.viewerUid.trim()
      : '';
  let sessionChecked = Boolean(activeSessionUid);

  const refreshActiveSessionUid = () => {
    void client.auth
      .getSession()
      .then(({ data }) => {
        const uid = data?.session?.user?.id || '';
        activeSessionUid = uid && uid !== 'pkchat_local_user' ? uid : '';
        sessionChecked = true;
      })
      .catch(() => {
        sessionChecked = true;
      });
  };
  refreshActiveSessionUid();

  const shouldAcceptStatus = (mapped: StatusUpdate | null): mapped is StatusUpdate => {
    if (!mapped || !sessionChecked || !activeSessionUid) return false;
    return isAuthorizedStatusForViewer(mapped, activeSessionUid);
  };

  const dbChannel = client
    .channel(`${GLOBAL_STATUS_TOPIC}:db_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'statuses' },
      (payload) => {
        if (!activeSessionUid) return;
        if (payload.eventType === 'DELETE') {
          const oldRec = (payload.old || {}) as SupabaseStatusRow;
          const delId = String(oldRec.status_id || oldRec.id || '').trim();
          if (delId) handlers.onDelete(delId);
          return;
        }
        const mapped = mapSupabaseRowToStatusUpdate((payload.new || {}) as SupabaseStatusRow);
        if (shouldAcceptStatus(mapped)) handlers.onUpsert(mapped);
      }
    )
    .subscribe();

  const broadcastChannel = client
    .channel(GLOBAL_STATUS_TOPIC, {
      config: { broadcast: { self: false } },
    })
    .on('broadcast', { event: 'new-status' }, (msg) => {
      const mapped = mapSupabaseRowToStatusUpdate((msg.payload || {}) as SupabaseStatusRow);
      if (shouldAcceptStatus(mapped)) handlers.onUpsert(mapped);
    })
    .on('broadcast', { event: 'update-status' }, (msg) => {
      const mapped = mapSupabaseRowToStatusUpdate((msg.payload || {}) as SupabaseStatusRow);
      if (shouldAcceptStatus(mapped)) handlers.onUpsert(mapped);
    })
    .on('broadcast', { event: 'delete-status' }, (msg) => {
      if (!activeSessionUid) return;
      const rec = (msg.payload || {}) as SupabaseStatusRow;
      const delId = String(rec.status_id || rec.id || '').trim();
      if (delId) handlers.onDelete(delId);
    })
    .subscribe();

  return () => {
    activeBroadcastChannels.delete(GLOBAL_STATUS_TOPIC);
    try {
      void client.removeChannel(dbChannel);
    } catch {
      // ignore
    }
    try {
      void client.removeChannel(broadcastChannel);
    } catch {
      // ignore
    }
  };
}

function detectGreetingEffectFromText(raw?: string | null): 'good_morning' | 'good_night' | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const s = raw.toLowerCase();
  if (/(good\s*morning|gud\s*morning|gm\b|🌅|☀️|🌞|காலை\s*வணக்கம்|சுப\s*காலை)/i.test(s)) {
    return 'good_morning';
  }
  if (/(good\s*night|gud\s*night|gn\b|🌙|🌜|🌛|இரவு\s*வணக்கம்|சுப\s*இரவு)/i.test(s)) {
    return 'good_night';
  }
  return undefined;
}

function dispatchRealtimeMessageInsertEvent(
  rawNew: SupabaseMessageRow,
  mapped: ChatMessage | null
): void {
  if (!mapped || typeof window === 'undefined') return;
  const text =
    mapped.content ??
    mapped.text ??
    mapped.body ??
    mapped.message ??
    mapped.decryptedText ??
    mapped.originalText ??
    '';
  const effectFromRow =
    (typeof rawNew.effect === 'string' && rawNew.effect.trim()) ||
    (rawNew.metadata && typeof rawNew.metadata === 'object' && typeof rawNew.metadata.effect === 'string'
      ? rawNew.metadata.effect.trim()
      : '') ||
    mapped.effect ||
    mapped.occasionKey ||
    detectGreetingEffectFromText(text) ||
    null;
  window.dispatchEvent(
    new CustomEvent('pkchat-realtime-message-insert', {
      detail: {
        messageId: mapped.messageId,
        chatId: mapped.chatId,
        senderId: mapped.senderId,
        effect: effectFromRow,
        metadata:
          rawNew.metadata && typeof rawNew.metadata === 'object'
            ? rawNew.metadata
            : effectFromRow
              ? { effect: effectFromRow }
              : mapped.metadata ?? null,
        occasionKey: mapped.occasionKey ?? null,
        text,
      },
    })
  );
}

function mapSupabaseRowToChatMessage(row: SupabaseMessageRow): ChatMessage | null {
  if (!row || typeof row !== 'object') return null;
  const messageId = String(row.message_id || row.id || '').trim();
  const chatId = String(row.chat_id || '').trim();
  const senderId = String(row.sender_id || '').trim();
  if (!messageId || !chatId || !senderId) return null;

  const validMessageTypes = new Set<ChatMessage['messageType']>([
    'text',
    'voice',
    'image',
    'video',
    'document',
    'sticker',
    'animation',
    'location',
  ]);
  const rawType = String(row.msg_type || row.message_type || 'text') as ChatMessage['messageType'];
  const messageType = validMessageTypes.has(rawType) ? rawType : 'text';
  const rawVoiceCandidate =
    messageType === 'voice'
      ? (typeof row.audio_url === 'string' && row.audio_url.trim()) ||
        (typeof row.media_url === 'string' && row.media_url.trim()) ||
        ''
      : '';
  const directVoiceUrl =
    messageType === 'voice'
      ? getDirectVoiceAudioUrl({
          audioUrl: row.audio_url,
          rawUrl: row.media_url,
          storagePath: row.storage_path,
          storageBucket: row.storage_bucket,
        })
      : '';
  const safeMediaUrl =
    messageType === 'voice'
      ? directVoiceUrl ||
        sanitizeServerMediaRef(rawVoiceCandidate, {
          allowSmallAudioDataUrl: true,
          maxDataUrlBytes: 260_000,
        }) ||
        undefined
      : isValidHttpsMediaUrl(row.media_url)
        ? row.media_url!.trim()
        : undefined;
  const safeThumbUrl = isValidHttpsMediaUrl(row.thumbnail_url)
    ? row.thumbnail_url!.trim()
    : undefined;

  const parsedExpiresAtMs =
    typeof row.expires_at === 'string' && row.expires_at.trim()
      ? Date.parse(row.expires_at)
      : Number.NaN;
  const expiresAtMs = Number.isFinite(parsedExpiresAtMs) ? parsedExpiresAtMs : undefined;
  if (typeof expiresAtMs === 'number' && expiresAtMs <= Date.now()) {
    return null;
  }

  const mappedDeliveredTo = Array.isArray(row.delivered_to)
    ? row.delivered_to.filter((id): id is string => typeof id === 'string').slice(0, 100)
    : [senderId];
  const mappedReadBy = Array.isArray(row.read_by)
    ? row.read_by.filter((id): id is string => typeof id === 'string').slice(0, 100)
    : [senderId];
  const encryptedPayload =
    typeof row.encrypted_payload === 'string' && row.encrypted_payload.trim().length > 0
      ? row.encrypted_payload.trim()
      : undefined;
  const iv =
    typeof row.iv === 'string' && row.iv.trim().length > 0 ? row.iv.trim() : undefined;
  const mediaSize =
    typeof row.media_size === 'number' && Number.isFinite(row.media_size) && row.media_size >= 0
      ? Math.round(row.media_size)
      : undefined;
  const mediaDuration =
    typeof row.media_duration === 'number' &&
    Number.isFinite(row.media_duration) &&
    row.media_duration >= 0
      ? row.media_duration
      : undefined;

  const pickNonEmptyText = (...candidates: unknown[]): string => {
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.slice(0, 10000);
      }
    }
    return '';
  };

  const rowMetadata =
    row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : undefined;
  const resolvedEffectRaw = pickNonEmptyText(row.effect, rowMetadata?.effect);
  const resolvedEffect = resolvedEffectRaw ? resolvedEffectRaw.trim().slice(0, 64) : undefined;
  const rawTextCandidate = pickNonEmptyText(
    row.content,
    row.text,
    row.body,
    row.message,
    row.decrypted_text,
    row.decryptedText,
    row.original_text
  );
  const rawTextIsCiphertext =
    rawTextCandidate.startsWith('v3:') ||
    rawTextCandidate.startsWith('v2:') ||
    rawTextCandidate.startsWith('v1:');
  const effectiveEncryptedPayload =
    encryptedPayload || (rawTextIsCiphertext ? rawTextCandidate.trim() : undefined);
  const resolvedPlainText = rawTextIsCiphertext ? '' : rawTextCandidate;
  const rawOccasionKey = row.occasion_key ? String(row.occasion_key).trim().slice(0, 64) : undefined;
  const normalizedEffectLower = (resolvedEffect || '').toLowerCase();
  const derivedOccasionKey =
    rawOccasionKey ||
    (normalizedEffectLower === 'good_morning' ||
    normalizedEffectLower === 'sunrise' ||
    normalizedEffectLower === 'sun' ||
    normalizedEffectLower === 'morning'
      ? 'good_morning'
      : normalizedEffectLower === 'good_night' ||
          normalizedEffectLower === 'night' ||
          normalizedEffectLower === 'moon'
        ? 'good_night'
        : undefined);

  const rawStoragePath =
    (typeof row.storage_path === 'string' && row.storage_path.trim()) ||
    (rowMetadata && typeof rowMetadata.storage_path === 'string' ? rowMetadata.storage_path.trim() : '') ||
    (rowMetadata && typeof rowMetadata.storagePath === 'string' ? rowMetadata.storagePath.trim() : '');
  const rawStorageBucket =
    (typeof row.storage_bucket === 'string' && row.storage_bucket.trim()) ||
    (rowMetadata && typeof rowMetadata.storage_bucket === 'string' ? rowMetadata.storage_bucket.trim() : '') ||
    (rowMetadata && typeof rowMetadata.storageBucket === 'string' ? rowMetadata.storageBucket.trim() : '') ||
    (messageType === 'voice' ? VOICE_MESSAGES_BUCKET : undefined);
  const parsedStorageRef =
    rawStoragePath
      ? parseSupabaseStorageRef(rawStoragePath, rawStorageBucket || VOICE_MESSAGES_BUCKET)
      : messageType === 'voice' && safeMediaUrl
        ? parseSupabaseStorageRef(safeMediaUrl, rawStorageBucket || VOICE_MESSAGES_BUCKET)
        : null;
  const toFiniteNumber = (val: unknown): number | undefined => {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number(val.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
    return undefined;
  };
  const resolvedLat =
    toFiniteNumber(row.lat) ??
    toFiniteNumber(row.latitude) ??
    toFiniteNumber(rowMetadata?.lat) ??
    toFiniteNumber(rowMetadata?.latitude);
  const resolvedLng =
    toFiniteNumber(row.lng) ??
    toFiniteNumber(row.longitude) ??
    toFiniteNumber(rowMetadata?.lng) ??
    toFiniteNumber(rowMetadata?.longitude);
  const rawAccuracy =
    toFiniteNumber(row.accuracy) ?? toFiniteNumber(rowMetadata?.accuracy);
  const resolvedAccuracy = rawAccuracy !== undefined ? Math.round(rawAccuracy) : undefined;
  const rawMapsUrlCandidate =
    (typeof row.maps_url === 'string' && row.maps_url.trim()) ||
    (rowMetadata && typeof rowMetadata.mapsUrl === 'string' && rowMetadata.mapsUrl.trim()) ||
    (rowMetadata && typeof rowMetadata.maps_url === 'string' && rowMetadata.maps_url.trim()) ||
    '';
  const resolvedMapsUrl =
    rawMapsUrlCandidate && /^https?:\/\//i.test(rawMapsUrlCandidate)
      ? rawMapsUrlCandidate
      : resolvedLat !== undefined && resolvedLng !== undefined
        ? `https://maps.google.com/?q=${resolvedLat.toFixed(6)},${resolvedLng.toFixed(6)}`
        : undefined;

  const safeFieldText = (val: unknown): string | undefined => {
    if (typeof val !== 'string') return undefined;
    const trimmed = val.trim();
    if (!trimmed || trimmed.startsWith('v3:') || trimmed.startsWith('v2:') || trimmed.startsWith('v1:')) {
      return undefined;
    }
    return val.slice(0, 10000);
  };

  const isLocationRow =
    messageType === 'location' || (resolvedLat !== undefined && resolvedLng !== undefined);
  const normalizedRowMetadata =
    rowMetadata || isLocationRow
      ? {
          ...(rowMetadata || {}),
          ...(resolvedLat !== undefined ? { lat: resolvedLat } : {}),
          ...(resolvedLng !== undefined ? { lng: resolvedLng } : {}),
          ...(resolvedAccuracy !== undefined ? { accuracy: resolvedAccuracy } : {}),
          ...(resolvedMapsUrl ? { mapsUrl: resolvedMapsUrl } : {}),
        }
      : undefined;

  return {
    messageId,
    chatId,
    chatType: row.chat_type === 'group' ? 'group' : 'direct',
    participantIds: Array.isArray(row.participant_ids)
      ? row.participant_ids.filter((id): id is string => typeof id === 'string').slice(0, 100)
      : [senderId],
    senderId,
    senderName: String(row.sender_name || 'Friend').slice(0, 100),
    senderLanguage: String(row.sender_language || 'en').slice(0, 16),
    messageType: isLocationRow ? 'location' : messageType,
    msgType: row.msg_type ? String(row.msg_type).slice(0, 32) : isLocationRow ? 'location' : messageType,
    originalText: resolvedPlainText,
    ...(safeFieldText(row.content) ? { content: safeFieldText(row.content) } : resolvedPlainText ? { content: resolvedPlainText } : {}),
    ...(safeFieldText(row.text) ? { text: safeFieldText(row.text) } : resolvedPlainText ? { text: resolvedPlainText } : {}),
    ...(safeFieldText(row.body) ? { body: safeFieldText(row.body) } : resolvedPlainText ? { body: resolvedPlainText } : {}),
    ...(safeFieldText(row.message) ? { message: safeFieldText(row.message) } : resolvedPlainText ? { message: resolvedPlainText } : {}),
    ...(safeFieldText(row.decrypted_text)
      ? { decryptedText: safeFieldText(row.decrypted_text) }
      : safeFieldText(row.decryptedText)
        ? { decryptedText: safeFieldText(row.decryptedText) }
        : {}),
    ...(effectiveEncryptedPayload ? { encryptedPayload: effectiveEncryptedPayload } : {}),
    ...(iv ? { iv } : {}),
    ...(typeof row.sender_key_id === 'string' && row.sender_key_id.trim()
      ? { senderKeyId: row.sender_key_id.trim().slice(0, 64) }
      : {}),
    ...(typeof row.recipient_key_id === 'string' && row.recipient_key_id.trim()
      ? { recipientKeyId: row.recipient_key_id.trim().slice(0, 64) }
      : {}),
    e2eeEnabled: isLocationRow ? false : Boolean(effectiveEncryptedPayload),
    mediaName: effectiveEncryptedPayload ? undefined : row.media_name ? String(row.media_name).slice(0, 255) : undefined,
    mediaMimeType: effectiveEncryptedPayload ? undefined : row.media_mime_type ? String(row.media_mime_type).slice(0, 100) : undefined,
    ...(typeof mediaSize === 'number' && !encryptedPayload ? { mediaSize } : {}),
    ...(typeof mediaDuration === 'number' ? { mediaDuration } : {}),
    ...(safeThumbUrl && !encryptedPayload ? { thumbnailUrl: safeThumbUrl } : {}),
    mediaPreviewData: safeMediaUrl,
    ...(messageType === 'voice' && safeMediaUrl ? { audioUrl: safeMediaUrl } : {}),
    ...(parsedStorageRef?.path ? { storagePath: parsedStorageRef.path } : {}),
    ...(parsedStorageRef?.bucket ? { storageBucket: parsedStorageRef.bucket } : {}),
    ...(resolvedLat !== undefined ? { lat: resolvedLat } : {}),
    ...(resolvedLng !== undefined ? { lng: resolvedLng } : {}),
    ...(resolvedAccuracy !== undefined ? { accuracy: resolvedAccuracy } : {}),
    ...(resolvedMapsUrl ? { mapsUrl: resolvedMapsUrl } : {}),
    replyToId: row.reply_to_id ? String(row.reply_to_id).slice(0, 128) : undefined,
    replyToText: row.reply_to_text ? String(row.reply_to_text).slice(0, 300) : undefined,
    replyToSender: row.reply_to_sender ? String(row.reply_to_sender).slice(0, 100) : undefined,
    occasionKey: derivedOccasionKey,
    ...(resolvedEffect ? { effect: resolvedEffect } : {}),
    ...(normalizedRowMetadata && Object.keys(normalizedRowMetadata).length > 0
      ? { metadata: normalizedRowMetadata }
      : {}),
    ...(typeof expiresAtMs === 'number' ? { expiresAtMs } : {}),
    deliveredTo: mappedDeliveredTo,
    readBy: mappedReadBy,
    deliveryStatus: mappedDeliveredTo.some((id) => Boolean(id) && id !== senderId)
      ? 'delivered'
      : 'sent',
    deleted: false,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export async function uploadVoiceMessageToSupabase(params: {
  uid: string;
  chatId: string;
  blob: Blob;
  mimeType?: string;
  onProgress?: (pct: number) => void;
}): Promise<{ publicUrl: string; storagePath: string; storageBucket: string } | null> {
  if (!params.blob || params.blob.size <= 0) {
    console.warn('[PKCHAT Voice] Refusing to upload empty (0-byte) voice blob.');
    return null;
  }
  if (params.blob.size > MAX_VOICE_UPLOAD_BYTES) {
    console.warn('[PKCHAT Voice] Voice blob exceeds max upload bytes:', params.blob.size);
    return null;
  }

  const safeUid = sanitizeSupabaseChannelKey(params.uid);
  const safeChat = sanitizeSupabaseChannelKey(params.chatId);
  if (!safeUid || !safeChat) return null;

  const contentType = normalizeAudioMimeType(params.mimeType || params.blob.type);
  const ext = audioExtensionForMime(contentType);
  const fileToken = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  // First folder segment is `<uid>` so `(storage.foldername(name))[1] = auth.uid()::text` passes strictly
  const storagePath = normalizeStoragePath(
    VOICE_MESSAGES_BUCKET,
    `${safeUid}/${safeChat}/${fileToken}.${ext}`
  );
  const voiceBuckets = [
    VOICE_MESSAGES_BUCKET,
    MEDIA_BUCKET,
    CHAT_MEDIA_BUCKET,
    STATUSES_BUCKET,
  ] as const;

  const client = getSupabaseClient();
  for (let bIdx = 0; bIdx < voiceBuckets.length; bIdx += 1) {
    const bucket = voiceBuckets[bIdx];
    const cleanObjectPath = normalizeStoragePath(bucket, storagePath);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      params.onProgress?.(Math.min(90, 25 + bIdx * 15 + attempt * 8));
      let timeoutId: number | undefined;
      try {
        const uploadPromise = client.storage.from(bucket).upload(cleanObjectPath, params.blob, {
          contentType,
          cacheControl: '3600',
          upsert: false,
        });
        const timeoutPromise = new Promise<{ error: Error }>((resolve) => {
          timeoutId = window.setTimeout(
            () => resolve({ error: new Error('Voice upload timed out') }),
            30_000
          );
        });
        const result = (await Promise.race([uploadPromise, timeoutPromise]).finally(() => {
          if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        })) as { error?: { message?: string } | Error | null };

        if (result?.error) {
          const msg = String(result.error.message || '');
          console.warn('[PKCHAT Voice] Storage upload error:', bucket, cleanObjectPath, msg);
          if (/not found|bucket|policy|permission|unauthorized|403|404/i.test(msg)) {
            break;
          }
          if (attempt === 0) {
            await new Promise((r) => window.setTimeout(r, 400));
          }
          continue;
        }

        const resolvedUrl = await resolveUploadedStorageUrl(
          bucket,
          cleanObjectPath,
          DEFAULT_SIGNED_URL_TTL_SECONDS
        );
        if (resolvedUrl) {
          params.onProgress?.(100);
          return {
            publicUrl: resolvedUrl,
            storagePath: cleanObjectPath,
            storageBucket: bucket,
          };
        }
      } catch (err) {
        console.warn('[PKCHAT Voice] Upload exception:', bucket, err);
        if (attempt === 0) {
          await new Promise((r) => window.setTimeout(r, 400));
        }
      }
    }
  }
  return null;
}

async function withSupabaseRetry<T>(
  operation: () => Promise<T>,
  fallbackValue: T,
  options?: { maxAttempts?: number; baseDelayMs?: number; timeoutMs?: number }
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 300;
  const timeoutMs = options?.timeoutMs ?? 8000;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let timerId: ReturnType<typeof globalThis.setTimeout> | undefined;
    try {
      const result = await Promise.race<T>([
        operation(),
        new Promise<T>((_, reject) => {
          timerId = globalThis.setTimeout(() => reject(new Error('Supabase request timed out')), timeoutMs);
        }),
      ]);
      return result;
    } catch {
      if (attempt < maxAttempts - 1) {
        const delayMs = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
        await new Promise((resolve) => globalThis.setTimeout(resolve, delayMs));
      }
    } finally {
      if (timerId !== undefined) globalThis.clearTimeout(timerId);
    }
  }
  return fallbackValue;
}

const MAX_ACTIVE_BROADCAST_CHANNELS = 40;
const activeBroadcastChannels = new Map<
  string,
  { promise: Promise<RealtimeChannel | null>; lastUsedMs: number; channel?: RealtimeChannel }
>();
const liveSubscribedBroadcastChannels = new Map<string, RealtimeChannel>();

export function cleanupAllBroadcastChannels(): void {
  try {
    const client = getSupabaseClient();
    for (const [key, entry] of activeBroadcastChannels.entries()) {
      if (entry.channel) {
        try {
          void client.removeChannel(entry.channel);
        } catch {
          // ignore cleanup error
        }
      }
      activeBroadcastChannels.delete(key);
    }
    liveSubscribedBroadcastChannels.clear();
  } catch {
    activeBroadcastChannels.clear();
    liveSubscribedBroadcastChannels.clear();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    cleanupAllBroadcastChannels();
  });
}

function evictLeastRecentlyUsedBroadcastChannel(): void {
  if (activeBroadcastChannels.size < MAX_ACTIVE_BROADCAST_CHANNELS) return;
  let oldestKey: string | null = null;
  let oldestTs = Infinity;
  for (const [key, entry] of activeBroadcastChannels.entries()) {
    if (entry.lastUsedMs < oldestTs) {
      oldestTs = entry.lastUsedMs;
      oldestKey = key;
    }
  }
  if (!oldestKey) return;
  const victim = activeBroadcastChannels.get(oldestKey);
  activeBroadcastChannels.delete(oldestKey);
  if (victim?.channel) {
    try {
      void getSupabaseClient().removeChannel(victim.channel);
    } catch {
      // ignore eviction cleanup error
    }
  }
}

export const PKCHAT_REALTIME_RECONNECT_EVENT = 'pkchat-realtime-reconnect';
let lastRealtimeReconnectHintMs = 0;

function emitRealtimeReconnectHint(reason: string): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const now = Date.now();
  if (now - lastRealtimeReconnectHintMs < 3500) return;
  lastRealtimeReconnectHintMs = now;
  // Defer off the Supabase Channel.trigger/onClose call stack to prevent re-entrant channel teardown
  globalThis.setTimeout(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      window.dispatchEvent(
        new CustomEvent(PKCHAT_REALTIME_RECONNECT_EVENT, {
          detail: { reason, atMs: now },
        })
      );
    } catch {
      // ignore dispatch failures
    }
  }, 0);
}

function getOrJoinBroadcastChannel(channelName: string): Promise<RealtimeChannel | null> {
  // Reuse an already-subscribed listener channel on this exact topic so Supabase Realtime v2
  // never opens a duplicate channel with the same topic and drops incoming messages/replies.
  const liveSubscribed = liveSubscribedBroadcastChannels.get(channelName);
  if (liveSubscribed) {
    return Promise.resolve(liveSubscribed);
  }

  const existing = activeBroadcastChannels.get(channelName);
  if (existing) {
    existing.lastUsedMs = Date.now();
    return existing.promise;
  }

  evictLeastRecentlyUsedBroadcastChannel();

  const record: {
    promise: Promise<RealtimeChannel | null>;
    lastUsedMs: number;
    channel?: RealtimeChannel;
  } = {
    lastUsedMs: Date.now(),
    promise: Promise.resolve(null),
  };

  record.promise = new Promise<RealtimeChannel | null>((resolve) => {
    try {
      const client = getSupabaseClient();
      const ch = client.channel(channelName, {
        config: {
          broadcast: { self: false, ack: false },
        },
      });
      record.channel = ch;
      let settled = false;
      let cleanupScheduled = false;
      const timer = globalThis.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(ch);
        }
      }, 1500);
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED' && !settled) {
          settled = true;
          globalThis.clearTimeout(timer);
          resolve(ch);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          // Always evict dead/closed channels from cache, but NEVER call removeChannel synchronously
          // inside the subscribe callback (removeChannel emits CLOSED synchronously -> stack overflow).
          if (activeBroadcastChannels.get(channelName) === record) {
            activeBroadcastChannels.delete(channelName);
          }
          if (!cleanupScheduled) {
            cleanupScheduled = true;
            globalThis.setTimeout(() => {
              try {
                void client.removeChannel(ch);
              } catch {
                // ignore
              }
            }, 0);
          }
          if (!settled) {
            settled = true;
            globalThis.clearTimeout(timer);
            resolve(null);
          }
        }
      });
    } catch {
      activeBroadcastChannels.delete(channelName);
      resolve(null);
    }
  });

  activeBroadcastChannels.set(channelName, record);
  return record.promise;
}

/**
 * Strictly waits for a Supabase Realtime broadcast channel to reach `SUBSCRIBED`
 * (never returns an unsubscribed channel on timeout) and returns detailed error text on failure.
 */
const CALL_SIGNAL_SUBSCRIBE_TIMEOUT_MS = getSignalingTimeoutMs();
const CALL_SIGNAL_MAX_RETRIES = 3;
const MAX_QUEUED_CALL_SIGNALS_PER_TOPIC = 30;
const pendingCallSignalQueue = new Map<
  string,
  Array<{ event: SupabaseCallSignalEvent; payload: SupabaseCallSignalPayload }>
>();

function enqueuePendingCallSignal(
  topic: string,
  event: SupabaseCallSignalEvent,
  payload: SupabaseCallSignalPayload
): void {
  if (event !== 'webrtc-offer' && event !== 'webrtc-answer' && event !== 'ice-candidate' && event !== 'incoming-call') {
    return;
  }
  const list = pendingCallSignalQueue.get(topic) || [];
  // Deduplicate latest offer/answer per callId while preserving ICE order
  if (event === 'webrtc-offer' || event === 'webrtc-answer' || event === 'incoming-call') {
    const filtered = list.filter((item) => !(item.event === event && item.payload.callId === payload.callId));
    filtered.push({ event, payload });
    pendingCallSignalQueue.set(topic, filtered.slice(-MAX_QUEUED_CALL_SIGNALS_PER_TOPIC));
    return;
  }
  list.push({ event, payload });
  pendingCallSignalQueue.set(topic, list.slice(-MAX_QUEUED_CALL_SIGNALS_PER_TOPIC));
}

function flushPendingCallSignals(topic: string, channel: RealtimeChannel): void {
  const queued = pendingCallSignalQueue.get(topic);
  if (!queued || queued.length === 0) return;
  pendingCallSignalQueue.delete(topic);
  for (const item of queued) {
    void channel
      .send({
        type: 'broadcast',
        event: item.event,
        payload: item.payload,
      })
      .catch(() => {});
  }
}

function getOrJoinSubscribedBroadcastChannelDetailed(
  channelName: string,
  timeoutMs = CALL_SIGNAL_SUBSCRIBE_TIMEOUT_MS
): Promise<{ channel: RealtimeChannel | null; error?: string }> {
  const existingLive = liveSubscribedBroadcastChannels.get(channelName);
  if (existingLive) {
    const chState = (existingLive as unknown as { state?: string }).state;
    if (!chState || chState === 'joined') {
      flushPendingCallSignals(channelName, existingLive);
      return Promise.resolve({ channel: existingLive });
    }
    liveSubscribedBroadcastChannels.delete(channelName);
  }

  const existing = activeBroadcastChannels.get(channelName);
  if (existing) {
    existing.lastUsedMs = Date.now();
    return existing.promise.then((ch) => {
      if (!ch) {
        return { channel: null, error: `Realtime channel "${channelName}" failed to subscribe.` };
      }
      const chState = (ch as unknown as { state?: string }).state;
      if (chState && chState !== 'joined') {
        activeBroadcastChannels.delete(channelName);
        return getOrJoinSubscribedBroadcastChannelDetailed(channelName, timeoutMs);
      }
      flushPendingCallSignals(channelName, ch);
      return { channel: ch };
    });
  }

  evictLeastRecentlyUsedBroadcastChannel();

  let resolveDetailed!: (res: { channel: RealtimeChannel | null; error?: string }) => void;
  const detailedPromise = new Promise<{ channel: RealtimeChannel | null; error?: string }>((resolve) => {
    resolveDetailed = resolve;
  });

  const record: {
    promise: Promise<RealtimeChannel | null>;
    lastUsedMs: number;
    channel?: RealtimeChannel;
  } = {
    lastUsedMs: Date.now(),
    promise: detailedPromise.then((r) => r.channel),
  };

  try {
    const client = getSupabaseClient();
    const ch = client.channel(channelName, {
      config: {
        broadcast: { self: false, ack: true },
      },
    });
    record.channel = ch;
    let settled = false;
    let cleanupScheduled = false;
    const isCallTopic =
      channelName.startsWith('pkchat:calls:') || channelName.startsWith('pkchat:call:');
    const timer = globalThis.setTimeout(() => {
      if (!settled) {
        settled = true;
        if (activeBroadcastChannels.get(channelName) === record) {
          activeBroadcastChannels.delete(channelName);
        }
        if (liveSubscribedBroadcastChannels.get(channelName) === ch) {
          liveSubscribedBroadcastChannels.delete(channelName);
        }
        if (!cleanupScheduled) {
          cleanupScheduled = true;
          try {
            void client.removeChannel(ch);
          } catch {
            // ignore
          }
        }
        if (isCallTopic) {
          console.warn(`[PKCHAT Call Signal] ${channelName} TIMED_OUT (${timeoutMs}ms) — closed slot cleanly`);
        }
        resolveDetailed({
          channel: null,
          error: `Realtime subscribe timed out after ${timeoutMs}ms on "${channelName}".`,
        });
      }
    }, timeoutMs);
    ch.subscribe((status, err) => {
      if (status === 'SUBSCRIBED') {
        if (isCallTopic) {
          console.log(`[PKCHAT Call Signal] ${channelName} SUBSCRIBED`);
        }
        flushPendingCallSignals(channelName, ch);
        if (!settled) {
          settled = true;
          globalThis.clearTimeout(timer);
          resolveDetailed({ channel: ch });
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        if (isCallTopic) {
          console.warn(`[PKCHAT Call Signal] ${channelName} ${status}`);
        }
        if (activeBroadcastChannels.get(channelName) === record) {
          activeBroadcastChannels.delete(channelName);
        }
        if (!cleanupScheduled) {
          cleanupScheduled = true;
          globalThis.setTimeout(() => {
            try {
              void client.removeChannel(ch);
            } catch {
              // ignore
            }
          }, 0);
        }
        if (!settled) {
          settled = true;
          globalThis.clearTimeout(timer);
          const errDetail = err?.message ? `: ${err.message}` : '';
          resolveDetailed({
            channel: null,
            error: `Realtime channel "${channelName}" status ${status}${errDetail}`,
          });
        }
      }
    });
  } catch (err) {
    activeBroadcastChannels.delete(channelName);
    resolveDetailed({
      channel: null,
      error: err instanceof Error ? err.message : `Unable to open Realtime channel "${channelName}".`,
    });
  }

  activeBroadcastChannels.set(channelName, record);
  return detailedPromise;
}

export interface PublishMessageResult {
  ok: boolean;
  dbOk: boolean;
  broadcastOk: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export function buildCanonicalDirectChatId(uidA: string, uidB: string): string {
  const cleanA = String(uidA || '').trim();
  const cleanB = String(uidB || '').trim();
  const pair = [cleanA, cleanB].filter(Boolean).sort();
  if (pair.length === 0) return '';
  if (pair.length === 1) {
    pair.push(pair[0]);
  }
  const raw = `chat_${pair[0]}_${pair[1]}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (raw.length <= 120) return raw;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36);
  return `${raw.slice(0, 120 - suffix.length - 1)}_${suffix}`;
}

export function normalizeDirectParticipantIds(uidA: string, uidB?: string): string[] {
  const list = [String(uidA || '').trim(), String(uidB || '').trim()].filter(Boolean);
  return Array.from(new Set(list)).sort().slice(0, 100);
}

export async function publishMessageToSupabaseDetailed(msg: {
  messageId: string;
  chatId: string;
  roomId?: string;
  conversationId?: string;
  chatType: 'direct' | 'group';
  participantIds: string[];
  senderId: string;
  senderName: string;
  senderLanguage: string;
  messageType: ChatMessage['messageType'];
  msgType?: string;
  originalText: string;
  e2eeEnabled?: boolean;
  encryptedPayload?: string;
  iv?: string;
  senderKeyId?: string;
  recipientKeyId?: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSize?: number;
  mediaDuration?: number;
  thumbnailUrl?: string;
  mediaUrl?: string;
  storagePath?: string;
  storageBucket?: string;
  lat?: number;
  lng?: number;
  accuracy?: number;
  mapsUrl?: string;
  replyToId?: string;
  replyToText?: string;
  replyToSender?: string;
  occasionKey?: string;
  effect?: string;
  metadata?: Record<string, unknown>;
  expiresAtMs?: number;
}): Promise<PublishMessageResult> {
  const safeChatId = sanitizeSupabaseChannelKey(msg.chatId);
  if (!safeChatId || !msg.messageId || !msg.senderId) {
    return {
      ok: false,
      dbOk: false,
      broadcastOk: false,
      errorCode: 'INVALID_PAYLOAD',
      errorMessage: 'Missing chatId, messageId, or senderId.',
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      dbOk: false,
      broadcastOk: false,
      errorCode: 'OFFLINE',
      errorMessage: 'Device is offline.',
    };
  }

  const client = getSupabaseClient();
  const resolveSessionUid = async (forceRefresh = false): Promise<{
    sessionUid: string;
    sessionError: unknown;
  }> => {
    if (forceRefresh) {
      console.log('[PKCHAT Auth] Attempting supabase.auth.refreshSession() before sending message:', msg.messageId);
      const refreshed = await refreshSupabaseSessionDetailed();
      return {
        sessionUid: refreshed.ok ? refreshed.sessionUid : '',
        sessionError: refreshed.ok ? null : refreshed.error || 'AUTH_REFRESH_FAILED',
      };
    }
    const { data: sessionData, error: sessionErr } = await client.auth
      .getSession()
      .catch((err) => ({ data: null, error: err }));
    const existingSession = sessionData?.session;
    if (existingSession?.access_token && !isAccessTokenForCurrentProject(existingSession.access_token)) {
      console.warn('[PKCHAT Auth] Cached session JWT belongs to a different Supabase project — requesting fresh sign-in.');
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
      return { sessionUid: '', sessionError: 'PROJECT_MISMATCH' };
    }
    if (existingSession?.access_token) {
      try {
        client.realtime.setAuth(existingSession.access_token);
      } catch {
        // ignore
      }
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = typeof existingSession?.expires_at === 'number' ? existingSession.expires_at : 0;
    if (existingSession && expiresAt > 0 && expiresAt - nowSec < 30) {
      console.log('[PKCHAT Auth] Session token expiring soon (<30s) — refreshing proactively.');
      const refreshed = await refreshSupabaseSessionDetailed();
      if (refreshed.ok) {
        return { sessionUid: refreshed.sessionUid, sessionError: null };
      }
      return { sessionUid: existingSession.user?.id || '', sessionError: null };
    }
    return {
      sessionUid: existingSession?.user?.id || '',
      sessionError: sessionErr || null,
    };
  };

  let { sessionUid, sessionError } = await resolveSessionUid(false);
  if (!sessionUid && sessionError !== 'PROJECT_MISMATCH') {
    const refreshed = await resolveSessionUid(true);
    sessionUid = refreshed.sessionUid;
    sessionError = refreshed.sessionError;
  }

  if (sessionError || !sessionUid) {
    return {
      ok: false,
      dbOk: false,
      broadcastOk: false,
      errorCode: 'AUTH_REQUIRED',
      errorMessage: 'Background sync deferred until signed in.',
    };
  }
  if (msg.senderId !== sessionUid) {
    return {
      ok: false,
      dbOk: false,
      broadcastOk: false,
      errorCode: 'AUTH_UID_MISMATCH',
      errorMessage: 'Sender ID mismatch against active Supabase session.',
    };
  }

  const isVoiceMsg = msg.messageType === 'voice';
  const mediaSanitizeOpts = isVoiceMsg
    ? { allowSmallAudioDataUrl: true, maxDataUrlBytes: 260_000 }
    : undefined;

  const createdAt = new Date().toISOString();
  const safeMediaUrl = sanitizeServerMediaRef(msg.mediaUrl, mediaSanitizeOpts);
  const safeThumbUrl = isValidHttpsMediaUrl(msg.thumbnailUrl)
    ? msg.thumbnailUrl!.trim().slice(0, 2048)
    : undefined;
  const resolvedMsgType = String(msg.msgType || msg.messageType || 'text').slice(0, 32);
  const isLocationPublish =
    msg.messageType === 'location' ||
    resolvedMsgType === 'location' ||
    (typeof msg.lat === 'number' && Number.isFinite(msg.lat) && typeof msg.lng === 'number' && Number.isFinite(msg.lng));
  const hasEncryptedEnvelope =
    !isLocationPublish &&
    Boolean(msg.encryptedPayload && msg.encryptedPayload.trim().length > 0);
  const expiresAtIso =
    typeof msg.expiresAtMs === 'number' && Number.isFinite(msg.expiresAtMs) && msg.expiresAtMs > Date.now()
      ? new Date(msg.expiresAtMs).toISOString()
      : undefined;

  // Enforce zero-plaintext E2EE boundary: when E2EE is enabled and encrypted_payload is provided,
  // never transmit plaintext original_text or reply_to_text to Supabase DB or Realtime broadcast.
  if (!isLocationPublish && msg.e2eeEnabled && !hasEncryptedEnvelope) {
    return {
      ok: false,
      dbOk: false,
      broadcastOk: false,
      errorCode: 'E2EE_ENCRYPT_REQUIRED',
      errorMessage: 'E2EE message cannot be sent without an encrypted payload.',
    };
  }

  // Ensure active sessionUid is always present in participant_ids so RLS messages_insert_sender passes cleanly
  const cleanParticipants = (msg.participantIds || []).filter(
    (p) => Boolean(p) && p !== 'pkchat_local_user' && p !== 'pkchat_preview_user'
  );
  const normalizedParticipants = Array.from(new Set([sessionUid, ...cleanParticipants]))
    .sort()
    .slice(0, 100);

  const safeMediaSize =
    typeof msg.mediaSize === 'number' && Number.isFinite(msg.mediaSize) && msg.mediaSize >= 0
      ? Math.round(msg.mediaSize)
      : undefined;
  const safeMediaDuration =
    typeof msg.mediaDuration === 'number' &&
    Number.isFinite(msg.mediaDuration) &&
    msg.mediaDuration >= 0
      ? Number(msg.mediaDuration.toFixed(2))
      : undefined;

  // Never send a non-UUID `chat_` prefix into UUID-typed room_id / conversation_id columns.
  const rawRoomId = msg.roomId?.trim();
  const rawConversationId = msg.conversationId?.trim();
  let resolvedRoomUuid: string | undefined = isValidUuid(rawRoomId) ? rawRoomId : undefined;
  let resolvedConversationUuid: string | undefined = isValidUuid(rawConversationId)
    ? rawConversationId
    : undefined;
  const needsUuidResolution =
    (Boolean(rawRoomId) && !resolvedRoomUuid) ||
    (Boolean(rawConversationId) && !resolvedConversationUuid);
  if (needsUuidResolution) {
    const resolved = await resolveConversationUuidFromSupabase(client, {
      rawKey: rawConversationId || rawRoomId || msg.chatId,
      sessionUid,
      participantIds: normalizedParticipants,
      chatType: msg.chatType === 'group' ? 'group' : 'direct',
    });
    if (resolved) {
      if (rawRoomId && !resolvedRoomUuid) resolvedRoomUuid = resolved;
      if (rawConversationId && !resolvedConversationUuid) resolvedConversationUuid = resolved;
    }
  }

  const normalizedPlainText = hasEncryptedEnvelope
    ? ''
    : String(msg.originalText ?? '').slice(0, 10000);
  const cleanStorageBucket = msg.storageBucket?.trim() || (isVoiceMsg ? VOICE_MESSAGES_BUCKET : undefined);
  const cleanStoragePath = msg.storagePath?.trim()
    ? normalizeStoragePath(cleanStorageBucket || VOICE_MESSAGES_BUCKET, msg.storagePath)
    : undefined;
  const mergedMetadata: Record<string, unknown> = {
    ...(msg.metadata && typeof msg.metadata === 'object' ? msg.metadata : {}),
    ...(cleanStoragePath ? { storage_path: cleanStoragePath } : {}),
    ...(cleanStorageBucket && cleanStoragePath ? { storage_bucket: cleanStorageBucket } : {}),
    ...(typeof msg.lat === 'number' && Number.isFinite(msg.lat) ? { lat: msg.lat } : {}),
    ...(typeof msg.lng === 'number' && Number.isFinite(msg.lng) ? { lng: msg.lng } : {}),
    ...(typeof msg.accuracy === 'number' && Number.isFinite(msg.accuracy)
      ? { accuracy: Math.round(msg.accuracy) }
      : {}),
    ...(msg.mapsUrl?.trim() ? { mapsUrl: msg.mapsUrl.trim() } : {}),
  };
  const derivedEffect =
    msg.effect?.trim() ||
    (msg.occasionKey === 'good_morning' || msg.occasionKey === 'good_night'
      ? msg.occasionKey
      : undefined) ||
    (!hasEncryptedEnvelope ? detectGreetingEffectFromText(normalizedPlainText) : undefined);
  if (derivedEffect) {
    mergedMetadata.effect = derivedEffect.slice(0, 64);
  }
  const hasMergedMetadata = Object.keys(mergedMetadata).length > 0;

  const rowPayload: SupabaseMessageRow = omitNullishFields(
    buildLightweightServerPayload(
      {
        message_id: msg.messageId.slice(0, 128),
        chat_id: msg.chatId.slice(0, 128),
        ...(resolvedRoomUuid ? { room_id: resolvedRoomUuid } : {}),
        ...(resolvedConversationUuid ? { conversation_id: resolvedConversationUuid } : {}),
        chat_type: msg.chatType === 'group' ? 'group' : 'direct',
        participant_ids: normalizedParticipants,
        sender_id: sessionUid.slice(0, 128),
        sender_name: msg.senderName.slice(0, 100),
        sender_language: msg.senderLanguage.slice(0, 16),
        message_type: msg.messageType || 'text',
        msg_type: resolvedMsgType,
        original_text: normalizedPlainText,
        ...(!hasEncryptedEnvelope && normalizedPlainText
          ? {
              content: normalizedPlainText,
              text: normalizedPlainText,
              body: normalizedPlainText,
              message: normalizedPlainText,
            }
          : {}),
        ...(hasEncryptedEnvelope ? { encrypted_payload: msg.encryptedPayload!.trim().slice(0, 64000) } : {}),
        ...(hasEncryptedEnvelope && msg.iv?.trim() ? { iv: msg.iv.trim().slice(0, 128) } : {}),
        ...(hasEncryptedEnvelope && msg.senderKeyId?.trim()
          ? { sender_key_id: msg.senderKeyId.trim().slice(0, 64) }
          : {}),
        ...(hasEncryptedEnvelope && msg.recipientKeyId?.trim()
          ? { recipient_key_id: msg.recipientKeyId.trim().slice(0, 64) }
          : {}),
        ...(safeMediaUrl ? { media_url: safeMediaUrl } : {}),
        ...(cleanStoragePath ? { storage_path: cleanStoragePath } : {}),
        ...(cleanStorageBucket && cleanStoragePath ? { storage_bucket: cleanStorageBucket } : {}),
        ...(!hasEncryptedEnvelope && msg.mediaName?.trim()
          ? { media_name: msg.mediaName.trim().slice(0, 255) }
          : {}),
        ...(!hasEncryptedEnvelope && msg.mediaMimeType?.trim()
          ? { media_mime_type: msg.mediaMimeType.trim().slice(0, 100) }
          : {}),
        ...(!hasEncryptedEnvelope && typeof safeMediaSize === 'number'
          ? { media_size: safeMediaSize }
          : {}),
        ...(typeof safeMediaDuration === 'number' ? { media_duration: safeMediaDuration } : {}),
        ...(!hasEncryptedEnvelope && safeThumbUrl ? { thumbnail_url: safeThumbUrl } : {}),
        ...(msg.replyToId?.trim() ? { reply_to_id: msg.replyToId.trim().slice(0, 128) } : {}),
        ...(!hasEncryptedEnvelope && msg.replyToText?.trim()
          ? { reply_to_text: msg.replyToText.trim().slice(0, 300) }
          : {}),
        ...(msg.replyToSender?.trim() ? { reply_to_sender: msg.replyToSender.trim().slice(0, 100) } : {}),
        ...(msg.occasionKey?.trim() ? { occasion_key: msg.occasionKey.trim().slice(0, 64) } : {}),
        ...(derivedEffect ? { effect: derivedEffect.slice(0, 64) } : {}),
        ...(typeof msg.lat === 'number' && Number.isFinite(msg.lat) ? { lat: msg.lat } : {}),
        ...(typeof msg.lng === 'number' && Number.isFinite(msg.lng) ? { lng: msg.lng } : {}),
        ...(typeof msg.accuracy === 'number' && Number.isFinite(msg.accuracy)
          ? { accuracy: Math.round(msg.accuracy) }
          : {}),
        ...(msg.mapsUrl?.trim() ? { maps_url: msg.mapsUrl.trim() } : {}),
        ...(hasMergedMetadata ? { metadata: mergedMetadata } : {}),
        delivered_to: [sessionUid],
        read_by: [sessionUid],
        ...(expiresAtIso ? { expires_at: expiresAtIso } : {}),
        created_at: createdAt,
      },
      mediaSanitizeOpts
    ) as Record<string, unknown>
  ) as SupabaseMessageRow;

  const classifyDbError = (errObj: {
    code?: string | null;
    message?: string | null;
    status?: number | null;
  }): {
    errorCode: string;
    errorMessage: string;
  } => {
    const rawCode = String(errObj.code || '').trim();
    const rawMsg = String(errObj.message || '').trim();
    const rawStatus = typeof errObj.status === 'number' ? errObj.status : 0;
    if (
      rawStatus === 401 ||
      rawCode === '401' ||
      rawCode === 'PGRST301' ||
      /jwt expired|invalid jwt|not authenticated|unauthorized|\b401\b/i.test(rawMsg)
    ) {
      return {
        errorCode: 'AUTH_REQUIRED',
        errorMessage: 'Session token expired (401). Please sign in and retry.',
      };
    }
    if (rawCode === '42501' || /row-level security|permission denied/i.test(rawMsg)) {
      return {
        errorCode: '42501',
        errorMessage: rawMsg
          ? `RLS permission denied (42501): ${rawMsg}`
          : 'Permission denied by row-level security policy (42501).',
      };
    }
    if (rawCode === '22P02' || /invalid input syntax for type uuid/i.test(rawMsg)) {
      return {
        errorCode: '22P02',
        errorMessage:
          rawMsg ||
          'Invalid UUID for room_id/conversation_id/chat_id. Resolve a valid UUID from public.conversations.',
      };
    }
    if (
      !rawCode &&
      /failed to fetch|network|fetch|timeout|abort|econnrefused|err_internet|load failed/i.test(rawMsg)
    ) {
      return {
        errorCode: 'NETWORK_ERROR',
        errorMessage: rawMsg || 'Network connection error while sending.',
      };
    }
    return {
      errorCode: rawCode || 'DB_INSERT_FAILED',
      errorMessage: rawMsg || 'Database insert failed.',
    };
  };

  const insertMessageRow = async (payloadToWrite: SupabaseMessageRow) => {
    const workingPayload: Record<string, unknown> = { ...omitNullishFields(payloadToWrite as Record<string, unknown>) };
    // Safety guard: never send a non-UUID value (e.g. `chat_...`) inside room_id or conversation_id
    for (const uuidCol of ['room_id', 'conversation_id'] as const) {
      const val = workingPayload[uuidCol];
      if (typeof val === 'string' && !isValidUuid(val)) {
        delete workingPayload[uuidCol];
      }
    }

    let { error } = await client.from('messages').insert(workingPayload);
    if (error) {
      const errCode = String(error.code || '').trim();
      const errMsg = String(error.message || '').trim();
      const isAuthExpiredError =
        errCode === 'PGRST301' ||
        errCode === '401' ||
        /jwt expired|invalid jwt|not authenticated|unauthorized|\b401\b/i.test(errMsg);
      const isRlsError =
        errCode === '42501' || /row-level security|permission denied/i.test(errMsg);

      if (isAuthExpiredError || isRlsError) {
        console.warn(
          `[PKCHAT Messages] Insert hit ${isAuthExpiredError ? 'auth/401' : 'RLS/42501'} error — attempting refreshSession() once:`,
          errCode,
          errMsg
        );
        const refreshed = await resolveSessionUid(true);
        if (refreshed.sessionUid === sessionUid) {
          const retried = await client.from('messages').insert(workingPayload);
          error = retried.error;
        } else if (isAuthExpiredError && !refreshed.sessionUid) {
          const reason = 'Session token expired (401). Please sign in again to send your message.';
          dispatchAuthRequiredEvent({
            reason,
            actionLabel: 'Send message',
            messageId: msg.messageId,
          });
          return {
            ok: false as const,
            errorCode: 'AUTH_REQUIRED',
            errorMessage: reason,
          };
        }
        // For pure 42501 RLS errors where refresh did not return a new session,
        // keep the original 42501 error so it is accurately reported instead of masked as 401.
      }
    }
    if (!error || error.code === '23505') {
      console.log('[PKCHAT Messages] DB insert confirmed for messageId:', msg.messageId, 'chatId:', msg.chatId);
      return { ok: true as const };
    }

    // Intercept PostgreSQL 22P02 (`invalid input syntax for type uuid`) by resolving a real UUID from public.conversations
    if (error.code === '22P02' || /invalid input syntax for type uuid/i.test(String(error.message || ''))) {
      const resolvedUuid = await resolveConversationUuidFromSupabase(client, {
        rawKey: String(workingPayload.chat_id || msg.chatId),
        sessionUid,
        participantIds: normalizedParticipants,
        chatType: msg.chatType === 'group' ? 'group' : 'direct',
      });
      if (resolvedUuid) {
        if (typeof workingPayload.chat_id === 'string' && !isValidUuid(workingPayload.chat_id)) {
          workingPayload.chat_id = resolvedUuid;
        }
        if (/conversation_id/i.test(String(error.message || ''))) {
          workingPayload.conversation_id = resolvedUuid;
        }
        if (/room_id/i.test(String(error.message || ''))) {
          workingPayload.room_id = resolvedUuid;
        }
        const retryUuid = await client.from('messages').insert(omitNullishFields(workingPayload));
        error = retryUuid.error;
        if (!error || error.code === '23505') {
          return { ok: true as const };
        }
      } else {
        return {
          ok: false as const,
          errorCode: '22P02',
          errorMessage:
            'Could not resolve a valid conversation UUID from public.conversations for this chat.',
        };
      }
    }

    // Dynamic PGRST204 / 42703 column-stripping retry loop so partially migrated DBs never drop messages
    // Never strip encrypted_payload / iv when sending an E2EE message — fail closed instead of leaking plaintext.
    const optionalCols = [
      'room_id',
      'conversation_id',
      'msg_type',
      'content',
      'text',
      'body',
      'message',
      'storage_path',
      'storage_bucket',
      'media_size',
      'media_duration',
      'thumbnail_url',
      'reply_to_sender',
      'occasion_key',
      'effect',
      'lat',
      'lng',
      'accuracy',
      'maps_url',
      'metadata',
      'expires_at',
      'sender_key_id',
      'recipient_key_id',
    ];
    for (let attempt = 0; attempt < 8 && error && (error.code === '42703' || error.code === 'PGRST204'); attempt += 1) {
      const missingCol = extractMissingColumnName(String(error.message || ''));
      if (
        hasEncryptedEnvelope &&
        (missingCol === 'encrypted_payload' || missingCol === 'iv')
      ) {
        return {
          ok: false as const,
          errorCode: 'E2EE_SCHEMA_MISSING',
          errorMessage: `Database table public.messages is missing required E2EE column "${missingCol}". Run supabase/schema.sql to enable encrypted messaging.`,
        };
      }
      if (missingCol && missingCol in workingPayload) {
        delete workingPayload[missingCol];
      } else {
        let removedAny = false;
        for (const col of optionalCols) {
          if (col in workingPayload) {
            delete workingPayload[col];
            removedAny = true;
          }
        }
        if (!removedAny) break;
      }
      const retry = await client.from('messages').insert(omitNullishFields(workingPayload));
      error = retry.error;
      if (!error || error.code === '23505') {
        return { ok: true as const };
      }
    }

    if (error && !error.code?.startsWith('23505')) {
      return { ok: false as const, ...classifyDbError(error) };
    }
    return { ok: true as const };
  };

  let dbOutcome: { ok: boolean; errorCode?: string; errorMessage?: string };
  try {
    dbOutcome = await insertMessageRow(rowPayload);
  } catch (err) {
    const msgText = err instanceof Error ? err.message : String(err || 'Network error');
    dbOutcome = {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      errorMessage: msgText,
    };
  }

  if (!dbOutcome.ok) {
    return {
      ok: false,
      dbOk: false,
      broadcastOk: false,
      errorCode: dbOutcome.errorCode || 'DB_WRITE_FAILED',
      errorMessage: dbOutcome.errorMessage || 'Background sync deferred.',
    };
  }

  const sendSubscribedBroadcast = async (
    topic: string,
    event: string,
    payload: Record<string, unknown>
  ): Promise<boolean> => {
    try {
      const joined = await getOrJoinSubscribedBroadcastChannelDetailed(topic, 3500);
      if (!joined.channel) return false;
      const res = await joined.channel.send({
        type: 'broadcast',
        event,
        payload,
      });
      return res === 'ok';
    } catch {
      return false;
    }
  };

  const broadcastGreetingEffect =
    (typeof rowPayload.effect === 'string' && rowPayload.effect.trim()) ||
    msg.effect?.trim() ||
    (msg.occasionKey === 'good_morning' || msg.occasionKey === 'good_night'
      ? msg.occasionKey
      : undefined) ||
    (!hasEncryptedEnvelope ? detectGreetingEffectFromText(msg.originalText) : undefined);
  const broadcastPayload: Record<string, unknown> = {
    ...(rowPayload as unknown as Record<string, unknown>),
    ...(broadcastGreetingEffect
      ? {
          effect: broadcastGreetingEffect,
          metadata: {
            ...(msg.metadata && typeof msg.metadata === 'object' ? msg.metadata : {}),
            effect: broadcastGreetingEffect,
          },
        }
      : msg.metadata
        ? { metadata: msg.metadata }
        : {}),
  };

  const chatBroadcastTask = sendSubscribedBroadcast(
    `pkchat:chat:${safeChatId}`,
    'new-message',
    broadcastPayload
  );

  const inboxBroadcastTask = (async (): Promise<boolean> => {
    try {
      const recipients = (rowPayload.participant_ids || [])
        .filter((pid) => pid && pid !== rowPayload.sender_id)
        .slice(0, 12);
      if (recipients.length === 0) return false;
      const results = await Promise.allSettled(
        recipients.map(async (recipientUid) => {
          const safeRecipient = sanitizeSupabaseChannelKey(recipientUid);
          if (!safeRecipient) return false;
          return sendSubscribedBroadcast(
            `pkchat:inbox:${safeRecipient}`,
            'new-message',
            broadcastPayload
          );
        })
      );
      return results.some((r) => r.status === 'fulfilled' && r.value === true);
    } catch {
      return false;
    }
  })();

  const [chatRes, inboxRes] = await Promise.allSettled([chatBroadcastTask, inboxBroadcastTask]);
  const chatOk = chatRes.status === 'fulfilled' && chatRes.value;
  const inboxOk = inboxRes.status === 'fulfilled' && inboxRes.value;

  return {
    ok: true,
    dbOk: true,
    broadcastOk: chatOk || inboxOk,
  };
}

export async function publishMessageToSupabase(msg: {
  messageId: string;
  chatId: string;
  roomId?: string;
  conversationId?: string;
  chatType: 'direct' | 'group';
  participantIds: string[];
  senderId: string;
  senderName: string;
  senderLanguage: string;
  messageType: ChatMessage['messageType'];
  msgType?: string;
  originalText: string;
  e2eeEnabled?: boolean;
  encryptedPayload?: string;
  iv?: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSize?: number;
  mediaDuration?: number;
  thumbnailUrl?: string;
  mediaUrl?: string;
  replyToId?: string;
  replyToText?: string;
  replyToSender?: string;
  occasionKey?: string;
  expiresAtMs?: number;
}): Promise<boolean> {
  const res = await publishMessageToSupabaseDetailed(msg);
  return res.ok;
}

export async function fetchChatMessagesFromSupabase(
  chatId: string,
  limitCount = 60,
  beforeCreatedAt?: string
): Promise<ChatMessage[]> {
  const cleanChatId = String(chatId || '').trim();
  if (!cleanChatId) return [];
  const safeLimit = Math.max(1, Math.min(200, limitCount));
  const nowIso = new Date().toISOString();
  return withSupabaseRetry(
    async () => {
      const client = getSupabaseClient();
      const { data: sessionData } = await client.auth.getSession().catch(() => ({ data: null }));
      const sessionUid = sessionData?.session?.user?.id || '';
      if (!sessionUid) return [];

      let q = client
        .from('messages')
        .select('*')
        .eq('chat_id', cleanChatId)
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
        .order('created_at', { ascending: false })
        .limit(safeLimit);
      if (beforeCreatedAt) {
        q = q.lt('created_at', beforeCreatedAt);
      }
      let { data, error } = await q;

      if (error && (error.code === '42703' || error.code === 'PGRST204')) {
        let fallbackQ = client
          .from('messages')
          .select('*')
          .eq('chat_id', cleanChatId)
          .order('created_at', { ascending: false })
          .limit(safeLimit);
        if (beforeCreatedAt) {
          fallbackQ = fallbackQ.lt('created_at', beforeCreatedAt);
        }
        const retry = await fallbackQ;
        data = retry.data;
        error = retry.error;
      }

      if (error || !Array.isArray(data)) return [];
      return data
        .map((row) => mapSupabaseRowToChatMessage(row as SupabaseMessageRow))
        .filter((m): m is ChatMessage => {
          if (!m) return false;
          return (
            m.senderId === sessionUid ||
            (Array.isArray(m.participantIds) && m.participantIds.includes(sessionUid))
          );
        })
        .reverse();
    },
    []
  );
}

export async function fetchRecentUserMessagesFromSupabase(
  uid: string,
  limitCount = 150,
  beforeCreatedAt?: string
): Promise<ChatMessage[]> {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid || cleanUid === 'pkchat_local_user') return [];
  const safeLimit = Math.max(1, Math.min(200, limitCount));
  const nowIso = new Date().toISOString();
  return withSupabaseRetry(
    async () => {
      const client = getSupabaseClient();
      const { data: sessionData } = await client.auth.getSession().catch(() => ({ data: null }));
      const sessionUid = sessionData?.session?.user?.id || '';
      if (!sessionUid || sessionUid !== cleanUid) return [];

      let q = client
        .from('messages')
        .select('*')
        .contains('participant_ids', [cleanUid])
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
        .order('created_at', { ascending: false })
        .limit(safeLimit);
      if (beforeCreatedAt) {
        q = q.lt('created_at', beforeCreatedAt);
      }
      let { data, error } = await q;

      if (error && (error.code === '42703' || error.code === 'PGRST204')) {
        let fallbackQ = client
          .from('messages')
          .select('*')
          .contains('participant_ids', [cleanUid])
          .order('created_at', { ascending: false })
          .limit(safeLimit);
        if (beforeCreatedAt) {
          fallbackQ = fallbackQ.lt('created_at', beforeCreatedAt);
        }
        const retry = await fallbackQ;
        data = retry.data;
        error = retry.error;
      }

      if (error || !Array.isArray(data)) return [];
      return data
        .map((row) => mapSupabaseRowToChatMessage(row as SupabaseMessageRow))
        .filter((m): m is ChatMessage => {
          if (!m) return false;
          return (
            m.senderId === cleanUid ||
            (Array.isArray(m.participantIds) && m.participantIds.includes(cleanUid))
          );
        })
        .reverse();
    },
    []
  );
}

export async function markMessageReadInSupabase(params: {
  chatId: string;
  messageId: string;
  senderId?: string;
  deliveredTo: string[];
  readBy: string[];
}): Promise<boolean> {
  const safeChatId = sanitizeSupabaseChannelKey(params.chatId);
  const cleanMsgId = String(params.messageId || '').trim();
  if (!safeChatId || !cleanMsgId) return false;

  const cleanReadBy = Array.from(new Set(params.readBy.filter(Boolean))).slice(0, 100);
  const cleanDelivered = Array.from(
    new Set([...params.deliveredTo.filter(Boolean), ...cleanReadBy])
  ).slice(0, 100);
  const receiptPayload = {
    chat_id: params.chatId,
    message_id: cleanMsgId,
    ...(params.senderId ? { sender_id: params.senderId } : {}),
    delivered_to: cleanDelivered,
    read_by: cleanReadBy,
  };

  let broadcastOk = false;
  try {
    const joined = await getOrJoinSubscribedBroadcastChannelDetailed(
      `pkchat:chat:${safeChatId}`,
      3000
    );
    if (joined.channel) {
      const res = await joined.channel.send({
        type: 'broadcast',
        event: 'message-read',
        payload: receiptPayload,
      });
      broadcastOk = res === 'ok';
    }
  } catch {
    // Non-fatal
  }

  // Also ping sender's personal inbox so ticks flip immediately even on Chat List
  if (params.senderId) {
    try {
      const safeSender = sanitizeSupabaseChannelKey(params.senderId);
      if (safeSender) {
        const joined = await getOrJoinSubscribedBroadcastChannelDetailed(
          `pkchat:inbox:${safeSender}`,
          3000
        );
        if (joined.channel) {
          const res = await joined.channel.send({
            type: 'broadcast',
            event: 'message-read',
            payload: receiptPayload,
          });
          broadcastOk = broadcastOk || res === 'ok';
        }
      }
    } catch {
      // Non-fatal
    }
  }

  let dbOk = false;
  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('messages')
      .update({
        delivered_to: cleanDelivered,
        read_by: cleanReadBy,
      })
      .eq('message_id', cleanMsgId);
    if (!error) dbOk = true;
  } catch {
    // Non-fatal
  }

  return dbOk || broadcastOk;
}

export async function markMessageDeliveredInSupabase(params: {
  chatId: string;
  messageId: string;
  senderId?: string;
  deliveredTo: string[];
  readBy?: string[];
}): Promise<boolean> {
  const safeChatId = sanitizeSupabaseChannelKey(params.chatId);
  const cleanMsgId = String(params.messageId || '').trim();
  if (!safeChatId || !cleanMsgId) return false;

  const cleanReadBy = Array.from(new Set((params.readBy || []).filter(Boolean))).slice(0, 100);
  const cleanDelivered = Array.from(
    new Set([...params.deliveredTo.filter(Boolean), ...cleanReadBy])
  ).slice(0, 100);
  const receiptPayload = {
    chat_id: params.chatId,
    message_id: cleanMsgId,
    ...(params.senderId ? { sender_id: params.senderId } : {}),
    delivered_to: cleanDelivered,
    read_by: cleanReadBy,
  };

  let broadcastOk = false;
  try {
    const joined = await getOrJoinSubscribedBroadcastChannelDetailed(
      `pkchat:chat:${safeChatId}`,
      3000
    );
    if (joined.channel) {
      const res = await joined.channel.send({
        type: 'broadcast',
        event: 'message-read',
        payload: receiptPayload,
      });
      broadcastOk = res === 'ok';
    }
  } catch {
    // Non-fatal
  }

  if (params.senderId) {
    try {
      const safeSender = sanitizeSupabaseChannelKey(params.senderId);
      if (safeSender) {
        const joined = await getOrJoinSubscribedBroadcastChannelDetailed(
          `pkchat:inbox:${safeSender}`,
          3000
        );
        if (joined.channel) {
          const res = await joined.channel.send({
            type: 'broadcast',
            event: 'message-read',
            payload: receiptPayload,
          });
          broadcastOk = broadcastOk || res === 'ok';
        }
      }
    } catch {
      // Non-fatal
    }
  }

  let dbOk = false;
  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('messages')
      .update({
        delivered_to: cleanDelivered,
      })
      .eq('message_id', cleanMsgId);
    if (!error) dbOk = true;
  } catch {
    // Non-fatal
  }

  return dbOk || broadcastOk;
}

async function getSupabaseBearerHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const { data: sessionData } = await getSupabaseClient().auth.getSession();
    const token = sessionData?.session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Non-fatal
  }
  return headers;
}

/**
 * Deletes a temporary delivered message row from Supabase/server ONLY when delivery ACK is confirmed.
 * Never touches local device storage.
 */
export async function deleteTemporaryDeliveredMessageFromSupabase(params: {
  messageId: string;
  chatId: string;
  receiverUid: string;
  ackConfirmed: boolean;
}): Promise<boolean> {
  if (!params.ackConfirmed) return false;
  const cleanMsgId = String(params.messageId || '').trim();
  const cleanChatId = String(params.chatId || '').trim();
  const cleanReceiver = String(params.receiverUid || '').trim();
  if (!cleanMsgId || !cleanChatId || !cleanReceiver) return false;

  let cleaned = false;
  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('messages')
      .delete()
      .eq('message_id', cleanMsgId)
      .eq('chat_id', cleanChatId);
    if (!error) cleaned = true;
  } catch {
    // Non-fatal: fall through to backend cleanup relay if available
  }

  if (!cleaned && typeof fetch !== 'undefined') {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 6000);
    try {
      const headers = await getSupabaseBearerHeaders();
      const resp = await fetch(resolveApiUrl('/api/delivery-ack/cleanup'), {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          kind: 'message',
          recordId: cleanMsgId,
          chatId: cleanChatId,
          receiverUid: cleanReceiver,
          ackConfirmed: true,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { cleaned?: boolean; ackVerified?: boolean };
        cleaned = Boolean(data.cleaned || data.ackVerified);
      }
    } catch {
      // Non-fatal in offline/static mode
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  return cleaned;
}

/**
 * Deletes a temporary completed/missed call row from Supabase/server ONLY after local save ACK is confirmed.
 * Strictly refuses active ringing/connected calls and never touches local device call history.
 */
export async function deleteTemporaryCompletedCallFromSupabase(params: {
  callId: string;
  status: string;
  ackConfirmed: boolean;
}): Promise<boolean> {
  if (!params.ackConfirmed) return false;
  const cleanCallId = String(params.callId || '').trim();
  const cleanStatus = String(params.status || '').trim().toLowerCase();
  if (!cleanCallId || !['ended', 'declined', 'missed'].includes(cleanStatus)) {
    return false;
  }

  let cleaned = false;
  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('calls')
      .delete()
      .eq('call_id', cleanCallId);
    if (!error) cleaned = true;
  } catch {
    // Non-fatal
  }

  if (!cleaned && typeof fetch !== 'undefined') {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 6000);
    try {
      const headers = await getSupabaseBearerHeaders();
      const resp = await fetch(resolveApiUrl('/api/delivery-ack/cleanup'), {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          kind: 'call',
          recordId: cleanCallId,
          status: cleanStatus,
          ackConfirmed: true,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { cleaned?: boolean; ackVerified?: boolean };
        cleaned = Boolean(data.cleaned || data.ackVerified);
      }
    } catch {
      // Non-fatal
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  return cleaned;
}

export interface MessageMutationEvent {
  action: 'edit' | 'delete_for_everyone';
  messageId: string;
  chatId: string;
  senderId: string;
  participantIds?: string[];
  newText?: string;
  editedAtMs?: number;
  deletedAtMs?: number;
}

function parseMessageMutationPayload(raw: Record<string, unknown>): MessageMutationEvent | null {
  const action =
    raw.action === 'edit' || raw.action === 'delete_for_everyone' ? raw.action : null;
  const messageId = String(raw.message_id || raw.messageId || '').trim();
  const chatId = String(raw.chat_id || raw.chatId || '').trim();
  const senderId = String(raw.sender_id || raw.senderId || '').trim();
  if (!action || !messageId || !chatId) return null;
  const participantIds = Array.isArray(raw.participant_ids)
    ? raw.participant_ids.filter((id): id is string => typeof id === 'string').slice(0, 100)
    : Array.isArray(raw.participantIds)
      ? raw.participantIds.filter((id): id is string => typeof id === 'string').slice(0, 100)
      : undefined;
  return {
    action,
    messageId,
    chatId,
    senderId,
    participantIds,
    newText: typeof raw.new_text === 'string'
      ? raw.new_text.slice(0, 4000)
      : typeof raw.original_text === 'string'
        ? raw.original_text.slice(0, 4000)
        : undefined,
    editedAtMs:
      typeof raw.edited_at_ms === 'number' && Number.isFinite(raw.edited_at_ms)
        ? raw.edited_at_ms
        : undefined,
    deletedAtMs:
      typeof raw.deleted_at_ms === 'number' && Number.isFinite(raw.deleted_at_ms)
        ? raw.deleted_at_ms
        : undefined,
  };
}

/**
 * Step 4: Broadcast Edit Message across both sides using the exact same messageId
 * (works even if the temporary server row was already cleaned up after Step 3 ACK, or already read).
 */
export async function broadcastEditMessageInSupabase(params: {
  chatId: string;
  messageId: string;
  senderId: string;
  participantIds?: string[];
  newText: string;
  editedAtMs?: number;
}): Promise<boolean> {
  const safeChatId = sanitizeSupabaseChannelKey(params.chatId);
  const cleanMsgId = String(params.messageId || '').trim();
  const cleanSenderId = String(params.senderId || '').trim();
  const cleanText = String(params.newText || '').trim().slice(0, 4000);
  if (!safeChatId || !cleanMsgId || !cleanText) return false;

  const editedAtMs =
    typeof params.editedAtMs === 'number' && Number.isFinite(params.editedAtMs)
      ? params.editedAtMs
      : Date.now();
  const payload = {
    action: 'edit',
    message_id: cleanMsgId.slice(0, 128),
    chat_id: params.chatId.slice(0, 128),
    sender_id: cleanSenderId.slice(0, 128),
    participant_ids: Array.isArray(params.participantIds) ? params.participantIds.slice(0, 100) : [],
    new_text: cleanText,
    edited_at_ms: editedAtMs,
  };

  let broadcastOk = false;
  try {
    const chatCh = await getOrJoinBroadcastChannel(`pkchat:chat:${safeChatId}`);
    if (chatCh) {
      await chatCh.send({ type: 'broadcast', event: 'message-edited', payload });
      broadcastOk = true;
    }
  } catch {
    // Non-fatal
  }

  const targets = Array.from(
    new Set(
      (params.participantIds || [])
        .map((id) => String(id || '').trim())
        .filter((id) => Boolean(id) && id !== 'pkchat_local_user')
    )
  ).slice(0, 40);

  for (const targetUid of targets) {
    const safeTarget = sanitizeSupabaseChannelKey(targetUid);
    if (!safeTarget) continue;
    try {
      const inboxCh = await getOrJoinBroadcastChannel(`pkchat:inbox:${safeTarget}`);
      if (inboxCh) {
        await inboxCh.send({ type: 'broadcast', event: 'message-edited', payload });
        broadcastOk = true;
      }
    } catch {
      // Non-fatal
    }
  }

  let dbOk = false;
  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('messages')
      .update({ original_text: cleanText })
      .eq('message_id', cleanMsgId);
    if (!error) dbOk = true;
  } catch {
    // Non-fatal: temporary row may already be pruned after Step 3 ACK
  }

  return broadcastOk || dbOk;
}

/**
 * Step 4: Broadcast Delete for Everyone across both sides using the exact same messageId
 * (works even if the message has already been read AND even if the temporary server row was cleaned after ACK).
 */
export async function broadcastDeleteMessageForEveryoneInSupabase(params: {
  chatId: string;
  messageId: string;
  senderId: string;
  participantIds?: string[];
  deletedAtMs?: number;
}): Promise<boolean> {
  const safeChatId = sanitizeSupabaseChannelKey(params.chatId);
  const cleanMsgId = String(params.messageId || '').trim();
  const cleanSenderId = String(params.senderId || '').trim();
  if (!safeChatId || !cleanMsgId) return false;

  const deletedAtMs =
    typeof params.deletedAtMs === 'number' && Number.isFinite(params.deletedAtMs)
      ? params.deletedAtMs
      : Date.now();
  const payload = {
    action: 'delete_for_everyone',
    message_id: cleanMsgId.slice(0, 128),
    chat_id: params.chatId.slice(0, 128),
    sender_id: cleanSenderId.slice(0, 128),
    participant_ids: Array.isArray(params.participantIds) ? params.participantIds.slice(0, 100) : [],
    deleted_at_ms: deletedAtMs,
  };

  let broadcastOk = false;
  try {
    const chatCh = await getOrJoinBroadcastChannel(`pkchat:chat:${safeChatId}`);
    if (chatCh) {
      await chatCh.send({ type: 'broadcast', event: 'message-deleted-for-everyone', payload });
      broadcastOk = true;
    }
  } catch {
    // Non-fatal
  }

  const targets = Array.from(
    new Set(
      (params.participantIds || [])
        .map((id) => String(id || '').trim())
        .filter((id) => Boolean(id) && id !== 'pkchat_local_user')
    )
  ).slice(0, 40);

  for (const targetUid of targets) {
    const safeTarget = sanitizeSupabaseChannelKey(targetUid);
    if (!safeTarget) continue;
    try {
      const inboxCh = await getOrJoinBroadcastChannel(`pkchat:inbox:${safeTarget}`);
      if (inboxCh) {
        await inboxCh.send({ type: 'broadcast', event: 'message-deleted-for-everyone', payload });
        broadcastOk = true;
      }
    } catch {
      // Non-fatal
    }
  }

  let dbOk = false;
  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('messages')
      .update({
        deleted: true,
        original_text: 'This message was deleted',
        media_url: null,
        media_name: null,
      })
      .eq('message_id', cleanMsgId);
    if (!error) dbOk = true;
  } catch {
    // Non-fatal: temporary row may already be pruned after Step 3 ACK
  }

  return broadcastOk || dbOk;
}

export async function broadcastChatActivityToSupabase(params: {
  chatId: string;
  userId: string;
  userName?: string;
  participantIds?: string[];
  activity: ChatActivityKind;
}): Promise<boolean> {
  const safeChatId = sanitizeSupabaseChannelKey(params.chatId);
  const cleanUid = String(params.userId || '').trim();
  if (!safeChatId || !cleanUid || cleanUid === 'pkchat_local_user') return false;

  const payload = {
    chat_id: params.chatId.slice(0, 128),
    user_id: cleanUid.slice(0, 128),
    user_name: (params.userName || '').slice(0, 80),
    activity: params.activity,
    ts: Date.now(),
  };

  let sent = false;
  try {
    const chatCh = await getOrJoinBroadcastChannel(`pkchat:chat:${safeChatId}`);
    if (chatCh) {
      await chatCh.send({
        type: 'broadcast',
        event: 'chat-activity',
        payload,
      });
      sent = true;
    }
  } catch {
    // Non-fatal
  }

  try {
    const recipients = (params.participantIds || [])
      .filter((pid) => pid && pid !== cleanUid)
      .slice(0, 12);
    await Promise.allSettled(
      recipients.map(async (recipientUid) => {
        const safeRecipient = sanitizeSupabaseChannelKey(recipientUid);
        if (!safeRecipient) return;
        const inboxCh = await getOrJoinBroadcastChannel(`pkchat:inbox:${safeRecipient}`);
        if (!inboxCh) return;
        await inboxCh.send({
          type: 'broadcast',
          event: 'chat-activity',
          payload,
        });
        sent = true;
      })
    );
  } catch {
    // Non-fatal
  }

  return sent;
}

function parseChatActivityPayload(raw: Record<string, unknown>): ChatActivityEvent | null {
  const chatId = String(raw.chat_id || '').trim();
  const userId = String(raw.user_id || '').trim();
  const act = raw.activity;
  if (!chatId || !userId) return null;
  if (act !== 'typing' && act !== 'recording' && act !== 'idle') return null;
  return {
    chatId,
    userId,
    userName: typeof raw.user_name === 'string' ? raw.user_name.slice(0, 80) : undefined,
    activity: act,
    ts: typeof raw.ts === 'number' && Number.isFinite(raw.ts) ? raw.ts : Date.now(),
  };
}

export function subscribeChatMessagesFromSupabase(
  chatId: string,
  onMessage: (message: ChatMessage) => void,
  onReadReceipt?: (receipt: {
    messageId: string;
    deliveredTo: string[];
    readBy: string[];
  }) => void,
  onActivity?: (ev: ChatActivityEvent) => void,
  onMessageMutation?: (ev: MessageMutationEvent) => void,
  viewerUid?: string
): () => void {
  const safeChatId = sanitizeSupabaseChannelKey(chatId);
  if (!safeChatId) return () => {};

  const safeFilterChatId = String(chatId || '').trim().replace(/[^a-zA-Z0-9_:@.-]/g, '');
  const sharedTopic = `pkchat:chat:${safeChatId}`;
  const client = getSupabaseClient();
  let disposed = false;
  let activeViewerUid =
    viewerUid && viewerUid !== 'pkchat_local_user' ? viewerUid.trim() : '';

  void client.auth
    .getSession()
    .then(({ data }) => {
      if (disposed) return;
      const session = data?.session;
      if (session?.access_token) {
        try {
          client.realtime.setAuth(session.access_token);
        } catch {
          // ignore
        }
      }
      const sessionUid = session?.user?.id || '';
      if (sessionUid && sessionUid !== 'pkchat_local_user') {
        activeViewerUid = sessionUid;
      } else if (!viewerUid) {
        activeViewerUid = '';
      }
    })
    .catch(() => {});

  const { data: chatAuthSub } = client.auth.onAuthStateChange((event, session) => {
    if (disposed) return;
    if (session?.access_token) {
      try {
        client.realtime.setAuth(session.access_token);
      } catch {
        // ignore
      }
      if (session.user?.id && session.user.id !== 'pkchat_local_user') {
        activeViewerUid = session.user.id;
      }
      if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') {
        console.log('[PKCHAT Messages RT] Synced refreshed auth token to chat channel:', chatId);
      }
    }
  });

  const isAuthorizedParticipant = (
    senderId: string,
    participantIds?: string[]
  ): boolean => {
    if (!activeViewerUid || activeViewerUid === 'pkchat_local_user') return false;
    if (senderId === activeViewerUid) return true;
    return Array.isArray(participantIds) && participantIds.includes(activeViewerUid);
  };

  const handleIncomingMessage = (mapped: ChatMessage | null) => {
    if (disposed || !mapped || mapped.chatId !== chatId) return;
    if (!isAuthorizedParticipant(mapped.senderId, mapped.participantIds)) return;
    onMessage(mapped);
  };

  const handleReceiptPayload = (raw: Record<string, unknown>) => {
    if (disposed || !onReadReceipt || !activeViewerUid || !raw || typeof raw !== 'object') return;
    const messageId = String(raw.message_id || raw.id || '').trim();
    if (!messageId) return;
    const participantIds = Array.isArray(raw.participant_ids)
      ? raw.participant_ids.filter((id): id is string => typeof id === 'string')
      : [];
    const senderId = String(raw.sender_id || '').trim();
    if (participantIds.length > 0 && !isAuthorizedParticipant(senderId, participantIds)) {
      return;
    }
    const readBy = Array.isArray(raw.read_by)
      ? raw.read_by.filter((id): id is string => typeof id === 'string').slice(0, 100)
      : [];
    const deliveredTo = Array.from(
      new Set([
        ...(Array.isArray(raw.delivered_to)
          ? raw.delivered_to.filter((id): id is string => typeof id === 'string')
          : []),
        ...readBy,
      ])
    ).slice(0, 100);
    onReadReceipt({ messageId, deliveredTo, readBy });
  };
  const handleActivityPayload = (raw: Record<string, unknown>) => {
    if (disposed || !onActivity || !activeViewerUid || !raw || typeof raw !== 'object') return;
    const parsed = parseChatActivityPayload(raw);
    if (parsed && parsed.chatId === chatId && parsed.userId !== activeViewerUid) {
      onActivity(parsed);
    }
  };
  const handleMutationPayload = (raw: Record<string, unknown>) => {
    if (disposed || !onMessageMutation || !activeViewerUid || !raw || typeof raw !== 'object') return;
    const parsed = parseMessageMutationPayload(raw);
    if (!parsed || parsed.chatId !== chatId) return;
    if (
      Array.isArray(parsed.participantIds) &&
      parsed.participantIds.length > 0 &&
      !isAuthorizedParticipant(parsed.senderId, parsed.participantIds)
    ) {
      return;
    }
    onMessageMutation(parsed);
  };

  const channel = client
    .channel(`${sharedTopic}:sub_${Math.random().toString(36).slice(2, 7)}`, {
      config: { broadcast: { self: false } },
    })
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `chat_id=eq.${safeFilterChatId}`,
      },
      (payload) => {
        if (disposed) return;
        const rawNew = (payload?.new || {}) as SupabaseMessageRow;
        const hasAnyText = Boolean(
          (typeof rawNew.original_text === 'string' && rawNew.original_text.trim()) ||
            (typeof rawNew.content === 'string' && rawNew.content.trim()) ||
            (typeof rawNew.text === 'string' && rawNew.text.trim()) ||
            (typeof rawNew.body === 'string' && rawNew.body.trim()) ||
            (typeof rawNew.message === 'string' && rawNew.message.trim()) ||
            (typeof rawNew.encrypted_payload === 'string' && rawNew.encrypted_payload.trim()) ||
            (typeof rawNew.media_url === 'string' && rawNew.media_url.trim())
        );
        const isLocRow = rawNew.message_type === 'location' || rawNew.msg_type === 'location';
        const isFiniteCoord = (v: unknown): boolean =>
          (typeof v === 'number' && Number.isFinite(v)) ||
          (typeof v === 'string' && v.trim().length > 0 && Number.isFinite(Number(v.trim())));
        const metaObj =
          rawNew.metadata && typeof rawNew.metadata === 'object'
            ? (rawNew.metadata as Record<string, unknown>)
            : null;
        const hasLocationCoords = Boolean(
          (isFiniteCoord(rawNew.lat) && isFiniteCoord(rawNew.lng)) ||
            (isFiniteCoord(rawNew.latitude) && isFiniteCoord(rawNew.longitude)) ||
            (metaObj && isFiniteCoord(metaObj.lat) && isFiniteCoord(metaObj.lng)) ||
            (metaObj && isFiniteCoord(metaObj.latitude) && isFiniteCoord(metaObj.longitude))
        );
        const dispatchMappedRow = (row: SupabaseMessageRow) => {
          if (disposed) return;
          const mapped = mapSupabaseRowToChatMessage(row);
          dispatchRealtimeMessageInsertEvent(row, mapped);
          handleIncomingMessage(mapped);
        };
        if ((!hasAnyText || (isLocRow && !hasLocationCoords)) && (rawNew.id || rawNew.message_id)) {
          const idCol = rawNew.id ? 'id' : 'message_id';
          const idVal = String(rawNew.id || rawNew.message_id || '').trim();
          void Promise.resolve(
            client.from('messages').select('*').eq(idCol, idVal).maybeSingle()
          )
            .then(({ data }) => {
              dispatchMappedRow((data as SupabaseMessageRow | null) || rawNew);
            })
            .catch(() => {
              dispatchMappedRow(rawNew);
            });
          return;
        }
        dispatchMappedRow(rawNew);
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'messages',
        filter: `chat_id=eq.${safeFilterChatId}`,
      },
      (payload) => {
        if (disposed || !activeViewerUid) return;
        const nextRow = (payload?.new || {}) as Record<string, unknown>;
        const oldRow = (payload?.old || {}) as Record<string, unknown>;
        handleReceiptPayload(nextRow);
        if (onMessageMutation) {
          const messageId = String(nextRow.message_id || nextRow.id || '').trim();
          const senderId = String(nextRow.sender_id || '').trim();
          const participantIds = Array.isArray(nextRow.participant_ids)
            ? nextRow.participant_ids.filter((id): id is string => typeof id === 'string')
            : [];
          if (participantIds.length > 0 && !isAuthorizedParticipant(senderId, participantIds)) {
            return;
          }
          if (messageId && nextRow.deleted === true) {
            onMessageMutation({
              action: 'delete_for_everyone',
              messageId,
              chatId,
              senderId,
              participantIds,
              deletedAtMs: Date.now(),
            });
          } else if (
            messageId &&
            typeof nextRow.original_text === 'string' &&
            nextRow.original_text.trim() &&
            oldRow.original_text !== undefined &&
            nextRow.original_text !== oldRow.original_text
          ) {
            onMessageMutation({
              action: 'edit',
              messageId,
              chatId,
              senderId,
              participantIds,
              newText: nextRow.original_text.slice(0, 4000),
              editedAtMs: Date.now(),
            });
          }
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'messages',
        filter: `chat_id=eq.${safeFilterChatId}`,
      },
      (payload) => {
        if (disposed || !activeViewerUid || !onMessageMutation) return;
        const oldRow = (payload?.old || {}) as Record<string, unknown>;
        const messageId = String(oldRow.message_id || oldRow.id || '').trim();
        if (!messageId) return;
        const senderId = String(oldRow.sender_id || '').trim();
        const participantIds = Array.isArray(oldRow.participant_ids)
          ? oldRow.participant_ids.filter((id): id is string => typeof id === 'string')
          : [];
        if (participantIds.length > 0 && !isAuthorizedParticipant(senderId, participantIds)) {
          return;
        }
        console.log('[PKCHAT Messages RT] DELETE event received for chat:', chatId, 'messageId:', messageId);
        onMessageMutation({
          action: 'delete_for_everyone',
          messageId,
          chatId,
          senderId,
          participantIds,
          deletedAtMs: Date.now(),
        });
      }
    )
    .on('broadcast', { event: 'new-message' }, (payload) => {
      const rawNew = (payload.payload || {}) as SupabaseMessageRow;
      const mapped = mapSupabaseRowToChatMessage(rawNew);
      dispatchRealtimeMessageInsertEvent(rawNew, mapped);
      handleIncomingMessage(mapped);
    })
    .on('broadcast', { event: 'message-read' }, (payload) => {
      const rec = (payload.payload || {}) as Record<string, unknown>;
      if (rec.chat_id === chatId) handleReceiptPayload(rec);
    })
    .on('broadcast', { event: 'chat-activity' }, (payload) => {
      handleActivityPayload((payload.payload || {}) as Record<string, unknown>);
    })
    .on('broadcast', { event: 'message-edited' }, (payload) => {
      handleMutationPayload({
        ...((payload.payload || {}) as Record<string, unknown>),
        action: 'edit',
      });
    })
    .on('broadcast', { event: 'message-deleted-for-everyone' }, (payload) => {
      handleMutationPayload({
        ...((payload.payload || {}) as Record<string, unknown>),
        action: 'delete_for_everyone',
      });
    });

  const handleChannelStatus = (status: string, tag: string) => {
    if (disposed) return;
    if (status === 'SUBSCRIBED') {
      console.log(`[PKCHAT Messages RT] ${tag} SUBSCRIBED for chat:`, chatId);
      return;
    }
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      console.warn(`[PKCHAT Messages RT] ${tag} status "${status}" for chat:`, chatId);
      if (liveSubscribedBroadcastChannels.get(sharedTopic) === broadcastRoom) {
        liveSubscribedBroadcastChannels.delete(sharedTopic);
      }
      activeBroadcastChannels.delete(sharedTopic);
      emitRealtimeReconnectHint(tag);
    }
  };

  channel.subscribe((status) => handleChannelStatus(status, 'chat-pg'));

  const broadcastRoom = client
    .channel(sharedTopic, {
      config: { broadcast: { self: false } },
    })
    .on('broadcast', { event: 'new-message' }, (payload) => {
      const rawNew = (payload.payload || {}) as SupabaseMessageRow;
      const mapped = mapSupabaseRowToChatMessage(rawNew);
      dispatchRealtimeMessageInsertEvent(rawNew, mapped);
      handleIncomingMessage(mapped);
    })
    .on('broadcast', { event: 'message-read' }, (payload) => {
      const rec = (payload.payload || {}) as Record<string, unknown>;
      if (rec.chat_id === chatId) handleReceiptPayload(rec);
    })
    .on('broadcast', { event: 'chat-activity' }, (payload) => {
      handleActivityPayload((payload.payload || {}) as Record<string, unknown>);
    })
    .on('broadcast', { event: 'message-edited' }, (payload) => {
      handleMutationPayload({
        ...((payload.payload || {}) as Record<string, unknown>),
        action: 'edit',
      });
    })
    .on('broadcast', { event: 'message-deleted-for-everyone' }, (payload) => {
      handleMutationPayload({
        ...((payload.payload || {}) as Record<string, unknown>),
        action: 'delete_for_everyone',
      });
    });

  broadcastRoom.subscribe((status) => {
    if (!disposed && status === 'SUBSCRIBED') {
      liveSubscribedBroadcastChannels.set(sharedTopic, broadcastRoom);
      activeBroadcastChannels.delete(sharedTopic);
    }
    handleChannelStatus(status, 'chat-broadcast');
  });

  return () => {
    disposed = true;
    try {
      chatAuthSub?.subscription?.unsubscribe();
    } catch {
      // ignore cleanup errors
    }
    if (liveSubscribedBroadcastChannels.get(sharedTopic) === broadcastRoom) {
      liveSubscribedBroadcastChannels.delete(sharedTopic);
    }
    activeBroadcastChannels.delete(sharedTopic);
    try {
      void client.removeChannel(channel);
    } catch {
      // ignore cleanup errors
    }
    try {
      void client.removeChannel(broadcastRoom);
    } catch {
      // ignore cleanup errors
    }
  };
}

export function subscribeAllUserMessagesFromSupabase(
  uid: string,
  onMessage: (message: ChatMessage) => void,
  onReadReceipt?: (receipt: {
    messageId: string;
    deliveredTo: string[];
    readBy: string[];
  }) => void,
  onActivity?: (ev: ChatActivityEvent) => void,
  onMessageMutation?: (ev: MessageMutationEvent) => void
): () => void {
  const cleanUid = String(uid || '').trim();
  const safeUid = sanitizeSupabaseChannelKey(cleanUid);
  if (!cleanUid || !safeUid || cleanUid === 'pkchat_local_user') return () => {};

  const client = getSupabaseClient();
  const inboxTopic = `pkchat:inbox:${safeUid}`;

  let disposed = false;

  void client.auth
    .getSession()
    .then(({ data }) => {
      if (disposed) return;
      if (data?.session?.access_token) {
        try {
          client.realtime.setAuth(data.session.access_token);
        } catch {
          // ignore
        }
      }
    })
    .catch(() => {});

  const { data: inboxAuthSub } = client.auth.onAuthStateChange((event, session) => {
    if (disposed) return;
    if (session?.access_token) {
      try {
        client.realtime.setAuth(session.access_token);
      } catch {
        // ignore
      }
      if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') {
        console.log('[PKCHAT Messages RT] Synced refreshed auth token to inbox channel:', cleanUid);
      }
    }
  });

  const belongsToUser = (mapped: ChatMessage | null): mapped is ChatMessage => {
    if (!mapped) return false;
    if (mapped.senderId === cleanUid) return true;
    return Array.isArray(mapped.participantIds) && mapped.participantIds.includes(cleanUid);
  };

  const handleReceiptPayload = (raw: Record<string, unknown>) => {
    if (disposed || !onReadReceipt || !raw || typeof raw !== 'object') return;
    const messageId = String(raw.message_id || raw.id || '').trim();
    if (!messageId) return;
    const participantIds = Array.isArray(raw.participant_ids)
      ? raw.participant_ids.filter((id): id is string => typeof id === 'string')
      : [];
    const senderId = String(raw.sender_id || '').trim();
    if (participantIds.length > 0 && senderId !== cleanUid && !participantIds.includes(cleanUid)) {
      return;
    }
    const readBy = Array.isArray(raw.read_by)
      ? raw.read_by.filter((id): id is string => typeof id === 'string').slice(0, 100)
      : [];
    const deliveredTo = Array.from(
      new Set([
        ...(Array.isArray(raw.delivered_to)
          ? raw.delivered_to.filter((id): id is string => typeof id === 'string')
          : []),
        ...readBy,
      ])
    ).slice(0, 100);
    onReadReceipt({ messageId, deliveredTo, readBy });
  };

  const handleMutationPayload = (raw: Record<string, unknown>) => {
    if (disposed || !onMessageMutation || !raw || typeof raw !== 'object') return;
    const parsed = parseMessageMutationPayload(raw);
    if (!parsed) return;
    if (
      Array.isArray(parsed.participantIds) &&
      parsed.participantIds.length > 0 &&
      parsed.senderId !== cleanUid &&
      !parsed.participantIds.includes(cleanUid)
    ) {
      return;
    }
    onMessageMutation(parsed);
  };

  const pgChannel = client
    .channel(`${inboxTopic}:pg_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
      },
      (payload) => {
        if (disposed) return;
        const rawNew = (payload?.new || {}) as SupabaseMessageRow;
        const hasAnyText = Boolean(
          (typeof rawNew.original_text === 'string' && rawNew.original_text.trim()) ||
            (typeof rawNew.content === 'string' && rawNew.content.trim()) ||
            (typeof rawNew.text === 'string' && rawNew.text.trim()) ||
            (typeof rawNew.body === 'string' && rawNew.body.trim()) ||
            (typeof rawNew.message === 'string' && rawNew.message.trim()) ||
            (typeof rawNew.encrypted_payload === 'string' && rawNew.encrypted_payload.trim()) ||
            (typeof rawNew.media_url === 'string' && rawNew.media_url.trim())
        );
        const isLocRow = rawNew.message_type === 'location' || rawNew.msg_type === 'location';
        const isFiniteCoord = (v: unknown): boolean =>
          (typeof v === 'number' && Number.isFinite(v)) ||
          (typeof v === 'string' && v.trim().length > 0 && Number.isFinite(Number(v.trim())));
        const metaObj =
          rawNew.metadata && typeof rawNew.metadata === 'object'
            ? (rawNew.metadata as Record<string, unknown>)
            : null;
        const hasLocationCoords = Boolean(
          (isFiniteCoord(rawNew.lat) && isFiniteCoord(rawNew.lng)) ||
            (isFiniteCoord(rawNew.latitude) && isFiniteCoord(rawNew.longitude)) ||
            (metaObj && isFiniteCoord(metaObj.lat) && isFiniteCoord(metaObj.lng)) ||
            (metaObj && isFiniteCoord(metaObj.latitude) && isFiniteCoord(metaObj.longitude))
        );
        const dispatchMappedRow = (row: SupabaseMessageRow) => {
          if (disposed) return;
          const mapped = mapSupabaseRowToChatMessage(row);
          if (belongsToUser(mapped)) {
            dispatchRealtimeMessageInsertEvent(row, mapped);
            onMessage(mapped);
          }
        };
        if ((!hasAnyText || (isLocRow && !hasLocationCoords)) && (rawNew.id || rawNew.message_id)) {
          const idCol = rawNew.id ? 'id' : 'message_id';
          const idVal = String(rawNew.id || rawNew.message_id || '').trim();
          void Promise.resolve(
            client.from('messages').select('*').eq(idCol, idVal).maybeSingle()
          )
            .then(({ data }) => {
              dispatchMappedRow((data as SupabaseMessageRow | null) || rawNew);
            })
            .catch(() => {
              dispatchMappedRow(rawNew);
            });
          return;
        }
        dispatchMappedRow(rawNew);
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'messages',
      },
      (payload) => {
        if (disposed) return;
        const nextRow = (payload?.new || {}) as Record<string, unknown>;
        const oldRow = (payload?.old || {}) as Record<string, unknown>;
        handleReceiptPayload(nextRow);
        if (onMessageMutation) {
          const messageId = String(nextRow.message_id || nextRow.id || '').trim();
          const chatId = String(nextRow.chat_id || '').trim();
          const senderId = String(nextRow.sender_id || '').trim();
          const participantIds = Array.isArray(nextRow.participant_ids)
            ? nextRow.participant_ids.filter((id): id is string => typeof id === 'string')
            : [];
          if (participantIds.length > 0 && senderId !== cleanUid && !participantIds.includes(cleanUid)) {
            return;
          }
          if (messageId && chatId && nextRow.deleted === true) {
            onMessageMutation({
              action: 'delete_for_everyone',
              messageId,
              chatId,
              senderId,
              participantIds,
              deletedAtMs: Date.now(),
            });
          } else if (
            messageId &&
            chatId &&
            typeof nextRow.original_text === 'string' &&
            nextRow.original_text.trim() &&
            oldRow.original_text !== undefined &&
            nextRow.original_text !== oldRow.original_text
          ) {
            onMessageMutation({
              action: 'edit',
              messageId,
              chatId,
              senderId,
              participantIds,
              newText: nextRow.original_text.slice(0, 4000),
              editedAtMs: Date.now(),
            });
          }
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'messages',
      },
      (payload) => {
        if (disposed || !onMessageMutation) return;
        const oldRow = (payload?.old || {}) as Record<string, unknown>;
        const messageId = String(oldRow.message_id || oldRow.id || '').trim();
        const chatId = String(oldRow.chat_id || '').trim();
        if (!messageId || !chatId) return;
        const senderId = String(oldRow.sender_id || '').trim();
        const participantIds = Array.isArray(oldRow.participant_ids)
          ? oldRow.participant_ids.filter((id): id is string => typeof id === 'string')
          : [];
        if (participantIds.length > 0 && senderId !== cleanUid && !participantIds.includes(cleanUid)) {
          return;
        }
        console.log('[PKCHAT Messages RT] Inbox DELETE event received:', messageId, 'chatId:', chatId);
        onMessageMutation({
          action: 'delete_for_everyone',
          messageId,
          chatId,
          senderId,
          participantIds,
          deletedAtMs: Date.now(),
        });
      }
    );

  const handleInboxStatus = (status: string, tag: string) => {
    if (disposed) return;
    if (status === 'SUBSCRIBED') {
      console.log(`[PKCHAT Messages RT] ${tag} SUBSCRIBED for user:`, cleanUid);
      return;
    }
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      console.warn(`[PKCHAT Messages RT] ${tag} status "${status}" for user:`, cleanUid);
      if (liveSubscribedBroadcastChannels.get(inboxTopic) === inboxRoom) {
        liveSubscribedBroadcastChannels.delete(inboxTopic);
      }
      activeBroadcastChannels.delete(inboxTopic);
      emitRealtimeReconnectHint(tag);
    }
  };

  pgChannel.subscribe((status) => handleInboxStatus(status, 'inbox-pg'));

  const inboxRoom = client
    .channel(inboxTopic, {
      config: { broadcast: { self: false } },
    })
    .on('broadcast', { event: 'new-message' }, (payload) => {
      if (disposed) return;
      const rawNew = (payload?.payload || {}) as SupabaseMessageRow;
      const mapped = mapSupabaseRowToChatMessage(rawNew);
      if (belongsToUser(mapped)) {
        dispatchRealtimeMessageInsertEvent(rawNew, mapped);
        onMessage(mapped);
      }
    })
    .on('broadcast', { event: 'message-read' }, (payload) => {
      if (disposed) return;
      handleReceiptPayload((payload?.payload || {}) as Record<string, unknown>);
    })
    .on('broadcast', { event: 'chat-activity' }, (payload) => {
      if (disposed || !onActivity) return;
      const parsed = parseChatActivityPayload((payload?.payload || {}) as Record<string, unknown>);
      if (parsed && parsed.userId !== cleanUid) {
        onActivity(parsed);
      }
    })
    .on('broadcast', { event: 'message-edited' }, (payload) => {
      handleMutationPayload({
        ...((payload.payload || {}) as Record<string, unknown>),
        action: 'edit',
      });
    })
    .on('broadcast', { event: 'message-deleted-for-everyone' }, (payload) => {
      handleMutationPayload({
        ...((payload.payload || {}) as Record<string, unknown>),
        action: 'delete_for_everyone',
      });
    });

  inboxRoom.subscribe((status) => {
    if (!disposed && status === 'SUBSCRIBED') {
      liveSubscribedBroadcastChannels.set(inboxTopic, inboxRoom);
      activeBroadcastChannels.delete(inboxTopic);
    }
    handleInboxStatus(status, 'inbox-broadcast');
  });

  return () => {
    disposed = true;
    try {
      inboxAuthSub?.subscription?.unsubscribe();
    } catch {
      // ignore cleanup errors
    }
    if (liveSubscribedBroadcastChannels.get(inboxTopic) === inboxRoom) {
      liveSubscribedBroadcastChannels.delete(inboxTopic);
    }
    activeBroadcastChannels.delete(inboxTopic);
    try {
      void client.removeChannel(pgChannel);
    } catch {
      // ignore cleanup errors
    }
    try {
      void client.removeChannel(inboxRoom);
    } catch {
      // ignore cleanup errors
    }
  };
}

type GlobalPresenceSnapshot = {
  onlineUids: string[];
  lastSeenByUid: Record<string, number>;
};

type GlobalPresenceListener = (state: GlobalPresenceSnapshot) => void;

let sharedGlobalPresenceChannel: RealtimeChannel | null = null;
let sharedGlobalPresenceSubscribed = false;
let sharedGlobalPresenceKey = '';
let sharedGlobalPresenceTracked: { uid: string; showOnline: boolean } | null = null;
const sharedGlobalPresenceOnlineSet = new Set<string>();
const sharedGlobalPresenceLastSeenMap: Record<string, number> = {};
const sharedGlobalPresenceListeners = new Set<GlobalPresenceListener>();

function buildGlobalPresenceSnapshot(): GlobalPresenceSnapshot {
  return {
    onlineUids: Array.from(sharedGlobalPresenceOnlineSet),
    lastSeenByUid: { ...sharedGlobalPresenceLastSeenMap },
  };
}

function notifyGlobalPresenceListeners(): void {
  const snapshot = buildGlobalPresenceSnapshot();
  sharedGlobalPresenceListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {
      // Non-fatal listener error
    }
  });
}

function syncSharedGlobalPresenceState(ch: RealtimeChannel): void {
  try {
    const rawState = ch.presenceState() as Record<
      string,
      Array<{ uid?: string; showOnline?: boolean; ts?: number; online_at?: string }>
    >;
    const nextOnline = new Set<string>();
    const now = Date.now();
    for (const [key, metas] of Object.entries(rawState || {})) {
      if (!Array.isArray(metas) || metas.length === 0) continue;
      const visibleMeta = metas.find((m) => m && m.showOnline !== false);
      if (visibleMeta) {
        const resolvedUid = String(visibleMeta.uid || key).trim();
        if (resolvedUid) {
          nextOnline.add(resolvedUid);
          sharedGlobalPresenceLastSeenMap[resolvedUid] = now;
        }
      }
    }
    for (const prevUid of sharedGlobalPresenceOnlineSet) {
      if (!nextOnline.has(prevUid)) {
        sharedGlobalPresenceLastSeenMap[prevUid] = now;
      }
    }
    sharedGlobalPresenceOnlineSet.clear();
    nextOnline.forEach((id) => sharedGlobalPresenceOnlineSet.add(id));
    notifyGlobalPresenceListeners();
  } catch {
    // Non-fatal
  }
}

function applySharedGlobalPresenceTrack(ch: RealtimeChannel): void {
  const target = sharedGlobalPresenceTracked;
  if (!target || !target.uid || target.uid === 'pkchat_local_user') return;
  if (target.showOnline) {
    void ch
      .track({
        uid: target.uid,
        online: true,
        showOnline: true,
        ts: Date.now(),
        online_at: new Date().toISOString(),
      })
      .catch(() => {});
  } else {
    void ch.untrack().catch(() => {});
  }
}

function ensureSharedGlobalPresenceChannel(preferredKey?: string): RealtimeChannel | null {
  const client = getSupabaseClient();
  const cleanKey = String(preferredKey || '').trim();

  if (sharedGlobalPresenceChannel) {
    return sharedGlobalPresenceChannel;
  }

  // Remove any stale orphaned channel on the same topic before attaching callbacks
  try {
    const existingChannels = client.getChannels?.() || [];
    for (const existing of existingChannels) {
      if (
        existing &&
        (existing.topic === 'realtime:pkchat:presence:global' ||
          existing.topic === 'pkchat:presence:global')
      ) {
        void client.removeChannel(existing);
      }
    }
  } catch {
    // Non-fatal
  }

  sharedGlobalPresenceKey =
    cleanKey && cleanKey !== 'pkchat_local_user'
      ? cleanKey
      : `viewer_${Math.random().toString(36).slice(2, 8)}`;
  sharedGlobalPresenceSubscribed = false;

  const ch = client.channel('pkchat:presence:global', {
    config: { presence: { key: sharedGlobalPresenceKey } },
  });
  sharedGlobalPresenceChannel = ch;

  ch.on('presence', { event: 'sync' }, () => {
    syncSharedGlobalPresenceState(ch);
  })
    .on('presence', { event: 'join' }, () => {
      syncSharedGlobalPresenceState(ch);
    })
    .on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
      const now = Date.now();
      if (key) sharedGlobalPresenceLastSeenMap[String(key).trim()] = now;
      if (Array.isArray(leftPresences)) {
        for (const meta of leftPresences as Array<{ uid?: string }>) {
          if (meta?.uid) sharedGlobalPresenceLastSeenMap[String(meta.uid).trim()] = now;
        }
      }
      syncSharedGlobalPresenceState(ch);
    })
    .subscribe((status) => {
      if (sharedGlobalPresenceChannel !== ch) return;
      if (status === 'SUBSCRIBED') {
        sharedGlobalPresenceSubscribed = true;
        applySharedGlobalPresenceTrack(ch);
        syncSharedGlobalPresenceState(ch);
      } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        sharedGlobalPresenceSubscribed = false;
        if (sharedGlobalPresenceChannel === ch) {
          sharedGlobalPresenceChannel = null;
          if (sharedGlobalPresenceListeners.size > 0 || sharedGlobalPresenceTracked?.showOnline) {
            const jitterDelayMs = 3000 + Math.floor(Math.random() * 2500);
            globalThis.setTimeout(() => {
              if (!sharedGlobalPresenceChannel && (sharedGlobalPresenceListeners.size > 0 || sharedGlobalPresenceTracked?.showOnline)) {
                ensureSharedGlobalPresenceChannel(sharedGlobalPresenceTracked?.uid || preferredKey);
              }
            }, jitterDelayMs);
          }
        }
      }
    });

  return ch;
}

function releaseSharedGlobalPresenceChannelIfIdle(): void {
  if (sharedGlobalPresenceListeners.size > 0 || sharedGlobalPresenceTracked?.showOnline) return;
  const ch = sharedGlobalPresenceChannel;
  if (!ch) return;
  sharedGlobalPresenceChannel = null;
  sharedGlobalPresenceSubscribed = false;
  sharedGlobalPresenceKey = '';
  try {
    void ch.untrack().catch(() => {});
  } catch {
    // ignore
  }
  try {
    const client = getSupabaseClient();
    void client.removeChannel(ch);
  } catch {
    // ignore
  }
}

export async function trackGlobalPresenceUser(uid: string, showOnline: boolean): Promise<void> {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid || cleanUid === 'pkchat_local_user') return;

  sharedGlobalPresenceTracked = { uid: cleanUid, showOnline };
  const ch = ensureSharedGlobalPresenceChannel(cleanUid);
  if (ch && sharedGlobalPresenceSubscribed) {
    applySharedGlobalPresenceTrack(ch);
  }
  if (!showOnline) {
    releaseSharedGlobalPresenceChannelIfIdle();
  }
}

export function subscribeGlobalPresenceSnapshot(onChange: GlobalPresenceListener): () => void {
  sharedGlobalPresenceListeners.add(onChange);
  ensureSharedGlobalPresenceChannel(sharedGlobalPresenceTracked?.uid);
  try {
    onChange(buildGlobalPresenceSnapshot());
  } catch {
    // Non-fatal
  }
  return () => {
    sharedGlobalPresenceListeners.delete(onChange);
    releaseSharedGlobalPresenceChannelIfIdle();
  };
}

export function subscribeGlobalOnlinePresenceInSupabase(
  uid: string,
  showOnline: boolean,
  onChange: (state: { onlineUids: string[]; lastSeenByUid: Record<string, number> }) => void
): () => void {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid || cleanUid === 'pkchat_local_user') return () => {};

  sharedGlobalPresenceTracked = { uid: cleanUid, showOnline };
  sharedGlobalPresenceListeners.add(onChange);
  const ch = ensureSharedGlobalPresenceChannel(cleanUid);
  if (ch && sharedGlobalPresenceSubscribed) {
    applySharedGlobalPresenceTrack(ch);
  }
  try {
    onChange(buildGlobalPresenceSnapshot());
  } catch {
    // Non-fatal
  }

  return () => {
    sharedGlobalPresenceListeners.delete(onChange);
    if (sharedGlobalPresenceTracked?.uid === cleanUid) {
      sharedGlobalPresenceTracked = { uid: cleanUid, showOnline: false };
      if (sharedGlobalPresenceChannel && sharedGlobalPresenceSubscribed) {
        try {
          void sharedGlobalPresenceChannel.untrack().catch(() => {});
        } catch {
          // ignore
        }
      }
    }
    releaseSharedGlobalPresenceChannelIfIdle();
  };
}

export async function broadcastSupabaseCallSignalDetailed(
  channelTopic: string,
  event: SupabaseCallSignalEvent,
  payload: SupabaseCallSignalPayload
): Promise<{ ok: boolean; error?: string }> {
  const safeTopic = String(channelTopic || '').trim();
  if (!safeTopic || !payload.callId || !payload.senderId) {
    return { ok: false, error: 'Missing call channel topic, callId, or senderId.' };
  }

  const cleanPayload: SupabaseCallSignalPayload = {
    callId: payload.callId.slice(0, 128),
    senderId: payload.senderId.slice(0, 128),
    ...(payload.callerId ? { callerId: payload.callerId.slice(0, 128) } : {}),
    ...(payload.callerName ? { callerName: payload.callerName.slice(0, 100) } : {}),
    ...(payload.callerPhone ? { callerPhone: payload.callerPhone.slice(0, 32) } : {}),
    ...(payload.targetName ? { targetName: payload.targetName.slice(0, 100) } : {}),
    ...(payload.targetPhone ? { targetPhone: payload.targetPhone.slice(0, 32) } : {}),
    ...(Array.isArray(payload.participantIds)
      ? { participantIds: payload.participantIds.filter(Boolean).slice(0, 20) }
      : {}),
    ...(payload.callType === 'audio' || payload.callType === 'video'
      ? { callType: payload.callType }
      : {}),
    ...(payload.sourceLanguage ? { sourceLanguage: payload.sourceLanguage.slice(0, 16) } : {}),
    ...(payload.targetLanguage ? { targetLanguage: payload.targetLanguage.slice(0, 16) } : {}),
    ...(typeof payload.durationSeconds === 'number'
      ? { durationSeconds: Math.max(0, Math.min(86400, Math.floor(payload.durationSeconds))) }
      : {}),
    ...(typeof payload.offerSdp === 'string' && payload.offerSdp.length > 0
      ? { offerSdp: payload.offerSdp.slice(0, 32000) }
      : {}),
    ...(typeof payload.answerSdp === 'string' && payload.answerSdp.length > 0
      ? { answerSdp: payload.answerSdp.slice(0, 32000) }
      : {}),
    ...(typeof payload.candidate === 'string' && payload.candidate.length > 0
      ? { candidate: payload.candidate.slice(0, 4096) }
      : {}),
    ...(typeof payload.languageCode === 'string' && payload.languageCode.trim().length > 0
      ? { languageCode: payload.languageCode.trim().slice(0, 16) }
      : {}),
    ...(typeof payload.languageName === 'string' && payload.languageName.trim().length > 0
      ? { languageName: payload.languageName.trim().slice(0, 64) }
      : {}),
    ...(typeof payload.country === 'string' && payload.country.trim().length > 0
      ? { country: payload.country.trim().slice(0, 80) }
      : {}),
    ...(typeof payload.turnId === 'string' && payload.turnId.trim().length > 0
      ? { turnId: payload.turnId.trim().slice(0, 96) }
      : {}),
    ...(typeof payload.sequenceId === 'number' && Number.isFinite(payload.sequenceId)
      ? { sequenceId: Math.max(0, Math.floor(payload.sequenceId)) }
      : {}),
    ...(typeof payload.originalText === 'string' && payload.originalText.trim().length > 0
      ? { originalText: payload.originalText.trim().slice(0, 2000) }
      : {}),
    ...(typeof payload.speakerName === 'string' && payload.speakerName.trim().length > 0
      ? { speakerName: payload.speakerName.trim().slice(0, 100) }
      : {}),
    ...(typeof payload.speakerLanguageCode === 'string' && payload.speakerLanguageCode.trim().length > 0
      ? { speakerLanguageCode: payload.speakerLanguageCode.trim().slice(0, 16) }
      : {}),
    sentAtIso: new Date().toISOString(),
  };

  enqueuePendingCallSignal(safeTopic, event, cleanPayload);
  const timeoutMs = getSignalingTimeoutMs();
  const slots = parseSignalingChain();

  const chainRes = await runSignalingChainAttempt<true>({
    callId: cleanPayload.callId,
    operation: `broadcast:${event}`,
    timeoutMs,
    slots,
    attempt: async (slot: SignalingChainSlot, signal: AbortSignal, registerCleanup) => {
      // Slot 1 reuses the pooled primary Supabase client & live subscribed channel map;
      // alternate slots (2-5) open isolated clients so failures never poison slot 1.
      if (slot.slot === 1) {
        const joined = await getOrJoinSubscribedBroadcastChannelDetailed(safeTopic, timeoutMs);
        if (signal.aborted) {
          return { ok: false, error: `Slot 1 aborted after timeout (${timeoutMs}ms)` };
        }
        if (!joined.channel) {
          registerCleanup(() => {
            if (activeBroadcastChannels.get(safeTopic)) {
              activeBroadcastChannels.delete(safeTopic);
            }
          });
          return {
            ok: false,
            error: joined.error || `Realtime channel "${safeTopic}" not subscribed on slot 1.`,
          };
        }
        const existingQ = pendingCallSignalQueue.get(safeTopic);
        if (existingQ && existingQ.length > 0) {
          const remaining = existingQ.filter(
            (item) =>
              !(
                item.event === event &&
                item.payload.callId === cleanPayload.callId &&
                item.payload.candidate === cleanPayload.candidate
              )
          );
          if (remaining.length > 0) pendingCallSignalQueue.set(safeTopic, remaining);
          else pendingCallSignalQueue.delete(safeTopic);
        }
        const sendStatus = await joined.channel.send({
          type: 'broadcast',
          event,
          payload: cleanPayload,
        });
        if (sendStatus === 'error' || sendStatus === 'timed out') {
          return {
            ok: false,
            error: `Broadcast "${event}" returned "${sendStatus}" on slot 1 ("${safeTopic}").`,
          };
        }
        return { ok: true, value: true };
      }

      // Alternate slots 2 -> 3 -> 4 -> 5 (only reached when configured & prior slots failed)
      const altClient = getSupabaseClientForCredentials(slot.url, slot.anonKey);
      const altChannel = altClient.channel(safeTopic, {
        config: { broadcast: { self: false, ack: true } },
      });
      let altClosed = false;
      const closeAlt = () => {
        if (altClosed) return;
        altClosed = true;
        try {
          void altClient.removeChannel(altChannel);
        } catch {
          // ignore
        }
      };
      registerCleanup(closeAlt);

      const subscribed = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        let done = false;
        const finish = (res: { ok: boolean; error?: string }) => {
          if (done) return;
          done = true;
          resolve(res);
        };
        if (signal.aborted) {
          finish({ ok: false, error: `Slot ${slot.slot} aborted.` });
          return;
        }
        signal.addEventListener(
          'abort',
          () => finish({ ok: false, error: `Slot ${slot.slot} timed out.` }),
          { once: true }
        );
        altChannel.subscribe((status, err) => {
          if (status === 'SUBSCRIBED') {
            finish({ ok: true });
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            finish({
              ok: false,
              error: `Slot ${slot.slot} channel ${status}${err?.message ? `: ${err.message}` : ''}`,
            });
          }
        });
      });

      if (!subscribed.ok || signal.aborted) {
        closeAlt();
        return { ok: false, error: subscribed.error || `Slot ${slot.slot} subscribe failed.` };
      }

      const sendStatus = await altChannel.send({
        type: 'broadcast',
        event,
        payload: cleanPayload,
      });
      closeAlt();
      if (sendStatus === 'error' || sendStatus === 'timed out') {
        return {
          ok: false,
          error: `Slot ${slot.slot} broadcast "${event}" returned "${sendStatus}".`,
        };
      }
      return { ok: true, value: true };
    },
  });

  if (chainRes.ok) {
    return { ok: true };
  }
  return { ok: false, error: chainRes.error || `Realtime channel "${safeTopic}" not subscribed.` };
}

export async function broadcastSupabaseCallSignal(
  channelTopic: string,
  event: SupabaseCallSignalEvent,
  payload: SupabaseCallSignalPayload
): Promise<boolean> {
  const res = await broadcastSupabaseCallSignalDetailed(channelTopic, event, payload);
  return res.ok;
}

export function buildUserCallSignalTopic(uid: string): string {
  return `pkchat:calls:${sanitizeSupabaseChannelKey(uid)}`;
}

export function buildActiveCallSignalTopic(callId: string): string {
  return `pkchat:call:${sanitizeSupabaseChannelKey(callId)}`;
}

const ALL_CALL_SIGNAL_EVENTS: readonly SupabaseCallSignalEvent[] = [
  'incoming-call',
  'call-ringing-ack',
  'call-accepted',
  'call-declined',
  'call-ended',
  'webrtc-offer',
  'webrtc-answer',
  'ice-candidate',
  'call-language-sync',
  'call-speech-turn',
] as const;

interface SupabaseCallRow {
  call_id?: string;
  id?: string;
  caller_id?: string;
  caller_name?: string;
  caller_phone?: string | null;
  callee_id?: string | null;
  target_name?: string | null;
  target_phone?: string | null;
  participant_ids?: string[] | null;
  call_type?: string;
  status?: string;
  source_language?: string | null;
  target_language?: string | null;
  duration_seconds?: number | null;
  offer_sdp?: string | null;
  answer_sdp?: string | null;
  created_at?: string;
  updated_at?: string;
}

function normalizeCallStatus(raw?: string | null): CallRecord['status'] {
  if (raw === 'active' || raw === 'declined' || raw === 'ended' || raw === 'missed') {
    return raw;
  }
  if (raw === 'rejected') return 'declined';
  return 'ringing';
}

export function mapSupabaseRowToCallRecord(row: SupabaseCallRow): CallRecord | null {
  if (!row || typeof row !== 'object') return null;
  const callId = String(row.call_id || row.id || '').trim();
  const callerId = String(row.caller_id || '').trim();
  if (!callId || !callerId) return null;

  const participantIds = Array.from(
    new Set(
      [
        ...(Array.isArray(row.participant_ids)
          ? row.participant_ids.filter((id): id is string => typeof id === 'string')
          : []),
        callerId,
        typeof row.callee_id === 'string' ? row.callee_id.trim() : '',
      ].filter(Boolean)
    )
  ).slice(0, 20);

  const nowIso = new Date().toISOString();
  const createdAt = typeof row.created_at === 'string' && row.created_at ? row.created_at : nowIso;
  const updatedAt = typeof row.updated_at === 'string' && row.updated_at ? row.updated_at : createdAt;

  return {
    callId: callId.slice(0, 128),
    callerId: callerId.slice(0, 128),
    callerName: String(row.caller_name || 'PK Chat Caller').slice(0, 100),
    ...(typeof row.caller_phone === 'string' && row.caller_phone.trim()
      ? { callerPhone: row.caller_phone.trim().slice(0, 32) }
      : {}),
    ...(typeof row.target_name === 'string' && row.target_name.trim()
      ? { targetName: row.target_name.trim().slice(0, 100) }
      : {}),
    ...(typeof row.target_phone === 'string' && row.target_phone.trim()
      ? { targetPhone: row.target_phone.trim().slice(0, 32) }
      : {}),
    participantIds,
    callType: row.call_type === 'video' ? 'video' : 'audio',
    status: normalizeCallStatus(row.status),
    sourceLanguage: String(row.source_language || 'en').slice(0, 16),
    targetLanguage: String(row.target_language || 'en').slice(0, 16),
    durationSeconds:
      typeof row.duration_seconds === 'number' && Number.isFinite(row.duration_seconds)
        ? Math.max(0, Math.min(86400, Math.floor(row.duration_seconds)))
        : 0,
    ...(typeof row.offer_sdp === 'string' && row.offer_sdp.trim().length > 0
      ? { offerSdp: row.offer_sdp.slice(0, 32000) }
      : {}),
    ...(typeof row.answer_sdp === 'string' && row.answer_sdp.trim().length > 0
      ? { answerSdp: row.answer_sdp.slice(0, 32000) }
      : {}),
    createdAt,
    updatedAt,
  };
}

export async function upsertCallToSupabaseDetailed(call: {
  callId: string;
  callerId: string;
  callerName: string;
  callerPhone?: string;
  targetName?: string;
  targetPhone?: string;
  participantIds: string[];
  callType: 'audio' | 'video';
  status: CallRecord['status'];
  sourceLanguage?: string;
  targetLanguage?: string;
  durationSeconds?: number;
  offerSdp?: string;
  answerSdp?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const cleanCallId = String(call.callId || '').trim().slice(0, 128);
  const cleanCallerId = String(call.callerId || '').trim().slice(0, 128);
  if (!cleanCallId || !cleanCallerId) {
    return { ok: false, error: 'Missing callId or callerId for public.calls upsert.' };
  }

  const participants = Array.from(
    new Set([cleanCallerId, ...(call.participantIds || []).filter(Boolean)])
  ).slice(0, 20);
  const calleeId = participants.find((id) => id !== cleanCallerId) || null;
  const nowIso = new Date().toISOString();

  const fullRow: SupabaseCallRow = {
    call_id: cleanCallId,
    caller_id: cleanCallerId,
    caller_name: String(call.callerName || 'Friend').slice(0, 100),
    caller_phone: call.callerPhone ? call.callerPhone.slice(0, 32) : null,
    callee_id: calleeId,
    target_name: call.targetName ? call.targetName.slice(0, 100) : null,
    target_phone: call.targetPhone ? call.targetPhone.slice(0, 32) : null,
    participant_ids: participants,
    call_type: call.callType === 'video' ? 'video' : 'audio',
    status: normalizeCallStatus(call.status),
    source_language: String(call.sourceLanguage || 'en').slice(0, 16),
    target_language: String(call.targetLanguage || 'en').slice(0, 16),
    duration_seconds: Math.max(0, Math.min(86400, Math.floor(call.durationSeconds || 0))),
    offer_sdp: call.offerSdp ? call.offerSdp.slice(0, 32000) : null,
    answer_sdp: call.answerSdp ? call.answerSdp.slice(0, 32000) : null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  try {
    const client = getSupabaseClient();
    const { error } = await client.from('calls').upsert(fullRow, { onConflict: 'call_id' });
    if (!error) return { ok: true };

    // Fallback for minimal `calls` schemas
    const minimalRow: Record<string, unknown> = {
      call_id: cleanCallId,
      caller_id: cleanCallerId,
      callee_id: calleeId,
      call_type: call.callType === 'video' ? 'video' : 'audio',
      status: normalizeCallStatus(call.status),
      ...(call.offerSdp ? { offer_sdp: call.offerSdp.slice(0, 32000) } : {}),
      ...(call.answerSdp ? { answer_sdp: call.answerSdp.slice(0, 32000) } : {}),
      updated_at: nowIso,
    };
    const { error: minErr } = await client
      .from('calls')
      .upsert(minimalRow, { onConflict: 'call_id' });
    if (!minErr) return { ok: true };
    const codePart = minErr.code || error.code ? `[${minErr.code || error.code}] ` : '';
    return {
      ok: false,
      error: `${codePart}${minErr.message || error.message || 'public.calls upsert failed'}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'public.calls network error during upsert.',
    };
  }
}

export async function upsertCallToSupabase(call: {
  callId: string;
  callerId: string;
  callerName: string;
  callerPhone?: string;
  targetName?: string;
  targetPhone?: string;
  participantIds: string[];
  callType: 'audio' | 'video';
  status: CallRecord['status'];
  sourceLanguage?: string;
  targetLanguage?: string;
  durationSeconds?: number;
  offerSdp?: string;
  answerSdp?: string;
}): Promise<boolean> {
  const res = await upsertCallToSupabaseDetailed(call);
  return res.ok;
}

export async function updateCallInSupabase(params: {
  callId: string;
  status: CallRecord['status'];
  durationSeconds?: number;
  answerSdp?: string;
  offerSdp?: string;
  callType?: 'audio' | 'video';
  sourceLanguage?: string;
  targetLanguage?: string;
}): Promise<boolean> {
  const cleanCallId = String(params.callId || '').trim().slice(0, 128);
  if (!cleanCallId) return false;

  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    status: normalizeCallStatus(params.status),
    updated_at: nowIso,
  };
  if (typeof params.durationSeconds === 'number' && Number.isFinite(params.durationSeconds)) {
    patch.duration_seconds = Math.max(0, Math.min(86400, Math.floor(params.durationSeconds)));
  }
  if (typeof params.answerSdp === 'string' && params.answerSdp.trim().length > 0) {
    patch.answer_sdp = params.answerSdp.slice(0, 32000);
  }
  if (typeof params.offerSdp === 'string' && params.offerSdp.trim().length > 0) {
    patch.offer_sdp = params.offerSdp.slice(0, 32000);
  }
  if (params.callType === 'audio' || params.callType === 'video') {
    patch.call_type = params.callType;
  }
  if (typeof params.sourceLanguage === 'string' && params.sourceLanguage.trim().length >= 2) {
    patch.source_language = params.sourceLanguage.trim().slice(0, 16);
  }
  if (typeof params.targetLanguage === 'string' && params.targetLanguage.trim().length >= 2) {
    patch.target_language = params.targetLanguage.trim().slice(0, 16);
  }

  try {
    const client = getSupabaseClient();
    const { error } = await client.from('calls').update(patch).eq('call_id', cleanCallId);
    if (!error) return true;

    const minimalPatch: Record<string, unknown> = {
      status: normalizeCallStatus(params.status),
      ...(patch.answer_sdp ? { answer_sdp: patch.answer_sdp } : {}),
      ...(patch.offer_sdp ? { offer_sdp: patch.offer_sdp } : {}),
      ...(patch.source_language ? { source_language: patch.source_language } : {}),
      ...(patch.target_language ? { target_language: patch.target_language } : {}),
      updated_at: nowIso,
    };
    const { error: minErr } = await client
      .from('calls')
      .update(minimalPatch)
      .eq('call_id', cleanCallId);
    return !minErr;
  } catch {
    return false;
  }
}

export async function fetchRecentCallsFromSupabase(
  uid: string,
  phoneNumber?: string,
  limitCount = 40,
  beforeUpdatedAt?: string
): Promise<CallRecord[]> {
  const safeUid = sanitizeSupabaseChannelKey(uid);
  if (!safeUid || safeUid === 'pkchat_local_user') return [];
  const safeLimit = Math.max(1, Math.min(100, limitCount));
  const phoneKey = phoneNumber
    ? `phone_${phoneNumber.replace(/\D/g, '').slice(-15)}`
    : '';

  return withSupabaseRetry(
    async () => {
      const client = getSupabaseClient();
      const { data: sessionData } = await client.auth.getSession();
      if (!sessionData?.session?.user?.id) return [];

      let q = client
        .from('calls')
        .select('*')
        .contains('participant_ids', [uid])
        .order('updated_at', { ascending: false })
        .limit(safeLimit);
      if (beforeUpdatedAt) {
        q = q.lt('updated_at', beforeUpdatedAt);
      }
      let { data, error } = await q;

      if (error) {
        let fallbackQ = client
          .from('calls')
          .select('*')
          .order('updated_at', { ascending: false })
          .limit(safeLimit);
        if (beforeUpdatedAt) {
          fallbackQ = fallbackQ.lt('updated_at', beforeUpdatedAt);
        }
        const retry = await fallbackQ;
        data = retry.data;
        error = retry.error;
      }

      if (error || !Array.isArray(data)) return [];
      return data
        .map((r) => mapSupabaseRowToCallRecord(r as SupabaseCallRow))
        .filter((rec): rec is CallRecord => {
          if (!rec) return false;
          const involvesUid =
            rec.callerId === uid ||
            rec.callerId === safeUid ||
            rec.participantIds.includes(uid) ||
            rec.participantIds.includes(safeUid) ||
            (phoneKey.length > 6 && rec.participantIds.includes(phoneKey));
          return involvesUid;
        });
    },
    []
  );
}

export function mapSupabaseSignalToCallRecord(
  event: SupabaseCallSignalEvent,
  payload: SupabaseCallSignalPayload,
  recipientUid: string
): CallRecord | null {
  if (!payload?.callId || !payload?.senderId) return null;
  if (
    event === 'ice-candidate' ||
    event === 'call-language-sync' ||
    event === 'call-speech-turn' ||
    event === 'call-ringing-ack'
  ) {
    return null;
  }

  let status: CallRecord['status'] = 'ringing';
  if (event === 'call-accepted' || event === 'webrtc-answer') {
    status = 'active';
  } else if (event === 'call-declined') {
    status = 'declined';
  } else if (event === 'call-ended') {
    status = 'ended';
  }

  const participants = Array.from(
    new Set([
      ...(Array.isArray(payload.participantIds) ? payload.participantIds : []),
      payload.callerId || payload.senderId,
      recipientUid,
    ].filter(Boolean))
  ).slice(0, 20);

  const nowIso = payload.sentAtIso || new Date().toISOString();
  return {
    callId: payload.callId,
    callerId: payload.callerId || payload.senderId,
    callerName: payload.callerName || 'PK Chat Caller',
    ...(payload.callerPhone ? { callerPhone: payload.callerPhone } : {}),
    ...(payload.targetName ? { targetName: payload.targetName } : {}),
    ...(payload.targetPhone ? { targetPhone: payload.targetPhone } : {}),
    participantIds: participants,
    callType: payload.callType === 'video' ? 'video' : 'audio',
    status,
    sourceLanguage: payload.sourceLanguage || 'en',
    targetLanguage: payload.targetLanguage || 'en',
    durationSeconds: payload.durationSeconds || 0,
    ...(payload.offerSdp ? { offerSdp: payload.offerSdp } : {}),
    ...(payload.answerSdp ? { answerSdp: payload.answerSdp } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function subscribeUserCallSignalsFromSupabase(
  uid: string,
  onSignal: (event: SupabaseCallSignalEvent, payload: SupabaseCallSignalPayload, record: CallRecord | null) => void,
  options?: { phoneNumber?: string }
): () => void {
  const safeUid = sanitizeSupabaseChannelKey(uid);
  if (!safeUid) return () => {};

  const client = getSupabaseClient();
  const topic = buildUserCallSignalTopic(safeUid);
  const cleanDigits = (options?.phoneNumber || '').replace(/\D/g, '');
  const phoneKey = cleanDigits.length >= 6 ? `phone_${cleanDigits.slice(-15)}` : '';
  const channelsToRemove: RealtimeChannel[] = [];
  const topicsToDelete: string[] = [topic];

  let disposed = false;
  const attachBroadcastListeners = (ch: RealtimeChannel): RealtimeChannel => {
    let cur = ch;
    for (const eventName of ALL_CALL_SIGNAL_EVENTS) {
      cur = cur.on('broadcast', { event: eventName }, (msg) => {
        if (disposed) return;
        const payload = (msg?.payload || {}) as SupabaseCallSignalPayload;
        if (!payload.callId || !payload.senderId || payload.senderId === uid) return;
        const record = mapSupabaseSignalToCallRecord(eventName, payload, uid);
        onSignal(eventName, payload, record);
      });
    }
    return cur;
  };

  const handleCallSignalStatus = (status: string, tag: string) => {
    if (disposed) return;
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      topicsToDelete.forEach((t) => {
        activeBroadcastChannels.delete(t);
        liveSubscribedBroadcastChannels.delete(t);
      });
      emitRealtimeReconnectHint(tag);
    }
  };

  const registerManagedUserChannel = (channelTopic: string, tag: string) => {
    const ch = attachBroadcastListeners(
      client.channel(channelTopic, {
        config: { broadcast: { self: false, ack: true } },
      })
    );
    let settled = false;
    let resolveJoin!: (joined: RealtimeChannel | null) => void;
    const joinRecord = {
      promise: new Promise<RealtimeChannel | null>((resolve) => {
        resolveJoin = resolve;
      }),
      lastUsedMs: Date.now(),
      channel: ch,
    };
    activeBroadcastChannels.set(channelTopic, joinRecord);
    ch.subscribe((status) => {
      if (disposed) {
        if (!settled) {
          settled = true;
          resolveJoin(null);
        }
        return;
      }
      if (status === 'SUBSCRIBED') {
        if (activeBroadcastChannels.get(channelTopic) === joinRecord) {
          activeBroadcastChannels.delete(channelTopic);
        }
        liveSubscribedBroadcastChannels.set(channelTopic, ch);
        flushPendingCallSignals(channelTopic, ch);
        if (!settled) {
          settled = true;
          resolveJoin(ch);
        }
        return;
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        if (activeBroadcastChannels.get(channelTopic) === joinRecord) {
          activeBroadcastChannels.delete(channelTopic);
        }
        if (liveSubscribedBroadcastChannels.get(channelTopic) === ch) {
          liveSubscribedBroadcastChannels.delete(channelTopic);
        }
        if (!settled) {
          settled = true;
          resolveJoin(null);
        }
        handleCallSignalStatus(status, tag);
      }
    });
    channelsToRemove.push(ch);
    return ch;
  };

  registerManagedUserChannel(topic, 'call-user');

  if (phoneKey) {
    const phoneTopic = buildUserCallSignalTopic(phoneKey);
    topicsToDelete.push(phoneTopic);
    registerManagedUserChannel(phoneTopic, 'call-phone');
  }

  // Also subscribe to Supabase `calls` table changes so invites, answers, declines, and hangups
  // never miss even if a Realtime broadcast happened during brief mobile backgrounding.
  const dbChannel = client
    .channel(`${topic}:db_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'calls' },
      (change) => {
        if (disposed) return;
        if (change.eventType !== 'INSERT' && change.eventType !== 'UPDATE') return;
        const record = mapSupabaseRowToCallRecord((change.new || {}) as SupabaseCallRow);
        if (!record) return;
        const involvesMe =
          record.callerId === uid ||
          record.callerId === safeUid ||
          record.participantIds.includes(uid) ||
          record.participantIds.includes(safeUid) ||
          (phoneKey.length > 6 && record.participantIds.includes(phoneKey));
        if (!involvesMe) return;

        // Normalize participantIds to include this user's active uid when matched via phone key
        const normalizedRecord: CallRecord = record.participantIds.includes(uid)
          ? record
          : { ...record, participantIds: [...record.participantIds, uid] };

        const mappedEvent: SupabaseCallSignalEvent =
          normalizedRecord.status === 'active'
            ? normalizedRecord.answerSdp
              ? 'webrtc-answer'
              : 'call-accepted'
            : normalizedRecord.status === 'declined'
              ? 'call-declined'
              : normalizedRecord.status === 'ended' || normalizedRecord.status === 'missed'
                ? 'call-ended'
                : 'incoming-call';

        onSignal(
          mappedEvent,
          {
            callId: normalizedRecord.callId,
            senderId: normalizedRecord.callerId,
            callerId: normalizedRecord.callerId,
            callerName: normalizedRecord.callerName,
            callerPhone: normalizedRecord.callerPhone,
            targetName: normalizedRecord.targetName,
            targetPhone: normalizedRecord.targetPhone,
            participantIds: normalizedRecord.participantIds,
            callType: normalizedRecord.callType,
            durationSeconds: normalizedRecord.durationSeconds,
            offerSdp: normalizedRecord.offerSdp,
            answerSdp: normalizedRecord.answerSdp,
            sentAtIso: String(normalizedRecord.updatedAt || new Date().toISOString()),
          },
          normalizedRecord
        );
      }
    )
    .subscribe((status) => handleCallSignalStatus(status, 'call-db'));
  channelsToRemove.push(dbChannel);

  return () => {
    disposed = true;
    topicsToDelete.forEach((t) => {
      activeBroadcastChannels.delete(t);
      if (liveSubscribedBroadcastChannels.get(t) && channelsToRemove.includes(liveSubscribedBroadcastChannels.get(t)!)) {
        liveSubscribedBroadcastChannels.delete(t);
      }
    });
    channelsToRemove.forEach((ch) => {
      try {
        void client.removeChannel(ch);
      } catch {
        // ignore cleanup errors
      }
    });
  };
}

export async function broadcastCallLanguageSyncToSupabase(params: {
  callId: string;
  senderId: string;
  languageCode: string;
  languageName?: string;
  country?: string;
}): Promise<boolean> {
  if (!params.callId || !params.senderId || !params.languageCode) return false;
  return broadcastSupabaseCallSignal(buildActiveCallSignalTopic(params.callId), 'call-language-sync', {
    callId: params.callId,
    senderId: params.senderId,
    languageCode: params.languageCode.trim().slice(0, 16),
    languageName: params.languageName?.trim().slice(0, 64),
    country: params.country?.trim().slice(0, 80),
  });
}

export async function broadcastCallSpeechTurnToSupabase(params: {
  callId: string;
  senderId: string;
  turnId: string;
  sequenceId: number;
  speakerName: string;
  originalText: string;
  speakerLanguageCode?: string;
}): Promise<boolean> {
  if (!params.callId || !params.senderId || !params.originalText.trim()) return false;
  return broadcastSupabaseCallSignal(buildActiveCallSignalTopic(params.callId), 'call-speech-turn', {
    callId: params.callId,
    senderId: params.senderId,
    turnId: params.turnId.slice(0, 96),
    sequenceId: Math.max(0, Math.floor(params.sequenceId)),
    speakerName: params.speakerName.trim().slice(0, 100),
    originalText: params.originalText.trim().slice(0, 2000),
    speakerLanguageCode: params.speakerLanguageCode?.trim().slice(0, 16),
  });
}

export function subscribeCallPeerSignalsFromSupabase(
  callId: string,
  myUid: string,
  handlers: {
    onIceCandidate?: (candId: string, candidateJson: string) => void;
    onOffer?: (offerSdp: string, callType?: 'audio' | 'video') => void;
    onAnswer?: (answerSdp: string) => void;
    onAccepted?: () => void;
    onDeclined?: () => void;
    onEnded?: (status?: 'ended' | 'missed') => void;
    onLanguageSync?: (sync: SupabaseCallLanguageSyncPayload) => void;
    onSpeechTurn?: (turn: SupabaseCallSpeechTurnPayload) => void;
    onCallLanguagesUpdated?: (sourceLanguage: string, targetLanguage: string) => void;
    onSubscribed?: (ready: boolean, error?: string) => void;
  }
): () => void {
  const safeCallId = sanitizeSupabaseChannelKey(callId);
  if (!safeCallId || !myUid) return () => {};

  const topic = buildActiveCallSignalTopic(safeCallId);
  const safeFilterCallId = String(callId || '').trim().replace(/[^a-zA-Z0-9_:@.-]/g, '');
  const timeoutMs = getSignalingTimeoutMs();
  let seq = 0;
  let disposed = false;
  let initialSubReported = false;
  let acceptedNotified = false;
  let terminalNotified = false;

  const notifyAcceptedOnce = () => {
    if (disposed || acceptedNotified) return;
    acceptedNotified = true;
    handlers.onAccepted?.();
  };

  const notifyDeclinedOnce = () => {
    if (disposed || terminalNotified) return;
    terminalNotified = true;
    handlers.onDeclined?.();
  };

  const notifyEndedOnce = (status?: 'ended' | 'missed') => {
    if (disposed || terminalNotified) return;
    terminalNotified = true;
    handlers.onEnded?.(status);
  };

  const attachPeerListeners = (ch: RealtimeChannel): RealtimeChannel =>
    ch
      .on('broadcast', { event: 'ice-candidate' }, (msg) => {
        if (disposed) return;
        const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
        if (!payload.candidate || payload.callId !== callId || payload.senderId === myUid) return;
        seq += 1;
        handlers.onIceCandidate?.(
          `sb_${safeCallId}_${seq}_${payload.candidate.slice(0, 24)}`,
          payload.candidate
        );
      })
      .on('broadcast', { event: 'webrtc-offer' }, (msg) => {
        if (disposed) return;
        const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
        if (!payload.offerSdp || payload.callId !== callId || payload.senderId === myUid) return;
        handlers.onOffer?.(payload.offerSdp, payload.callType);
      })
      .on('broadcast', { event: 'webrtc-answer' }, (msg) => {
        if (disposed) return;
        const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
        if (!payload.answerSdp || payload.callId !== callId || payload.senderId === myUid) return;
        handlers.onAnswer?.(payload.answerSdp);
      })
      .on('broadcast', { event: 'call-accepted' }, (msg) => {
        if (disposed) return;
        const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
        if (payload.callId !== callId || payload.senderId === myUid) return;
        if (payload.targetLanguage || payload.sourceLanguage) {
          handlers.onCallLanguagesUpdated?.(
            payload.sourceLanguage || 'en',
            payload.targetLanguage || 'en'
          );
        }
        notifyAcceptedOnce();
      })
      .on('broadcast', { event: 'call-declined' }, (msg) => {
        if (disposed) return;
        const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
        if (payload.callId !== callId || payload.senderId === myUid) return;
        notifyDeclinedOnce();
      })
      .on('broadcast', { event: 'call-ended' }, (msg) => {
        if (disposed) return;
        const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
        if (payload.callId !== callId || payload.senderId === myUid) return;
        notifyEndedOnce('ended');
      })
      .on('broadcast', { event: 'call-language-sync' }, (msg) => {
        if (disposed) return;
        const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
        if (
          payload.callId !== callId ||
          !payload.senderId ||
          payload.senderId === myUid ||
          !payload.languageCode
        ) {
          return;
        }
        handlers.onLanguageSync?.({
          senderId: payload.senderId,
          languageCode: payload.languageCode,
          languageName: payload.languageName,
          country: payload.country,
          sentAtIso: payload.sentAtIso,
        });
      })
      .on('broadcast', { event: 'call-speech-turn' }, (msg) => {
        if (disposed) return;
        const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
        if (
          payload.callId !== callId ||
          !payload.senderId ||
          payload.senderId === myUid ||
          !payload.originalText?.trim()
        ) {
          return;
        }
        seq += 1;
        handlers.onSpeechTurn?.({
          turnId: payload.turnId || `remote_turn_${Date.now()}_${seq}`,
          sequenceId: typeof payload.sequenceId === 'number' ? payload.sequenceId : seq,
          senderId: payload.senderId,
          speakerName: payload.speakerName || 'Remote Caller',
          originalText: payload.originalText.trim(),
          speakerLanguageCode: payload.speakerLanguageCode,
          sentAtIso: payload.sentAtIso,
        });
      });

  // Strict 1 -> 2 -> 3 -> 4 -> 5 failover chain with full cleanup per failed slot,
  // preserving the exact same callId and keeping call media alive on mid-call drop.
  const stopChain = subscribeWithSignalingChain({
    callId,
    timeoutMs,
    slots: parseSignalingChain(),
    onConnected: () => {
      if (!initialSubReported && !disposed) {
        initialSubReported = true;
        handlers.onSubscribed?.(true);
      }
    },
    onReconnecting: () => {
      emitRealtimeReconnectHint('call-peer-bg-reconnect');
    },
    onAllFailed: (summary) => {
      if (!initialSubReported && !disposed) {
        initialSubReported = true;
        handlers.onSubscribed?.(false, summary);
      }
    },
    connectSlot: (slot, controls) => {
      const slotClient =
        slot.slot === 1
          ? getSupabaseClient()
          : getSupabaseClientForCredentials(slot.url, slot.anonKey);
      let slotDisposed = false;
      let broadcastJoined = false;
      let pollFallbackTimer: ReturnType<typeof globalThis.setInterval> | null = null;

      const stopPollFallback = () => {
        if (pollFallbackTimer !== null) {
          globalThis.clearInterval(pollFallbackTimer);
          pollFallbackTimer = null;
        }
      };

      const resyncLatestCallRow = async () => {
        if (slotDisposed || disposed || !controls.isCurrent() || !safeFilterCallId) return;
        try {
          const { data } = await slotClient
            .from('calls')
            .select('*')
            .eq('call_id', safeFilterCallId)
            .maybeSingle();
          if (slotDisposed || disposed || !controls.isCurrent() || !data) return;
          const rec = mapSupabaseRowToCallRecord(data as SupabaseCallRow);
          if (!rec || rec.callId !== callId) return;
          if (rec.status === 'declined') {
            notifyDeclinedOnce();
            return;
          }
          if (rec.status === 'ended' || rec.status === 'missed') {
            notifyEndedOnce(rec.status);
            return;
          }
          if (rec.answerSdp) handlers.onAnswer?.(rec.answerSdp);
          if (rec.offerSdp) handlers.onOffer?.(rec.offerSdp, rec.callType);
          if (rec.status === 'active') notifyAcceptedOnce();
        } catch {
          // ignore transient resync error; keep media alive
        }
      };

      const startPollFallback = () => {
        if (slotDisposed || disposed || pollFallbackTimer !== null || !safeFilterCallId) return;
        pollFallbackTimer = globalThis.setInterval(() => {
          if (slotDisposed || disposed || !controls.isCurrent() || broadcastJoined) {
            stopPollFallback();
            return;
          }
          void resyncLatestCallRow();
        }, timeoutMs);
      };

      // Begin lightweight public.calls sync right away while broadcast joins
      startPollFallback();

      const channel = attachPeerListeners(
        slotClient.channel(topic, {
          config: { broadcast: { self: false, ack: true } },
        })
      );

      let slot1JoinSettled = false;
      let resolveSlot1Join: ((joined: RealtimeChannel | null) => void) | null = null;
      const slot1JoinRecord =
        slot.slot === 1
          ? {
              promise: new Promise<RealtimeChannel | null>((resolve) => {
                resolveSlot1Join = resolve;
              }),
              lastUsedMs: Date.now(),
              channel,
            }
          : null;
      if (slot1JoinRecord) {
        activeBroadcastChannels.set(topic, slot1JoinRecord);
      }

      const settleSlot1Join = (joined: RealtimeChannel | null) => {
        if (!slot1JoinRecord || slot1JoinSettled) return;
        slot1JoinSettled = true;
        if (activeBroadcastChannels.get(topic) === slot1JoinRecord) {
          activeBroadcastChannels.delete(topic);
        }
        resolveSlot1Join?.(joined);
      };

      channel.subscribe((status, err) => {
        if (slotDisposed || disposed || !controls.isCurrent()) {
          settleSlot1Join(null);
          return;
        }
        if (status === 'SUBSCRIBED') {
          broadcastJoined = true;
          stopPollFallback();
          if (slot.slot === 1) {
            liveSubscribedBroadcastChannels.set(topic, channel);
            settleSlot1Join(channel);
            flushPendingCallSignals(topic, channel);
          }
          controls.reportReady();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          const droppedAfterReady = broadcastJoined || isCallMediaActive(callId);
          broadcastJoined = false;
          if (slot.slot === 1 && liveSubscribedBroadcastChannels.get(topic) === channel) {
            liveSubscribedBroadcastChannels.delete(topic);
          }
          settleSlot1Join(null);
          startPollFallback();
          // Keep media alive on signaling drop — NEVER emit onEnded/onDeclined here.
          if (!droppedAfterReady || isKeepMediaAliveOnSignalingDropEnabled()) {
            controls.reportFailed(
              `slot=${slot.slot} ${status}${err?.message ? `: ${err.message}` : ''}`,
              droppedAfterReady
            );
          }
        }
      });

      const dbChannel = safeFilterCallId
        ? slotClient
            .channel(`${topic}:db_s${slot.slot}_${Math.random().toString(36).slice(2, 7)}`)
            .on(
              'postgres_changes',
              {
                event: 'UPDATE',
                schema: 'public',
                table: 'calls',
                filter: `call_id=eq.${safeFilterCallId}`,
              },
              (change) => {
                if (slotDisposed || disposed || !controls.isCurrent()) return;
                const rec = mapSupabaseRowToCallRecord((change.new || {}) as SupabaseCallRow);
                if (!rec || rec.callId !== callId) return;
                if (rec.sourceLanguage || rec.targetLanguage) {
                  handlers.onCallLanguagesUpdated?.(
                    rec.sourceLanguage || 'en',
                    rec.targetLanguage || 'en'
                  );
                }
                if (rec.status === 'declined') {
                  notifyDeclinedOnce();
                  return;
                }
                if (rec.status === 'ended' || rec.status === 'missed') {
                  notifyEndedOnce(rec.status);
                  return;
                }
                if (rec.answerSdp) {
                  handlers.onAnswer?.(rec.answerSdp);
                }
                if (rec.offerSdp) {
                  handlers.onOffer?.(rec.offerSdp, rec.callType);
                }
                if (rec.status === 'active') {
                  notifyAcceptedOnce();
                }
              }
            )
            .subscribe((status) => {
              if (slotDisposed || disposed || !controls.isCurrent()) return;
              if (status === 'SUBSCRIBED') {
                console.log(`[PKCHAT Call Signal] ${topic}:db (slot ${slot.slot}) SUBSCRIBED`);
              } else if (
                status === 'CHANNEL_ERROR' ||
                status === 'TIMED_OUT' ||
                status === 'CLOSED'
              ) {
                console.warn(`[PKCHAT Call Signal] ${topic}:db (slot ${slot.slot}) ${status}`);
                startPollFallback();
                emitRealtimeReconnectHint('call-peer-db');
              }
            })
        : null;

      return () => {
        slotDisposed = true;
        stopPollFallback();
        if (slot.slot === 1 && liveSubscribedBroadcastChannels.get(topic) === channel) {
          liveSubscribedBroadcastChannels.delete(topic);
        }
        settleSlot1Join(null);
        try {
          void slotClient.removeChannel(channel);
        } catch {
          // ignore cleanup errors
        }
        if (dbChannel) {
          try {
            void slotClient.removeChannel(dbChannel);
          } catch {
            // ignore cleanup errors
          }
        }
      };
    },
  });

  return () => {
    disposed = true;
    stopChain();
  };
}

// ============================================================================
// SOS Alerts, Auto-Expiring Live Locations, and Scheduled Messages (Supabase)
// ============================================================================

export interface SupabaseSosAlertRecord {
  id: string;
  alertId: string;
  userId: string;
  userName: string;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  locationLabel?: string;
  note: string;
  status: 'active' | 'resolved' | 'cancelled';
  shareLiveLocation: boolean;
  emergencyNumberDialed?: string;
  expiresAtIso?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export async function saveSosAlertToSupabase(params: {
  alertId: string;
  userId: string;
  userName: string;
  senderPhone?: string;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  locationLabel?: string;
  note?: string;
  status?: 'active' | 'resolved' | 'cancelled';
  shareLiveLocation?: boolean;
  emergencyNumberDialed?: string | null;
  relayChain?: unknown;
  escalatedToCenter?: boolean;
  expiresAtMs?: number;
}): Promise<{ saved: boolean; alertId: string }> {
  const safeAlertId = String(params.alertId || '').trim().slice(0, 128);
  const safeUserId = String(params.userId || '').trim().slice(0, 128);
  if (!safeAlertId || !safeUserId) {
    return { saved: false, alertId: safeAlertId };
  }

  // Strictly block VIP founder numbers from ever being logged or dialed via SOS
  const rawDial = typeof params.emergencyNumberDialed === 'string' ? params.emergencyNumberDialed.trim() : '';
  const safeDialNumber =
    rawDial && !isVipFounderFreeNumber(rawDial) && !isPreseededNonUserSosNumber(rawDial)
      ? rawDial.replace(/[^0-9+*#()-]/g, '').slice(0, 32)
      : null;

  const nowIso = new Date().toISOString();
  const expiresAtIso =
    typeof params.expiresAtMs === 'number' && Number.isFinite(params.expiresAtMs)
      ? new Date(params.expiresAtMs).toISOString()
      : new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();

  const corePayload = {
    id: safeAlertId,
    alert_id: safeAlertId,
    user_id: safeUserId,
    user_name: String(params.userName || 'Friend').trim().slice(0, 100),
    latitude:
      typeof params.latitude === 'number' && Number.isFinite(params.latitude)
        ? Number(params.latitude.toFixed(6))
        : null,
    longitude:
      typeof params.longitude === 'number' && Number.isFinite(params.longitude)
        ? Number(params.longitude.toFixed(6))
        : null,
    accuracy_meters:
      typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters)
        ? Math.max(0, Math.round(params.accuracyMeters))
        : null,
    location_label: params.locationLabel ? String(params.locationLabel).trim().slice(0, 200) : null,
    note: String(params.note || 'User-triggered SOS alert').trim().slice(0, 500),
    status: params.status || 'active',
    share_live_location: params.shareLiveLocation !== false,
    emergency_number_dialed: safeDialNumber,
    expires_at: expiresAtIso,
    updated_at: nowIso,
  };

  const extendedPayload = {
    ...corePayload,
    ...(params.senderPhone ? { sender_phone: String(params.senderPhone).trim().slice(0, 32) } : {}),
    ...(params.relayChain !== undefined ? { relay_chain: params.relayChain } : {}),
    ...(typeof params.escalatedToCenter === 'boolean'
      ? { escalated_to_center: params.escalatedToCenter }
      : {}),
  };

  try {
    const client = getSupabaseClient();
    const { error } = await client.from('sos_alerts').upsert(extendedPayload, { onConflict: 'id' });
    if (!error) {
      return { saved: true, alertId: safeAlertId };
    }
    // Graceful fallback if remote Supabase instance lacks extended columns
    const { error: fallbackErr } = await client.from('sos_alerts').upsert(corePayload, { onConflict: 'id' });
    return { saved: !fallbackErr, alertId: safeAlertId };
  } catch {
    return { saved: false, alertId: safeAlertId };
  }
}

export async function updateSosAlertInSupabase(
  alertId: string,
  patch: {
    status?: 'active' | 'resolved' | 'cancelled';
    latitude?: number;
    longitude?: number;
    accuracyMeters?: number;
    note?: string;
    relayChain?: unknown;
    escalatedToCenter?: boolean;
    acknowledgedBy?: string;
    acknowledgedAtIso?: string;
  }
): Promise<boolean> {
  const safeAlertId = String(alertId || '').trim().slice(0, 128);
  if (!safeAlertId) return false;

  const coreUpdateRow: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.status) coreUpdateRow.status = patch.status;
  if (typeof patch.latitude === 'number' && Number.isFinite(patch.latitude)) {
    coreUpdateRow.latitude = Number(patch.latitude.toFixed(6));
  }
  if (typeof patch.longitude === 'number' && Number.isFinite(patch.longitude)) {
    coreUpdateRow.longitude = Number(patch.longitude.toFixed(6));
  }
  if (typeof patch.accuracyMeters === 'number' && Number.isFinite(patch.accuracyMeters)) {
    coreUpdateRow.accuracy_meters = Math.max(0, Math.round(patch.accuracyMeters));
  }
  if (typeof patch.note === 'string') {
    coreUpdateRow.note = patch.note.trim().slice(0, 500);
  }

  const extendedUpdateRow: Record<string, unknown> = {
    ...coreUpdateRow,
    ...(patch.relayChain !== undefined ? { relay_chain: patch.relayChain } : {}),
    ...(typeof patch.escalatedToCenter === 'boolean'
      ? { escalated_to_center: patch.escalatedToCenter }
      : {}),
    ...(patch.acknowledgedBy ? { acknowledged_by: patch.acknowledgedBy.trim().slice(0, 128) } : {}),
    ...(patch.acknowledgedAtIso ? { acknowledged_at: patch.acknowledgedAtIso } : {}),
  };

  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('sos_alerts')
      .update(extendedUpdateRow)
      .eq('alert_id', safeAlertId);
    if (!error) return true;
    const { error: fallbackErr } = await client
      .from('sos_alerts')
      .update(coreUpdateRow)
      .eq('alert_id', safeAlertId);
    return !fallbackErr;
  } catch {
    return false;
  }
}

export interface SupabaseLiveLocationRecord {
  id: string;
  userId: string;
  userName: string;
  chatId?: string;
  sharedWith: string[];
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  heading?: number;
  label?: string;
  isActive: boolean;
  expiresAtMs: number;
  updatedAtIso: string;
}

interface RawLiveLocationRow {
  id?: string;
  user_id?: string;
  user_name?: string;
  chat_id?: string | null;
  shared_with?: string[] | null;
  latitude?: number;
  longitude?: number;
  accuracy_meters?: number | null;
  heading?: number | null;
  label?: string | null;
  is_active?: boolean;
  expires_at?: string;
  updated_at?: string;
}

function mapRawLiveLocationRow(row: RawLiveLocationRow): SupabaseLiveLocationRecord | null {
  const id = String(row.id || '').trim();
  const userId = String(row.user_id || '').trim();
  const lat = Number(row.latitude);
  const lng = Number(row.longitude);
  const expiresAtMs = row.expires_at ? Date.parse(row.expires_at) : Number.NaN;
  if (!id || !userId || !Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(expiresAtMs)) {
    return null;
  }
  if (row.is_active === false || expiresAtMs <= Date.now()) {
    return null;
  }
  return {
    id,
    userId,
    userName: String(row.user_name || 'Friend').slice(0, 100),
    chatId: row.chat_id ? String(row.chat_id) : undefined,
    sharedWith: Array.isArray(row.shared_with)
      ? row.shared_with.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 100)
      : [],
    latitude: lat,
    longitude: lng,
    accuracyMeters:
      typeof row.accuracy_meters === 'number' && Number.isFinite(row.accuracy_meters)
        ? Math.round(row.accuracy_meters)
        : undefined,
    heading:
      typeof row.heading === 'number' && Number.isFinite(row.heading)
        ? Math.round(row.heading)
        : undefined,
    label: row.label ? String(row.label).slice(0, 200) : undefined,
    isActive: true,
    expiresAtMs,
    updatedAtIso: row.updated_at || new Date().toISOString(),
  };
}

export async function upsertLiveLocationToSupabase(params: {
  id?: string;
  userId: string;
  userName: string;
  chatId?: string;
  sharedWith?: string[];
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  heading?: number;
  label?: string;
  durationMs?: number;
  expiresAtMs?: number;
}): Promise<{
  saved: boolean;
  dbOk: boolean;
  broadcastOk: boolean;
  errorCode?: string;
  errorMessage?: string;
  id: string;
  expiresAtMs: number;
}> {
  const safeUserId = String(params.userId || '').trim().slice(0, 128);
  const id =
    String(params.id || '').trim().slice(0, 128) ||
    `liveloc_${sanitizeSupabaseChannelKey(safeUserId)}_${sanitizeSupabaseChannelKey(params.chatId || 'global')}`;
  const durationMs = Math.max(60_000, Math.min(24 * 60 * 60 * 1000, params.durationMs ?? 8 * 60 * 60 * 1000));
  const expiresAtMs =
    typeof params.expiresAtMs === 'number' && Number.isFinite(params.expiresAtMs)
      ? params.expiresAtMs
      : Date.now() + durationMs;

  if (!safeUserId || !Number.isFinite(params.latitude) || !Number.isFinite(params.longitude)) {
    return {
      saved: false,
      dbOk: false,
      broadcastOk: false,
      errorCode: 'INVALID_COORDS',
      errorMessage: 'Valid user ID and GPS coordinates are required.',
      id,
      expiresAtMs,
    };
  }

  const sharedWith = Array.from(
    new Set(
      (params.sharedWith || [])
        .map((recipient) => String(recipient || '').trim().slice(0, 128))
        .filter((recipient) => recipient.length > 0 && recipient !== safeUserId)
    )
  ).slice(0, 100);

  const nowIso = new Date().toISOString();
  const cleanChatId = params.chatId ? String(params.chatId).trim().slice(0, 128) : undefined;
  const rowPayload: RawLiveLocationRow = omitNullishFields({
    id,
    user_id: safeUserId,
    user_name: String(params.userName || 'Friend').trim().slice(0, 100),
    ...(cleanChatId ? { chat_id: cleanChatId } : {}),
    shared_with: sharedWith,
    latitude: Number(params.latitude.toFixed(6)),
    longitude: Number(params.longitude.toFixed(6)),
    ...(typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters)
      ? { accuracy_meters: Math.max(0, Math.round(params.accuracyMeters)) }
      : {}),
    ...(typeof params.heading === 'number' && Number.isFinite(params.heading)
      ? { heading: Math.round(((params.heading % 360) + 360) % 360) }
      : {}),
    ...(params.label ? { label: String(params.label).trim().slice(0, 200) } : {}),
    is_active: true,
    expires_at: new Date(expiresAtMs).toISOString(),
    updated_at: nowIso,
  }) as RawLiveLocationRow;

  const broadcastTask = (async (): Promise<boolean> => {
    if (!cleanChatId) return false;
    const safeChatKey = sanitizeSupabaseChannelKey(cleanChatId);
    if (!safeChatKey) return false;
    try {
      const ch = await getOrJoinBroadcastChannel(`pkchat:liveloc:${safeChatKey}`);
      if (!ch) return false;
      const res = await ch.send({
        type: 'broadcast',
        event: 'live-location-update',
        payload: rowPayload,
      });
      return res === 'ok' || res === undefined;
    } catch {
      return false;
    }
  })();

  const dbTask = (async (): Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }> => {
    try {
      const client = getSupabaseClient();
      let { error } = await client
        .from('live_locations')
        .upsert(rowPayload, { onConflict: 'id' });
      if (
        error &&
        (error.code === 'PGRST301' ||
          error.code === '401' ||
          /jwt expired|invalid jwt|unauthorized|\b401\b/i.test(error.message || ''))
      ) {
        console.warn('[PKCHAT LiveLocation] Upsert hit 401/expired JWT — refreshing session.');
        const refreshed = await refreshSupabaseSessionDetailed();
        if (refreshed.ok) {
          const retried = await client
            .from('live_locations')
            .upsert(rowPayload, { onConflict: 'id' });
          error = retried.error;
        } else {
          dispatchAuthRequiredEvent({
            reason: 'Session expired while sharing live location. Please sign in and retry.',
            actionLabel: 'Share live location',
          });
          return {
            ok: false,
            errorCode: 'AUTH_REQUIRED',
            errorMessage: 'Session expired while sharing live location.',
          };
        }
      }
      if (error) {
        console.error('[PKCHAT LiveLocation] Upsert error:', error.code, error.message);
        return {
          ok: false,
          errorCode: error.code || 'LIVELOC_UPSERT_FAILED',
          errorMessage: error.message || 'Could not save live location to server.',
        };
      }
      console.log('[PKCHAT LiveLocation] Upserted to public.live_locations:', id, {
        lat: rowPayload.latitude,
        lng: rowPayload.longitude,
      });
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error saving live location.';
      console.error('[PKCHAT LiveLocation] Upsert threw:', msg);
      return { ok: false, errorCode: 'NETWORK_ERROR', errorMessage: msg };
    }
  })();

  const [broadcastRes, dbRes] = await Promise.allSettled([broadcastTask, dbTask]);
  const broadcastOk = broadcastRes.status === 'fulfilled' && broadcastRes.value;
  const dbOutcome =
    dbRes.status === 'fulfilled'
      ? dbRes.value
      : { ok: false, errorCode: 'DB_ERROR', errorMessage: 'Database request failed.' };
  const saved = dbOutcome.ok || broadcastOk;
  return {
    saved,
    dbOk: dbOutcome.ok,
    broadcastOk,
    ...(dbOutcome.errorCode ? { errorCode: dbOutcome.errorCode } : {}),
    ...(dbOutcome.errorMessage ? { errorMessage: dbOutcome.errorMessage } : {}),
    id,
    expiresAtMs,
  };
}

export async function stopLiveLocationInSupabase(id: string, chatId?: string): Promise<boolean> {
  const safeId = String(id || '').trim().slice(0, 128);
  if (!safeId) return false;
  const nowIso = new Date().toISOString();

  const broadcastTask = (async (): Promise<boolean> => {
    const safeChatKey = chatId ? sanitizeSupabaseChannelKey(chatId) : '';
    if (!safeChatKey) return false;
    try {
      const ch = await getOrJoinBroadcastChannel(`pkchat:liveloc:${safeChatKey}`);
      if (!ch) return false;
      const res = await ch.send({
        type: 'broadcast',
        event: 'live-location-stopped',
        payload: { id: safeId, chat_id: chatId, stopped_at: nowIso },
      });
      return res === 'ok' || res === undefined;
    } catch {
      return false;
    }
  })();

  const dbTask = (async (): Promise<boolean> => {
    try {
      const client = getSupabaseClient();
      const { error } = await client
        .from('live_locations')
        .update({
          is_active: false,
          expires_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', safeId);
      return !error;
    } catch {
      return false;
    }
  })();

  const [broadcastRes, dbRes] = await Promise.allSettled([broadcastTask, dbTask]);
  return (
    (dbRes.status === 'fulfilled' && dbRes.value) ||
    (broadcastRes.status === 'fulfilled' && broadcastRes.value)
  );
}

export function subscribeLiveLocationsFromSupabase(
  chatId: string,
  handlers: {
    onUpsert: (record: SupabaseLiveLocationRecord) => void;
    onStop: (id: string) => void;
  }
): () => void {
  const cleanChatId = String(chatId || '').trim();
  const safeChatKey = sanitizeSupabaseChannelKey(cleanChatId);
  if (!cleanChatId || !safeChatKey) return () => {};

  const client = getSupabaseClient();
  const topic = `pkchat:liveloc:${safeChatKey}`;
  const safeFilterChatId = cleanChatId.replace(/[^a-zA-Z0-9_:@.-]/g, '');
  let disposed = false;

  void client.auth
    .getSession()
    .then(({ data }) => {
      if (disposed) return;
      if (data?.session?.access_token) {
        try {
          client.realtime.setAuth(data.session.access_token);
        } catch {
          // ignore
        }
      }
    })
    .catch(() => {});

  const { data: locAuthSub } = client.auth.onAuthStateChange((_event, session) => {
    if (disposed) return;
    if (session?.access_token) {
      try {
        client.realtime.setAuth(session.access_token);
      } catch {
        // ignore
      }
    }
  });

  const handleRowPayload = (raw: RawLiveLocationRow) => {
    if (!raw || !raw.id) return;
    if (raw.chat_id && raw.chat_id !== cleanChatId) return;
    if (raw.is_active === false) {
      handlers.onStop(String(raw.id));
      return;
    }
    const mapped = mapRawLiveLocationRow(raw);
    if (mapped) {
      handlers.onUpsert(mapped);
    } else {
      handlers.onStop(String(raw.id));
    }
  };

  const broadcastCh = client
    .channel(topic, {
      config: { broadcast: { self: false } },
    })
    .on('broadcast', { event: 'live-location-update' }, (msg) => {
      handleRowPayload((msg.payload || {}) as RawLiveLocationRow);
    })
    .on('broadcast', { event: 'live-location-stopped' }, (msg) => {
      const payload = (msg.payload || {}) as { id?: string; chat_id?: string };
      if (!payload?.id) return;
      if (payload.chat_id && payload.chat_id !== cleanChatId) return;
      handlers.onStop(String(payload.id));
    });

  broadcastCh.subscribe((status) => {
    if (disposed) return;
    if (status === 'SUBSCRIBED') {
      console.log('[PKCHAT LiveLocation] Broadcast channel SUBSCRIBED for chat:', cleanChatId);
      return;
    }
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      console.warn('[PKCHAT LiveLocation] Broadcast channel status:', status, cleanChatId);
      if (liveSubscribedBroadcastChannels.get(topic) === broadcastCh) {
        liveSubscribedBroadcastChannels.delete(topic);
      }
      activeBroadcastChannels.delete(topic);
      emitRealtimeReconnectHint('liveloc-broadcast');
    }
  });
  liveSubscribedBroadcastChannels.set(topic, broadcastCh);
  activeBroadcastChannels.delete(topic);

  const dbCh = safeFilterChatId
    ? client
        .channel(`${topic}:db_${Math.random().toString(36).slice(2, 7)}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'live_locations',
            filter: `chat_id=eq.${safeFilterChatId}`,
          },
          (change) => {
            if (change.eventType === 'DELETE') {
              const oldId = String(((change.old || {}) as { id?: string }).id || '');
              if (oldId) handlers.onStop(oldId);
              return;
            }
            console.log('[PKCHAT LiveLocation] Realtime update received:', change.eventType, cleanChatId);
            handleRowPayload((change.new || {}) as RawLiveLocationRow);
          }
        )
        .subscribe((status) => {
          if (disposed) return;
          if (status === 'SUBSCRIBED') {
            console.log('[PKCHAT LiveLocation] DB Realtime SUBSCRIBED for chat:', cleanChatId);
            return;
          }
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            console.warn('[PKCHAT LiveLocation] DB Realtime status:', status, cleanChatId);
            emitRealtimeReconnectHint('liveloc-db');
          }
        })
    : null;

  return () => {
    disposed = true;
    try {
      locAuthSub?.subscription?.unsubscribe();
    } catch {
      // ignore cleanup errors
    }
    if (liveSubscribedBroadcastChannels.get(topic) === broadcastCh) {
      liveSubscribedBroadcastChannels.delete(topic);
    }
    activeBroadcastChannels.delete(topic);
    try {
      void client.removeChannel(broadcastCh);
    } catch {
      // ignore cleanup errors
    }
    if (dbCh) {
      try {
        void client.removeChannel(dbCh);
      } catch {
        // ignore cleanup errors
      }
    }
  };
}

export async function fetchActiveLiveLocationsFromSupabase(
  chatId?: string
): Promise<SupabaseLiveLocationRecord[]> {
  try {
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData?.session?.user?.id) return [];

    let query = client
      .from('live_locations')
      .select('*')
      .eq('is_active', true)
      .gt('expires_at', new Date().toISOString())
      .order('updated_at', { ascending: false })
      .limit(50);

    if (chatId && chatId.trim()) {
      query = query.eq('chat_id', chatId.trim());
    }

    const { data, error } = await query;
    if (error || !Array.isArray(data)) return [];
    return data
      .map((row) => mapRawLiveLocationRow(row as RawLiveLocationRow))
      .filter((item): item is SupabaseLiveLocationRecord => item !== null);
  } catch {
    return [];
  }
}

export interface SupabaseScheduledMessageRecord {
  id: string;
  senderId: string;
  receiverId: string;
  chatId: string;
  postType: 'chat_wish' | 'status';
  message: string;
  emojiKey: string;
  mediaUrl: string;
  scheduledForIso: string;
  status: 'pending' | 'sent' | 'cancelled' | 'failed';
  sentAtIso?: string;
}

export async function saveScheduledMessageToSupabase(params: {
  id: string;
  senderId: string;
  receiverId: string;
  chatId: string;
  postType: 'chat_wish' | 'status';
  message: string;
  emojiKey?: string;
  mediaUrl?: string;
  scheduledFor: Date;
}): Promise<boolean> {
  const safeId = String(params.id || '').trim().slice(0, 128);
  const safeSender = String(params.senderId || '').trim().slice(0, 128);
  if (!safeId || !safeSender) return false;

  try {
    const client = getSupabaseClient();
    const { error } = await client.from('scheduled_messages').upsert(
      {
        id: safeId,
        sender_id: safeSender,
        receiver_id: String(params.receiverId || '').trim().slice(0, 128) || null,
        chat_id: String(params.chatId || '').trim().slice(0, 128) || null,
        post_type: params.postType === 'status' ? 'status' : 'chat_wish',
        message: String(params.message || '').trim().slice(0, 2000),
        emoji_key: String(params.emojiKey || '').trim().slice(0, 64) || null,
        media_url: String(params.mediaUrl || '').trim().slice(0, 2048) || null,
        scheduled_for: params.scheduledFor.toISOString(),
        status: 'pending',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    return !error;
  } catch {
    return false;
  }
}

export async function updateScheduledMessageStatusInSupabase(
  id: string,
  status: 'pending' | 'sent' | 'cancelled' | 'failed',
  sentAtIso?: string
): Promise<boolean> {
  const safeId = String(id || '').trim().slice(0, 128);
  if (!safeId) return false;

  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('scheduled_messages')
      .update({
        status,
        ...(sentAtIso ? { sent_at: sentAtIso } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', safeId);
    return !error;
  } catch {
    return false;
  }
}

export async function fetchPendingScheduledMessagesFromSupabase(
  senderId: string
): Promise<SupabaseScheduledMessageRecord[]> {
  const safeSender = String(senderId || '').trim().slice(0, 128);
  if (!safeSender || safeSender === 'pkchat_local_user') return [];
  try {
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData?.session?.user?.id) return [];

    const { data, error } = await client
      .from('scheduled_messages')
      .select('*')
      .eq('sender_id', safeSender)
      .eq('status', 'pending')
      .order('scheduled_for', { ascending: true })
      .limit(100);
    if (error || !Array.isArray(data)) return [];
    return data.map((row) => ({
      id: String(row.id || ''),
      senderId: String(row.sender_id || safeSender),
      receiverId: String(row.receiver_id || ''),
      chatId: String(row.chat_id || ''),
      postType: row.post_type === 'status' ? 'status' : 'chat_wish',
      message: String(row.message || ''),
      emojiKey: String(row.emoji_key || ''),
      mediaUrl: String(row.media_url || ''),
      scheduledForIso: String(row.scheduled_for || new Date().toISOString()),
      status: 'pending' as const,
      sentAtIso: typeof row.sent_at === 'string' ? row.sent_at : undefined,
    }));
  } catch {
    return [];
  }
}

// ============================================================================
// Email OTP Auth (Supabase Auth signInWithOtp / verifyOtp), Last Seen, & Status Likes
// ============================================================================

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeAuthEmail(raw: string): string {
  return String(raw || '').trim().toLowerCase().slice(0, 160);
}

export function isValidAuthEmail(raw: string): boolean {
  return EMAIL_REGEX.test(normalizeAuthEmail(raw));
}

export async function sendEmailOtpWithSupabase(
  rawEmail: string,
  captchaToken?: string
): Promise<{ ok: boolean; email: string; error?: string }> {
  const email = normalizeAuthEmail(rawEmail);
  if (!isValidAuthEmail(email)) {
    return {
      ok: false,
      email,
      error: 'Please enter a valid email address (e.g., name@example.com).',
    };
  }
  const cleanCaptcha = typeof captchaToken === 'string' ? captchaToken.trim() : '';
  try {
    const client = getSupabaseClient();
    const { error } = await client.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
        ...(cleanCaptcha ? { captchaToken: cleanCaptcha } : {}),
      },
    });
    if (error) {
      const msg = error.message || 'Unable to send OTP email right now.';
      // Never block repeated/existing emails with "already exists" or duplicate auth conflicts
      if (/already\s*(registered|exists)|duplicate|user\s*exists/i.test(msg)) {
        const retry = await client.auth.signInWithOtp({
          email,
          options: {
            shouldCreateUser: false,
            ...(cleanCaptcha ? { captchaToken: cleanCaptcha } : {}),
          },
        });
        if (!retry.error) {
          return { ok: true, email };
        }
        const retryMsg = retry.error.message || '';
        if (/rate|seconds|too many/i.test(retryMsg)) {
          return {
            ok: false,
            email,
            error: 'Please wait 60 seconds before requesting another 6-digit OTP code.',
          };
        }
      }
      if (/rate|seconds|too many/i.test(msg)) {
        return {
          ok: false,
          email,
          error: 'Please wait a few seconds before requesting another 6-digit OTP code.',
        };
      }
      return { ok: false, email, error: msg };
    }
    return { ok: true, email };
  } catch (err) {
    return {
      ok: false,
      email,
      error: err instanceof Error ? err.message : 'Network error sending Email OTP.',
    };
  }
}

export async function verifyEmailOtpWithSupabase(
  rawEmail: string,
  rawToken: string
): Promise<{
  ok: boolean;
  user?: {
    id: string;
    email?: string | null;
    phone?: string | null;
    user_metadata?: Record<string, unknown>;
  };
  error?: string;
}> {
  const email = normalizeAuthEmail(rawEmail);
  const token = String(rawToken || '').replace(/\D/g, '').slice(0, 6);
  if (!isValidAuthEmail(email)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (token.length !== 6) {
    return { ok: false, error: 'Enter the complete 6-digit OTP code sent to your email.' };
  }

  try {
    const client = getSupabaseClient();
    const primary = await client.auth.verifyOtp({
      email,
      token,
      type: 'email',
    });
    if (!primary.error && primary.data?.user) {
      return { ok: true, user: primary.data.user };
    }

    // Fallback for projects where first-time OTP tokens validate as 'signup' or 'magiclink'
    for (const fallbackType of ['signup', 'magiclink'] as const) {
      const retry = await client.auth.verifyOtp({
        email,
        token,
        type: fallbackType,
      });
      if (!retry.error && retry.data?.user) {
        return { ok: true, user: retry.data.user };
      }
    }

    const rawMsg = primary.error?.message || 'Invalid or expired 6-digit OTP code.';
    return {
      ok: false,
      error: /expired|invalid|token/i.test(rawMsg)
        ? 'OTP code is invalid or expired. Please check your email or tap Resend OTP.'
        : rawMsg,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to verify Email OTP.',
    };
  }
}

export async function updateUserLastSeenInSupabase(uid: string): Promise<boolean> {
  const safeUid = sanitizeSupabaseChannelKey(uid);
  if (!safeUid) return false;
  const nowIso = new Date().toISOString();
  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('profiles')
      .update({ last_seen: nowIso, updated_at: nowIso })
      .eq('id', safeUid);
    return !error;
  } catch {
    return false;
  }
}

export interface SupabaseStatusLikeRecord {
  id: string;
  statusId: string;
  userId: string;
  userName: string;
  userAvatar?: string;
  emoji: string;
  createdAt: string;
}

export async function saveStatusLikeToSupabase(params: {
  statusId: string;
  userId: string;
  userName: string;
  userAvatar?: string;
  emoji?: string;
}): Promise<{ saved: boolean; id: string }> {
  const safeStatusId = String(params.statusId || '').trim().slice(0, 128);
  const safeUserId = String(params.userId || '').trim().slice(0, 128);
  const likeId = `${sanitizeSupabaseChannelKey(safeStatusId)}_${sanitizeSupabaseChannelKey(safeUserId)}`;
  if (!safeStatusId || !safeUserId) {
    return { saved: false, id: likeId };
  }

  const nowIso = new Date().toISOString();
  const payload = {
    id: likeId,
    status_id: safeStatusId,
    user_id: safeUserId,
    user_name: String(params.userName || 'Friend').trim().slice(0, 100),
    user_avatar: sanitizeSafeAvatarForDb(params.userAvatar) || null,
    emoji: String(params.emoji || '❤️').trim().slice(0, 8) || '❤️',
    created_at: nowIso,
    updated_at: nowIso,
  };

  try {
    const ch = await getOrJoinBroadcastChannel(GLOBAL_STATUS_TOPIC);
    if (ch) {
      await ch.send({ type: 'broadcast', event: 'status-like', payload });
    }
  } catch {
    // Non-fatal
  }

  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('status_likes')
      .upsert(payload, { onConflict: 'status_id,user_id' });
    if (!error) return { saved: true, id: likeId };

    // Fallback if table uses id conflict only
    const retry = await client
      .from('status_likes')
      .upsert(payload, { onConflict: 'id' });
    return { saved: !retry.error, id: likeId };
  } catch {
    return { saved: false, id: likeId };
  }
}

export async function fetchStatusLikesFromSupabase(
  statusIds: string[]
): Promise<SupabaseStatusLikeRecord[]> {
  const cleanIds = Array.from(new Set(statusIds.map((id) => String(id || '').trim()).filter(Boolean))).slice(0, 120);
  if (cleanIds.length === 0) return [];
  try {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('status_likes')
      .select('*')
      .in('status_id', cleanIds)
      .order('created_at', { ascending: true })
      .limit(500);
    if (error || !Array.isArray(data)) return [];
    return data
      .map((row) => ({
        id: String(row.id || ''),
        statusId: String(row.status_id || ''),
        userId: String(row.user_id || ''),
        userName: String(row.user_name || 'Friend').slice(0, 100),
        userAvatar: typeof row.user_avatar === 'string' ? row.user_avatar : undefined,
        emoji: String(row.emoji || '❤️').slice(0, 8),
        createdAt: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
      }))
      .filter((r) => Boolean(r.statusId && r.userId));
  } catch {
    return [];
  }
}

export function subscribeStatusLikesFromSupabase(
  onLike: (like: SupabaseStatusLikeRecord) => void
): () => void {
  const client = getSupabaseClient();
  const mapRow = (row: Record<string, unknown>): SupabaseStatusLikeRecord | null => {
    const statusId = String(row.status_id || '').trim();
    const userId = String(row.user_id || '').trim();
    if (!statusId || !userId) return null;
    return {
      id: String(row.id || `${statusId}_${userId}`),
      statusId,
      userId,
      userName: String(row.user_name || 'Friend').slice(0, 100),
      userAvatar: typeof row.user_avatar === 'string' ? row.user_avatar : undefined,
      emoji: String(row.emoji || '❤️').slice(0, 8),
      createdAt: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
    };
  };

  const dbChannel = client
    .channel(`${GLOBAL_STATUS_TOPIC}:likes_db_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'status_likes' },
      (payload) => {
        if (payload.eventType === 'DELETE') return;
        const mapped = mapRow((payload.new || {}) as Record<string, unknown>);
        if (mapped) onLike(mapped);
      }
    )
    .subscribe();

  const broadcastChannel = client
    .channel(`${GLOBAL_STATUS_TOPIC}:likes_bc`, {
      config: { broadcast: { self: false } },
    })
    .on('broadcast', { event: 'status-like' }, (msg) => {
      const mapped = mapRow((msg.payload || {}) as Record<string, unknown>);
      if (mapped) onLike(mapped);
    })
    .subscribe();

  return () => {
    try {
      void client.removeChannel(dbChannel);
    } catch {
      // ignore
    }
    try {
      void client.removeChannel(broadcastChannel);
    } catch {
      // ignore
    }
  };
}

// ============================================================================
// public.call_participants (1-to-1 & Group Call Roster + Live Realtime Sync)
// ============================================================================
export interface CallParticipantRecord {
  id?: string;
  callId: string;
  userId: string;
  displayName: string;
  role: 'host' | 'participant';
  status: 'invited' | 'ringing' | 'joined' | 'declined' | 'left';
  isMuted: boolean;
  isVideoEnabled: boolean;
  roomName?: string;
  joinedAt?: string;
  leftAt?: string;
  updatedAt?: string;
}

function mapRowToCallParticipant(row: Record<string, unknown>): CallParticipantRecord | null {
  const callId = String(row.call_id || '').trim();
  const userId = String(row.user_id || '').trim();
  if (!callId || !userId) return null;
  const rawRole = String(row.role || 'participant');
  const rawStatus = String(row.status || 'invited');
  const validStatuses = new Set<CallParticipantRecord['status']>([
    'invited',
    'ringing',
    'joined',
    'declined',
    'left',
  ]);
  return {
    ...(typeof row.id === 'string' ? { id: row.id } : {}),
    callId,
    userId,
    displayName: String(row.display_name || 'PK Chat User').slice(0, 100),
    role: rawRole === 'host' ? 'host' : 'participant',
    status: validStatuses.has(rawStatus as CallParticipantRecord['status'])
      ? (rawStatus as CallParticipantRecord['status'])
      : 'invited',
    isMuted: Boolean(row.is_muted),
    isVideoEnabled: Boolean(row.is_video_enabled),
    ...(typeof row.room_name === 'string' && row.room_name ? { roomName: row.room_name } : {}),
    ...(typeof row.joined_at === 'string' && row.joined_at ? { joinedAt: row.joined_at } : {}),
    ...(typeof row.left_at === 'string' && row.left_at ? { leftAt: row.left_at } : {}),
    ...(typeof row.updated_at === 'string' && row.updated_at ? { updatedAt: row.updated_at } : {}),
  };
}

export async function upsertCallParticipantToSupabase(
  participant: Partial<CallParticipantRecord> & { callId: string; userId: string }
): Promise<{ ok: boolean; error?: string }> {
  const cleanCallId = String(participant.callId || '').trim().slice(0, 128);
  const cleanUserId = String(participant.userId || '').trim().slice(0, 128);
  if (!cleanCallId || !cleanUserId) {
    return { ok: false, error: 'Missing callId or userId for call_participants.' };
  }
  const nowIso = new Date().toISOString();
  const payload = omitNullishFields({
    call_id: cleanCallId,
    user_id: cleanUserId,
    display_name: participant.displayName ? participant.displayName.slice(0, 100) : 'PK Chat User',
    role: participant.role === 'host' ? 'host' : 'participant',
    status: participant.status || 'invited',
    is_muted: Boolean(participant.isMuted),
    is_video_enabled: Boolean(participant.isVideoEnabled),
    ...(participant.roomName ? { room_name: participant.roomName.slice(0, 128) } : {}),
    ...(participant.joinedAt ? { joined_at: participant.joinedAt } : {}),
    ...(participant.leftAt ? { left_at: participant.leftAt } : {}),
    updated_at: nowIso,
  });

  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('call_participants')
      .upsert(payload, { onConflict: 'call_id,user_id' });
    if (!error) return { ok: true };
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return {
        ok: false,
        error: 'public.call_participants table not yet created in Supabase. Run supabase/schema.sql.',
      };
    }
    return { ok: false, error: `${error.code ? `[${error.code}] ` : ''}${error.message}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to upsert call participant.',
    };
  }
}

export async function updateCallParticipantStateInSupabase(params: {
  callId: string;
  userId: string;
  status?: CallParticipantRecord['status'];
  isMuted?: boolean;
  isVideoEnabled?: boolean;
  leftAt?: string;
  joinedAt?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const cleanCallId = String(params.callId || '').trim().slice(0, 128);
  const cleanUserId = String(params.userId || '').trim().slice(0, 128);
  if (!cleanCallId || !cleanUserId) return { ok: false, error: 'Missing callId or userId.' };

  const patch = omitNullishFields({
    ...(params.status ? { status: params.status } : {}),
    ...(typeof params.isMuted === 'boolean' ? { is_muted: params.isMuted } : {}),
    ...(typeof params.isVideoEnabled === 'boolean' ? { is_video_enabled: params.isVideoEnabled } : {}),
    ...(params.joinedAt ? { joined_at: params.joinedAt } : {}),
    ...(params.leftAt ? { left_at: params.leftAt } : {}),
    updated_at: new Date().toISOString(),
  });

  try {
    const client = getSupabaseClient();
    const { error } = await client
      .from('call_participants')
      .update(patch)
      .eq('call_id', cleanCallId)
      .eq('user_id', cleanUserId);
    if (!error) return { ok: true };
    return { ok: false, error: `${error.code ? `[${error.code}] ` : ''}${error.message}` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to update call participant.',
    };
  }
}

export async function fetchCallParticipantsFromSupabase(
  callId: string
): Promise<CallParticipantRecord[]> {
  const cleanCallId = String(callId || '').trim().slice(0, 128);
  if (!cleanCallId) return [];
  try {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from('call_participants')
      .select('*')
      .eq('call_id', cleanCallId)
      .order('updated_at', { ascending: true });
    if (error || !Array.isArray(data)) return [];
    return data
      .map((r) => mapRowToCallParticipant((r || {}) as Record<string, unknown>))
      .filter((r): r is CallParticipantRecord => Boolean(r));
  } catch {
    return [];
  }
}

export function subscribeCallParticipantsFromSupabase(
  callId: string,
  onParticipants: (participants: CallParticipantRecord[]) => void
): () => void {
  const cleanCallId = String(callId || '').trim().slice(0, 128);
  if (!cleanCallId) return () => {};

  const client = getSupabaseClient();
  const safeFilterCallId = cleanCallId.replace(/[^a-zA-Z0-9_:@.-]/g, '');
  let disposed = false;
  const roster = new Map<string, CallParticipantRecord>();

  const emit = () => {
    if (!disposed) {
      onParticipants(Array.from(roster.values()));
    }
  };

  const syncAll = async () => {
    const rows = await fetchCallParticipantsFromSupabase(cleanCallId);
    if (disposed) return;
    roster.clear();
    rows.forEach((p) => roster.set(p.userId, p));
    emit();
  };

  void syncAll();

  const ch = client
    .channel(`pkchat:call_participants:${sanitizeSupabaseChannelKey(cleanCallId)}_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'call_participants',
        filter: `call_id=eq.${safeFilterCallId}`,
      },
      (change) => {
        if (disposed) return;
        if (change.eventType === 'DELETE') {
          const oldUserId = String((change.old as Record<string, unknown>)?.user_id || '').trim();
          if (oldUserId) {
            roster.delete(oldUserId);
            emit();
          }
          return;
        }
        const mapped = mapRowToCallParticipant((change.new || {}) as Record<string, unknown>);
        if (!mapped || mapped.callId !== cleanCallId) return;
        roster.set(mapped.userId, mapped);
        emit();
      }
    )
    .subscribe((status) => {
      if (!disposed && status === 'SUBSCRIBED') {
        void syncAll();
      }
    });

  const onOnline = () => {
    if (!disposed) void syncAll();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
  }

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline);
    }
    try {
      void client.removeChannel(ch);
    } catch {
      // ignore cleanup errors
    }
  };
}




