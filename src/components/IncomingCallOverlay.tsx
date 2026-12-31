import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Phone, PhoneMissed, PhoneOff, Video, Volume2, VolumeX, X } from 'lucide-react';
import { usePkChat } from '../context/PkChatContext';
import {
  DEFAULT_RING_TIMEOUT_MS,
  FULL_TRACK_RING_TIMEOUT_MS,
  RINGTONE_STATE_EVENT,
  isRingingActive,
  startRingingLoop,
  stopOutgoingRingbackLoop,
  stopRingingLoop,
} from '../lib/audioTones';
import { isFreshIncomingCall, resolveOrderedCallParticipants } from '../lib/callSignaling';
import {
  getActiveLockedCallScreenId,
  isCallHandled,
  isCallMediaActive,
  isCallScreenLockedByOther,
  markCallHandled,
  releaseCallActionLock,
  releaseCallRingtoneLock,
  releaseCallScreenLock,
  setCallMediaActive,
  tryAcquireCallActionLock,
  tryAcquireCallRingtoneLock,
  tryAcquireCallScreenLock,
} from '../lib/signalingChain';
import {
  checkCallMediaPermissions,
  ensureFeaturePermissions,
} from '../lib/androidPermissions';
import { getSupabaseClient } from '../lib/supabaseClient';
import { broadcastCallRingingAckWithRetry } from '../lib/realtimeDb';

const IS_DEV_BUILD = (() => {
  try {
    const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
    if (typeof metaEnv?.DEV === 'boolean') return metaEnv.DEV;
  } catch {
    // Ignore import.meta access errors
  }
  try {
    return typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production';
  } catch {
    return false;
  }
})();

let sharedCallAudioContext: AudioContext | null = null;

function isLocalOrMutedMediaElement(el: HTMLMediaElement): boolean {
  if (el.dataset.pkLocalMedia === 'true' || el.dataset.localMedia === 'true') {
    return true;
  }
  if (el.tagName === 'VIDEO' && el.muted) {
    return true;
  }
  return false;
}

async function unlockCallMedia(
  mediaElements: Array<HTMLMediaElement | null | undefined>,
  options: { enableVideo?: boolean } = {}
): Promise<void> {
  const { enableVideo = false } = options;
  try {
    const win = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AudioCtx = win.AudioContext || win.webkitAudioContext;
    if (AudioCtx) {
      if (!sharedCallAudioContext || sharedCallAudioContext.state === 'closed') {
        sharedCallAudioContext = new AudioCtx();
      }
      if (sharedCallAudioContext.state === 'suspended') {
        await sharedCallAudioContext.resume();
      }
    }
  } catch {
    // Ignore AudioContext unlock errors on restricted devices
  }

  for (const el of mediaElements) {
    if (!el || isLocalOrMutedMediaElement(el)) continue;
    try {
      el.muted = false;
      if (enableVideo && el.tagName === 'VIDEO') {
        (el as HTMLVideoElement).playsInline = true;
      }
      await el.play();
    } catch {
      // Wait for active call screen media attachment / user gesture
    }
  }
}

interface SimulatedIncomingCall {
  callId: string;
  callerName: string;
  callerPhone?: string;
  callType: 'audio' | 'video';
  isGroup: boolean;
}

interface MissedCallAlert {
  callId: string;
  callerId?: string;
  callerName: string;
  callerPhone?: string;
  callType: 'audio' | 'video';
  missedAtLabel: string;
}

function sanitizeIncomingDisplayName(raw?: string): string {
  const cleaned = (raw || '').trim();
  if (!cleaned || cleaned.includes('@')) {
    return 'PK Chat Caller';
  }
  return cleaned;
}

function sanitizeIncomingPhone(raw?: string): string | undefined {
  const cleaned = (raw || '').trim();
  if (!cleaned || cleaned.includes('@') || cleaned === 'PK Chat Secure Line') {
    return undefined;
  }
  return cleaned;
}

function formatNowTimeLabel(): string {
  try {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Just now';
  }
}

