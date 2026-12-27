/**
 * Client-side End-to-End Encryption (E2EE) Identity Key Store & Safety Number utilities.
 * Uses Web Crypto API: ECDH P-256 key pairs + AES-GCM 256-bit symmetric encryption.
 * Private keys stay strictly local on device (IndexedDB + localStorage fallback).
 * Only public keys (`key_id`, `public_key`, `fingerprint`) are published to Supabase `public.user_keys`.
 */

import {
  decryptE2eePayload,
  encryptE2eePayload,
  getOrCreateE2eeKeyPair,
  setCryptoOwnerUid,
} from './crypto';
import { getSupabaseClient } from './supabaseClient';

const IDB_NAME = 'pkchat_e2ee_keys_db';
const IDB_VERSION = 1;
const IDB_STORE = 'identity_keys';
const VERIFIED_PEERS_STORAGE_KEY = 'pkchat_e2ee_verified_peers_v1';

export interface LocalIdentityKeyRecord {
  ownerUid: string;
  keyId: string;
  publicKeyBase64: string;
  fingerprint: string;
  algorithm: 'ECDH-P256';
  updatedAtIso: string;
}

export interface PeerPublicKeyRecord {
  userId: string;
  keyId: string;
  publicKeyBase64: string;
  fingerprint: string;
  algorithm: string;
  updatedAtIso?: string;
}

export interface E2eeEnvelopeContent {
  _e2ee: 1;
  text: string;
  messageType?: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSize?: number;
  mediaDuration?: number;
  thumbnailUrl?: string;
  replyToText?: string;
}

export interface EncryptedMessageBundle {
  encryptedPayload: string;
  iv: string;
  senderKeyId: string;
  recipientKeyId?: string;
  version: 'v2' | 'v3';
}

const peerPublicKeyCache = new Map<string, { record: PeerPublicKeyRecord; fetchedAtMs: number }>();
const peerMissingKeyCache = new Map<string, number>();
const PEER_KEY_CACHE_TTL_MS = 5 * 60_000;
const PEER_MISSING_KEY_TTL_MS = 2 * 60_000;
const USER_KEYS_UNAVAILABLE_SESSION_KEY = 'pkchat_user_keys_unavailable_session_v1';
const USER_KEYS_UNAVAILABLE_LEGACY_KEY = 'pkchat_user_keys_unavailable_until_v1';

let userKeysUnavailableForSession = false;
let userKeysUnavailableNoticeLogged = false;
let inFlightPublishByUid = new Map<string, Promise<boolean>>();

function readPersistedUserKeysUnavailableForSession(): boolean {
  if (userKeysUnavailableForSession) return true;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const flag = window.sessionStorage.getItem(USER_KEYS_UNAVAILABLE_SESSION_KEY);
      if (flag === '1') {
        userKeysUnavailableForSession = true;
        return true;
      }
      const legacyRaw = Number(window.sessionStorage.getItem(USER_KEYS_UNAVAILABLE_LEGACY_KEY) || '0');
      if (Number.isFinite(legacyRaw) && legacyRaw > 0) {
        userKeysUnavailableForSession = true;
        window.sessionStorage.setItem(USER_KEYS_UNAVAILABLE_SESSION_KEY, '1');
        return true;
      }
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function markUserKeysTableUnavailable(reason: string): void {
  userKeysUnavailableForSession = true;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(USER_KEYS_UNAVAILABLE_SESSION_KEY, '1');
    }
  } catch {
    // ignore storage errors
  }
  if (!userKeysUnavailableNoticeLogged) {
    userKeysUnavailableNoticeLogged = true;
    console.info(
      '[PKCHAT E2EE] Supabase user_keys returned 404/unavailable; disabled remote user_keys calls for this session and using local device keys fallback:',
      { reason }
    );
  }
}

export function isUserKeysRemoteAvailable(): boolean {
  return !readPersistedUserKeysUnavailableForSession();
}

export function resetUserKeysAvailability(): void {
  userKeysUnavailableForSession = false;
  userKeysUnavailableNoticeLogged = false;
  peerMissingKeyCache.clear();
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(USER_KEYS_UNAVAILABLE_SESSION_KEY);
      window.sessionStorage.removeItem(USER_KEYS_UNAVAILABLE_LEGACY_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function isMissingUserKeysTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number | string; code?: string; message?: string; details?: string; hint?: string };
  const status = Number(e.status || 0);
  const code = String(e.code || '').toUpperCase();
  const msg = `${e.message || ''} ${e.details || ''} ${e.hint || ''}`;
  if (status === 404) return true;
  if (code === 'PGRST205' || code === '42P01' || code === 'PGRST106') return true;
  if (/could not find the table|relation .* does not exist|schema cache|not found/i.test(msg)) {
    return true;
  }
  return false;
}

function openKeyDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'ownerUid' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveIdentityRecordToIdb(record: LocalIdentityKeyRecord): Promise<void> {
  const db = await openKeyDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    }
  });
}

async function loadIdentityRecordFromIdb(ownerUid: string): Promise<LocalIdentityKeyRecord | null> {
  const db = await openKeyDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(ownerUid);
      req.onsuccess = () => {
        db.close();
        const res = req.result as LocalIdentityKeyRecord | undefined;
        resolve(res && res.publicKeyBase64 ? res : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(null);
    }
  });
}

export async function deriveKeyIdFromPublicKey(publicKeyBase64: string): Promise<string> {
  const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
  if (!subtle) {
    return publicKeyBase64.slice(0, 16).replace(/[^a-zA-Z0-9]/g, '');
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(publicKeyBase64));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `k_${hex.slice(0, 16)}`;
}

/**
 * Ensures the user has a local ECDH P-256 identity key pair (persisted in IndexedDB + localStorage)
 * and silently returns ONLY its public metadata (private key never leaves this device).
 */
export async function ensureLocalIdentityKey(ownerUid: string): Promise<LocalIdentityKeyRecord | null> {
  const cleanUid = String(ownerUid || '').trim();
  if (!cleanUid || cleanUid === 'pkchat_local_user') return null;
  try {
    setCryptoOwnerUid(cleanUid);
    const pair = await getOrCreateE2eeKeyPair();
    const keyId = await deriveKeyIdFromPublicKey(pair.publicKeyBase64);
    const record: LocalIdentityKeyRecord = {
      ownerUid: cleanUid,
      keyId,
      publicKeyBase64: pair.publicKeyBase64,
      fingerprint: pair.fingerprint,
      algorithm: 'ECDH-P256',
      updatedAtIso: new Date().toISOString(),
    };
    const existing = await loadIdentityRecordFromIdb(cleanUid);
    if (!existing || existing.keyId !== keyId) {
      await saveIdentityRecordToIdb(record);
    }
    return record;
  } catch {
    return null;
  }
}

/**
 * Silently publishes ONLY the public key (`key_id`, `public_key`, `fingerprint`, `algorithm`)
 * to Supabase `public.user_keys`. Private keys and plaintext never leave the browser.
 */
export async function publishIdentityPublicKeyToSupabase(ownerUid: string): Promise<boolean> {
  const cleanUid = String(ownerUid || '').trim();
  if (!cleanUid || cleanUid === 'pkchat_local_user') return false;
  // Always ensure a local ECDH P-256 identity key exists on device even when remote user_keys returns 404.
  const identity = await ensureLocalIdentityKey(cleanUid);
  if (!identity) return false;
  if (!isUserKeysRemoteAvailable()) return false;

  const existingInFlight = inFlightPublishByUid.get(identity.ownerUid);
  if (existingInFlight) return existingInFlight;

  const publishTask = (async (): Promise<boolean> => {
    try {
      const client = getSupabaseClient();
      const { data: sessionData } = await client.auth.getSession().catch(() => ({ data: null }));
      if (!sessionData?.session?.user?.id || sessionData.session.user.id !== identity.ownerUid) {
        return false;
      }
      const { error } = await client.from('user_keys').upsert(
        {
          user_id: identity.ownerUid,
          key_id: identity.keyId,
          public_key: identity.publicKeyBase64,
          fingerprint: identity.fingerprint,
          algorithm: identity.algorithm,
          updated_at: identity.updatedAtIso,
        },
        { onConflict: 'user_id' }
      );
      if (error) {
        if (isMissingUserKeysTableError(error)) {
          markUserKeysTableUnavailable(String(error.code || '404'));
        }
        return false;
      }
      peerMissingKeyCache.delete(identity.ownerUid);
      peerPublicKeyCache.set(identity.ownerUid, {
        record: {
          userId: identity.ownerUid,
          keyId: identity.keyId,
          publicKeyBase64: identity.publicKeyBase64,
          fingerprint: identity.fingerprint,
          algorithm: identity.algorithm,
          updatedAtIso: identity.updatedAtIso,
        },
        fetchedAtMs: Date.now(),
      });
      return true;
    } catch (err) {
      if (isMissingUserKeysTableError(err)) {
        markUserKeysTableUnavailable('network_404');
      }
      return false;
    } finally {
      inFlightPublishByUid.delete(identity.ownerUid);
    }
  })();

  inFlightPublishByUid.set(identity.ownerUid, publishTask);
  return publishTask;
}

