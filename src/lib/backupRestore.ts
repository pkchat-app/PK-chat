import { CallRecord, ChatMessage } from '../types/pkchat';
import {
  loadLocalFirstCalls,
  loadLocalFirstMessages,
  saveLocalFirstCall,
  saveLocalFirstMessage,
} from './localFirstStorage';

export const PK_BACKUP_SCHEMA = 'pkchat-backup-v1';
export const PK_BACKUP_RESTORED_EVENT = 'pkchat:backup-restored';
const LAST_BACKUP_META_KEY = 'pkchat_last_backup_meta_v1';
const DELETED_FOR_ME_STORAGE_KEY = 'pk_deleted_for_me_ids';
const MAX_BACKUP_JSON_BYTES = 50 * 1024 * 1024; // 50 MB safety cap

export interface PkChatBackupBundle {
  schema: typeof PK_BACKUP_SCHEMA;
  appId: 'com.pkset.app';
  exportedAt: string;
  ownerUid?: string;
  counts: {
    messages: number;
    voiceNotes: number;
    calls: number;
  };
  messages: ChatMessage[];
  voiceNotes: ChatMessage[];
  calls: CallRecord[];
}

export interface PkBackupMeta {
  lastBackupAt: string;
  messagesCount: number;
  voiceNotesCount: number;
  callsCount: number;
}

export interface PkRestoreSummary {
  ok: boolean;
  reason?: string;
  restoredMessages: number;
  restoredVoiceNotes: number;
  restoredCalls: number;
  skippedExistingMessages: number;
  skippedExistingCalls: number;
  restoredMessageIds: string[];
  restoredCallIds: string[];
}

function sanitizeBackupOwnerUid(ownerUid?: string | null): string {
  const clean = typeof ownerUid === 'string' ? ownerUid.trim() : '';
  if (!clean || clean === 'pkchat_local_user' || clean === 'anon') return '';
  return clean.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

function getScopedLastBackupMetaKey(ownerUid?: string | null): string {
  const cleanOwner = sanitizeBackupOwnerUid(ownerUid);
  return cleanOwner ? `${LAST_BACKUP_META_KEY}:${cleanOwner}` : LAST_BACKUP_META_KEY;
}

export function getLastBackupMeta(ownerUid?: string | null): PkBackupMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getScopedLastBackupMetaKey(ownerUid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PkBackupMeta>;
    if (!parsed || typeof parsed.lastBackupAt !== 'string') return null;
    return {
      lastBackupAt: parsed.lastBackupAt,
      messagesCount: Number(parsed.messagesCount || 0),
      voiceNotesCount: Number(parsed.voiceNotesCount || 0),
      callsCount: Number(parsed.callsCount || 0),
    };
  } catch {
    return null;
  }
}

function saveLastBackupMeta(meta: PkBackupMeta, ownerUid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getScopedLastBackupMetaKey(ownerUid), JSON.stringify(meta));
  } catch {
    // Non-fatal
  }
}

export function clearBackupMetaOnSignOut(ownerUid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LAST_BACKUP_META_KEY);
    if (ownerUid) {
      window.localStorage.removeItem(getScopedLastBackupMetaKey(ownerUid));
    }
  } catch {
    // Non-fatal
  }
}

function readDeletedForMeIdSet(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(DELETED_FOR_ME_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(
      Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
    );
  } catch {
    return new Set();
  }
}

function removeRestoredIdsFromDeletedForMe(restoredIds: string[]): void {
  if (typeof window === 'undefined' || restoredIds.length === 0) return;
  try {
    const current = readDeletedForMeIdSet();
    let changed = false;
    for (const id of restoredIds) {
      if (current.delete(id)) changed = true;
    }
    if (changed) {
      window.localStorage.setItem(DELETED_FOR_ME_STORAGE_KEY, JSON.stringify(Array.from(current)));
    }
  } catch {
    // Non-fatal
  }
}

