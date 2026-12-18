import type { CallRecord } from '../types/pkchat';

/**
 * Monotonic lifecycle rank so call state transitions never regress due to
 * device clock skew between caller and receiver.
 */
const CALL_STATUS_RANK: Record<CallRecord['status'], number> = {
  ringing: 0,
  active: 1,
  declined: 2,
  missed: 2,
  ended: 2,
};

export function callTimestampToMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    try {
      const ms = (value as { toMillis: () => number }).toMillis();
      return Number.isFinite(ms) ? ms : 0;
    } catch {
      return 0;
    }
  }
  return 0;
}

/**
 * Deterministically merges an existing and incoming CallRecord from Firestore or RTDB.
 * Guarantees:
 * 1. Terminal states ('ended' | 'missed') ALWAYS override 'active' | 'ringing'.
 * 2. 'active' ALWAYS overrides 'ringing' regardless of clock skew between caller & receiver.
 * 3. Populated offerSdp / answerSdp are never wiped out by partial snapshots.
 * 4. durationSeconds is monotonically non-decreasing.
 */
export function mergeCallRecord(existing: CallRecord | undefined, incoming: CallRecord): CallRecord {
  if (!existing) return incoming;

  const existingRank = CALL_STATUS_RANK[existing.status] ?? 0;
  const incomingRank = CALL_STATUS_RANK[incoming.status] ?? 0;
  const existingMs = callTimestampToMs(existing.updatedAt || existing.createdAt);
  const incomingMs = callTimestampToMs(incoming.updatedAt || incoming.createdAt);

  // Pick winning status by lifecycle rank first, timestamp second
  let status: CallRecord['status'] = existing.status;
  if (incomingRank > existingRank) {
    status = incoming.status;
  } else if (incomingRank === existingRank && incomingMs >= existingMs) {
    status = incoming.status;
  }

  // Prefer newer non-empty offerSdp (supports mid-call video renegotiation) while never wiping existing
  let offerSdp = existing.offerSdp;
  if (incoming.offerSdp && (!existing.offerSdp || incomingMs >= existingMs || incomingRank >= existingRank)) {
    offerSdp = incoming.offerSdp;
  }

  // Prefer newer non-empty answerSdp while never wiping existing
  let answerSdp = existing.answerSdp;
  if (incoming.answerSdp && (!existing.answerSdp || incomingMs >= existingMs || incomingRank >= existingRank)) {
    answerSdp = incoming.answerSdp;
  }

  // Upgrade callType if renegotiated to video or newer state changed it
  const callType: 'audio' | 'video' =
    incoming.callType === 'video' && (incomingRank >= existingRank || incomingMs >= existingMs)
      ? 'video'
      : incomingMs > existingMs && incomingRank >= existingRank
        ? incoming.callType
        : existing.callType || incoming.callType;

  const participantIds =
    existing.participantIds && existing.participantIds.length >= (incoming.participantIds?.length || 0)
      ? existing.participantIds
      : incoming.participantIds || existing.participantIds || [];

  const durationSeconds = Math.max(
    typeof existing.durationSeconds === 'number' ? existing.durationSeconds : 0,
    typeof incoming.durationSeconds === 'number' ? incoming.durationSeconds : 0
  );

  const updatedAt = incomingMs >= existingMs ? incoming.updatedAt || existing.updatedAt : existing.updatedAt || incoming.updatedAt;
  const createdAt = existing.createdAt || incoming.createdAt;

  return {
    ...existing,
    ...incoming,
    callId: existing.callId || incoming.callId,
    callerId: existing.callerId || incoming.callerId,
    callerName:
      existing.callerName &&
      !['PK User', 'PK Chat User', 'PK Chat Member', 'Friend'].includes(existing.callerName)
        ? existing.callerName
        : incoming.callerName || existing.callerName,
    callerPhone: incoming.callerPhone || existing.callerPhone,
    targetName: incoming.targetName || existing.targetName,
    targetPhone: incoming.targetPhone || existing.targetPhone,
    participantIds,
    callType,
    status,
    offerSdp,
    answerSdp,
    durationSeconds,
    createdAt,
    updatedAt,
  };
}

/**
 * Merges a batch of CallRecords into the current list sorted newest-first.
 */
export function mergeCallRecordLists(
  prev: CallRecord[],
  incoming: CallRecord[],
  maxItems = 40
): CallRecord[] {
  const byId = new Map<string, CallRecord>();
  for (const c of prev) {
    if (c.callId) byId.set(c.callId, c);
  }
  for (const c of incoming) {
    if (!c.callId) continue;
    byId.set(c.callId, mergeCallRecord(byId.get(c.callId), c));
  }
  const merged = Array.from(byId.values());
  merged.sort(
    (a, b) =>
      callTimestampToMs(b.updatedAt || b.createdAt) - callTimestampToMs(a.updatedAt || a.createdAt)
  );
  return merged.slice(0, maxItems);
}

/**
 * Ensures incoming ringing calls shown to the receiver are active & recent,
 * preventing stale historical 'ringing' docs from ghost-ringing right after login.
 */
export function isFreshIncomingCall(
  record: CallRecord,
  currentUid: string,
  dismissedCallId: string | null,
  nowMs = Date.now(),
  maxAgeMs = 120_000
): boolean {
  if (!currentUid || !record || !record.callId) return false;
  if (record.status !== 'ringing') return false;
  if (record.callerId === currentUid) return false;
  if (dismissedCallId && record.callId === dismissedCallId) return false;
  if (!Array.isArray(record.participantIds) || !record.participantIds.includes(currentUid)) {
    return false;
  }
  const tsMs = callTimestampToMs(record.updatedAt || record.createdAt);
  // tsMs === 0 means pending local/server timestamp -> treat as brand new
  if (tsMs > 0 && nowMs - tsMs > maxAgeMs) {
    return false;
  }
  return true;
}

/**
 * Preserves the exact participantIds array order from the call record (caller first)
 * so Firestore trickle ICE candidate rules (`incoming().participantIds == call.participantIds`)
 * never reject receiver ICE candidates due to array order mismatch.
 */
export function resolveOrderedCallParticipants(params: {
  recordParticipants?: string[];
  callerId?: string;
  currentUid?: string;
}): string[] {
  const fromRecord = Array.isArray(params.recordParticipants)
    ? params.recordParticipants.filter(Boolean)
    : [];
  const ordered = [
    ...fromRecord,
    params.callerId || '',
    params.currentUid || '',
  ].filter(Boolean);
  return Array.from(new Set(ordered)).slice(0, 20);
}