/**
 * Fetches a recipient's public key from Supabase `public.user_keys` with short caching.
 * Gracefully returns null without throwing or spamming 404 requests if `user_keys` is absent.
 */
export async function fetchPeerPublicKeyFromSupabase(
  peerUid: string,
  forceRefresh = false
): Promise<PeerPublicKeyRecord | null> {
  const cleanPeer = String(peerUid || '').trim();
  if (!cleanPeer || cleanPeer === 'pkchat_local_user') return null;

  const cached = peerPublicKeyCache.get(cleanPeer);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAtMs < PEER_KEY_CACHE_TTL_MS) {
    return cached.record;
  }

  if (!isUserKeysRemoteAvailable()) {
    return cached?.record || null;
  }

  const missingAt = peerMissingKeyCache.get(cleanPeer);
  if (!forceRefresh && missingAt && Date.now() - missingAt < PEER_MISSING_KEY_TTL_MS) {
    return cached?.record || null;
  }

  try {
    const client = getSupabaseClient();
    const { data, error, status } = await client
      .from('user_keys')
      .select('user_id, key_id, public_key, fingerprint, algorithm, updated_at')
      .eq('user_id', cleanPeer)
      .maybeSingle();
    if (error || status === 404) {
      if (status === 404 || isMissingUserKeysTableError(error)) {
        markUserKeysTableUnavailable(String(error?.code || status || '404'));
      } else {
        peerMissingKeyCache.set(cleanPeer, Date.now());
      }
      return cached?.record || null;
    }
    if (!data || typeof data.public_key !== 'string' || !data.public_key.trim()) {
      peerMissingKeyCache.set(cleanPeer, Date.now());
      return cached?.record || null;
    }
    const record: PeerPublicKeyRecord = {
      userId: String(data.user_id || cleanPeer),
      keyId: String(data.key_id || (await deriveKeyIdFromPublicKey(data.public_key))),
      publicKeyBase64: data.public_key.trim(),
      fingerprint: String(data.fingerprint || '').toUpperCase(),
      algorithm: String(data.algorithm || 'ECDH-P256'),
      updatedAtIso: typeof data.updated_at === 'string' ? data.updated_at : undefined,
    };
    peerMissingKeyCache.delete(cleanPeer);
    peerPublicKeyCache.set(cleanPeer, { record, fetchedAtMs: Date.now() });
    return record;
  } catch (err) {
    if (isMissingUserKeysTableError(err)) {
      markUserKeysTableUnavailable('network_404');
    } else {
      peerMissingKeyCache.set(cleanPeer, Date.now());
    }
    return cached?.record || null;
  }
}

/**
 * Encrypts outgoing message text, voice notes, and media metadata client-side with AES-256-GCM.
 * Returns ONLY ciphertext, IV, and sender/recipient key IDs for Supabase storage.
 */
export async function encryptE2eeMessageEnvelope(params: {
  text: string;
  messageType?: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSize?: number;
  mediaDuration?: number;
  thumbnailUrl?: string;
  replyToText?: string;
  chatId: string;
  ownerUid: string;
  peerPublicKeyBase64?: string;
  peerKeyId?: string;
}): Promise<EncryptedMessageBundle> {
  const identity = await ensureLocalIdentityKey(params.ownerUid);
  const hasMetadata = Boolean(
    params.mediaName ||
      params.mediaMimeType ||
      typeof params.mediaSize === 'number' ||
      typeof params.mediaDuration === 'number' ||
      params.thumbnailUrl ||
      params.replyToText
  );
  const payloadToEncrypt = hasMetadata
    ? JSON.stringify({
        _e2ee: 1,
        text: params.text,
        ...(params.messageType ? { messageType: params.messageType } : {}),
        ...(params.mediaName ? { mediaName: params.mediaName } : {}),
        ...(params.mediaMimeType ? { mediaMimeType: params.mediaMimeType } : {}),
        ...(typeof params.mediaSize === 'number' ? { mediaSize: params.mediaSize } : {}),
        ...(typeof params.mediaDuration === 'number'
          ? { mediaDuration: params.mediaDuration }
          : {}),
        ...(params.thumbnailUrl ? { thumbnailUrl: params.thumbnailUrl } : {}),
        ...(params.replyToText ? { replyToText: params.replyToText } : {}),
      } satisfies E2eeEnvelopeContent)
    : params.text;

  const env = await encryptE2eePayload(
    payloadToEncrypt,
    params.chatId,
    params.peerPublicKeyBase64
  );

  return {
    encryptedPayload: env.encryptedPayload,
    iv: env.iv,
    senderKeyId: identity?.keyId || 'k_local',
    ...(params.peerKeyId ? { recipientKeyId: params.peerKeyId } : {}),
    version: env.version,
  };
}