function normalizeMessageForBackup(raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const messageId = String(r.messageId || r.id || '').trim();
  const chatId = String(r.chatId || '').trim();
  if (!messageId || !chatId) return null;

  const validTypes = new Set(['text', 'image', 'video', 'document', 'voice', 'sticker']);
  const messageType = validTypes.has(String(r.messageType || ''))
    ? (String(r.messageType) as ChatMessage['messageType'])
    : 'text';

  return {
    messageId: messageId.slice(0, 128),
    chatId: chatId.slice(0, 128),
    chatType: r.chatType === 'group' ? 'group' : 'direct',
    participantIds: Array.isArray(r.participantIds)
      ? r.participantIds.filter((x): x is string => typeof x === 'string').slice(0, 100)
      : [],
    senderId: String(r.senderId || 'unknown').slice(0, 128),
    senderName: String(r.senderName || 'User').slice(0, 120),
    senderLanguage: String(r.senderLanguage || 'en').slice(0, 24),
    messageType,
    originalText: typeof r.originalText === 'string' ? r.originalText.slice(0, 8000) : '',
    encryptedPayload: typeof r.encryptedPayload === 'string' ? r.encryptedPayload : undefined,
    e2eeEnabled: Boolean(r.e2eeEnabled),
    mediaName: typeof r.mediaName === 'string' ? r.mediaName.slice(0, 200) : undefined,
    mediaMimeType: typeof r.mediaMimeType === 'string' ? r.mediaMimeType.slice(0, 120) : undefined,
    mediaPreviewData: typeof r.mediaPreviewData === 'string' ? r.mediaPreviewData : undefined,
    replyToId: typeof r.replyToId === 'string' ? r.replyToId.slice(0, 128) : undefined,
    replyToText: typeof r.replyToText === 'string' ? r.replyToText.slice(0, 500) : undefined,
    forwardedFrom: typeof r.forwardedFrom === 'string' ? r.forwardedFrom.slice(0, 120) : undefined,
    deleted: Boolean(r.deleted),
    deletedForEveryone: Boolean(r.deletedForEveryone),
    deletedAtMs:
      typeof r.deletedAtMs === 'number' && Number.isFinite(r.deletedAtMs)
        ? r.deletedAtMs
        : undefined,
    edited: Boolean(r.edited),
    editedAtMs:
      typeof r.editedAtMs === 'number' && Number.isFinite(r.editedAtMs) ? r.editedAtMs : undefined,
    deletedForUserIds: Array.isArray(r.deletedForUserIds)
      ? r.deletedForUserIds.filter((x): x is string => typeof x === 'string').slice(0, 100)
      : undefined,
    deliveredTo: Array.isArray(r.deliveredTo)
      ? r.deliveredTo.filter((x): x is string => typeof x === 'string').slice(0, 100)
      : [],
    readBy: Array.isArray(r.readBy)
      ? r.readBy.filter((x): x is string => typeof x === 'string').slice(0, 100)
      : [],
    createdAt: r.createdAt ?? new Date().toISOString(),
    updatedAt: r.updatedAt ?? r.createdAt ?? new Date().toISOString(),
  };
}

function normalizeCallForBackup(raw: unknown): CallRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const callId = String(r.callId || r.id || '').trim();
  if (!callId) return null;

  const validStatuses = new Set(['ringing', 'active', 'declined', 'ended', 'missed']);
  const status = validStatuses.has(String(r.status || ''))
    ? (String(r.status) as CallRecord['status'])
    : 'ended';

  return {
    callId: callId.slice(0, 128),
    callerId: String(r.callerId || 'unknown').slice(0, 128),
    callerName: String(r.callerName || 'Unknown').slice(0, 120),
    callerPhone: typeof r.callerPhone === 'string' ? r.callerPhone.slice(0, 40) : undefined,
    targetName: typeof r.targetName === 'string' ? r.targetName.slice(0, 120) : undefined,
    targetPhone: typeof r.targetPhone === 'string' ? r.targetPhone.slice(0, 40) : undefined,
    participantIds: Array.isArray(r.participantIds)
      ? r.participantIds.filter((x): x is string => typeof x === 'string').slice(0, 50)
      : [],
    callType: r.callType === 'video' ? 'video' : 'audio',
    status,
    sourceLanguage: String(r.sourceLanguage || 'en').slice(0, 24),
    targetLanguage: String(r.targetLanguage || 'en').slice(0, 24),
    durationSeconds:
      typeof r.durationSeconds === 'number' && Number.isFinite(r.durationSeconds)
        ? Math.max(0, Math.floor(r.durationSeconds))
        : 0,
    createdAt: r.createdAt ?? new Date().toISOString(),
    updatedAt: r.updatedAt ?? r.createdAt ?? new Date().toISOString(),
  };
}

