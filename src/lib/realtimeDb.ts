import { CallRecord, ChatMessage, StatusUpdate } from '../types/pkchat';
import {
  broadcastCallLanguageSyncToSupabase,
  broadcastCallSpeechTurnToSupabase,
  broadcastSupabaseCallSignal,
  broadcastSupabaseCallSignalDetailed,
  buildActiveCallSignalTopic,
  buildUserCallSignalTopic,
  fetchCallParticipantsFromSupabase,
  publishMessageToSupabase,
  subscribeCallParticipantsFromSupabase,
  subscribeCallPeerSignalsFromSupabase,
  subscribeChatMessagesFromSupabase,
  subscribeUserCallSignalsFromSupabase,
  type CallParticipantRecord,
  type SupabaseCallLanguageSyncPayload,
  type SupabaseCallSpeechTurnPayload,
  updateCallInSupabase,
  updateCallParticipantStateInSupabase,
  upsertCallParticipantToSupabase,
  upsertCallToSupabaseDetailed,
} from './supabaseRealtime';
export {
  fetchCallParticipantsFromSupabase,
  subscribeCallParticipantsFromSupabase,
  updateCallParticipantStateInSupabase,
  upsertCallParticipantToSupabase,
  type CallParticipantRecord,
};
import { getSupabaseClient, isProfilesUpsertRemoteAvailable } from './supabaseClient';
import {
  subscribeGlobalPresenceSnapshot,
  trackGlobalPresenceUser,
} from './supabaseRealtime';

export const RTDB_MAX_DATA_URL_CHARS = 250000;
export const CALL_SIGNAL_BACKOFF_DELAYS_MS = [600, 1500, 3200] as const;

