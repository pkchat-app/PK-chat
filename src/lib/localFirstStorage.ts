import { CallRecord, ChatMessage } from '../types/pkchat';

const IDB_NAME = 'pkchat_local_vault_v1';
const IDB_VERSION = 1;
const STORE_MESSAGES = 'messages';
const STORE_CALLS = 'calls';
const STORE_ACKS = 'delivery_acks';

const LS_MESSAGES_KEY_PREFIX = 'pkchat_local_first_messages_v1';
const LS_CALLS_KEY_PREFIX = 'pkchat_local_first_calls_v1';
const LS_ACKS_KEY_PREFIX = 'pkchat_local_delivery_acks_v1';

const MAX_LOCAL_MESSAGES = 1500;
const MAX_LOCAL_CALLS = 300;
const MAX_ACK_RECORDS = 2000;

let activeVaultOwnerUid: string | null = null;

function sanitizeVaultOwner(uid?: string | null): string {
  const trimmed = String(uid || '').trim();
  if (!trimmed || trimmed === 'pkchat_local_user') return 'anon';
  return trimmed.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'anon';
}

function getScopedMessagesKey(ownerUid?: string | null): string {
  return `${LS_MESSAGES_KEY_PREFIX}:${sanitizeVaultOwner(ownerUid ?? activeVaultOwnerUid)}`;
}

function getScopedCallsKey(ownerUid?: string | null): string {
  return `${LS_CALLS_KEY_PREFIX}:${sanitizeVaultOwner(ownerUid ?? activeVaultOwnerUid)}`;
}

function getScopedAcksKey(ownerUid?: string | null): string {
  return `${LS_ACKS_KEY_PREFIX}:${sanitizeVaultOwner(ownerUid ?? activeVaultOwnerUid)}`;
}

export function setLocalVaultOwnerUid(uid: string | null): void {
  const clean = typeof uid === 'string' && uid.trim() && uid !== 'pkchat_local_user' ? uid.trim() : null;
  activeVaultOwnerUid = clean;
}

export function getLocalVaultOwnerUid(): string | null {
  return activeVaultOwnerUid;
}

function recordBelongsToOwner(
  record: {
    ownerUid?: string;
    senderId?: string;
    callerId?: string;
    participantIds?: string[];
  },
  ownerUid: string | null
): boolean {
  if (!ownerUid || ownerUid === 'pkchat_local_user') {
    return !record.ownerUid || record.ownerUid === 'anon';
  }
  if (record.ownerUid && record.ownerUid !== 'anon') {
    return record.ownerUid === ownerUid;
  }
  if (record.senderId === ownerUid || record.callerId === ownerUid) return true;
  if (Array.isArray(record.participantIds) && record.participantIds.includes(ownerUid)) return true;
  return false;
}

export interface DeliveryAckRecord {
  recordId: string;
  ownerUid?: string;
  kind: 'message' | 'call';
  savedLocallyAtMs: number;
  ackEmittedAtMs: number;
  serverCleanedAtMs?: number;
}

let dbOpenPromise: Promise<IDBDatabase | null> | null = null;

function openLocalVaultDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbOpenPromise) return dbOpenPromise;

  dbOpenPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
          const msgStore = db.createObjectStore(STORE_MESSAGES, { keyPath: 'messageId' });
          msgStore.createIndex('chatId', 'chatId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_CALLS)) {
          db.createObjectStore(STORE_CALLS, { keyPath: 'callId' });
        }
        if (!db.objectStoreNames.contains(STORE_ACKS)) {
          db.createObjectStore(STORE_ACKS, { keyPath: 'recordId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbOpenPromise;
}

function readLsArray<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeLsArray<T>(key: string, items: T[]): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

export function mergeMessageRecord(
  existing: ChatMessage | undefined,
  incoming: ChatMessage
): ChatMessage {
  if (!existing) return incoming;
  const isDeleted = Boolean(
    existing.deleted ||
      existing.deletedForEveryone ||
      incoming.deleted ||
      incoming.deletedForEveryone
  );
  const existingEditTs = typeof existing.editedAtMs === 'number' ? existing.editedAtMs : 0;
  const incomingEditTs = typeof incoming.editedAtMs === 'number' ? incoming.editedAtMs : 0;
  const useExistingEdit = !isDeleted && existingEditTs > incomingEditTs && existingEditTs > 0;
  const mergedDelivered = Array.from(
    new Set([...(existing.deliveredTo || []), ...(incoming.deliveredTo || [])])
  );
  const mergedRead = Array.from(
    new Set([...(existing.readBy || []), ...(incoming.readBy || [])])
  );
  const mergedDeletedForUsers = Array.from(
    new Set([...(existing.deletedForUserIds || []), ...(incoming.deletedForUserIds || [])])
  );

  if (isDeleted) {
    return {
      ...existing,
      ...incoming,
      deleted: true,
      deletedForEveryone: true,
      deletedAtMs: Math.max(existing.deletedAtMs || 0, incoming.deletedAtMs || 0) || Date.now(),
      originalText: 'This message was deleted',
      encryptedPayload: '',
      mediaPreviewData: '',
      mediaName: '',
      deliveredTo: mergedDelivered,
      readBy: mergedRead,
      deletedForUserIds: mergedDeletedForUsers.length > 0 ? mergedDeletedForUsers : undefined,
    };
  }

  const isIncomingRemoteConfirmed =
    incoming.deliveryStatus !== 'failed' &&
    incoming.deliveryStatus !== 'queued' &&
    incoming.deliveryStatus !== 'sending';
  const effectiveSenderId = incoming.senderId || existing.senderId;
  const hasRemoteDelivery =
    Boolean(effectiveSenderId) &&
    mergedDelivered.some((id) => Boolean(id) && id !== effectiveSenderId);
  const resolvedDeliveryStatus: ChatMessage['deliveryStatus'] =
    incoming.deliveryStatus === 'failed' ||
    incoming.deliveryStatus === 'queued' ||
    incoming.deliveryStatus === 'sending'
      ? incoming.deliveryStatus
      : hasRemoteDelivery
        ? 'delivered'
        : isIncomingRemoteConfirmed
          ? 'sent'
          : existing.deliveryStatus;
  const isConfirmedSentOrDelivered =
    resolvedDeliveryStatus === 'sent' || resolvedDeliveryStatus === 'delivered';

  const pickMergedText = (incomingVal?: string, existingVal?: string): string | undefined => {
    if (typeof incomingVal === 'string' && incomingVal.trim().length > 0) return incomingVal;
    if (typeof existingVal === 'string' && existingVal.trim().length > 0) return existingVal;
    return incomingVal ?? existingVal;
  };
  const resolvedOriginalText = useExistingEdit
    ? existing.originalText
    : pickMergedText(incoming.originalText, existing.originalText) || '';
  const mergedMetadata =
    existing.metadata || incoming.metadata
      ? {
          ...(existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}),
          ...(incoming.metadata && typeof incoming.metadata === 'object' ? incoming.metadata : {}),
        }
      : undefined;

  return {
    ...existing,
    ...incoming,
    originalText: resolvedOriginalText,
    content: useExistingEdit ? existing.content : pickMergedText(incoming.content, existing.content),
    text: useExistingEdit ? existing.text : pickMergedText(incoming.text, existing.text),
    body: useExistingEdit ? existing.body : pickMergedText(incoming.body, existing.body),
    message: useExistingEdit ? existing.message : pickMergedText(incoming.message, existing.message),
    decryptedText: useExistingEdit
      ? existing.decryptedText
      : pickMergedText(incoming.decryptedText, existing.decryptedText),
    encryptedPayload: incoming.encryptedPayload || existing.encryptedPayload,
    iv: incoming.iv || existing.iv,
    senderKeyId: incoming.senderKeyId || existing.senderKeyId,
    recipientKeyId: incoming.recipientKeyId || existing.recipientKeyId,
    lat: typeof incoming.lat === 'number' && Number.isFinite(incoming.lat) ? incoming.lat : existing.lat,
    lng: typeof incoming.lng === 'number' && Number.isFinite(incoming.lng) ? incoming.lng : existing.lng,
    accuracy:
      typeof incoming.accuracy === 'number' && Number.isFinite(incoming.accuracy)
        ? incoming.accuracy
        : existing.accuracy,
    mapsUrl: incoming.mapsUrl || existing.mapsUrl,
    replyToId: incoming.replyToId || existing.replyToId,
    replyToText: incoming.replyToText || existing.replyToText,
    replyToSender: incoming.replyToSender || existing.replyToSender,
    occasionKey: incoming.occasionKey || existing.occasionKey,
    effect: incoming.effect || existing.effect,
    metadata: mergedMetadata,
    forwardedFrom: incoming.forwardedFrom || existing.forwardedFrom,
    mediaPreviewData: incoming.mediaPreviewData || existing.mediaPreviewData,
    mediaName: incoming.mediaName || existing.mediaName,
    mediaMimeType: incoming.mediaMimeType || existing.mediaMimeType,
    participantIds:
      Array.isArray(incoming.participantIds) && incoming.participantIds.length > 0
        ? incoming.participantIds
        : existing.participantIds,
    edited: Boolean(existing.edited || incoming.edited || existingEditTs > 0 || incomingEditTs > 0),
    editedAtMs: Math.max(existingEditTs, incomingEditTs) || undefined,
    deliveredTo: mergedDelivered,
    readBy: mergedRead,
    deletedForUserIds: mergedDeletedForUsers.length > 0 ? mergedDeletedForUsers : undefined,
    deliveryStatus: resolvedDeliveryStatus,
    pendingOfflineSync: isConfirmedSentOrDelivered
      ? false
      : incoming.pendingOfflineSync ?? existing.pendingOfflineSync,
    deliveryErrorCode: isConfirmedSentOrDelivered
      ? undefined
      : incoming.deliveryErrorCode ?? existing.deliveryErrorCode,
    deliveryError: isConfirmedSentOrDelivered
      ? undefined
      : incoming.deliveryError ?? existing.deliveryError,
  };
}

/**
 * Non-destructive merge: routine server cleanup or temporary record pruning NEVER deletes
 * messages already saved locally on the device.
 */
export function mergeMessageListsSafely(
  localMessages: ChatMessage[],
  remoteMessages: ChatMessage[]
): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const m of localMessages) {
    if (m?.messageId) byId.set(m.messageId, m);
  }
  for (const m of remoteMessages) {
    if (!m?.messageId) continue;
    byId.set(m.messageId, mergeMessageRecord(byId.get(m.messageId), m));
  }
  return Array.from(byId.values());
}