/**
 * Step 5A: Build a deduplicated backup bundle containing all local messages, voice notes, and call logs.
 */
export async function exportLocalBackupBundle(options?: {
  ownerUid?: string;
  liveMessages?: ChatMessage[];
  liveCalls?: CallRecord[];
}): Promise<PkChatBackupBundle> {
  const [vaultMessages, vaultCalls] = await Promise.all([
    loadLocalFirstMessages(undefined, options?.ownerUid),
    loadLocalFirstCalls(options?.ownerUid),
  ]);

  const msgMap = new Map<string, ChatMessage>();
  for (const m of [...vaultMessages, ...(options?.liveMessages || [])]) {
    if (!m?.messageId) continue;
    msgMap.set(m.messageId, m);
  }

  const callMap = new Map<string, CallRecord>();
  for (const c of [...vaultCalls, ...(options?.liveCalls || [])]) {
    if (!c?.callId) continue;
    callMap.set(c.callId, c);
  }

  const allMessages = Array.from(msgMap.values());
  const voiceNotes = allMessages.filter((m) => m.messageType === 'voice');
  const allCalls = Array.from(callMap.values());
  const exportedAt = new Date().toISOString();

  saveLastBackupMeta(
    {
      lastBackupAt: exportedAt,
      messagesCount: allMessages.length,
      voiceNotesCount: voiceNotes.length,
      callsCount: allCalls.length,
    },
    options?.ownerUid
  );

  return {
    schema: PK_BACKUP_SCHEMA,
    appId: 'com.pkset.app',
    exportedAt,
    ownerUid: options?.ownerUid,
    counts: {
      messages: allMessages.length,
      voiceNotes: voiceNotes.length,
      calls: allCalls.length,
    },
    messages: allMessages,
    voiceNotes,
    calls: allCalls,
  };
}

/**
 * Trigger a clean browser download of the JSON backup file (messages + voice notes + call logs).
 */
export async function downloadLocalBackupFile(options?: {
  ownerUid?: string;
  liveMessages?: ChatMessage[];
  liveCalls?: CallRecord[];
}): Promise<PkChatBackupBundle> {
  const bundle = await exportLocalBackupBundle(options);
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const stamp = bundle.exportedAt.replace(/[:.]/g, '-').slice(0, 19);
    const filename = `pkchat-backup-${stamp}.json`;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
  }
  return bundle;
}

export function parseBackupJsonText(jsonText: string): {
  ok: boolean;
  reason?: string;
  ownerUid?: string;
  messages: ChatMessage[];
  calls: CallRecord[];
} {
  if (!jsonText || typeof jsonText !== 'string') {
    return { ok: false, reason: 'EMPTY_BACKUP', messages: [], calls: [] };
  }
  if (jsonText.length > MAX_BACKUP_JSON_BYTES) {
    return { ok: false, reason: 'BACKUP_TOO_LARGE', messages: [], calls: [] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, reason: 'INVALID_JSON', messages: [], calls: [] };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, reason: 'INVALID_FORMAT', messages: [], calls: [] };
  }
  const obj = parsed as Record<string, unknown>;
  const ownerUid =
    typeof obj.ownerUid === 'string' && obj.ownerUid.trim() ? obj.ownerUid.trim() : undefined;
  const rawMessages = [
    ...(Array.isArray(obj.messages) ? obj.messages : []),
    ...(Array.isArray(obj.voiceNotes) ? obj.voiceNotes : []),
  ];
  const rawCalls = [
    ...(Array.isArray(obj.calls) ? obj.calls : []),
    ...(Array.isArray(obj.callLogs) ? obj.callLogs : []),
  ];

  const msgById = new Map<string, ChatMessage>();
  for (const item of rawMessages) {
    const norm = normalizeMessageForBackup(item);
    if (norm && !msgById.has(norm.messageId)) {
      msgById.set(norm.messageId, norm);
    }
  }

  const callById = new Map<string, CallRecord>();
  for (const item of rawCalls) {
    const norm = normalizeCallForBackup(item);
    if (norm && !callById.has(norm.callId)) {
      callById.set(norm.callId, norm);
    }
  }

  if (
    msgById.size === 0 &&
    callById.size === 0 &&
    obj.schema !== PK_BACKUP_SCHEMA &&
    obj.version !== 1
  ) {
    return { ok: false, reason: 'NO_RECORDS_FOUND', messages: [], calls: [] };
  }

  return {
    ok: true,
    ownerUid,
    messages: Array.from(msgById.values()),
    calls: Array.from(callById.values()),
  };
}