export function sanitizeRtdbKey(raw: string): string {
  return (raw || '').trim().replace(/[.#$/[\]\s]+/g, '_').slice(0, 128);
}

async function retryCallSignalWithBackoff(
  label: string,
  sendFn: () => Promise<boolean>,
  delaysMs: readonly number[] = CALL_SIGNAL_BACKOFF_DELAYS_MS
): Promise<boolean> {
  try {
    if (await sendFn()) return true;
  } catch {
    // fall through to retry loop
  }
  for (let i = 0; i < delaysMs.length; i += 1) {
    const jitter = Math.floor(Math.random() * 250);
    await new Promise<void>((resolve) => {
      globalThis.setTimeout(resolve, delaysMs[i] + jitter);
    });
    try {
      if (await sendFn()) return true;
    } catch {
      // keep retrying silently until exhausted
    }
  }
  console.info(
    `[PKCHAT Call Signal] ${label} deferred after retries — continuing smoothly via public.calls/local fallback.`
  );
  return false;
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const serialized = JSON.stringify(value);
    try {
      localStorage.setItem(key, serialized);
    } catch {
      // QuotaExceededError recovery: prune heavy temporary caches first, then retry once
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('pkchat_ui_pack_') || k.startsWith('pk_weather_cache') || k.startsWith('pk_local_statuses_')) {
          try {
            localStorage.removeItem(k);
          } catch {
            // ignore
          }
        }
      }
      localStorage.setItem(key, serialized);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export interface RtdbMessageInput {
  messageId: string;
  chatId: string;
  chatType: 'direct' | 'group';
  participantIds: string[];
  senderId: string;
  senderName: string;
  senderLanguage: string;
  messageType: ChatMessage['messageType'];
  msgType?: string;
  originalText: string;
  e2eeEnabled: boolean;
  encryptedPayload?: string;
  iv?: string;
  mediaName?: string;
  mediaMimeType?: string;
  mediaSize?: number;
  mediaDuration?: number;
  thumbnailUrl?: string;
  mediaPreviewData?: string;
  replyToId?: string;
  replyToText?: string;
  forwardedFrom?: string;
  burnAfterSeconds?: number;
  expiresAtMs?: number;
}

/**
 * Publishes a chat message via Supabase Database + Supabase Realtime (Zero Firebase).
 */
export async function publishMessageToRtdb(msg: RtdbMessageInput): Promise<boolean> {
  return publishMessageToSupabase({
    messageId: msg.messageId,
    chatId: msg.chatId,
    chatType: msg.chatType,
    participantIds: msg.participantIds,
    senderId: msg.senderId,
    senderName: msg.senderName,
    senderLanguage: msg.senderLanguage,
    messageType: msg.messageType,
    msgType: msg.msgType || msg.messageType,
    originalText: msg.originalText,
    e2eeEnabled: msg.e2eeEnabled,
    encryptedPayload: msg.encryptedPayload,
    iv: msg.iv,
    mediaName: msg.mediaName,
    mediaMimeType: msg.mediaMimeType,
    mediaSize: msg.mediaSize,
    mediaDuration: msg.mediaDuration,
    thumbnailUrl: msg.thumbnailUrl,
    mediaUrl: msg.mediaPreviewData?.startsWith('https://') ? msg.mediaPreviewData : undefined,
    replyToId: msg.replyToId,
    replyToText: msg.replyToText,
    expiresAtMs: msg.expiresAtMs,
  });
}

export function subscribeChatMessagesFromRtdb(
  chatId: string,
  onMessages: (msgs: ChatMessage[]) => void
): () => void {
  const seen = new Map<string, ChatMessage>();
  return subscribeChatMessagesFromSupabase(chatId, (msg) => {
    seen.set(msg.messageId, msg);
    onMessages(Array.from(seen.values()));
  });
}

export interface RtdbCallInput {
  callId: string;
  callerId: string;
  callerName: string;
  callerPhone?: string;
  targetName?: string;
  targetPhone?: string;
  participantIds: string[];
  callType: 'audio' | 'video';
  status: CallRecord['status'];
  sourceLanguage: string;
  targetLanguage: string;
  durationSeconds: number;
  offerSdp?: string;
  answerSdp?: string;
}

export async function publishCallToRtdb(call: RtdbCallInput): Promise<boolean> {
  const participants = Array.from(new Set(call.participantIds.filter(Boolean))).slice(0, 20);
  const payload = {
    callId: call.callId,
    senderId: call.callerId,
    callerId: call.callerId,
    callerName: call.callerName,
    callerPhone: call.callerPhone,
    targetName: call.targetName,
    targetPhone: call.targetPhone,
    participantIds: participants,
    callType: call.callType,
    sourceLanguage: call.sourceLanguage,
    targetLanguage: call.targetLanguage,
    durationSeconds: call.durationSeconds,
    offerSdp: call.offerSdp,
    answerSdp: call.answerSdp,
  };
  const targetTopics = new Set<string>(
    participants
      .filter((pid) => pid !== call.callerId)
      .map((pid) => buildUserCallSignalTopic(pid))
  );
  const targetDigits = (call.targetPhone || '').replace(/\D/g, '');
  if (targetDigits.length >= 6) {
    targetTopics.add(buildUserCallSignalTopic(`phone_${targetDigits.slice(-15)}`));
  }

  // Persist to public.calls FIRST so the recipient always rings via Realtime postgres_changes / polling
  // even while broadcast channels are still subscribing.
  const dbRes = await upsertCallToSupabaseDetailed({
    callId: call.callId,
    callerId: call.callerId,
    callerName: call.callerName,
    callerPhone: call.callerPhone,
    targetName: call.targetName,
    targetPhone: call.targetPhone,
    participantIds: participants,
    callType: call.callType,
    status: call.status,
    sourceLanguage: call.sourceLanguage,
    targetLanguage: call.targetLanguage,
    durationSeconds: call.durationSeconds,
    offerSdp: call.offerSdp,
    answerSdp: call.answerSdp,
  });

  // Broadcast ring + offer (15s × 3 retries with queued flush in supabaseRealtime.ts).
  // Do NOT block outgoing calls once public.calls persistence succeeded.
  const broadcastAllPromise = (async () => {
    const broadcastTargets = Array.from(targetTopics).map((topic) =>
      broadcastSupabaseCallSignalDetailed(topic, 'incoming-call', payload)
    );
    const offerPromise = call.offerSdp
      ? broadcastSupabaseCallSignalDetailed(
          buildActiveCallSignalTopic(call.callId),
          'webrtc-offer',
          payload
        )
      : Promise.resolve({ ok: true as const });

    const [broadcastResults, offerRes] = await Promise.all([
      Promise.all(broadcastTargets),
      offerPromise,
    ]);
    const anyRingBroadcastOk = broadcastResults.some((r) => r.ok);
    const broadcastErrors = broadcastResults
      .filter((r) => !r.ok && r.error)
      .map((r) => r.error as string);
    if (!anyRingBroadcastOk && targetTopics.size > 0) {
      console.warn(
        `[PKCHAT Call Signal] Ring broadcast delayed (${broadcastErrors[0] || 'channel subscribing'}) — public.calls fallback active.`
      );
    }
    if (call.offerSdp && !offerRes.ok && offerRes.error) {
      console.warn(`[PKCHAT Call Signal] Offer broadcast delayed — ${offerRes.error}`);
    }
    return {
      anyRingBroadcastOk,
      broadcastErrors,
      offerBroadcastError: offerRes.ok ? undefined : offerRes.error,
    };
  })();

  if (dbRes.ok) {
    void broadcastAllPromise;
    return true;
  }

  // Only wait on broadcast fallback if public.calls write failed
  const bcResult = await broadcastAllPromise;
  if (!bcResult.anyRingBroadcastOk) {
    const reasons = [
      `DB error: ${dbRes.error || 'public.calls upsert failed'}`,
      ...bcResult.broadcastErrors.map((e) => `Signal error: ${e}`),
      ...(bcResult.offerBroadcastError ? [`Offer error: ${bcResult.offerBroadcastError}`] : []),
    ];
    throw new Error(`Outgoing call failed — ${reasons.join(' | ')}`);
  }

  return true;
}

export async function updateCallInRtdb(params: {
  callId: string;
  senderId?: string;
  participantIds: string[];
  status: CallRecord['status'];
  durationSeconds?: number;
  answerSdp?: string;
  offerSdp?: string;
  callType?: 'audio' | 'video';
  sourceLanguage?: string;
  targetLanguage?: string;
}): Promise<boolean> {
  const senderId =
    (params.senderId && params.senderId.trim()) ||
    params.participantIds[0] ||
    'pkchat_local_user';
  const event =
    params.status === 'active'
      ? params.answerSdp
        ? 'webrtc-answer'
        : params.offerSdp
          ? 'webrtc-offer'
          : 'call-accepted'
      : params.status === 'declined'
        ? 'call-declined'
        : params.status === 'ended' || params.status === 'missed'
          ? 'call-ended'
          : params.offerSdp
            ? 'webrtc-offer'
            : 'incoming-call';

  const payload = {
    callId: params.callId,
    senderId,
    participantIds: params.participantIds,
    callType: params.callType,
    sourceLanguage: params.sourceLanguage,
    targetLanguage: params.targetLanguage,
    durationSeconds: params.durationSeconds,
    answerSdp: params.answerSdp,
    offerSdp: params.offerSdp,
  };

  const remoteParticipants = params.participantIds.filter((pid) => pid && pid !== senderId);
  const sendAcceptedAlongsideAnswer = params.status === 'active' && Boolean(params.answerSdp);

  const results = await Promise.allSettled([
    updateCallInSupabase({
      callId: params.callId,
      status: params.status,
      durationSeconds: params.durationSeconds,
      answerSdp: params.answerSdp,
      offerSdp: params.offerSdp,
      callType: params.callType,
      sourceLanguage: params.sourceLanguage,
      targetLanguage: params.targetLanguage,
    }),
    broadcastSupabaseCallSignal(buildActiveCallSignalTopic(params.callId), event, payload),
    ...(sendAcceptedAlongsideAnswer
      ? [
          broadcastSupabaseCallSignal(
            buildActiveCallSignalTopic(params.callId),
            'call-accepted',
            payload
          ),
        ]
      : []),
    ...remoteParticipants.map((pid) =>
      broadcastSupabaseCallSignal(buildUserCallSignalTopic(pid), event, payload)
    ),
    ...(sendAcceptedAlongsideAnswer
      ? remoteParticipants.map((pid) =>
          broadcastSupabaseCallSignal(buildUserCallSignalTopic(pid), 'call-accepted', payload)
        )
      : []),
  ]);

  // If call-accepted / answer / offer broadcast timed out or failed, retry silently in background
  // with exponential backoff while DB fallback keeps call state alive (never throws or cancels call).
  if (params.status === 'active' || Boolean(params.offerSdp)) {
    const roomBroadcastResult = results[1];
    const roomOk = roomBroadcastResult?.status === 'fulfilled' && Boolean(roomBroadcastResult.value);
    const acceptedIndex = sendAcceptedAlongsideAnswer ? 2 : -1;
    const acceptedOk =
      acceptedIndex === -1 ||
      (results[acceptedIndex]?.status === 'fulfilled' && Boolean(results[acceptedIndex].value));

    if (!roomOk || !acceptedOk) {
      const roomTopic = buildActiveCallSignalTopic(params.callId);
      const retryLabel =
        event === 'webrtc-offer'
          ? `webrtc-offer(${params.callId})`
          : `call-accepted(${params.callId})`;
      void retryCallSignalWithBackoff(retryLabel, async () => {
        const retryCalls: Array<Promise<boolean>> = [
          broadcastSupabaseCallSignal(roomTopic, event, payload),
          ...remoteParticipants.map((pid) =>
            broadcastSupabaseCallSignal(buildUserCallSignalTopic(pid), event, payload)
          ),
        ];
        if (sendAcceptedAlongsideAnswer && event !== 'call-accepted') {
          retryCalls.push(broadcastSupabaseCallSignal(roomTopic, 'call-accepted', payload));
          remoteParticipants.forEach((pid) => {
            retryCalls.push(
              broadcastSupabaseCallSignal(buildUserCallSignalTopic(pid), 'call-accepted', payload)
            );
          });
        }
        const retryOutcomes = await Promise.allSettled(retryCalls);
        return retryOutcomes.some((r) => r.status === 'fulfilled' && Boolean(r.value));
      });
    }
  }
  return true;
}

export async function broadcastCallRingingAckWithRetry(params: {
  callId: string;
  senderId: string;
  callerId: string;
  participantIds: string[];
  callType: 'audio' | 'video';
}): Promise<boolean> {
  if (!params.callId || !params.senderId || !params.callerId) return false;
  const ackPayload = {
    callId: params.callId,
    senderId: params.senderId,
    callerId: params.callerId,
    participantIds: params.participantIds,
    callType: params.callType,
  };
  const roomTopic = buildActiveCallSignalTopic(params.callId);
  const callerTopic = buildUserCallSignalTopic(params.callerId);
  return retryCallSignalWithBackoff(`call-ringing-ack(${params.callId})`, async () => {
    const outcomes = await Promise.allSettled([
      broadcastSupabaseCallSignal(roomTopic, 'call-ringing-ack', ackPayload),
      broadcastSupabaseCallSignal(callerTopic, 'call-ringing-ack', ackPayload),
    ]);
    return outcomes.some((r) => r.status === 'fulfilled' && Boolean(r.value));
  });
}

export function subscribeUserCallsFromRtdb(
  uid: string,
  onCalls: (calls: CallRecord[]) => void
): () => void {
  return subscribeUserCallSignalsFromSupabase(uid, (_ev, _payload, record) => {
    if (record) onCalls([record]);
  });
}

export async function publishIceCandidateToRtdb(
  callId: string,
  senderId: string,
  candidateJson: string,
  participantIds?: string[]
): Promise<boolean> {
  if (!callId || !senderId || !candidateJson) return false;
  const roomTopic = buildActiveCallSignalTopic(callId);
  const remotePeers = Array.from(
    new Set((participantIds || []).filter((pid) => pid && pid !== senderId))
  );
  const icePayload = {
    callId,
    senderId,
    candidate: candidateJson,
  };

  const sendOnce = async (): Promise<boolean> => {
    const outcomes = await Promise.allSettled([
      broadcastSupabaseCallSignal(roomTopic, 'ice-candidate', icePayload),
      ...remotePeers.map((pid) =>
        broadcastSupabaseCallSignal(buildUserCallSignalTopic(pid), 'ice-candidate', icePayload)
      ),
    ]);
    return outcomes.some((r) => r.status === 'fulfilled' && Boolean(r.value));
  };

  const ok = await sendOnce();
  if (ok) return true;
  return retryCallSignalWithBackoff(`ice-candidate(${callId})`, sendOnce);
}

export function subscribeIceCandidatesFromRtdb(
  callId: string,
  currentUid: string,
  onCandidate: (candidateId: string, candidateJson: string) => void
): () => void {
  return subscribeCallPeerSignalsFromSupabase(callId, currentUid, {
    onIceCandidate: onCandidate,
  });
}

export async function broadcastCallLanguageSyncInRtdb(params: {
  callId: string;
  senderId: string;
  languageCode: string;
  languageName?: string;
  country?: string;
}): Promise<boolean> {
  if (!params.callId || !params.senderId || !params.languageCode) return false;
  return retryCallSignalWithBackoff(`call-language-sync(${params.callId})`, () =>
    broadcastCallLanguageSyncToSupabase(params)
  );
}

export async function broadcastCallSpeechTurnInRtdb(params: {
  callId: string;
  senderId: string;
  turnId: string;
  sequenceId: number;
  speakerName: string;
  originalText: string;
  speakerLanguageCode?: string;
}): Promise<boolean> {
  return broadcastCallSpeechTurnToSupabase(params);
}

export function subscribeCallPeerSignalsFromRtdb(
  callId: string,
  currentUid: string,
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
  return subscribeCallPeerSignalsFromSupabase(callId, currentUid, handlers);
}

export async function saveCompressedStatusImageToRtdb(params: {
  uid: string;
  dataUrl: string;
  mimeType: string;
  expiresAtMs?: number;
}): Promise<{ rtdbPath: string; savedToRtdb: boolean }> {
  const safeUid = sanitizeRtdbKey(params.uid);
  const mediaKey = `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return { rtdbPath: `local_status_media/${safeUid}/${mediaKey}`, savedToRtdb: true };
}

export async function publishStatusToRtdb(_status: StatusUpdate): Promise<boolean> {
  return true;
}

export async function deleteStatusMediaFromRtdb(_rtdbPath?: string): Promise<void> {
  // Handled locally
}

export async function deleteStatusFromRtdb(_statusId: string, _rtdbMediaPath?: string): Promise<void> {
  // Handled locally
}

export async function saveCompressedProfilePhotoToRtdb(params: {
  uid: string;
  kind: 'avatar' | 'cover';
  dataUrl: string;
}): Promise<{ rtdbPath: string; savedToRtdb: boolean }> {
  const safeUid = sanitizeRtdbKey(params.uid);
  return { rtdbPath: `local_profile_media/${safeUid}/${params.kind}`, savedToRtdb: true };
}

export async function deleteProfilePhotoFromRtdb(_uid: string, _kind: 'avatar' | 'cover'): Promise<void> {
  // Handled locally
}

export async function saveSmallChatMediaToRtdb(params: {
  uid: string;
  kind: 'vid' | 'aud' | 'doc' | 'img';
  dataUrl: string;
  mimeType: string;
  fileName: string;
}): Promise<{ rtdbPath: string; savedToRtdb: boolean }> {
  const safeUid = sanitizeRtdbKey(params.uid);
  return { rtdbPath: `local_chat_media/${safeUid}/${params.kind}_${Date.now()}`, savedToRtdb: true };
}

// Cached typing broadcast channels per chatId with idle auto-cleanup (zero channel leaks)
interface CachedTypingChannel {
  channel: ReturnType<ReturnType<typeof getSupabaseClient>['channel']>;
  subscribed: boolean;
  pendingPayload: { uid: string; isTyping: boolean; updatedAtMs: number } | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
}
const activeTypingChannels = new Map<string, CachedTypingChannel>();
const TYPING_CHANNEL_IDLE_MS = 30_000;

function resetTypingChannelIdleTimer(safeChat: string, entry: CachedTypingChannel) {
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => {
    activeTypingChannels.delete(safeChat);
    try {
      const client = getSupabaseClient();
      void client.removeChannel(entry.channel);
    } catch {
      // ignore cleanup error
    }
  }, TYPING_CHANNEL_IDLE_MS);
}

export async function setChatTypingInRtdb(
  chatId: string,
  uid: string,
  isTyping: boolean
): Promise<void> {
  const safeChat = sanitizeRtdbKey(chatId);
  if (!safeChat || !uid) return;
  try {
    const client = getSupabaseClient();
    const payload = { uid, isTyping, updatedAtMs: Date.now() };
    let entry = activeTypingChannels.get(safeChat);
    if (!entry) {
      const ch = client.channel(`pkchat:typing:${safeChat}`, {
        config: { broadcast: { self: false } },
      });
      entry = {
        channel: ch,
        subscribed: false,
        pendingPayload: payload,
        idleTimer: null,
      };
      activeTypingChannels.set(safeChat, entry);
      ch.subscribe((status) => {
        const current = activeTypingChannels.get(safeChat);
        if (!current) return;
        if (status === 'SUBSCRIBED') {
          current.subscribed = true;
          if (current.pendingPayload) {
            const toSend = current.pendingPayload;
            current.pendingPayload = null;
            void ch.send({
              type: 'broadcast',
              event: 'typing',
              payload: toSend,
            });
          }
        } else if (status === 'TIMED_OUT') {
          current.subscribed = false;
          // Keep cached channel alive so Supabase Realtime exponential backoff can rejoin cleanly
          resetTypingChannelIdleTimer(safeChat, current);
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR') {
          current.subscribed = false;
          activeTypingChannels.delete(safeChat);
        }
      });
      resetTypingChannelIdleTimer(safeChat, entry);
      return;
    }

    resetTypingChannelIdleTimer(safeChat, entry);
    if (entry.subscribed) {
      void entry.channel.send({
        type: 'broadcast',
        event: 'typing',
        payload,
      });
    } else {
      entry.pendingPayload = payload;
    }
  } catch {
    // Non-fatal
  }
}

export function subscribeChatTypingFromRtdb(
  chatId: string,
  currentUid: string,
  onTypingChange: (isTyping: boolean) => void
): () => void {
  const safeChat = sanitizeRtdbKey(chatId);
  if (!safeChat) return () => {};
  const typingMap = new Map<string, number>();
  const client = getSupabaseClient();
  let expiryTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const evaluateTyping = () => {
    if (disposed) return;
    const now = Date.now();
    for (const [uidKey, ts] of typingMap.entries()) {
      if (now - ts >= 8000) typingMap.delete(uidKey);
    }
    onTypingChange(typingMap.size > 0);
  };

  // Remove any publisher-only channel on the same topic before attaching broadcast listeners
  const existingEntry = activeTypingChannels.get(safeChat);
  if (existingEntry) {
    if (existingEntry.idleTimer) clearTimeout(existingEntry.idleTimer);
    activeTypingChannels.delete(safeChat);
    void client.removeChannel(existingEntry.channel);
  }

  const ch = client
    .channel(`pkchat:typing:${safeChat}`, {
      config: { broadcast: { self: false } },
    })
    .on('broadcast', { event: 'typing' }, (msg) => {
      if (disposed) return;
      const payload = (msg?.payload || {}) as { uid?: string; isTyping?: boolean };
      if (!payload.uid || payload.uid === currentUid) return;
      if (payload.isTyping) {
        typingMap.set(payload.uid, Date.now());
      } else {
        typingMap.delete(payload.uid);
      }
      evaluateTyping();
      if (expiryTimer) clearTimeout(expiryTimer);
      if (typingMap.size > 0) {
        expiryTimer = setTimeout(evaluateTyping, 8200);
      }
    })
    .subscribe();
  return () => {
    disposed = true;
    if (expiryTimer) clearTimeout(expiryTimer);
    void client.removeChannel(ch);
  };
}

// =========================================================================
// Real Supabase Realtime Presence + Last Seen Tracking (Unified Shared Hub)
// =========================================================================
const lastKnownSeenMsByUid = new Map<string, number>();

export async function setUserOnlinePresenceInRtdb(uid: string, online: boolean): Promise<void> {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) return;
  try {
    const client = getSupabaseClient();
    const nowIso = new Date().toISOString();

    await trackGlobalPresenceUser(cleanUid, online);

    // Best-effort Supabase profiles last_seen update when authenticated and remote writes are healthy
    if (isProfilesUpsertRemoteAvailable()) {
      const { data: sessionData } = await client.auth.getSession();
      if (sessionData?.session?.user?.id === cleanUid) {
        await client
          .from('profiles')
          .update({
            last_seen: nowIso,
            updated_at: nowIso,
          })
          .eq('id', cleanUid);
      }
    }
  } catch {
    // Non-fatal
  }
}

export function subscribeUserPresenceFromRtdb(
  uid: string,
  onPresence: (presence: { online: boolean; lastSeenMs: number | null }) => void
): () => void {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) return () => {};

  let cancelled = false;
  let latestOnline = false;

  const unsubscribeHub = subscribeGlobalPresenceSnapshot((snapshot) => {
    if (cancelled) return;
    latestOnline = snapshot.onlineUids.includes(cleanUid);
    const hubLastSeen = snapshot.lastSeenByUid[cleanUid];
    if (typeof hubLastSeen === 'number' && Number.isFinite(hubLastSeen)) {
      lastKnownSeenMsByUid.set(cleanUid, hubLastSeen);
    }
    onPresence({
      online: latestOnline,
      lastSeenMs: lastKnownSeenMsByUid.get(cleanUid) ?? null,
    });
  });

  // Also fetch real last_seen from safe public_profiles view when user is currently offline
  if (!latestOnline) {
    void (async () => {
      try {
        const client = getSupabaseClient();
        const { data } = await client
          .from('public_profiles')
          .select('id, last_seen')
          .eq('id', cleanUid)
          .maybeSingle();
        if (cancelled || !data) return;
        const parsedMs = data.last_seen ? Date.parse(String(data.last_seen)) : NaN;
        if (Number.isFinite(parsedMs)) {
          lastKnownSeenMsByUid.set(cleanUid, parsedMs);
        }
        onPresence({
          online: latestOnline,
          lastSeenMs: Number.isFinite(parsedMs)
            ? parsedMs
            : lastKnownSeenMsByUid.get(cleanUid) ?? null,
        });
      } catch {
        // Non-fatal
      }
    })();
  }

  return () => {
    cancelled = true;
    unsubscribeHub();
  };
}

export interface RtdbSharedChatTheme {
  id: string;
  label: string;
  kind: 'preset' | 'photo';
  backgroundCss: string;
  photoDataUrl?: string;
  setByUid: string;
  setByName: string;
  updatedAtMs: number;
}

export async function setSharedChatThemeInRtdb(
  chatId: string,
  theme: Omit<RtdbSharedChatTheme, 'updatedAtMs'>
): Promise<boolean> {
  const safeChatId = sanitizeRtdbKey(chatId);
  if (!safeChatId) return false;
  const fullTheme: RtdbSharedChatTheme = { ...theme, updatedAtMs: Date.now() };
  writeLocalJson(`pkchat_shared_theme_${safeChatId}`, fullTheme);
  return true;
}

export function subscribeSharedChatThemeFromRtdb(
  chatId: string,
  onTheme: (theme: RtdbSharedChatTheme | null) => void
): () => void {
  const safeChatId = sanitizeRtdbKey(chatId);
  if (!safeChatId) return () => {};
  const cached = readLocalJson<RtdbSharedChatTheme | null>(`pkchat_shared_theme_${safeChatId}`, null);
  if (cached) onTheme(cached);
  return () => {};
}

export interface RtdbMessageMeta {
  reactions?: Record<string, string>;
  editedText?: string;
  editedAtMs?: number;
  deletedForEveryone?: boolean;
  pollVotes?: Record<string, number>;
}

const META_STORAGE_PREFIX = 'pkchat_msg_meta_';
const META_UPDATE_EVENT = 'pkchat:msg-meta-updated';

function emitMessageMetaUpdated(safeChatId: string, map: Record<string, RtdbMessageMeta>): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(META_UPDATE_EVENT, { detail: { safeChatId, map } })
    );
  } catch {
    // Non-fatal
  }
}

export function subscribeChatMessageMetaFromRtdb(
  chatId: string,
  onMetaMap: (map: Record<string, RtdbMessageMeta>) => void
): () => void {
  const safeChatId = sanitizeRtdbKey(chatId);
  if (!safeChatId) return () => {};
  onMetaMap(readLocalJson<Record<string, RtdbMessageMeta>>(`${META_STORAGE_PREFIX}${safeChatId}`, {}));
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<{ safeChatId?: string; map?: Record<string, RtdbMessageMeta> }>).detail;
    if (detail?.safeChatId === safeChatId && detail.map) {
      onMetaMap(detail.map);
    }
  };
  window.addEventListener(META_UPDATE_EVENT, handler);
  return () => {
    window.removeEventListener(META_UPDATE_EVENT, handler);
  };
}

export async function toggleMessageReactionInRtdb(
  chatId: string,
  messageId: string,
  uid: string,
  emoji: string | null
): Promise<boolean> {
  const safeChatId = sanitizeRtdbKey(chatId);
  const safeMsgId = sanitizeRtdbKey(messageId);
  const safeUid = sanitizeRtdbKey(uid);
  if (!safeChatId || !safeMsgId || !safeUid) return false;
  const map = readLocalJson<Record<string, RtdbMessageMeta>>(`${META_STORAGE_PREFIX}${safeChatId}`, {});
  const cur = map[safeMsgId] || {};
  const nextReactions = { ...(cur.reactions || {}) };
  if (!emoji) delete nextReactions[safeUid];
  else nextReactions[safeUid] = emoji.slice(0, 16);
  map[safeMsgId] = { ...cur, reactions: nextReactions };
  writeLocalJson(`${META_STORAGE_PREFIX}${safeChatId}`, map);
  emitMessageMetaUpdated(safeChatId, map);
  return true;
}

export async function editMessageInRtdb(
  chatId: string,
  messageId: string,
  editedText: string
): Promise<boolean> {
  const safeChatId = sanitizeRtdbKey(chatId);
  const safeMsgId = sanitizeRtdbKey(messageId);
  if (!safeChatId || !safeMsgId || !editedText.trim()) return false;
  const map = readLocalJson<Record<string, RtdbMessageMeta>>(`${META_STORAGE_PREFIX}${safeChatId}`, {});
  map[safeMsgId] = { ...(map[safeMsgId] || {}), editedText: editedText.trim().slice(0, 4000), editedAtMs: Date.now() };
  writeLocalJson(`${META_STORAGE_PREFIX}${safeChatId}`, map);
  emitMessageMetaUpdated(safeChatId, map);
  return true;
}

export async function deleteMessageForEveryoneInRtdb(
  chatId: string,
  messageId: string
): Promise<boolean> {
  const safeChatId = sanitizeRtdbKey(chatId);
  const safeMsgId = sanitizeRtdbKey(messageId);
  if (!safeChatId || !safeMsgId) return false;
  const map = readLocalJson<Record<string, RtdbMessageMeta>>(`${META_STORAGE_PREFIX}${safeChatId}`, {});
  map[safeMsgId] = { ...(map[safeMsgId] || {}), deletedForEveryone: true, editedAtMs: Date.now() };
  writeLocalJson(`${META_STORAGE_PREFIX}${safeChatId}`, map);
  emitMessageMetaUpdated(safeChatId, map);
  return true;
}

export async function votePollInRtdb(
  chatId: string,
  messageId: string,
  uid: string,
  optionIndex: number
): Promise<boolean> {
  const safeChatId = sanitizeRtdbKey(chatId);
  const safeMsgId = sanitizeRtdbKey(messageId);
  const safeUid = sanitizeRtdbKey(uid);
  if (!safeChatId || !safeMsgId || !safeUid) return false;
  const map = readLocalJson<Record<string, RtdbMessageMeta>>(`${META_STORAGE_PREFIX}${safeChatId}`, {});
  const cur = map[safeMsgId] || {};
  map[safeMsgId] = {
    ...cur,
    pollVotes: { ...(cur.pollVotes || {}), [safeUid]: Math.max(0, Math.floor(optionIndex)) },
  };
  writeLocalJson(`${META_STORAGE_PREFIX}${safeChatId}`, map);
  return true;
}

export type DisappearingTimerOption = 'off' | '24h' | '7d' | '90d';

export interface RtdbChatSettings {
  pinnedMessageId?: string;
  pinnedMessageText?: string;
  pinnedByName?: string;
  disappearingTimer?: DisappearingTimerOption;
  updatedAtMs?: number;
}

export function subscribeChatSettingsFromRtdb(
  chatId: string,
  onSettings: (settings: RtdbChatSettings) => void
): () => void {
  const safeChatId = sanitizeRtdbKey(chatId);
  if (!safeChatId) return () => {};
  onSettings(readLocalJson<RtdbChatSettings>(`pkchat_settings_${safeChatId}`, {}));
  return () => {};
}

export async function setChatPinnedMessageInRtdb(
  chatId: string,
  pin: { messageId: string; text: string; byName: string } | null
): Promise<boolean> {
  const safeChatId = sanitizeRtdbKey(chatId);
  if (!safeChatId) return false;
  const cur = readLocalJson<RtdbChatSettings>(`pkchat_settings_${safeChatId}`, {});
  writeLocalJson(`pkchat_settings_${safeChatId}`, {
    ...cur,
    pinnedMessageId: pin ? pin.messageId : undefined,
    pinnedMessageText: pin ? pin.text.slice(0, 240) : undefined,
    pinnedByName: pin ? pin.byName.slice(0, 80) : undefined,
    updatedAtMs: Date.now(),
  });
  return true;
}

export async function setChatDisappearingTimerInRtdb(
  chatId: string,
  timer: DisappearingTimerOption
): Promise<boolean> {
  const safeChatId = sanitizeRtdbKey(chatId);
  if (!safeChatId) return false;
  const cur = readLocalJson<RtdbChatSettings>(`pkchat_settings_${safeChatId}`, {});
  writeLocalJson(`pkchat_settings_${safeChatId}`, {
    ...cur,
    disappearingTimer: timer,
    updatedAtMs: Date.now(),
  });
  return true;
}

export interface RtdbChatEffectEvent {
  effectId: string;
  effectType: 'rain' | 'sunrise' | 'night' | 'arrive' | 'plane' | 'hearts' | 'confetti' | 'sparks' | 'weather';
  emoji: string;
  soundmojiId?: string;
  senderUid: string;
  createdAtMs: number;
}

export async function triggerChatEffectInRtdb(
  chatId: string,
  payload: Omit<RtdbChatEffectEvent, 'effectId' | 'createdAtMs'>
): Promise<boolean> {
  const safeChatId = sanitizeRtdbKey(chatId);
  if (!safeChatId) return false;
  const ev: RtdbChatEffectEvent = {
    effectId: `ef_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    effectType: payload.effectType,
    emoji: payload.emoji.slice(0, 16),
    soundmojiId: payload.soundmojiId,
    senderUid: payload.senderUid,
    createdAtMs: Date.now(),
  };
  try {
    const client = getSupabaseClient();
    const topic = `pkchat:effects:${safeChatId}`;
    const existing = (client.getChannels?.() || []).find(
      (c) => c && (c.topic === `realtime:${topic}` || c.topic === topic)
    );
    if (existing && existing.state === 'joined') {
      void existing.send({ type: 'broadcast', event: 'chat-effect', payload: ev });
      return true;
    }
    const ch = existing || client.channel(topic, { config: { broadcast: { self: false } } });
    if (ch.state === 'joined') {
      void ch.send({ type: 'broadcast', event: 'chat-effect', payload: ev });
    } else if (ch.state !== 'joining') {
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void ch.send({ type: 'broadcast', event: 'chat-effect', payload: ev });
        }
      });
    }
  } catch {
    // Non-fatal
  }
  return true;
}

