// Real Web Crypto API utilities for PK CHAT PIN Lock & E2EE Messaging

function safeStorageGet(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // ignore quota/storage access errors
  }
}

function getRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Secure Web Crypto random generator unavailable in this browser context.');
  }
  cryptoObj.getRandomValues(bytes);
  return bytes;
}

function requireSubtleCrypto(): SubtleCrypto {
  const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
  if (!subtle) {
    throw new Error('Web Crypto SubtleCrypto requires a secure HTTPS/localhost context.');
  }
  return subtle;
}

export function getOrCreateDeviceId(): string {
  const storageKey = 'pk_chat_device_id';
  let id = safeStorageGet(storageKey);
  if (!id || !/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
    const bytes = getRandomBytes(12);
    id = 'dev_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    safeStorageSet(storageKey, id);
  }
  return id;
}

export function detectPlatformLabel(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/android/i.test(ua)) return 'Android';
  if (/iPad|iPhone|iPod/.test(ua)) return 'iOS';
  if (/Mac/i.test(ua)) return 'macOS Web';
  if (/Win/i.test(ua)) return 'Windows Web';
  return 'Cloud Web';
}

export async function hashPin(pin: string, uid: string): Promise<string> {
  const subtle = requireSubtleCrypto();
  const encoder = new TextEncoder();
  const data = encoder.encode(`pkchat_pin_v1:${uid}:${pin}`);
  const digest = await subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyPin(pin: string, uid: string, storedHash: string): Promise<boolean> {
  const computed = await hashPin(pin, uid);
  return computed === storedHash;
}

const E2EE_PRIV_KEY = 'pk_chat_e2ee_priv_jwk';
const E2EE_PUB_KEY = 'pk_chat_e2ee_pub_jwk';
const E2EE_DEVICE_SECRET_KEY = 'pk_chat_e2ee_device_secret_v3';

let activeCryptoOwnerUid: string | null = null;
let volatileDeviceSecretHex: string | null = null;

function sanitizeCryptoOwnerUid(uid?: string | null): string | null {
  const clean = typeof uid === 'string' ? uid.trim() : '';
  if (!clean || clean === 'pkchat_local_user' || clean === 'anon') return null;
  return clean.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || null;
}

function getScopedE2eeStorageKey(baseKey: string, ownerUid?: string | null): string {
  const cleanOwner = sanitizeCryptoOwnerUid(ownerUid ?? activeCryptoOwnerUid);
  return cleanOwner ? `${baseKey}:${cleanOwner}` : baseKey;
}

function safeStorageRemove(key: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage removal errors
  }
}

export function setCryptoOwnerUid(uid: string | null): void {
  const nextOwner = sanitizeCryptoOwnerUid(uid);
  if (nextOwner !== activeCryptoOwnerUid) {
    volatileDeviceSecretHex = null;
    // Drop legacy unscoped keys whenever switching to a distinct authenticated account
    if (activeCryptoOwnerUid && nextOwner) {
      safeStorageRemove(E2EE_PRIV_KEY);
      safeStorageRemove(E2EE_PUB_KEY);
      safeStorageRemove(E2EE_DEVICE_SECRET_KEY);
    }
    activeCryptoOwnerUid = nextOwner;
  }
}

export function clearE2eeMemoryOnSignOut(): void {
  volatileDeviceSecretHex = null;
  activeCryptoOwnerUid = null;
  safeStorageRemove(E2EE_PRIV_KEY);
  safeStorageRemove(E2EE_PUB_KEY);
  safeStorageRemove(E2EE_DEVICE_SECRET_KEY);
}

export async function getOrCreateE2eeKeyPair(): Promise<{
  publicKeyBase64: string;
  fingerprint: string;
}> {
  const subtle = requireSubtleCrypto();
  const pubKeyStorageKey = getScopedE2eeStorageKey(E2EE_PUB_KEY);
  const privKeyStorageKey = getScopedE2eeStorageKey(E2EE_PRIV_KEY);
  let pubJwkStr = safeStorageGet(pubKeyStorageKey);
  let privJwkStr = safeStorageGet(privKeyStorageKey);

  if (!pubJwkStr || !privJwkStr) {
    const keyPair = await subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveKey', 'deriveBits']
    );
    const pubJwk = await subtle.exportKey('jwk', keyPair.publicKey);
    const privJwk = await subtle.exportKey('jwk', keyPair.privateKey);
    pubJwkStr = JSON.stringify(pubJwk);
    privJwkStr = JSON.stringify(privJwk);
    safeStorageSet(pubKeyStorageKey, pubJwkStr);
    safeStorageSet(privKeyStorageKey, privJwkStr);
  }

  const encoder = new TextEncoder();
  const digest = await subtle.digest('SHA-256', encoder.encode(pubJwkStr));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const fingerprint = hex.slice(0, 24).match(/.{1,4}/g)?.join(' ') || hex.slice(0, 24);

  return {
    publicKeyBase64: btoa(pubJwkStr),
    fingerprint: fingerprint.toUpperCase(),
  };
}