/**
 * Step 5B: Restore missing/deleted messages, voice notes, and call logs from a backup bundle
 * by matching unique record IDs so existing device records are NEVER duplicated or overwritten.
 */
export async function restoreFromBackupBundle(
  backupInput: string | Partial<PkChatBackupBundle> | Record<string, unknown>,
  options?: {
    ownerUid?: string;
    liveMessages?: ChatMessage[];
    liveCalls?: CallRecord[];
  }
): Promise<PkRestoreSummary> {
  const parsed =
    typeof backupInput === 'string'
      ? parseBackupJsonText(backupInput)
      : parseBackupJsonText(JSON.stringify(backupInput ?? {}));

  if (!parsed.ok) {
    return {
      ok: false,
      reason: parsed.reason || 'INVALID_BACKUP',
      restoredMessages: 0,
      restoredVoiceNotes: 0,
      restoredCalls: 0,
      skippedExistingMessages: 0,
      skippedExistingCalls: 0,
      restoredMessageIds: [],
      restoredCallIds: [],
    };
  }

  const backupOwner = sanitizeBackupOwnerUid(parsed.ownerUid);
  const targetOwner = sanitizeBackupOwnerUid(options?.ownerUid);
  if (backupOwner && targetOwner && backupOwner !== targetOwner) {
    return {
      ok: false,
      reason: 'OWNER_MISMATCH',
      restoredMessages: 0,
      restoredVoiceNotes: 0,
      restoredCalls: 0,
      skippedExistingMessages: 0,
      skippedExistingCalls: 0,
      restoredMessageIds: [],
      restoredCallIds: [],
    };
  }

  const [existingVaultMessages, existingVaultCalls] = await Promise.all([
    loadLocalFirstMessages(undefined, options?.ownerUid),
    loadLocalFirstCalls(options?.ownerUid),
  ]);

  const deletedForMeSet = readDeletedForMeIdSet();
  const existingMsgMap = new Map<string, ChatMessage>();
  for (const m of [...existingVaultMessages, ...(options?.liveMessages || [])]) {
    if (m?.messageId) existingMsgMap.set(m.messageId, m);
  }

  const existingCallIds = new Set<string>();
  for (const c of [...existingVaultCalls, ...(options?.liveCalls || [])]) {
    if (c?.callId) existingCallIds.add(c.callId);
  }

  const restoredMessageRecords: ChatMessage[] = [];
  const restoredMessageIds: string[] = [];
  const unhiddenDeletedForMeIds: string[] = [];
  let restoredVoiceNotes = 0;
  let skippedExistingMessages = 0;

  for (const candidate of parsed.messages) {
    const existing = existingMsgMap.get(candidate.messageId);
    const wasHiddenForMe = deletedForMeSet.has(candidate.messageId);

    // Strictly skip existing intact records so we NEVER duplicate or overwrite device history
    if (existing && !wasHiddenForMe) {
      skippedExistingMessages += 1;
      continue;
    }

    // Restore missing record (or un-hide a locally deleted-for-me record without duplicating)
    const cleanToSave: ChatMessage = existing
      ? {
          ...existing,
          deletedForUserIds: undefined,
        }
      : {
          ...candidate,
          deletedForUserIds: undefined,
        };

    const saved = await saveLocalFirstMessage(cleanToSave, options?.ownerUid);
    if (saved) {
      restoredMessageRecords.push(cleanToSave);
      restoredMessageIds.push(cleanToSave.messageId);
      existingMsgMap.set(cleanToSave.messageId, cleanToSave);
      if (wasHiddenForMe) {
        unhiddenDeletedForMeIds.push(cleanToSave.messageId);
      }
      if (cleanToSave.messageType === 'voice') {
        restoredVoiceNotes += 1;
      }
    }
  }

  if (unhiddenDeletedForMeIds.length > 0) {
    removeRestoredIdsFromDeletedForMe(unhiddenDeletedForMeIds);
  }

  const restoredCallRecords: CallRecord[] = [];
  const restoredCallIds: string[] = [];
  let skippedExistingCalls = 0;

  for (const candidateCall of parsed.calls) {
    // Strictly match unique callId so existing call logs are NEVER duplicated
    if (existingCallIds.has(candidateCall.callId)) {
      skippedExistingCalls += 1;
      continue;
    }
    const saved = await saveLocalFirstCall(candidateCall, options?.ownerUid);
    if (saved) {
      restoredCallRecords.push(candidateCall);
      restoredCallIds.push(candidateCall.callId);
      existingCallIds.add(candidateCall.callId);
    }
  }

  if (
    typeof window !== 'undefined' &&
    (restoredMessageRecords.length > 0 ||
      restoredCallRecords.length > 0 ||
      unhiddenDeletedForMeIds.length > 0)
  ) {
    try {
      window.dispatchEvent(
        new CustomEvent(PK_BACKUP_RESTORED_EVENT, {
          detail: {
            ownerUid: options?.ownerUid,
            restoredMessages: restoredMessageRecords,
            restoredCalls: restoredCallRecords,
            unhiddenDeletedForMeIds,
          },
        })
      );
    } catch {
      // Non-fatal
    }
  }

  return {
    ok: true,
    restoredMessages: restoredMessageRecords.length,
    restoredVoiceNotes,
    restoredCalls: restoredCallRecords.length,
    skippedExistingMessages,
    skippedExistingCalls,
    restoredMessageIds,
    restoredCallIds,
  };
}