type ScopedChatMessage = ChatMessage & { ownerUid?: string };
type ScopedCallRecord = CallRecord & { ownerUid?: string };

function writeMessageToLocalStorage(msg: ChatMessage, ownerUid?: string | null): boolean {
  const resolvedOwner = ownerUid ?? activeVaultOwnerUid;
  const key = getScopedMessagesKey(resolvedOwner);
  const existing = readLsArray<ScopedChatMessage>(key);
  const idx = existing.findIndex((m) => m.messageId === msg.messageId);
  const next = [...existing];
  const tagged: ScopedChatMessage = {
    ...msg,
    ownerUid: resolvedOwner || 'anon',
  };
  if (idx >= 0) {
    next[idx] = { ...mergeMessageRecord(next[idx], tagged), ownerUid: tagged.ownerUid };
  } else {
    next.push(tagged);
  }
  const trimmed = next.slice(-MAX_LOCAL_MESSAGES);
  return writeLsArray(key, trimmed);
}

function writeCallToLocalStorage(call: CallRecord, ownerUid?: string | null): boolean {
  const resolvedOwner = ownerUid ?? activeVaultOwnerUid;
  const key = getScopedCallsKey(resolvedOwner);
  const existing = readLsArray<ScopedCallRecord>(key);
  const idx = existing.findIndex((c) => c.callId === call.callId);
  const next = [...existing];
  const tagged: ScopedCallRecord = {
    ...call,
    ownerUid: resolvedOwner || 'anon',
  };
  if (idx >= 0) {
    next[idx] = { ...next[idx], ...tagged };
  } else {
    next.unshift(tagged);
  }
  const trimmed = next.slice(0, MAX_LOCAL_CALLS);
  return writeLsArray(key, trimmed);
}

function writeAckToLocalStorage(ack: DeliveryAckRecord): void {
  const resolvedOwner = ack.ownerUid || activeVaultOwnerUid;
  const key = getScopedAcksKey(resolvedOwner);
  const existing = readLsArray<DeliveryAckRecord>(key);
  const idx = existing.findIndex((a) => a.recordId === ack.recordId);
  const next = [...existing];
  const tagged = { ...ack, ownerUid: resolvedOwner || 'anon' };
  if (idx >= 0) {
    next[idx] = { ...next[idx], ...tagged };
  } else {
    next.push(tagged);
  }
  writeLsArray(key, next.slice(-MAX_ACK_RECORDS));
}