export function IncomingCallOverlay() {
  const {
    supabaseUser,
    callRecords,
    userProfile,
    contacts,
    updateCallStatus,
    setActiveScreen,
    setActiveCallId,
  } = usePkChat();
  const [simulatedCall, setSimulatedCall] = useState<SimulatedIncomingCall | null>(null);
  const [nativePushCall, setNativePushCall] = useState<{
    callId: string;
    callerId?: string;
    callerName: string;
    callerPhone?: string;
    callType: 'audio' | 'video';
  } | null>(null);
  const [dismissedCallId, setDismissedCallId] = useState<string | null>(null);
  const [mutedRing, setMutedRing] = useState(false);
  const [ringingNow, setRingingNow] = useState<boolean>(() => isRingingActive());
  const [missedCallBanner, setMissedCallBanner] = useState<MissedCallAlert | null>(null);

  const handledCallIdsRef = useRef<Set<string>>(new Set());
  const actionInFlightCallIdRef = useRef<string | null>(null);
  const lastRingingRef = useRef<{
    callId: string;
    callerId?: string;
    callerName: string;
    callerPhone?: string;
    callType: 'audio' | 'video';
    isSimulated: boolean;
  } | null>(null);
  const activeOsNotificationRef = useRef<Notification | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const onRingState = (ev: Event) => {
      if (!mountedRef.current) return;
      const active = (ev as CustomEvent<{ active?: boolean }>).detail?.active;
      setRingingNow(typeof active === 'boolean' ? active : isRingingActive());
    };
    const onSimulateIncoming = (ev: Event) => {
      if (!IS_DEV_BUILD || !mountedRef.current) return;
      const detail = (ev as CustomEvent<Partial<SimulatedIncomingCall> | undefined>).detail;
      setMutedRing(false);
      setDismissedCallId(null);
      setSimulatedCall({
        callId: `sim_call_${Date.now()}`,
        callerName: sanitizeIncomingDisplayName(detail?.callerName) || 'PK Chat Incoming Call',
        callerPhone: sanitizeIncomingPhone(detail?.callerPhone),
        callType: detail?.callType === 'video' ? 'video' : 'audio',
        isGroup: Boolean(detail?.isGroup),
      });
    };
    const onNativeIncomingPush = (ev: Event) => {
      if (!mountedRef.current) return;
      const detail = (
        ev as CustomEvent<{
          callId?: string;
          callerId?: string;
          callerName?: string;
          callerPhone?: string;
          callType?: 'audio' | 'video';
        }>
      ).detail;
      if (!detail?.callId) return;
      if (
        isCallHandled(detail.callId) ||
        isCallMediaActive(detail.callId) ||
        isCallScreenLockedByOther(detail.callId)
      ) {
        return;
      }
      setMutedRing(false);
      setDismissedCallId(null);
      setNativePushCall((prev) =>
        prev && prev.callId === detail.callId
          ? prev
          : {
              callId: detail.callId!,
              callerId: detail.callerId,
              callerName: sanitizeIncomingDisplayName(detail.callerName),
              callerPhone: sanitizeIncomingPhone(detail.callerPhone),
              callType: detail.callType === 'video' ? 'video' : 'audio',
            }
      );
    };
    const onCallSessionClosed = (ev: Event) => {
      if (!mountedRef.current) return;
      const closedId = (
        (ev as CustomEvent<{ callId?: string | null; reason?: string }>).detail?.callId || ''
      ).trim();
      if (closedId) {
        handledCallIdsRef.current.add(closedId);
        markCallHandled(closedId);
        setCallMediaActive(closedId, false);
        releaseCallActionLock(closedId);
        releaseCallRingtoneLock(closedId);
        releaseCallScreenLock(closedId);
        if (actionInFlightCallIdRef.current === closedId) {
          actionInFlightCallIdRef.current = null;
        }
        if (lastRingingRef.current?.callId === closedId) {
          lastRingingRef.current = null;
        }
        setNativePushCall((prev) => (prev && prev.callId === closedId ? null : prev));
        setSimulatedCall((prev) => (prev && prev.callId === closedId ? null : prev));
      } else {
        actionInFlightCallIdRef.current = null;
        lastRingingRef.current = null;
        setNativePushCall(null);
      }
      stopRingingLoop();
      stopOutgoingRingbackLoop();
    };
    window.addEventListener(RINGTONE_STATE_EVENT, onRingState);
    if (IS_DEV_BUILD) {
      window.addEventListener('pkchat-simulate-incoming-call', onSimulateIncoming);
    }
    window.addEventListener('pkchat-native-incoming-call', onNativeIncomingPush);
    window.addEventListener('pkchat-call-session-closed', onCallSessionClosed);
    return () => {
      window.removeEventListener(RINGTONE_STATE_EVENT, onRingState);
      if (IS_DEV_BUILD) {
        window.removeEventListener('pkchat-simulate-incoming-call', onSimulateIncoming);
      }
      window.removeEventListener('pkchat-native-incoming-call', onNativeIncomingPush);
      window.removeEventListener('pkchat-call-session-closed', onCallSessionClosed);
    };
  }, []);

  const safeCallRecords = Array.isArray(callRecords) ? callRecords : [];
  const safeContacts = Array.isArray(contacts) ? contacts : [];
  const currentUid = supabaseUser?.id || userProfile?.uid;

  const isBlockedByAnotherLiveCall = (candidateCallId: string): boolean => {
    const lockedId = getActiveLockedCallScreenId();
    if (!lockedId || lockedId === candidateCallId) return false;
    const lockedRec = safeCallRecords.find((r) => r && r.callId === lockedId);
    const lockedStatus = lockedRec?.status as string | undefined;
    const lockedIsTerminal =
      lockedStatus === 'ended' ||
      lockedStatus === 'declined' ||
      lockedStatus === 'missed' ||
      lockedStatus === 'cancelled';
    if (lockedIsTerminal || (isCallHandled(lockedId) && !isCallMediaActive(lockedId))) {
      setCallMediaActive(lockedId, false);
      releaseCallRingtoneLock(lockedId);
      releaseCallScreenLock(lockedId);
      releaseCallActionLock(lockedId);
      return false;
    }
    return isCallScreenLockedByOther(candidateCallId);
  };

  const realIncomingCall = currentUid
    ? safeCallRecords.find(
        (c) =>
          c &&
          isFreshIncomingCall(c, currentUid, dismissedCallId) &&
          !isCallHandled(c.callId) &&
          !isCallMediaActive(c.callId) &&
          !isBlockedByAnotherLiveCall(c.callId)
      ) || null
    : null;

  const matchedContact = realIncomingCall
    ? safeContacts.find((c) => c && c.contactUid === realIncomingCall.callerId)
    : nativePushCall?.callerId
      ? safeContacts.find((c) => c && c.contactUid === nativePushCall.callerId)
      : null;

  const activeIncoming = realIncomingCall
    ? {
        callId: realIncomingCall.callId,
        callerId: realIncomingCall.callerId,
        callerName: sanitizeIncomingDisplayName(matchedContact?.displayName || realIncomingCall.callerName),
        callerPhone: sanitizeIncomingPhone(
          realIncomingCall.callerPhone || matchedContact?.phoneMasked
        ),
        callType: realIncomingCall.callType,
        isGroup: (realIncomingCall.participantIds?.length || 0) > 2,
        participantIds: realIncomingCall.participantIds,
        offerSdp: realIncomingCall.offerSdp,
        sourceLanguage: realIncomingCall.sourceLanguage,
        isSimulated: false,
      }
    : nativePushCall &&
        nativePushCall.callId !== dismissedCallId &&
        !isCallHandled(nativePushCall.callId) &&
        !isCallMediaActive(nativePushCall.callId) &&
        !isBlockedByAnotherLiveCall(nativePushCall.callId)
      ? {
          callId: nativePushCall.callId,
          callerId: nativePushCall.callerId || '',
          callerName: sanitizeIncomingDisplayName(matchedContact?.displayName || nativePushCall.callerName),
          callerPhone: sanitizeIncomingPhone(nativePushCall.callerPhone || matchedContact?.phoneMasked),
          callType: nativePushCall.callType,
          isGroup: false,
          participantIds: resolveOrderedCallParticipants({
            callerId: nativePushCall.callerId,
            currentUid,
          }),
          offerSdp: undefined as string | undefined,
          sourceLanguage: undefined as string | undefined,
          isSimulated: false,
        }
      : IS_DEV_BUILD && simulatedCall
        ? {
            ...simulatedCall,
            callerId: '',
            participantIds: undefined as string[] | undefined,
            offerSdp: undefined as string | undefined,
            sourceLanguage: undefined as string | undefined,
            isSimulated: true,
          }
        : null;

  const activeCallKey = activeIncoming?.callId || null;
  const activeCallIsGroup = Boolean(activeIncoming?.isGroup);
  const activeCallIsSimulated = Boolean(activeIncoming?.isSimulated);
  const activeCallerName = activeIncoming?.callerName || '';
  const activeCallerPhone = activeIncoming?.callerPhone || '';
  const activeCallType = activeIncoming?.callType || 'audio';
  const updateCallStatusRef = useRef(updateCallStatus);
  const triggerMissedCallAlertRef = useRef<(missed: {
    callId: string;
    callerId?: string;
    callerName: string;
    callerPhone?: string;
    callType: 'audio' | 'video';
  }) => void>(() => {});
  const incomingMetaRef = useRef({
    activeCallIsGroup,
    activeCallIsSimulated,
    activeCallType,
    activeCallerName,
    activeCallerPhone,
    activeCallerId: activeIncoming?.callerId || '',
    activeParticipantIds: activeIncoming?.participantIds || ([] as string[]),
    currentUid: currentUid || '',
  });
  incomingMetaRef.current = {
    activeCallIsGroup,
    activeCallIsSimulated,
    activeCallType,
    activeCallerName,
    activeCallerPhone,
    activeCallerId: activeIncoming?.callerId || '',
    activeParticipantIds: activeIncoming?.participantIds || [],
    currentUid: currentUid || '',
  };

  useEffect(() => {
    updateCallStatusRef.current = updateCallStatus;
  }, [updateCallStatus]);

  const triggerMissedCallAlert = (missed: {
    callId: string;
    callerId?: string;
    callerName: string;
    callerPhone?: string;
    callType: 'audio' | 'video';
  }) => {
    if (handledCallIdsRef.current.has(missed.callId)) return;
    handledCallIdsRef.current.add(missed.callId);
    const label = formatNowTimeLabel();
    setMissedCallBanner({
      callId: missed.callId,
      callerId: missed.callerId,
      callerName: missed.callerName,
      callerPhone: missed.callerPhone,
      callType: missed.callType,
      missedAtLabel: label,
    });
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const n = new Notification('Missed PK Chat Call', {
          body: `Missed ${missed.callType === 'video' ? 'video' : 'voice'} call from ${missed.callerName}${
            missed.callerPhone ? ` (${missed.callerPhone})` : ''
          }`,
          tag: `missed_${missed.callId}`,
        });
        n.onclick = () => {
          window.focus();
          setActiveScreen('audio_call');
          n.close();
        };
      }
    } catch {
      // Ignore notification errors in restricted sandbox
    }
  };
  triggerMissedCallAlertRef.current = triggerMissedCallAlert;

  useEffect(() => {
    if (activeIncoming) {
      lastRingingRef.current = {
        callId: activeIncoming.callId,
        callerId: activeIncoming.callerId || undefined,
        callerName: activeIncoming.callerName,
        callerPhone: activeIncoming.callerPhone,
        callType: activeIncoming.callType,
        isSimulated: activeIncoming.isSimulated,
      };
      return;
    }

    const prev = lastRingingRef.current;
    if (!prev) return;
    lastRingingRef.current = null;
    if (handledCallIdsRef.current.has(prev.callId)) return;

    const latestRec = safeCallRecords.find((c) => c && c.callId === prev.callId);
    if (!prev.isSimulated && (!latestRec || latestRec.status === 'missed' || latestRec.status === 'ended')) {
      triggerMissedCallAlertRef.current(prev);
    }
  }, [activeIncoming, safeCallRecords]);

  useEffect(() => {
    if (!activeCallKey) {
      stopRingingLoop();
      if (activeOsNotificationRef.current) {
        activeOsNotificationRef.current.close();
        activeOsNotificationRef.current = null;
      }
      return undefined;
    }
    if (!tryAcquireCallScreenLock(activeCallKey)) {
      const staleLockId = getActiveLockedCallScreenId();
      if (staleLockId && staleLockId !== activeCallKey && isCallHandled(staleLockId) && !isCallMediaActive(staleLockId)) {
        releaseCallScreenLock(staleLockId);
      }
      if (!tryAcquireCallScreenLock(activeCallKey)) {
        return undefined;
      }
    }
    const meta = incomingMetaRef.current;
    setMutedRing(false);
    const acquiredRingLock = tryAcquireCallRingtoneLock(activeCallKey);
    if (acquiredRingLock) {
      startRingingLoop(undefined, meta.activeCallIsGroup ? 'group_call' : 'direct_call');
    }

    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const title =
          meta.activeCallType === 'video' ? 'Incoming PK Chat Video Call' : 'Incoming PK Chat Voice Call';
        const body = `${meta.activeCallerName}${meta.activeCallerPhone ? ` (${meta.activeCallerPhone})` : ''} is calling...`;
        const n = new Notification(title, {
          body,
          tag: `incoming_${activeCallKey}`,
          requireInteraction: true,
        });
        n.onclick = () => {
          window.focus();
          n.close();
        };
        activeOsNotificationRef.current = n;
      }
    } catch {
      // Ignore notification errors in restricted sandbox
    }

    // Confirm ring delivery immediately to the caller via both Supabase Realtime broadcast and public.calls.ringing_ack
    if (!meta.activeCallIsSimulated && meta.currentUid && meta.currentUid !== 'pkchat_local_user') {
      if (meta.activeCallerId && meta.activeCallerId !== meta.currentUid) {
        void broadcastCallRingingAckWithRetry({
          callId: activeCallKey,
          senderId: meta.currentUid,
          callerId: meta.activeCallerId,
          participantIds: meta.activeParticipantIds,
          callType: meta.activeCallType,
        }).catch(() => {});
      }
      void (async () => {
        try {
          const { error } = await getSupabaseClient()
            .from('calls')
            .update({ ringing_ack: true, updated_at: new Date().toISOString() })
            .eq('call_id', activeCallKey)
            .eq('status', 'ringing');
          if (error) {
            // Gracefully ignore missing ringing_ack column if DB migration has not been applied yet
            console.debug('[PKCHAT Call] ringing_ack update skipped:', error.message);
          }
        } catch {
          // Non-fatal: Realtime broadcast ACK already sent above
        }
      })();
    }

    const ringTimeoutMs = Math.min(30_000, DEFAULT_RING_TIMEOUT_MS, FULL_TRACK_RING_TIMEOUT_MS);
    const missedTimer = window.setTimeout(() => {
      stopRingingLoop();
      stopOutgoingRingbackLoop();
      markCallHandled(activeCallKey);
      setCallMediaActive(activeCallKey, false);
      releaseCallActionLock(activeCallKey);
      releaseCallRingtoneLock(activeCallKey);
      releaseCallScreenLock(activeCallKey);
      if (!mountedRef.current) return;
      const snapshot = lastRingingRef.current;
      if (incomingMetaRef.current.activeCallIsSimulated) {
        setSimulatedCall(null);
      } else {
        setDismissedCallId(activeCallKey);
        setActiveCallId(null);
        void updateCallStatusRef.current(activeCallKey, 'missed', 0).catch(() => {});
        window.dispatchEvent(
          new CustomEvent('pkchat-call-session-closed', {
            detail: { callId: activeCallKey, reason: 'missed' },
          })
        );
      }
      if (snapshot && snapshot.callId === activeCallKey) {
        triggerMissedCallAlertRef.current(snapshot);
      }
    }, ringTimeoutMs);

    return () => {
      window.clearTimeout(missedTimer);
      actionInFlightCallIdRef.current = null;
      releaseCallActionLock(activeCallKey);
      releaseCallRingtoneLock(activeCallKey);
      if (!isCallMediaActive(activeCallKey)) {
        releaseCallScreenLock(activeCallKey);
      }
      stopRingingLoop();
      stopOutgoingRingbackLoop();
      if (activeOsNotificationRef.current) {
        activeOsNotificationRef.current.close();
        activeOsNotificationRef.current = null;
      }
    };
  }, [activeCallKey]);

  const handleCallBackMissed = () => {
    if (!missedCallBanner) return;
    const target = missedCallBanner;
    setMissedCallBanner(null);
    const pendingPayload = {
      targetUid: target.callerId,
      callType: target.callType,
      targetName: sanitizeIncomingDisplayName(target.callerName),
      targetPhone: sanitizeIncomingPhone(target.callerPhone),
      startedAtMs: Date.now(),
    };
    (window as unknown as { __pkPendingOutgoingCall?: typeof pendingPayload }).__pkPendingOutgoingCall =
      pendingPayload;
    setActiveScreen(target.callType === 'video' ? 'video_call' : 'audio_call');
    window.dispatchEvent(new CustomEvent('pkchat-start-outgoing-call', { detail: pendingPayload }));
  };

  const renderPortal = (node: React.ReactNode) => {
    if (typeof document !== 'undefined' && document.body) {
      return createPortal(node, document.body);
    }
    return node;
  };

  if (!activeIncoming) {
    if (!missedCallBanner) return null;
    return renderPortal(
      <div
        role="status"
        aria-live="polite"
        aria-label="Missed PK Chat Call Alert"
        className="fixed top-3 left-1/2 -translate-x-1/2 z-[96] w-[calc(100%-1.5rem)] max-w-md rounded-2xl bg-[#e3f3ff]/95 dark:bg-slate-900/95 backdrop-blur-2xl border border-[#7dd3fc]/80 dark:border-sky-800 shadow-[0_14px_38px_rgba(2,132,199,0.28)] px-3.5 py-3 text-slate-900 dark:text-white"
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-rose-500/15 border border-rose-400/40 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <PhoneMissed className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-rose-600 dark:text-rose-400">
                Missed {missedCallBanner.callType === 'video' ? 'Video' : 'Voice'} Call · {missedCallBanner.missedAtLabel}
              </p>
              <p className="text-sm font-bold truncate">{missedCallBanner.callerName}</p>
              {missedCallBanner.callerPhone && (
                <p className="text-[11px] font-mono text-slate-600 dark:text-sky-200 truncate">
                  {missedCallBanner.callerPhone}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMissedCallBanner(null)}
            aria-label="Dismiss missed call alert"
            className="p-1 rounded-full hover:bg-sky-200/50 dark:hover:bg-slate-800 text-slate-500 dark:text-sky-200 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={handleCallBackMissed}
            className="flex-1 py-1.5 px-3 rounded-xl bg-gradient-to-r from-[#0284c7] to-[#0369a1] hover:brightness-110 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
          >
            {missedCallBanner.callType === 'video' ? (
              <Video className="w-3.5 h-3.5" />
            ) : (
              <Phone className="w-3.5 h-3.5" />
            )}
            <span>Call Back</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMissedCallBanner(null);
              setActiveScreen('audio_call');
            }}
            className="py-1.5 px-3 rounded-xl bg-white/80 dark:bg-slate-800 border border-[#7dd3fc]/70 dark:border-slate-700 text-slate-800 dark:text-sky-100 text-xs font-semibold"
          >
            Call Log
          </button>
        </div>
      </div>
    );
  }

  const handleAnswer = () => {
    if (
      actionInFlightCallIdRef.current === activeIncoming.callId ||
      !tryAcquireCallActionLock(activeIncoming.callId)
    ) {
      return;
    }
    actionInFlightCallIdRef.current = activeIncoming.callId;
    handledCallIdsRef.current.add(activeIncoming.callId);
    markCallHandled(activeIncoming.callId);
    releaseCallRingtoneLock(activeIncoming.callId);
    setMissedCallBanner(null);
    setNativePushCall(null);
    stopRingingLoop();
    stopOutgoingRingbackLoop();

    const isVideoCall = activeIncoming.callType === 'video';
    const activeMediaEls = Array.from(
      document.querySelectorAll<HTMLMediaElement>(
        'audio[data-pk-call-audio], video[data-pk-call-video], [data-pk-remote-media="true"]'
      )
    );
    void unlockCallMedia(activeMediaEls, { enableVideo: isVideoCall });

    console.log('[PKCHAT Call] Incoming call accepted — stopped ringtone/signaling audio immediately:', activeIncoming.callId);
    void ensureFeaturePermissions(isVideoCall ? 'call_video' : 'call_audio').catch(() => {});
    void checkCallMediaPermissions(isVideoCall).catch(() => {});

    const orderedParticipants = resolveOrderedCallParticipants({
      recordParticipants: activeIncoming.participantIds,
      callerId: activeIncoming.callerId,
      currentUid,
    });
    const myUnderstandLang = (userProfile?.preferredLanguage || 'en').trim().slice(0, 16) || 'en';
    const handoff = {
      callId: activeIncoming.callId,
      callerId: activeIncoming.callerId,
      callerName: activeIncoming.callerName,
      callerPhone: activeIncoming.callerPhone,
      callType: activeIncoming.callType,
      isGroup: activeIncoming.isGroup,
      participantIds: orderedParticipants,
      offerSdp: activeIncoming.offerSdp,
      callerSourceLanguage: activeIncoming.sourceLanguage,
      isSimulated: activeIncoming.isSimulated,
      answeredAtMs: Date.now(),
    };
    (window as unknown as { __pkPendingAnsweredCall?: typeof handoff }).__pkPendingAnsweredCall = handoff;

    if (activeIncoming.isSimulated) {
      setSimulatedCall(null);
      setActiveScreen(activeIncoming.callType === 'video' ? 'video_call' : 'audio_call');
      window.dispatchEvent(new CustomEvent('pkchat-call-answered', { detail: handoff }));
      return;
    }

    setDismissedCallId(activeIncoming.callId);
    setActiveCallId(activeIncoming.callId);
    setActiveScreen(activeIncoming.callType === 'video' ? 'video_call' : 'audio_call');
    window.dispatchEvent(new CustomEvent('pkchat-call-answered', { detail: handoff }));
    void updateCallStatus(
      activeIncoming.callId,
      'active',
      0,
      undefined,
      { targetLanguage: myUnderstandLang },
      orderedParticipants
    ).catch((err) => {
      console.warn('[PKCHAT Call] Async active status update failed after Accept:', activeIncoming.callId, err);
    });
  };

  const handleDecline = async () => {
    const callId = activeIncoming.callId;
    if (actionInFlightCallIdRef.current === callId || !tryAcquireCallActionLock(callId)) return;
    actionInFlightCallIdRef.current = callId;
    handledCallIdsRef.current.add(callId);
    markCallHandled(callId);
    setCallMediaActive(callId, false);
    releaseCallRingtoneLock(callId);
    releaseCallScreenLock(callId);
    setNativePushCall(null);
    stopRingingLoop();
    stopOutgoingRingbackLoop();
    if (activeIncoming.isSimulated) {
      actionInFlightCallIdRef.current = null;
      releaseCallActionLock(callId);
      setSimulatedCall(null);
      return;
    }
    const orderedParticipants = resolveOrderedCallParticipants({
      recordParticipants: activeIncoming.participantIds,
      callerId: activeIncoming.callerId,
      currentUid,
    });
    setDismissedCallId(callId);
    setActiveCallId(null);
    window.dispatchEvent(
      new CustomEvent('pkchat-call-session-closed', {
        detail: { callId, reason: 'declined' },
      })
    );
    try {
      await updateCallStatus(
        callId,
        'declined',
        0,
        undefined,
        undefined,
        orderedParticipants
      );
    } catch {
      // dismiss locally on transient failure
    } finally {
      releaseCallActionLock(callId);
      if (actionInFlightCallIdRef.current === callId) {
        actionInFlightCallIdRef.current = null;
      }
    }
  };

  const handleToggleMuteRing = () => {
    if (mutedRing) {
      setMutedRing(false);
      startRingingLoop(undefined, activeIncoming.isGroup ? 'group_call' : 'direct_call');
    } else {
      setMutedRing(true);
      stopRingingLoop();
    }
  };

  return renderPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Incoming PK Chat Call"
      className="fixed inset-0 w-screen h-[100dvh] z-[95] bg-[#0B141A]/95 backdrop-blur-2xl flex flex-col items-center justify-between px-5 sm:px-8 pt-[calc(env(safe-area-inset-top,0px)+1.5rem)] pb-[calc(env(safe-area-inset-bottom,0px)+1.75rem)] text-white overflow-hidden"
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 25%, rgba(56, 189, 248, 0.28), rgba(11, 20, 26, 0.96) 65%)',
      }}
    >
      <div className="w-full max-w-md pt-2 text-center space-y-1.5">
        <p className="text-[11px] font-medium tracking-wide text-[#8696A0]">
          {activeIncoming.isGroup ? 'Group call' : 'PK Chat'}
        </p>
        <p className="text-xs font-semibold text-[#38BDF8]">
          {activeIncoming.callType === 'video' ? 'PK Chat Video Call' : 'PK Chat Voice Call'} ·{' '}
          {mutedRing ? 'Muted' : ringingNow ? 'Ringing...' : 'Incoming'}
        </p>
      </div>

      <div className="flex flex-col items-center text-center space-y-4 my-auto px-2">
        <div className="relative flex items-center justify-center">
          <span
            aria-hidden="true"
            className="absolute w-36 h-36 rounded-full bg-[#38BDF8]/25 animate-ping"
          />
          <div className="relative w-28 h-28 rounded-full bg-[#0C2D48]/85 border-2 border-[#38BDF8]/70 flex items-center justify-center text-3xl font-bold text-white shadow-[0_12px_40px_rgba(14,165,233,0.4)]">
            {activeIncoming.callerName
              ? activeIncoming.callerName
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() || '')
                  .join('') || 'PK'
              : activeIncoming.callType === 'video' ? (
                  <Video className="w-11 h-11 text-white" />
                ) : (
                  <Phone className="w-11 h-11 text-white" />
                )}
          </div>
        </div>

        <div className="space-y-1 max-w-xs">
          <h2 className="text-2xl sm:text-3xl font-bold text-white tracking-tight truncate">
            {activeIncoming.callerName}
          </h2>
          {activeIncoming.callerPhone && (
            <p className="text-sm font-mono text-[#AEBAC1] truncate">
              {activeIncoming.callerPhone}
            </p>
          )}
          <p className="text-sm text-[#8696A0]">
            {mutedRing ? 'Ringtone muted' : 'Ringing...'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleToggleMuteRing}
          aria-label={mutedRing ? 'Unmute Ringtone' : 'Mute Ringtone'}
          className="min-h-[44px] px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-md"
        >
          {mutedRing ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          <span>{mutedRing ? 'Unmute Ring' : 'Mute Ring'}</span>
        </button>
      </div>

      <div className="w-full max-w-[280px] pb-3 flex items-center justify-between gap-8">
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDecline()}
            aria-label="Decline"
            className="w-16 h-16 rounded-full bg-[#EA0038] hover:bg-rose-700 text-white flex items-center justify-center shadow-[0_10px_28px_rgba(234,0,56,0.5)] active:scale-95 transition-all"
          >
            <PhoneOff className="w-7 h-7" />
          </button>
          <span className="text-xs font-semibold text-white/90">Decline</span>
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => void handleAnswer()}
            aria-label="Accept"
            className="w-16 h-16 rounded-full pk-sky-glass-btn text-white flex items-center justify-center ring-4 ring-[#38BDF8]/35 active:scale-95 transition-all animate-pulse"
          >
            {activeIncoming.callType === 'video' ? (
              <Video className="w-7 h-7" />
            ) : (
              <Phone className="w-7 h-7" />
            )}
          </button>
          <span className="text-xs font-semibold text-white/90">Accept</span>
        </div>
      </div>
    </div>
  );
}