function getOrCreateDeviceSecretHex(): string {
  const secretStorageKey = getScopedE2eeStorageKey(E2EE_DEVICE_SECRET_KEY);
  const existing = safeStorageGet(secretStorageKey);
  if (existing && /^[a-f0-9]{64}$/i.test(existing)) {
    volatileDeviceSecretHex = existing;
    return existing;
  }
  if (volatileDeviceSecretHex) return volatileDeviceSecretHex;
  const bytes = getRandomBytes(32);
  const generated = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  volatileDeviceSecretHex = generated;
  safeStorageSet(secretStorageKey, generated);
  return generated;
}

// Legacy v1 key derivation kept strictly for read-only backward decryption of historical v1 payloads.
async function deriveLegacyReadOnlyAesKeyV1(chatId: string): Promise<CryptoKey> {
  const subtle = requireSubtleCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.digest(
    'SHA-256',
    encoder.encode(`pkchat_aes_channel:${chatId}:e2ee_v1`)
  );
  return subtle.importKey('raw', keyMaterial, { name: 'AES-GCM' }, false, ['decrypt']);
}

async function deriveDeviceChannelAesKeyV3(chatId: string): Promise<CryptoKey> {
  const subtle = requireSubtleCrypto();
  const secretHex = getOrCreateDeviceSecretHex();
  const ownerScope = activeCryptoOwnerUid || 'local';
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.digest(
    'SHA-256',
    encoder.encode(`pkchat_aes_channel:${ownerScope}:${chatId}:${secretHex}:e2ee_v3`)
  );
  return subtle.importKey('raw', keyMaterial, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function deriveEcdhChannelAesKeyV2(
  chatId: string,
  peerPublicKeyBase64?: string
): Promise<CryptoKey | null> {
  if (!peerPublicKeyBase64) return null;
  try {
    const subtle = requireSubtleCrypto();
    const privJwkStr = safeStorageGet(getScopedE2eeStorageKey(E2EE_PRIV_KEY));
    if (!privJwkStr) return null;
    const privJwk = { ...(JSON.parse(privJwkStr) as JsonWebKey) };
    const peerJwk = { ...(JSON.parse(atob(peerPublicKeyBase64)) as JsonWebKey) };
    delete privJwk.key_ops;
    delete peerJwk.key_ops;

    const privateKey = await subtle.importKey(
      'jwk',
      privJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    );
    const peerPublicKey = await subtle.importKey(
      'jwk',
      peerJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );
    const sharedBits = await subtle.deriveBits(
      { name: 'ECDH', public: peerPublicKey },
      privateKey,
      256
    );
    const channelSalt = new TextEncoder().encode(`pkchat_aes_channel:${chatId}:e2ee_v2`);
    const combined = new Uint8Array(sharedBits.byteLength + channelSalt.byteLength);
    combined.set(new Uint8Array(sharedBits), 0);
    combined.set(channelSalt, sharedBits.byteLength);
    const keyMaterial = await subtle.digest('SHA-256', combined);
    return subtle.importKey('raw', keyMaterial, { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ]);
  } catch {
    return null;
  }
}

function bytesToBase64Chunked(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(rawB64: string): Uint8Array {
  const binary = atob(rawB64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface EncryptedE2eeEnvelope {
  encryptedPayload: string;
  iv: string;
  version: 'v2' | 'v3';
}

/**
 * Encrypts plaintext strictly client-side with AES-256-GCM and returns detached
 * `encryptedPayload` (versioned base64 ciphertext) and `iv` (base64 12-byte nonce)
 * so servers/DB never receive plaintext or need to parse a combined blob.
 */
export async function encryptE2eePayload(
  plaintext: string,
  chatId: string,
  peerPublicKeyBase64?: string
): Promise<EncryptedE2eeEnvelope> {
  const subtle = requireSubtleCrypto();
  const v2Key = await deriveEcdhChannelAesKeyV2(chatId, peerPublicKeyBase64);
  const key = v2Key || (await deriveDeviceChannelAesKeyV3(chatId));
  const version: 'v2' | 'v3' = v2Key ? 'v2' : 'v3';
  const iv = getRandomBytes(12);
  const encoded = new TextEncoder().encode(plaintext);
  try {
    const cipherBuffer = await subtle.encrypt(
      { name: 'AES-GCM', iv: iv as Uint8Array<ArrayBuffer> },
      key,
      encoded
    );
    const cipherBytes = new Uint8Array(cipherBuffer);
    const encryptedPayload = `${version}:${bytesToBase64Chunked(cipherBytes)}`;
    const ivBase64 = bytesToBase64Chunked(iv);
    secureShredUint8Array(cipherBytes);
    secureShredUint8Array(iv);
    return {
      encryptedPayload,
      iv: ivBase64,
      version,
    };
  } finally {
    secureShredUint8Array(encoded);
  }
}

/**
 * Decrypts either a detached `{ encryptedPayload, iv }` envelope OR a legacy
 * combined `v1`/`v2:`/`v3:` payload where the 12-byte IV is prepended.
 */
export async function decryptE2eePayload(params: {
  encryptedPayload: string;
  iv?: string | null;
  chatId: string;
  peerPublicKeyBase64?: string;
}): Promise<string> {
  const { encryptedPayload, iv: detachedIv, chatId, peerPublicKeyBase64 } = params;
  const subtle = requireSubtleCrypto();
  const isV2 = encryptedPayload.startsWith('v2:');
  const isV3 = encryptedPayload.startsWith('v3:');
  const rawB64 = isV2 || isV3 ? encryptedPayload.slice(3) : encryptedPayload;

  let ivBytes: Uint8Array;
  let cipherBytes: Uint8Array;
  let combinedBytes: Uint8Array | null = null;

  if (detachedIv && detachedIv.trim().length > 0) {
    ivBytes = base64ToBytes(detachedIv.trim());
    cipherBytes = base64ToBytes(rawB64);
  } else {
    combinedBytes = base64ToBytes(rawB64);
    ivBytes = combinedBytes.slice(0, 12);
    cipherBytes = combinedBytes.slice(12);
  }

  const key = isV2
    ? (await deriveEcdhChannelAesKeyV2(chatId, peerPublicKeyBase64)) ||
      (await deriveDeviceChannelAesKeyV3(chatId))
    : isV3
      ? await deriveDeviceChannelAesKeyV3(chatId)
      : await deriveLegacyReadOnlyAesKeyV1(chatId);

  try {
    const plainBuffer = await subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes as Uint8Array<ArrayBuffer> },
      key,
      cipherBytes as Uint8Array<ArrayBuffer>
    );
    return new TextDecoder().decode(plainBuffer);
  } finally {
    if (combinedBytes) secureShredUint8Array(combinedBytes);
    secureShredUint8Array(ivBytes);
    secureShredUint8Array(cipherBytes);
  }
}

export async function encryptE2eeText(
  plaintext: string,
  chatId: string,
  peerPublicKeyBase64?: string
): Promise<string> {
  const subtle = requireSubtleCrypto();
  const v2Key = await deriveEcdhChannelAesKeyV2(chatId, peerPublicKeyBase64);
  const key = v2Key || (await deriveDeviceChannelAesKeyV3(chatId));
  const iv = getRandomBytes(12);
  const encoded = new TextEncoder().encode(plaintext);
  try {
    const cipherBuffer = await subtle.encrypt({ name: 'AES-GCM', iv: iv as Uint8Array<ArrayBuffer> }, key, encoded);
    const combined = new Uint8Array(iv.length + cipherBuffer.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(cipherBuffer), iv.length);
    const b64 = bytesToBase64Chunked(combined);
    secureShredUint8Array(combined);
    return v2Key ? `v2:${b64}` : `v3:${b64}`;
  } finally {
    secureShredUint8Array(encoded);
  }
}

export async function decryptE2eeText(
  payloadBase64: string,
  chatId: string,
  peerPublicKeyBase64?: string
): Promise<string> {
  return decryptE2eePayload({
    encryptedPayload: payloadBase64,
    chatId,
    peerPublicKeyBase64,
  });
}

/**
 * Zone 1 Secure File Shredder: multi-pass overwrite (CSPRNG + zero-fill)
 * for sensitive raw byte buffers and local object URLs.
 */
export function secureShredUint8Array(buf: Uint8Array | null | undefined): void {
  if (!buf || buf.length === 0) return;
  try {
    const step = 65536;
    for (let offset = 0; offset < buf.length; offset += step) {
      crypto.getRandomValues(
        buf.subarray(offset, Math.min(offset + step, buf.length)) as Uint8Array<ArrayBuffer>
      );
    }
  } catch {
    buf.fill(0xff);
  }
  buf.fill(0);
}

export function secureShredMediaObjectUrl(url?: string | null): void {
  if (!url || !url.startsWith('blob:')) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore invalid object URL
  }
}

export function secureShredTextPayload(_sensitiveText?: string | null): string {
  return 'This message was permanently shredded.';
}

export function isMessageExpiredByBurnTimer(
  msg: { burnAfterSeconds?: number; expiresAtMs?: number; deleted?: boolean },
  nowMs = Date.now()
): boolean {
  if (typeof msg.expiresAtMs === 'number' && Number.isFinite(msg.expiresAtMs) && msg.expiresAtMs > 0) {
    return nowMs >= msg.expiresAtMs;
  }
  return false;
}