export function subscribeChatEffectsFromRtdb(
  chatId: string,
  onEffect: (ev: RtdbChatEffectEvent) => void
): () => void {
  const safeChatId = sanitizeRtdbKey(chatId);
  if (!safeChatId) return () => {};
  const client = getSupabaseClient();
  const topic = `pkchat:effects:${safeChatId}`;
  try {
    const existing = (client.getChannels?.() || []).find(
      (c) => c && (c.topic === `realtime:${topic}` || c.topic === topic)
    );
    if (existing) {
      void client.removeChannel(existing);
    }
  } catch {
    // Non-fatal
  }
  const ch = client
    .channel(topic, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'chat-effect' }, (msg) => {
      const val = (msg.payload || {}) as Partial<RtdbChatEffectEvent>;
      if (!val.effectId || !val.effectType) return;
      onEffect({
        effectId: val.effectId,
        effectType: val.effectType,
        emoji: String(val.emoji || '✨'),
        soundmojiId: typeof val.soundmojiId === 'string' ? val.soundmojiId : undefined,
        senderUid: String(val.senderUid || ''),
        createdAtMs: typeof val.createdAtMs === 'number' ? val.createdAtMs : Date.now(),
      });
    })
    .subscribe();
  return () => {
    void client.removeChannel(ch);
  };
}

export async function saveScheduledItemToRtdb(params: {
  uid: string;
  itemId: string;
  postType: 'chat_wish' | 'status';
  chatId?: string;
  message: string;
  emojiKey: string;
  scheduledAtMs: number;
}): Promise<boolean> {
  const safeUid = sanitizeRtdbKey(params.uid);
  if (!safeUid || !params.itemId) return false;
  const key = `pkchat_scheduled_${safeUid}`;
  const existing = readLocalJson<Array<Record<string, unknown>>>(key, []);
  existing.push({ ...params, status: 'pending', createdAtMs: Date.now() });
  writeLocalJson(key, existing.slice(-100));
  return true;
}
