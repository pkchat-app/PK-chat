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
  PROFILE_PHOTOS_BUCKET,
  STATUSES_BUCKET,
  VOICE_MESSAGES_BUCKET,
} from './supabaseClient';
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
  chat_type?: string;
  participant_ids?: string[] | null;
  sender_id?: string;
  sender_name?: string;
  sender_language?: string;
  message_type?: string;
  original_text?: string;
  media_url?: string | null;
  media_name?: string | null;
  media_mime_type?: string | null;
  reply_to_id?: string | null;
  reply_to_text?: string | null;
  reply_to_sender?: string | null;
  occasion_key?: string | null;
  delivered_to?: string[] | null;
  read_by?: string[] | null;
  expires_at?: string | null;
  created_at?: string;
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

function normalizeAudioMimeType(raw?: string): string {
  const base = String(raw || 'audio/webm')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return ALLOWED_VOICE_MIME_TYPES.has(base) ? base : 'audio/webm';
}

function audioExtensionForMime(mime: string): string {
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
  lastSeenIso?: string;
  updatedAtIso?: string;
}

const PROFILE_PHOTO_BUCKETS = [PROFILE_PHOTOS_BUCKET, CHAT_MEDIA_BUCKET] as const;
const MAX_EYE_PHOTO_UPLOAD_BYTES = 2 * 1024 * 1024;
const ALLOWED_EYE_PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DEFAULT_SIGNED_URL_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const EYE_SIGNED_URL_TTL_SECONDS = 60 * 60; // 1 hour