export interface PkSimpleBackupBundle<TMsg = unknown, TVoice = unknown, TCall = unknown> {
  version: 1;
  createdAt: number;
  messages: TMsg[];
  voiceNotes: TVoice[];
  callLogs: TCall[];
}

/**
 * 1) செய்திகள், வாய்ஸ் நோட்டுகள் மற்றும் கால் பதிவுகளின் Backup தொகுப்பை உருவாக்குதல்
 */
export function pkCreateBackupBundle<TMsg = unknown, TVoice = unknown, TCall = unknown>({
  messages = [],
  voiceNotes = [],
  callLogs = [],
}: {
  messages?: TMsg[];
  voiceNotes?: TVoice[];
  callLogs?: TCall[];
} = {}): PkSimpleBackupBundle<TMsg, TVoice, TCall> {
  return {
    version: 1,
    createdAt: Date.now(),
    messages: Array.isArray(messages) ? messages : [],
    voiceNotes: Array.isArray(voiceNotes) ? voiceNotes : [],
    callLogs: Array.isArray(callLogs) ? callLogs : [],
  };
}

/**
 * 2) ID அடிப்படையில் இரட்டிப்பாகாமல் (no duplicates) Restore செய்தல்
 */
export function pkMergeRestoreUniqueById<
  T extends { id?: string | number; messageId?: string | number; callId?: string | number }
>(existingList: T[] = [], restoredList: T[] = []): T[] {
  const existing = Array.isArray(existingList) ? existingList : [];
  const incoming = Array.isArray(restoredList) ? restoredList : [];
  const seenIds = new Set(
    existing
      .map((item) => item && (item.id || item.messageId || item.callId))
      .filter(Boolean)
      .map(String)
  );

  const merged = [...existing];
  for (const item of incoming) {
    const id = item && (item.id || item.messageId || item.callId);
    if (!id) continue;
    const key = String(id);
    if (!seenIds.has(key)) {
      seenIds.add(key);
      merged.push(item);
    }
  }
  return merged;
}

declare global {
  interface Window {
    __pkBackupRestoreInit?: boolean;
    pkExportLocalBackup?: typeof exportLocalBackupBundle;
    pkRestoreLocalBackup?: typeof restoreFromBackupBundle;
    pkCreateBackupBundle?: typeof pkCreateBackupBundle;
    pkMergeRestoreUniqueById?: typeof pkMergeRestoreUniqueById;
  }
}

if (typeof window !== 'undefined') {
  window.pkExportLocalBackup = exportLocalBackupBundle;
  window.pkRestoreLocalBackup = restoreFromBackupBundle;
  if (!window.__pkBackupRestoreInit) {
    window.__pkBackupRestoreInit = true;
    window.pkCreateBackupBundle = pkCreateBackupBundle;
    window.pkMergeRestoreUniqueById = pkMergeRestoreUniqueById;
  }
}