/**
 * Step 3A: Save incoming or outgoing message locally on the device FIRST (IndexedDB + localStorage mirror).
 * Returns true strictly when local device persistence succeeded.
 */
export async function saveLocalFirstMessage(
  msg: ChatMessage,
  ownerUid?: string | null
): Promise<boolean> {
  if (!msg || !msg.messageId || !msg.chatId) return false;
  const resolvedOwner = ownerUid ?? activeVaultOwnerUid;
  const taggedMsg: ScopedChatMessage = {
    ...msg,
    ownerUid: resolvedOwner || 'anon',
  };

  let idbSaved = false;
  try {
    const db = await openLocalVaultDb();
    if (db) {
      idbSaved = await new Promise<boolean>((resolve) => {
        try {
          const tx = db.transaction(STORE_MESSAGES, 'readwrite');
          const store = tx.objectStore(STORE_MESSAGES);
          const getReq = store.get(msg.messageId);
          getReq.onsuccess = () => {
            const existing = getReq.result as ScopedChatMessage | undefined;
            const resolvedRecordOwner =
              existing?.ownerUid && existing.ownerUid !== 'anon'
                ? existing.ownerUid
                : taggedMsg.ownerUid;
            const merged: ScopedChatMessage = {
              ...mergeMessageRecord(existing, taggedMsg),
              ownerUid: resolvedRecordOwner,
            };
            store.put(merged);
          };
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    }
  } catch {
    idbSaved = false;
  }

  const lsSaved = writeMessageToLocalStorage(msg, resolvedOwner);
  return idbSaved || lsSaved;
}

export async function saveLocalFirstMessagesBatch(
  msgs: ChatMessage[],
  ownerUid?: string | null
): Promise<number> {
  if (!Array.isArray(msgs) || msgs.length === 0) return 0;
  let saved = 0;
  for (const m of msgs) {
    if (m?.messageId && m?.chatId) {
      const ok = await saveLocalFirstMessage(m, ownerUid);
      if (ok) saved += 1;
    }
  }
  return saved;
}

export async function loadLocalFirstMessages(
  chatId?: string,
  ownerUid?: string | null
): Promise<ChatMessage[]> {
  const targetOwner = ownerUid !== undefined ? ownerUid : activeVaultOwnerUid;
  if (!targetOwner || targetOwner === 'pkchat_local_user') {
    return [];
  }
  const byId = new Map<string, ChatMessage>();

  // 1. Seed strictly from the requested user's scoped localStorage mirror
  for (const m of readLsArray<ScopedChatMessage>(getScopedMessagesKey(targetOwner))) {
    if (!m?.messageId) continue;
    if (chatId && m.chatId !== chatId) continue;
    if (!recordBelongsToOwner(m, targetOwner)) continue;
    byId.set(m.messageId, m);
  }

  // 2. Merge IndexedDB records filtered strictly to this authenticated user
  try {
    const db = await openLocalVaultDb();
    if (db) {
      const idbItems = await new Promise<ScopedChatMessage[]>((resolve) => {
        try {
          const tx = db.transaction(STORE_MESSAGES, 'readonly');
          const store = tx.objectStore(STORE_MESSAGES);
          const req = chatId
            ? store.index('chatId').getAll(chatId)
            : store.getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as ScopedChatMessage[]) : []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
      for (const m of idbItems) {
        if (!m?.messageId) continue;
        if (!recordBelongsToOwner(m, targetOwner)) continue;
        byId.set(m.messageId, mergeMessageRecord(byId.get(m.messageId), m));
      }
    }
  } catch {
    // Non-fatal: localStorage items still returned
  }

  return Array.from(byId.values()).sort((a, b) => {
    const ta = typeof a.createdAt === 'string' ? Date.parse(a.createdAt) || 0 : 0;
    const tb = typeof b.createdAt === 'string' ? Date.parse(b.createdAt) || 0 : 0;
    return ta - tb;
  });
}

/**
 * Step 3B: Save incoming or outgoing call log locally on the device FIRST.
 * Returns true strictly when local device persistence succeeded.
 */
export async function saveLocalFirstCall(
  call: CallRecord,
  ownerUid?: string | null
): Promise<boolean> {
  if (!call || !call.callId) return false;
  const resolvedOwner = ownerUid ?? activeVaultOwnerUid;
  const taggedCall: ScopedCallRecord = {
    ...call,
    ownerUid: resolvedOwner || 'anon',
  };

  let idbSaved = false;
  try {
    const db = await openLocalVaultDb();
    if (db) {
      idbSaved = await new Promise<boolean>((resolve) => {
        try {
          const tx = db.transaction(STORE_CALLS, 'readwrite');
          const store = tx.objectStore(STORE_CALLS);
          const getReq = store.get(call.callId);
          getReq.onsuccess = () => {
            const existing = getReq.result as ScopedCallRecord | undefined;
            const resolvedCallOwner =
              existing?.ownerUid && existing.ownerUid !== 'anon'
                ? existing.ownerUid
                : taggedCall.ownerUid;
            store.put(
              existing
                ? { ...existing, ...taggedCall, ownerUid: resolvedCallOwner }
                : taggedCall
            );
          };
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    }
  } catch {
    idbSaved = false;
  }

  const lsSaved = writeCallToLocalStorage(call, resolvedOwner);
  return idbSaved || lsSaved;
}

export async function loadLocalFirstCalls(ownerUid?: string | null): Promise<CallRecord[]> {
  const targetOwner = ownerUid !== undefined ? ownerUid : activeVaultOwnerUid;
  if (!targetOwner || targetOwner === 'pkchat_local_user') {
    return [];
  }
  const byId = new Map<string, CallRecord>();
  for (const c of readLsArray<ScopedCallRecord>(getScopedCallsKey(targetOwner))) {
    if (c?.callId && recordBelongsToOwner(c, targetOwner)) {
      byId.set(c.callId, c);
    }
  }
  try {
    const db = await openLocalVaultDb();
    if (db) {
      const idbCalls = await new Promise<ScopedCallRecord[]>((resolve) => {
        try {
          const tx = db.transaction(STORE_CALLS, 'readonly');
          const req = tx.objectStore(STORE_CALLS).getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as ScopedCallRecord[]) : []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
      for (const c of idbCalls) {
        if (c?.callId && recordBelongsToOwner(c, targetOwner)) {
          byId.set(c.callId, { ...(byId.get(c.callId) || {}), ...c });
        }
      }
    }
  } catch {
    // Non-fatal
  }
  return Array.from(byId.values()).slice(0, MAX_LOCAL_CALLS);
}

/**
 * Clears active in-memory owner binding and removes legacy un-scoped local vault keys
 * on sign-out so a subsequent account on the same device never inherits another user's messages or calls.
 */
export function clearLocalVaultSessionOnSignOut(): void {
  activeVaultOwnerUid = null;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(LS_MESSAGES_KEY_PREFIX);
    window.localStorage.removeItem(LS_CALLS_KEY_PREFIX);
    window.localStorage.removeItem(LS_ACKS_KEY_PREFIX);
  } catch {
    // Non-fatal
  }
}

async function recordDeliveryAckLocally(ack: DeliveryAckRecord): Promise<void> {
  writeAckToLocalStorage(ack);
  try {
    const db = await openLocalVaultDb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_ACKS, 'readwrite');
          tx.objectStore(STORE_ACKS).put(ack);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  } catch {
    // Non-fatal
  }
}

const inFlightCleanupIds = new Set<string>();
const completedCleanupIds = new Set<string>();

export interface PkAckPayload {
  id: string;
  kind?: 'message' | 'call' | string;
  ackConfirmed?: boolean;
}

export type PkDeleteServerTempFn = (
  id: string,
  kind: string
) => Promise<boolean | void> | boolean | void;

export type PkDeleteServerTempResult =
  | { ok: true; deletedId: string; cleaned?: boolean }
  | { ok: false; reason: 'MISSING_ACK_ID' | 'MISSING_DELETE_FN' | 'ACK_NOT_CONFIRMED' };

/**
 * 2) ACK வந்த பிறகு சர்வரில் தற்காலிகப் பிரதியை நீக்கும் Server / Cleanup handler.
 * Local device records are NEVER deleted here — only the temporary server copy is cleaned after ACK.
 */
export async function pkDeleteServerTempAfterAck(
  ackPayload: PkAckPayload | null | undefined,
  deleteServerTempFn: PkDeleteServerTempFn | null | undefined
): Promise<PkDeleteServerTempResult> {
  if (!ackPayload || !ackPayload.id) return { ok: false, reason: 'MISSING_ACK_ID' };
  if (ackPayload.ackConfirmed === false) return { ok: false, reason: 'ACK_NOT_CONFIRMED' };
  if (typeof deleteServerTempFn !== 'function') return { ok: false, reason: 'MISSING_DELETE_FN' };

  const result = await deleteServerTempFn(ackPayload.id, ackPayload.kind || 'message');
  return {
    ok: true,
    deletedId: ackPayload.id,
    cleaned: result === undefined ? true : Boolean(result),
  };
}

/**
 * Step 3C: Strict ordered pipeline for received messages:
 * 1. Persist message locally on device FIRST.
 * 2. Emit delivery ACK ONLY after local save succeeds.
 * 3. Delete temporary record on server/Supabase ONLY after delivery ACK is confirmed via pkDeleteServerTempAfterAck.
 * NEVER deletes from local device storage.
 */
export async function persistMessageAndAckCleanup(params: {
  message: ChatMessage;
  receiverUid: string;
  emitDeliveryAck: () => Promise<boolean>;
  cleanupServerRecord: (messageId: string, chatId: string, ackConfirmed: boolean) => Promise<boolean>;
}): Promise<{ savedLocally: boolean; ackConfirmed: boolean; serverCleaned: boolean }> {
  const { message, receiverUid, emitDeliveryAck, cleanupServerRecord } = params;
  const cleanMsgId = String(message?.messageId || '').trim();
  if (!cleanMsgId || !receiverUid) {
    return { savedLocally: false, ackConfirmed: false, serverCleaned: false };
  }

  // 1) Save locally on device FIRST scoped to receiverUid / active owner
  const savedLocally = await saveLocalFirstMessage(
    {
      ...message,
      deliveredTo: Array.from(new Set([...(message.deliveredTo || []), receiverUid])),
    },
    activeVaultOwnerUid || receiverUid
  );
  if (!savedLocally) {
    // Never emit ACK or clean up server if local device save did not succeed
    return { savedLocally: false, ackConfirmed: false, serverCleaned: false };
  }

  // 2) Emit delivery ACK ONLY after local save succeeded
  let ackConfirmed: boolean;
  try {
    ackConfirmed = Boolean(await emitDeliveryAck());
  } catch {
    ackConfirmed = false;
  }

  if (!ackConfirmed) {
    return { savedLocally: true, ackConfirmed: false, serverCleaned: false };
  }

  const nowMs = Date.now();
  await recordDeliveryAckLocally({
    recordId: cleanMsgId,
    ownerUid: activeVaultOwnerUid || receiverUid,
    kind: 'message',
    savedLocallyAtMs: nowMs,
    ackEmittedAtMs: nowMs,
  });

  // 3) Delete temporary server/Supabase record ONLY after ACK is confirmed
  //    (for direct 1:1 chats where the single receiver has saved locally; never deletes local copy!)
  const isDirectSingleReceiver =
    message.chatType !== 'group' &&
    (!Array.isArray(message.participantIds) || message.participantIds.length <= 2);

  if (
    !isDirectSingleReceiver ||
    completedCleanupIds.has(cleanMsgId) ||
    inFlightCleanupIds.has(cleanMsgId)
  ) {
    return { savedLocally: true, ackConfirmed: true, serverCleaned: completedCleanupIds.has(cleanMsgId) };
  }

  inFlightCleanupIds.add(cleanMsgId);
  let serverCleaned: boolean;
  try {
    const res = await pkDeleteServerTempAfterAck(
      { id: cleanMsgId, kind: 'message', ackConfirmed: true },
      async (id) => cleanupServerRecord(id, message.chatId, true)
    );
    serverCleaned = Boolean(res.ok && res.cleaned);
    if (serverCleaned) {
      completedCleanupIds.add(cleanMsgId);
      await recordDeliveryAckLocally({
        recordId: cleanMsgId,
        kind: 'message',
        savedLocallyAtMs: nowMs,
        ackEmittedAtMs: nowMs,
        serverCleanedAtMs: Date.now(),
      });
    }
  } catch {
    serverCleaned = false;
  } finally {
    inFlightCleanupIds.delete(cleanMsgId);
  }

  return { savedLocally: true, ackConfirmed: true, serverCleaned };
}

const TERMINAL_CALL_STATUSES = new Set<CallRecord['status']>(['ended', 'declined', 'missed']);

/**
 * Step 3D: Strict ordered pipeline for completed/missed calls:
 * 1. Persist call log locally on device FIRST.
 * 2. Only when call is terminal (ended/declined/missed), confirm ACK and delete temporary server row via pkDeleteServerTempAfterAck.
 * NEVER deletes active ringing/connected calls or local device call logs.
 */
export async function persistCallAndAckCleanup(params: {
  call: CallRecord;
  emitCallAck?: () => Promise<boolean>;
  cleanupServerCall: (callId: string, status: CallRecord['status'], ackConfirmed: boolean) => Promise<boolean>;
}): Promise<{ savedLocally: boolean; ackConfirmed: boolean; serverCleaned: boolean }> {
  const { call, emitCallAck, cleanupServerCall } = params;
  const cleanCallId = String(call?.callId || '').trim();
  if (!cleanCallId) {
    return { savedLocally: false, ackConfirmed: false, serverCleaned: false };
  }

  // 1) Always persist call record locally on device FIRST
  const savedLocally = await saveLocalFirstCall(call);
  if (!savedLocally) {
    return { savedLocally: false, ackConfirmed: false, serverCleaned: false };
  }

  // Never delete active ringing/connected calls from the server
  if (!TERMINAL_CALL_STATUSES.has(call.status)) {
    return { savedLocally: true, ackConfirmed: false, serverCleaned: false };
  }

  // 2) Confirm local-save ACK before temporary server cleanup
  let ackConfirmed = true;
  if (emitCallAck) {
    try {
      ackConfirmed = Boolean(await emitCallAck());
    } catch {
      ackConfirmed = false;
    }
  }
  if (!ackConfirmed) {
    return { savedLocally: true, ackConfirmed: false, serverCleaned: false };
  }

  const ackKey = `call:${cleanCallId}`;
  if (completedCleanupIds.has(ackKey) || inFlightCleanupIds.has(ackKey)) {
    return { savedLocally: true, ackConfirmed: true, serverCleaned: completedCleanupIds.has(ackKey) };
  }

  const nowMs = Date.now();
  await recordDeliveryAckLocally({
    recordId: ackKey,
    kind: 'call',
    savedLocallyAtMs: nowMs,
    ackEmittedAtMs: nowMs,
  });

  // 3) Delete temporary completed server call row ONLY after ACK confirmed (local copy untouched)
  inFlightCleanupIds.add(ackKey);
  let serverCleaned: boolean;
  try {
    const res = await pkDeleteServerTempAfterAck(
      { id: cleanCallId, kind: 'call', ackConfirmed: true },
      async (id) => cleanupServerCall(id, call.status, true)
    );
    serverCleaned = Boolean(res.ok && res.cleaned);
    if (serverCleaned) {
      completedCleanupIds.add(ackKey);
      await recordDeliveryAckLocally({
        recordId: ackKey,
        kind: 'call',
        savedLocallyAtMs: nowMs,
        ackEmittedAtMs: nowMs,
        serverCleanedAtMs: Date.now(),
      });
    }
  } catch {
    serverCleaned = false;
  } finally {
    inFlightCleanupIds.delete(ackKey);
  }

  return { savedLocally: true, ackConfirmed: true, serverCleaned };
}

/**
 * Step 4A: Apply an Edit to a locally saved message by exact messageId (both sides).
 * Never removes any unrelated local messages or call logs.
 */
export async function applyLocalMessageEdit(params: {
  messageId: string;
  chatId?: string;
  newText: string;
  editedAtMs?: number;
}): Promise<ChatMessage | null> {
  const cleanMsgId = String(params.messageId || '').trim();
  const cleanText = String(params.newText || '').trim().slice(0, 4000);
  if (!cleanMsgId || !cleanText) return null;
  const editedAtMs =
    typeof params.editedAtMs === 'number' && Number.isFinite(params.editedAtMs)
      ? params.editedAtMs
      : Date.now();

  const existingAll = await loadLocalFirstMessages(params.chatId);
  const target = existingAll.find((m) => m.messageId === cleanMsgId);
  if (!target || target.deleted || target.deletedForEveryone) {
    return null;
  }

  const updated: ChatMessage = {
    ...target,
    originalText: cleanText,
    edited: true,
    editedAtMs,
    updatedAt: new Date(editedAtMs).toISOString(),
  };
  await saveLocalFirstMessage(updated);
  return updated;
}

/**
 * Step 4B: Apply Delete for Everyone (even if already read) to a locally saved message by exact messageId.
 * Keeps a tombstone with the same messageId so reload never resurrects deleted text/media,
 * while never pruning any other locally saved messages or call logs.
 */
export async function applyLocalDeleteForEveryone(params: {
  messageId: string;
  chatId?: string;
  deletedAtMs?: number;
}): Promise<ChatMessage | null> {
  const cleanMsgId = String(params.messageId || '').trim();
  if (!cleanMsgId) return null;
  const deletedAtMs =
    typeof params.deletedAtMs === 'number' && Number.isFinite(params.deletedAtMs)
      ? params.deletedAtMs
      : Date.now();

  const existingAll = await loadLocalFirstMessages(params.chatId);
  const target = existingAll.find((m) => m.messageId === cleanMsgId);
  if (!target) {
    return null;
  }

  const tombstone: ChatMessage = {
    ...target,
    deleted: true,
    deletedForEveryone: true,
    deletedAtMs,
    originalText: 'This message was deleted',
    encryptedPayload: '',
    mediaPreviewData: '',
    mediaName: '',
    updatedAt: new Date(deletedAtMs).toISOString(),
  };
  await saveLocalFirstMessage(tombstone);
  return tombstone;
}

export interface PkMessageMutationPayload {
  type: 'edit' | 'delete_for_everyone';
  messageId: string;
  text: string;
  editedAt?: number;
  deletedForEveryone: boolean;
  deletedAt?: number;
  ignoreReadReceipt: boolean;
}

/**
 * 1) அதே messageId மூலம் Edit / Delete for Everyone கட்டளையை உருவாக்குதல்
 */
export function pkBuildMessageMutation(
  actionType: 'edit' | 'delete_for_everyone' | string,
  messageId: string | null | undefined,
  payload: { text?: string } = {}
): PkMessageMutationPayload | null {
  if (!messageId) return null;
  const kind = actionType === 'delete_for_everyone' ? 'delete_for_everyone' : 'edit';
  return {
    type: kind,
    messageId: String(messageId),
    text: kind === 'edit' ? String(payload.text || '') : '',
    editedAt: kind === 'edit' ? Date.now() : undefined,
    deletedForEveryone: kind === 'delete_for_everyone',
    deletedAt: kind === 'delete_for_everyone' ? Date.now() : undefined,
    ignoreReadReceipt: kind === 'delete_for_everyone',
  };
}

/**
 * 2) சர்வர் சுத்தம் செய்யும்போது போன் உள்ளூர் தரவைப் பாதுகாத்தல்
 */
export function pkIsLocalPhoneRecordProtected(
  record: { id?: string; messageId?: string; callId?: string } | null | undefined
): boolean {
  return Boolean(record && (record.id || record.messageId || record.callId));
}

declare global {
  interface Window {
    __pkMsgSyncGuardInit?: boolean;
    pkDeleteServerTempAfterAck?: typeof pkDeleteServerTempAfterAck;
    pkApplyLocalMessageEdit?: typeof applyLocalMessageEdit;
    pkApplyLocalDeleteForEveryone?: typeof applyLocalDeleteForEveryone;
    pkBuildMessageMutation?: typeof pkBuildMessageMutation;
    pkIsLocalPhoneRecordProtected?: typeof pkIsLocalPhoneRecordProtected;
  }
}

if (typeof window !== 'undefined') {
  window.pkDeleteServerTempAfterAck = pkDeleteServerTempAfterAck;
  window.pkApplyLocalMessageEdit = applyLocalMessageEdit;
  window.pkApplyLocalDeleteForEveryone = applyLocalDeleteForEveryone;
  if (!window.__pkMsgSyncGuardInit) {
    window.__pkMsgSyncGuardInit = true;
    window.pkBuildMessageMutation = pkBuildMessageMutation;
    window.pkIsLocalPhoneRecordProtected = pkIsLocalPhoneRecordProtected;
  }
}