export async function createSignedStorageUrl(
  bucket: string,
  objectPath: string,
  expiresInSeconds = DEFAULT_SIGNED_URL_TTL_SECONDS
): Promise<string | null> {
  const cleanBucket = String(bucket || '').trim();
  const cleanPath = String(objectPath || '').trim().replace(/^\/+/, '');
  if (!cleanBucket || !cleanPath) return null;
  try {
    const client = getSupabaseClient();
    const { data, error } = await client.storage
      .from(cleanBucket)
      .createSignedUrl(cleanPath, Math.max(60, Math.min(60 * 60 * 24 * 7, expiresInSeconds)));
    if (!error && data?.signedUrl && isValidHttpsMediaUrl(data.signedUrl)) {
      return data.signedUrl;
    }
  } catch {
    // Non-fatal
  }
  return null;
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
    const cleanEmail =
      typeof profile.email === 'string' && profile.email.includes('@')
        ? profile.email.trim().toLowerCase().slice(0, 160)
        : '';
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
    const safeMetadata =
      cleanDob
        ? { ...(baseSafeMetadata || {}), private_dob: cleanDob }
        : baseSafeMetadata;
    const row: Record<string, unknown> = {
      id: safeUid,
      display_name: cleanName,
      full_name: cleanName,
      ...(cleanEmail ? { email: cleanEmail } : {}),
      ...(cleanPhone ? { phone: cleanPhone, phone_number: cleanPhone } : {}),
      ...(cleanPhoneCountryCode ? { phone_country_code: cleanPhoneCountryCode } : {}),
      ...(cleanDetectedCountry ? { detected_country: cleanDetectedCountry } : {}),
      ...(safeAvatar !== undefined ? { avatar_url: safeAvatar } : {}),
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
    const { error } = await client.from('profiles').upsert(row, { onConflict: 'id' });
    if (!error) {
      synced = true;
    } else if (cleanDob) {
      // Graceful fallback if remote Supabase instance has not yet added `date_of_birth` column
      const rowWithoutDobCol = { ...row };
      delete rowWithoutDobCol.date_of_birth;
      const { error: retryErr } = await client.from('profiles').upsert(rowWithoutDobCol, { onConflict: 'id' });
      if (!retryErr) {
        synced = true;
      }
    }
    if (!synced && error) {
      const isUniqueConflict =
        error.code === '23505' || /duplicate key|already exists|unique constraint/i.test(error.message || '');

      if (!synced) {
        const fallbackRow: Record<string, unknown> = {
          id: safeUid,
          display_name: cleanName,
          ...(cleanEmail && !isUniqueConflict ? { email: cleanEmail } : {}),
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
  const cleanEmail =
    typeof params.email === 'string' && params.email.includes('@')
      ? params.email.trim().toLowerCase().slice(0, 160)
      : '';
  const cleanPhone = params.phoneNumber ? sanitizeLocalPhoneNumber(params.phoneNumber) : '';
  if (!safeUid && !cleanEmail && !cleanPhone) return null;

  try {
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession();
    const authUid = sessionData?.session?.user?.id || '';
    const authEmail = (sessionData?.session?.user?.email || '').trim().toLowerCase();
    const isSelfUid = Boolean(safeUid && authUid && safeUid === authUid);
    const isSelfEmail = Boolean(cleanEmail && authEmail && cleanEmail === authEmail);

    let row: Record<string, unknown> | null = null;

    if (isSelfUid || isSelfEmail) {
      const targetUid = safeUid || authUid;
      const { data, error } = await client
        .from('profiles')
        .select(
          'id, email, display_name, full_name, phone, phone_number, phone_country_code, detected_country, avatar_url, iris_verified, eye_verified, photo_verified_at, verification_metadata, date_of_birth, about, bio, status_message, country, dial_code, preferred_language, preferred_language_name, last_seen, updated_at'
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
            'id, email, display_name, full_name, phone, phone_number, phone_country_code, detected_country, avatar_url, iris_verified, eye_verified, photo_verified_at, verification_metadata, about, bio, status_message, country, dial_code, preferred_language, preferred_language_name, last_seen, updated_at'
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
              'id, email, display_name, phone_number, avatar_url, country, dial_code, preferred_language, preferred_language_name, last_seen, updated_at'
            )
            .eq('id', targetUid)
            .maybeSingle();
          if (!minErr && minData) {
            row = minData as Record<string, unknown>;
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
      const rawPhoneField =
        (typeof row.phone === 'string' && row.phone.trim() ? row.phone : '') ||
        (typeof row.phone_number === 'string' && row.phone_number.trim() ? row.phone_number : '');
      const resolvedPhone = rawPhoneField
        ? sanitizeLocalPhoneNumber(rawPhoneField)
        : cleanPhone || undefined;
      const resolvedAvatar =
        typeof row.avatar_url === 'string'
          ? sanitizeSafeAvatarForDb(row.avatar_url)
          : undefined;
      const resolvedEmail =
        typeof row.email === 'string' && row.email.includes('@')
          ? row.email.trim().toLowerCase().slice(0, 160)
          : undefined;
      const resolvedPhoneCountryCode =
        typeof row.phone_country_code === 'string' && row.phone_country_code.trim()
          ? row.phone_country_code.trim().slice(0, 12)
          : typeof row.dial_code === 'string'
            ? row.dial_code.slice(0, 12)
            : undefined;
      const resolvedDetectedCountry =
        typeof row.detected_country === 'string' && row.detected_country.trim()
          ? row.detected_country.trim().slice(0, 80)
          : undefined;
      return {
        uid: resolvedUid,
        displayName: resolvedName || resolvedPhone || 'Friend',
        ...(resolvedEmail ? { email: resolvedEmail } : {}),
        ...(resolvedPhone ? { phoneNumber: resolvedPhone } : {}),
        ...(resolvedPhoneCountryCode ? { phoneCountryCode: resolvedPhoneCountryCode } : {}),
        ...(resolvedDetectedCountry ? { detectedCountry: resolvedDetectedCountry } : {}),
        ...(resolvedAvatar ? { avatarUrl: resolvedAvatar } : {}),
        ...(typeof row.iris_verified === 'boolean' ? { irisVerified: row.iris_verified } : {}),
        ...(typeof row.eye_verified === 'boolean' ? { eyeVerified: row.eye_verified } : {}),
        ...(typeof row.photo_verified_at === 'string'
          ? { photoVerifiedAtIso: row.photo_verified_at }
          : {}),
        ...(row.verification_metadata && typeof row.verification_metadata === 'object'
          ? { verificationMetadata: row.verification_metadata as Record<string, unknown> }
          : {}),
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
        ...((isSelfUid || isSelfEmail)
          ? (() => {
              const directDob =
                typeof row.date_of_birth === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date_of_birth.trim())
                  ? row.date_of_birth.trim()
                  : '';
              const metaDob =
                row.verification_metadata &&
                typeof row.verification_metadata === 'object' &&
                typeof (row.verification_metadata as Record<string, unknown>).private_dob === 'string' &&
                /^\d{4}-\d{2}-\d{2}$/.test(String((row.verification_metadata as Record<string, unknown>).private_dob).trim())
                  ? String((row.verification_metadata as Record<string, unknown>).private_dob).trim()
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

const STATUS_MEDIA_BUCKETS = [STATUSES_BUCKET, CHAT_MEDIA_BUCKET, VOICE_MESSAGES_BUCKET] as const;
const MAX_STATUS_IMAGE_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_STATUS_VIDEO_UPLOAD_BYTES = 100 * 1024 * 1024;

export async function uploadStatusMediaToSupabaseStorage(params: {
  uid: string;
  blob: Blob;
  mimeType: string;
  mediaType: 'image' | 'video';
  signal?: AbortSignal;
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
      ? ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(baseMime)
        ? baseMime
        : 'image/jpeg'
      : ['video/mp4', 'video/webm', 'video/quicktime'].includes(baseMime)
        ? baseMime
        : 'video/mp4';

  const ext =
    safeMime === 'image/png'
      ? 'png'
      : safeMime === 'image/webp'
        ? 'webp'
        : safeMime === 'image/gif'
          ? 'gif'
          : safeMime === 'video/webm'
            ? 'webm'
            : safeMime === 'video/quicktime'
              ? 'mov'
              : params.mediaType === 'video'
                ? 'mp4'
                : 'jpg';

  // First folder segment is `<uid>` so `(storage.foldername(name))[1] = auth.uid()::text` matches strictly
  const objectKey = `${safeUid}/status_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const client = getSupabaseClient();
  const bucketTimeoutMs = params.mediaType === 'video' ? 35_000 : 20_000;

  for (const bucket of STATUS_MEDIA_BUCKETS) {
    if (params.signal?.aborted) {
      throw new Error('Upload canceled by user.');
    }
    try {
      let timeoutId: number | undefined;
      const uploadPromise = client.storage.from(bucket).upload(objectKey, params.blob, {
        contentType: safeMime,
        cacheControl: '86400',
        upsert: false,
      });
      const timeoutPromise = new Promise<{ error: Error }>((resolve) => {
        timeoutId = window.setTimeout(() => resolve({ error: new Error('Storage upload timed out') }), bucketTimeoutMs);
      });
      const result = (await Promise.race([uploadPromise, timeoutPromise]).finally(() => {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      })) as {
        error?: { message?: string } | Error | null;
      };
      if (result?.error) continue;
      const signedUrl = await createSignedStorageUrl(bucket, objectKey, 60 * 60 * 24);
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

  return {
    status_id: status.statusId.slice(0, 128),
    user_id: status.userId.slice(0, 128),
    author_name: String(status.authorName || 'Friend').slice(0, 100),
    author_avatar: sanitizeSafeAvatarForDb(status.authorAvatar) || null,
    media_type: status.mediaType,
    text_content: status.textContent ? status.textContent.slice(0, 700) : null,
    background_color: status.backgroundColor ? status.backgroundColor.slice(0, 32) : null,
    font_style: status.fontStyle || null,
    media_url: sanitizeServerMediaRef(status.mediaUrl, {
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
    const { error } = await client
      .from('statuses')
      .upsert(row, { onConflict: 'status_id' });
    if (!error) {
      dbOk = true;
    } else if (/thumbnail_url|PGRST204|42703|schema cache/i.test(`${error.code || ''} ${error.message || ''}`)) {
      const { thumbnail_url: _omitThumb, ...rowWithoutThumb } = row;
      const { error: retryError } = await client
        .from('statuses')
        .upsert(rowWithoutThumb, { onConflict: 'status_id' });
      if (!retryError) dbOk = true;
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
  ]);
  const rawType = String(row.message_type || 'text') as ChatMessage['messageType'];
  const messageType = validMessageTypes.has(rawType) ? rawType : 'text';
  const safeMediaUrl =
    isValidHttpsMediaUrl(row.media_url)
      ? row.media_url!.trim()
      : messageType === 'voice'
        ? sanitizeServerMediaRef(row.media_url, {
            allowSmallAudioDataUrl: true,
            maxDataUrlBytes: 260_000,
          }) || undefined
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
    messageType,
    originalText: String(row.original_text || '').slice(0, 10000),
    e2eeEnabled: false,
    mediaName: row.media_name ? String(row.media_name).slice(0, 255) : undefined,
    mediaMimeType: row.media_mime_type ? String(row.media_mime_type).slice(0, 100) : undefined,
    mediaPreviewData: safeMediaUrl,
    replyToId: row.reply_to_id ? String(row.reply_to_id).slice(0, 128) : undefined,
    replyToText: row.reply_to_text ? String(row.reply_to_text).slice(0, 300) : undefined,
    replyToSender: row.reply_to_sender ? String(row.reply_to_sender).slice(0, 100) : undefined,
    occasionKey: row.occasion_key ? String(row.occasion_key).slice(0, 64) : undefined,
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
}): Promise<{ publicUrl: string; storagePath: string } | null> {
  if (!params.blob || params.blob.size === 0 || params.blob.size > MAX_VOICE_UPLOAD_BYTES) {
    return null;
  }

  const safeUid = sanitizeSupabaseChannelKey(params.uid);
  const safeChat = sanitizeSupabaseChannelKey(params.chatId);
  if (!safeUid || !safeChat) return null;

  const contentType = normalizeAudioMimeType(params.mimeType || params.blob.type);
  const ext = audioExtensionForMime(contentType);
  const fileToken = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  // First folder segment is `<uid>` so `(storage.foldername(name))[1] = auth.uid()::text` passes strictly
  const storagePath = `${safeUid}/${safeChat}/${fileToken}.${ext}`;

  try {
    const client = getSupabaseClient();
    const { error } = await client.storage
      .from(VOICE_MESSAGES_BUCKET)
      .upload(storagePath, params.blob, {
        contentType,
        cacheControl: '3600',
        upsert: false,
      });

    if (error) return null;

    const signedUrl = await createSignedStorageUrl(
      VOICE_MESSAGES_BUCKET,
      storagePath,
      DEFAULT_SIGNED_URL_TTL_SECONDS
    );
    if (!signedUrl) {
      return null;
    }

    return {
      publicUrl: signedUrl,
      storagePath,
    };
  } catch {
    return null;
  }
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
  chatType: 'direct' | 'group';
  participantIds: string[];
  senderId: string;
  senderName: string;
  senderLanguage: string;
  messageType: ChatMessage['messageType'];
  originalText: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaUrl?: string;
  replyToId?: string;
  replyToText?: string;
  replyToSender?: string;
  occasionKey?: string;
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
      const { data: refreshed, error: refreshErr } = await client.auth
        .refreshSession()
        .catch((err) => ({ data: null, error: err }));
      return {
        sessionUid: refreshed?.session?.user?.id || '',
        sessionError: refreshErr || null,
      };
    }
    const { data: sessionData, error: sessionErr } = await client.auth
      .getSession()
      .catch((err) => ({ data: null, error: err }));
    const existingSession = sessionData?.session;
    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = typeof existingSession?.expires_at === 'number' ? existingSession.expires_at : 0;
    if (existingSession && expiresAt > 0 && expiresAt - nowSec < 30) {
      const { data: refreshed, error: refreshErr } = await client.auth
        .refreshSession()
        .catch((err) => ({ data: null, error: err }));
      if (refreshed?.session?.user?.id) {
        return { sessionUid: refreshed.session.user.id, sessionError: null };
      }
      if (refreshErr) {
        return { sessionUid: existingSession.user?.id || '', sessionError: null };
      }
    }
    return {
      sessionUid: existingSession?.user?.id || '',
      sessionError: sessionErr || null,
    };
  };

  let { sessionUid, sessionError } = await resolveSessionUid(false);
  if (!sessionUid && !sessionError) {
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
      errorMessage: 'Sign-in session missing or expired. Please sign in and retry.',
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
  const expiresAtIso =
    typeof msg.expiresAtMs === 'number' && Number.isFinite(msg.expiresAtMs) && msg.expiresAtMs > Date.now()
      ? new Date(msg.expiresAtMs).toISOString()
      : null;

  // Ensure active sessionUid is always present in participant_ids so RLS messages_insert_sender passes cleanly
  const cleanParticipants = (msg.participantIds || []).filter(
    (p) => Boolean(p) && p !== 'pkchat_local_user' && p !== 'pkchat_preview_user'
  );
  const normalizedParticipants = Array.from(new Set([sessionUid, ...cleanParticipants]))
    .sort()
    .slice(0, 100);

  const rowPayload: SupabaseMessageRow = buildLightweightServerPayload(
    {
      message_id: msg.messageId.slice(0, 128),
      chat_id: msg.chatId.slice(0, 128),
      chat_type: msg.chatType === 'group' ? 'group' : 'direct',
      participant_ids: normalizedParticipants,
      sender_id: sessionUid.slice(0, 128),
      sender_name: msg.senderName.slice(0, 100),
      sender_language: msg.senderLanguage.slice(0, 16),
      message_type: msg.messageType || 'text',
      original_text: msg.originalText.slice(0, 10000),
      media_url: safeMediaUrl,
      media_name: msg.mediaName ? msg.mediaName.slice(0, 255) : null,
      media_mime_type: msg.mediaMimeType ? msg.mediaMimeType.slice(0, 100) : null,
      reply_to_id: msg.replyToId ? msg.replyToId.slice(0, 128) : null,
      reply_to_text: msg.replyToText ? msg.replyToText.slice(0, 300) : null,
      ...(msg.replyToSender ? { reply_to_sender: msg.replyToSender.slice(0, 100) } : {}),
      ...(msg.occasionKey ? { occasion_key: msg.occasionKey.slice(0, 64) } : {}),
      delivered_to: [sessionUid],
      read_by: [sessionUid],
      ...(expiresAtIso ? { expires_at: expiresAtIso } : {}),
      created_at: createdAt,
    },
    mediaSanitizeOpts
  );

  const classifyDbError = (errObj: { code?: string | null; message?: string | null }): {
    errorCode: string;
    errorMessage: string;
  } => {
    const rawCode = String(errObj.code || '').trim();
    const rawMsg = String(errObj.message || '').trim();
    if (rawCode === '42501' || /row-level security|permission denied/i.test(rawMsg)) {
      return {
        errorCode: '42501',
        errorMessage: rawMsg || 'Permission denied by row-level security policy.',
      };
    }
    if (rawCode === 'PGRST301' || /jwt expired|invalid jwt|not authenticated/i.test(rawMsg)) {
      return {
        errorCode: 'AUTH_REQUIRED',
        errorMessage: 'Session token expired. Please sign in and retry.',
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
    let { error } = await client.from('messages').insert(payloadToWrite);
    if (
      error &&
      (error.code === 'PGRST301' ||
        error.code === '42501' ||
        /jwt expired|invalid jwt/i.test(error.message || ''))
    ) {
      const refreshed = await resolveSessionUid(true);
      if (refreshed.sessionUid === sessionUid) {
        const retried = await client.from('messages').insert(payloadToWrite);
        error = retried.error;
      }
    }
    if (!error || error.code === '23505') {
      return { ok: true as const };
    }
    if (error.code === '42703' || error.code === 'PGRST204') {
      const fallbackRow = { ...payloadToWrite };
      delete fallbackRow.reply_to_sender;
      delete fallbackRow.occasion_key;
      if (expiresAtIso) delete fallbackRow.expires_at;
      const retry = await client.from('messages').insert(fallbackRow);
      if (!retry.error || retry.error.code === '23505') {
        return { ok: true as const };
      }
      return { ok: false as const, ...classifyDbError(retry.error) };
    }
    return { ok: false as const, ...classifyDbError(error) };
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
      errorMessage: dbOutcome.errorMessage || 'Message could not be saved to server.',
    };
  }

  const chatBroadcastTask = (async (): Promise<boolean> => {
    try {
      const ch = await getOrJoinBroadcastChannel(`pkchat:chat:${safeChatId}`);
      if (!ch) return false;
      const res = await ch.send({
        type: 'broadcast',
        event: 'new-message',
        payload: rowPayload,
      });
      return res === 'ok';
    } catch {
      return false;
    }
  })();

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
          const inboxCh = await getOrJoinBroadcastChannel(`pkchat:inbox:${safeRecipient}`);
          if (!inboxCh) return false;
          const res = await inboxCh.send({
            type: 'broadcast',
            event: 'new-message',
            payload: rowPayload,
          });
          return res === 'ok';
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
  chatType: 'direct' | 'group';
  participantIds: string[];
  senderId: string;
  senderName: string;
  senderLanguage: string;
  messageType: ChatMessage['messageType'];
  originalText: string;
  mediaName?: string;
  mediaMimeType?: string;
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

  const cleanDelivered = Array.from(new Set(params.deliveredTo.filter(Boolean))).slice(0, 100);
  const cleanReadBy = Array.from(new Set(params.readBy.filter(Boolean))).slice(0, 100);
  const receiptPayload = {
    chat_id: params.chatId,
    message_id: cleanMsgId,
    ...(params.senderId ? { sender_id: params.senderId } : {}),
    delivered_to: cleanDelivered,
    read_by: cleanReadBy,
  };

  let broadcastOk = false;
  try {
    const ch = await getOrJoinBroadcastChannel(`pkchat:chat:${safeChatId}`);
    if (ch) {
      await ch.send({
        type: 'broadcast',
        event: 'message-read',
        payload: receiptPayload,
      });
      broadcastOk = true;
    }
  } catch {
    // Non-fatal
  }

  // Also ping sender's personal inbox so ticks flip immediately even on Chat List
  if (params.senderId) {
    try {
      const safeSender = sanitizeSupabaseChannelKey(params.senderId);
      if (safeSender) {
        const inboxCh = await getOrJoinBroadcastChannel(`pkchat:inbox:${safeSender}`);
        if (inboxCh) {
          await inboxCh.send({
            type: 'broadcast',
            event: 'message-read',
            payload: receiptPayload,
          });
          broadcastOk = true;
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

  const cleanDelivered = Array.from(new Set(params.deliveredTo.filter(Boolean))).slice(0, 100);
  const cleanReadBy = Array.from(new Set((params.readBy || []).filter(Boolean))).slice(0, 100);
  const receiptPayload = {
    chat_id: params.chatId,
    message_id: cleanMsgId,
    ...(params.senderId ? { sender_id: params.senderId } : {}),
    delivered_to: cleanDelivered,
    read_by: cleanReadBy,
  };

  let broadcastOk = false;
  try {
    const ch = await getOrJoinBroadcastChannel(`pkchat:chat:${safeChatId}`);
    if (ch) {
      await ch.send({
        type: 'broadcast',
        event: 'message-read',
        payload: receiptPayload,
      });
      broadcastOk = true;
    }
  } catch {
    // Non-fatal
  }

  if (params.senderId) {
    try {
      const safeSender = sanitizeSupabaseChannelKey(params.senderId);
      if (safeSender) {
        const inboxCh = await getOrJoinBroadcastChannel(`pkchat:inbox:${safeSender}`);
        if (inboxCh) {
          await inboxCh.send({
            type: 'broadcast',
            event: 'message-read',
            payload: receiptPayload,
          });
          broadcastOk = true;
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
      const sessionUid = data?.session?.user?.id || '';
      if (sessionUid && sessionUid !== 'pkchat_local_user') {
        activeViewerUid = sessionUid;
      } else if (!viewerUid) {
        activeViewerUid = '';
      }
    })
    .catch(() => {});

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
    const deliveredTo = Array.isArray(raw.delivered_to)
      ? raw.delivered_to.filter((id): id is string => typeof id === 'string').slice(0, 100)
      : [];
    const readBy = Array.isArray(raw.read_by)
      ? raw.read_by.filter((id): id is string => typeof id === 'string').slice(0, 100)
      : [];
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
        const mapped = mapSupabaseRowToChatMessage((payload?.new || {}) as SupabaseMessageRow);
        handleIncomingMessage(mapped);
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
    .on('broadcast', { event: 'new-message' }, (payload) => {
      const mapped = mapSupabaseRowToChatMessage((payload.payload || {}) as SupabaseMessageRow);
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
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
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
      const mapped = mapSupabaseRowToChatMessage((payload.payload || {}) as SupabaseMessageRow);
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
    const deliveredTo = Array.isArray(raw.delivered_to)
      ? raw.delivered_to.filter((id): id is string => typeof id === 'string').slice(0, 100)
      : [];
    const readBy = Array.isArray(raw.read_by)
      ? raw.read_by.filter((id): id is string => typeof id === 'string').slice(0, 100)
      : [];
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
        const mapped = mapSupabaseRowToChatMessage((payload?.new || {}) as SupabaseMessageRow);
        if (belongsToUser(mapped)) onMessage(mapped);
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
    );

  const handleInboxStatus = (status: string, tag: string) => {
    if (disposed) return;
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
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
      const mapped = mapSupabaseRowToChatMessage((payload?.payload || {}) as SupabaseMessageRow);
      if (belongsToUser(mapped)) onMessage(mapped);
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

export async function broadcastSupabaseCallSignal(
  channelTopic: string,
  event: SupabaseCallSignalEvent,
  payload: SupabaseCallSignalPayload
): Promise<boolean> {
  const safeTopic = String(channelTopic || '').trim();
  if (!safeTopic || !payload.callId || !payload.senderId) return false;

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

  try {
    const ch = await getOrJoinBroadcastChannel(safeTopic);
    if (!ch) return false;
    await ch.send({
      type: 'broadcast',
      event,
      payload: cleanPayload,
    });
    return true;
  } catch {
    return false;
  }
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
  const cleanCallId = String(call.callId || '').trim().slice(0, 128);
  const cleanCallerId = String(call.callerId || '').trim().slice(0, 128);
  if (!cleanCallId || !cleanCallerId) return false;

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
    if (!error) return true;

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
    return !minErr;
  } catch {
    return false;
  }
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

  const userChannel = attachBroadcastListeners(
    client.channel(topic, {
      config: { broadcast: { self: false } },
    })
  );
  userChannel.subscribe((status) => handleCallSignalStatus(status, 'call-user'));
  liveSubscribedBroadcastChannels.set(topic, userChannel);
  activeBroadcastChannels.delete(topic);
  channelsToRemove.push(userChannel);

  if (phoneKey) {
    const phoneTopic = buildUserCallSignalTopic(phoneKey);
    topicsToDelete.push(phoneTopic);
    const phoneChannel = attachBroadcastListeners(
      client.channel(phoneTopic, {
        config: { broadcast: { self: false } },
      })
    );
    phoneChannel.subscribe((status) => handleCallSignalStatus(status, 'call-phone'));
    liveSubscribedBroadcastChannels.set(phoneTopic, phoneChannel);
    activeBroadcastChannels.delete(phoneTopic);
    channelsToRemove.push(phoneChannel);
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
    onEnded?: () => void;
    onLanguageSync?: (sync: SupabaseCallLanguageSyncPayload) => void;
    onSpeechTurn?: (turn: SupabaseCallSpeechTurnPayload) => void;
    onCallLanguagesUpdated?: (sourceLanguage: string, targetLanguage: string) => void;
  }
): () => void {
  const safeCallId = sanitizeSupabaseChannelKey(callId);
  if (!safeCallId || !myUid) return () => {};

  const client = getSupabaseClient();
  const topic = buildActiveCallSignalTopic(safeCallId);
  const safeFilterCallId = String(callId || '').trim().replace(/[^a-zA-Z0-9_:@.-]/g, '');
  let seq = 0;

  const channel = client
    .channel(topic, {
      config: { broadcast: { self: false } },
    })
    .on('broadcast', { event: 'ice-candidate' }, (msg) => {
      const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
      if (!payload.candidate || payload.callId !== callId || payload.senderId === myUid) return;
      seq += 1;
      handlers.onIceCandidate?.(`sb_${safeCallId}_${seq}_${payload.candidate.slice(0, 24)}`, payload.candidate);
    })
    .on('broadcast', { event: 'webrtc-offer' }, (msg) => {
      const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
      if (!payload.offerSdp || payload.callId !== callId || payload.senderId === myUid) return;
      handlers.onOffer?.(payload.offerSdp, payload.callType);
    })
    .on('broadcast', { event: 'webrtc-answer' }, (msg) => {
      const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
      if (!payload.answerSdp || payload.callId !== callId || payload.senderId === myUid) return;
      handlers.onAnswer?.(payload.answerSdp);
    })
    .on('broadcast', { event: 'call-accepted' }, (msg) => {
      const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
      if (payload.callId !== callId || payload.senderId === myUid) return;
      if (payload.targetLanguage || payload.sourceLanguage) {
        handlers.onCallLanguagesUpdated?.(
          payload.sourceLanguage || 'en',
          payload.targetLanguage || 'en'
        );
      }
      handlers.onAccepted?.();
    })
    .on('broadcast', { event: 'call-declined' }, (msg) => {
      const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
      if (payload.callId !== callId || payload.senderId === myUid) return;
      handlers.onDeclined?.();
    })
    .on('broadcast', { event: 'call-ended' }, (msg) => {
      const payload = (msg.payload || {}) as SupabaseCallSignalPayload;
      if (payload.callId !== callId || payload.senderId === myUid) return;
      handlers.onEnded?.();
    })
    .on('broadcast', { event: 'call-language-sync' }, (msg) => {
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

  let disposed = false;
  let peerReconnectTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  const resyncLatestCallRow = async () => {
    if (disposed || !safeFilterCallId) return;
    try {
      const { data } = await client
        .from('calls')
        .select('*')
        .eq('call_id', safeFilterCallId)
        .maybeSingle();
      if (disposed || !data) return;
      const rec = mapSupabaseRowToCallRecord(data as SupabaseCallRow);
      if (!rec || rec.callId !== callId) return;
      if (rec.status === 'declined') {
        handlers.onDeclined?.();
        return;
      }
      if (rec.status === 'ended' || rec.status === 'missed') {
        handlers.onEnded?.();
        return;
      }
      if (rec.answerSdp) handlers.onAnswer?.(rec.answerSdp);
      if (rec.offerSdp) handlers.onOffer?.(rec.offerSdp, rec.callType);
      if (rec.status === 'active') handlers.onAccepted?.();
    } catch {
      // ignore transient resync error
    }
  };

  const schedulePeerReconnect = () => {
    if (disposed || peerReconnectTimer) return;
    const delayMs = 1400 + Math.floor(Math.random() * 1200);
    peerReconnectTimer = globalThis.setTimeout(() => {
      peerReconnectTimer = null;
      if (disposed) return;
      try {
        channel.subscribe();
        liveSubscribedBroadcastChannels.set(topic, channel);
      } catch {
        // ignore resubscribe error
      }
      void resyncLatestCallRow();
    }, delayMs);
  };

  channel.subscribe((status) => {
    if (disposed) return;
    if (status === 'SUBSCRIBED') {
      liveSubscribedBroadcastChannels.set(topic, channel);
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      if (liveSubscribedBroadcastChannels.get(topic) === channel) {
        liveSubscribedBroadcastChannels.delete(topic);
      }
      activeBroadcastChannels.delete(topic);
      emitRealtimeReconnectHint('call-peer');
      schedulePeerReconnect();
    }
  });
  liveSubscribedBroadcastChannels.set(topic, channel);
  activeBroadcastChannels.delete(topic);

  const onOnlinePeerRecover = () => {
    if (!disposed) schedulePeerReconnect();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnlinePeerRecover);
  }

  const dbChannel = safeFilterCallId
    ? client
        .channel(`${topic}:db_${Math.random().toString(36).slice(2, 7)}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'calls',
            filter: `call_id=eq.${safeFilterCallId}`,
          },
          (change) => {
            const rec = mapSupabaseRowToCallRecord((change.new || {}) as SupabaseCallRow);
            if (!rec || rec.callId !== callId) return;
            if (rec.sourceLanguage || rec.targetLanguage) {
              handlers.onCallLanguagesUpdated?.(
                rec.sourceLanguage || 'en',
                rec.targetLanguage || 'en'
              );
            }
            if (rec.status === 'declined') {
              handlers.onDeclined?.();
              return;
            }
            if (rec.status === 'ended' || rec.status === 'missed') {
              handlers.onEnded?.();
              return;
            }
            if (rec.answerSdp) {
              handlers.onAnswer?.(rec.answerSdp);
            }
            if (rec.offerSdp) {
              handlers.onOffer?.(rec.offerSdp, rec.callType);
            }
            if (rec.status === 'active') {
              handlers.onAccepted?.();
            }
          }
        )
        .subscribe((status) => {
          if (disposed) return;
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            emitRealtimeReconnectHint('call-peer-db');
            schedulePeerReconnect();
          }
        })
    : null;

  return () => {
    disposed = true;
    if (peerReconnectTimer) {
      globalThis.clearTimeout(peerReconnectTimer);
      peerReconnectTimer = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnlinePeerRecover);
    }
    if (liveSubscribedBroadcastChannels.get(topic) === channel) {
      liveSubscribedBroadcastChannels.delete(topic);
    }
    activeBroadcastChannels.delete(topic);
    try {
      void client.removeChannel(channel);
    } catch {
      // ignore cleanup errors
    }
    if (dbChannel) {
      try {
        void client.removeChannel(dbChannel);
      } catch {
        // ignore cleanup errors
      }
    }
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
}): Promise<{ saved: boolean; id: string; expiresAtMs: number }> {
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
    return { saved: false, id, expiresAtMs };
  }

  const sharedWith = Array.from(
    new Set(
      (params.sharedWith || [])
        .map((recipient) => String(recipient || '').trim().slice(0, 128))
        .filter((recipient) => recipient.length > 0 && recipient !== safeUserId)
    )
  ).slice(0, 100);

  const nowIso = new Date().toISOString();
  const cleanChatId = params.chatId ? String(params.chatId).trim().slice(0, 128) : null;
  const rowPayload: RawLiveLocationRow = {
    id,
    user_id: safeUserId,
    user_name: String(params.userName || 'Friend').trim().slice(0, 100),
    chat_id: cleanChatId,
    shared_with: sharedWith,
    latitude: Number(params.latitude.toFixed(6)),
    longitude: Number(params.longitude.toFixed(6)),
    accuracy_meters:
      typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters)
        ? Math.max(0, Math.round(params.accuracyMeters))
        : null,
    heading:
      typeof params.heading === 'number' && Number.isFinite(params.heading)
        ? Math.round(((params.heading % 360) + 360) % 360)
        : null,
    label: params.label ? String(params.label).trim().slice(0, 200) : null,
    is_active: true,
    expires_at: new Date(expiresAtMs).toISOString(),
    updated_at: nowIso,
  };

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

  const dbTask = (async (): Promise<boolean> => {
    try {
      const client = getSupabaseClient();
      const { error } = await client
        .from('live_locations')
        .upsert(rowPayload, { onConflict: 'id' });
      return !error;
    } catch {
      return false;
    }
  })();

  const [broadcastRes, dbRes] = await Promise.allSettled([broadcastTask, dbTask]);
  const saved =
    (dbRes.status === 'fulfilled' && dbRes.value) ||
    (broadcastRes.status === 'fulfilled' && broadcastRes.value);
  return { saved, id, expiresAtMs };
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
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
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
            handleRowPayload((change.new || {}) as RawLiveLocationRow);
          }
        )
        .subscribe((status) => {
          if (disposed) return;
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            emitRealtimeReconnectHint('liveloc-db');
          }
        })
    : null;

  return () => {
    disposed = true;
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
  rawEmail: string
): Promise<{ ok: boolean; email: string; error?: string }> {
  const email = normalizeAuthEmail(rawEmail);
  if (!isValidAuthEmail(email)) {
    return {
      ok: false,
      email,
      error: 'Please enter a valid email address (e.g., name@example.com).',
    };
  }
  try {
    const client = getSupabaseClient();
    const { error } = await client.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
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
            error: 'Please wait a few seconds before requesting another 6-digit OTP code.',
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