/**
 * Decrypts incoming ciphertext strictly on the recipient device and parses structured
 * voice/media metadata envelopes when present.
 */
export async function decryptE2eeMessageEnvelope(params: {
  encryptedPayload: string;
  iv?: string | null;
  chatId: string;
  peerPublicKeyBase64?: string;
}): Promise<{
  text: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSize?: number;
  mediaDuration?: number;
  thumbnailUrl?: string;
  replyToText?: string;
}> {
  const plain = await decryptE2eePayload(params);
  if (plain && plain.startsWith('{"_e2ee":1,')) {
    try {
      const parsed = JSON.parse(plain) as Partial<E2eeEnvelopeContent>;
      if (parsed && parsed._e2ee === 1 && typeof parsed.text === 'string') {
        return {
          text: parsed.text,
          ...(typeof parsed.mediaName === 'string' ? { mediaName: parsed.mediaName } : {}),
          ...(typeof parsed.mediaMimeType === 'string'
            ? { mediaMimeType: parsed.mediaMimeType }
            : {}),
          ...(typeof parsed.mediaSize === 'number' ? { mediaSize: parsed.mediaSize } : {}),
          ...(typeof parsed.mediaDuration === 'number'
            ? { mediaDuration: parsed.mediaDuration }
            : {}),
          ...(typeof parsed.thumbnailUrl === 'string'
            ? { thumbnailUrl: parsed.thumbnailUrl }
            : {}),
          ...(typeof parsed.replyToText === 'string'
            ? { replyToText: parsed.replyToText }
            : {}),
        };
      }
    } catch {
      // Fallback to raw decrypted text
    }
  }
  return { text: plain };
}

/**
 * Computes a symmetric 60-digit Safety Number (12 groups of 5 digits, Signal-style)
 * and SHA-256 hex fingerprint from both peers' public keys.
 * Because inputs are sorted canonically, both devices always derive the exact same code.
 */
export async function computeSafetyNumber(params: {
  ownUid: string;
  ownPublicKeyBase64: string;
  peerUid: string;
  peerPublicKeyBase64: string;
}): Promise<{
  safetyNumber: string;
  groups: string[];
  fingerprintHex: string;
}> {
  const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
  if (!subtle) {
    throw new Error('Web Crypto API unavailable for Safety Number verification.');
  }
  const pair = [
    `${params.ownUid}:${params.ownPublicKeyBase64}`,
    `${params.peerUid}:${params.peerPublicKeyBase64}`,
  ].sort();
  const material = `pkchat_safety_v1|${pair[0]}|${pair[1]}`;
  const digest = new Uint8Array(
    await subtle.digest('SHA-512', new TextEncoder().encode(material))
  );

  // Convert 60 bytes into 12 deterministic 5-digit blocks (00000–99999)
  const groups: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    const b0 = digest[i * 5];
    const b1 = digest[i * 5 + 1];
    const b2 = digest[i * 5 + 2];
    const b3 = digest[i * 5 + 3];
    const b4 = digest[i * 5 + 4];
    const num = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    const mixed = (num + b4 * 131) % 100000;
    groups.push(String(mixed).padStart(5, '0'));
  }

  const fpDigest = new Uint8Array(
    await subtle.digest('SHA-256', new TextEncoder().encode(material))
  );
  const fpHex = Array.from(fpDigest, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
    .slice(0, 32)
    .match(/.{1,4}/g)
    ?.join(' ') || '';

  return {
    safetyNumber: groups.join(' '),
    groups,
    fingerprintHex: fpHex,
  };
}

function readVerifiedPeerMap(): Record<string, { safetyNumber: string; verifiedAtIso: string }> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(VERIFIED_PEERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function isPeerSafetyNumberVerified(
  ownUid: string,
  peerUid: string,
  safetyNumber: string
): boolean {
  const map = readVerifiedPeerMap();
  const entry = map[`${ownUid}:${peerUid}`];
  return Boolean(entry && entry.safetyNumber === safetyNumber);
}

export function setPeerSafetyNumberVerified(
  ownUid: string,
  peerUid: string,
  safetyNumber: string,
  verified: boolean
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const map = readVerifiedPeerMap();
    const key = `${ownUid}:${peerUid}`;
    if (verified) {
      map[key] = { safetyNumber, verifiedAtIso: new Date().toISOString() };
    } else {
      delete map[key];
    }
    window.localStorage.setItem(VERIFIED_PEERS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}
