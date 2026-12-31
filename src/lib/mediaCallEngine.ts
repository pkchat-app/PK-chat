/**
 * PK Chat Crystal-Clear WebRTC Audio/Video & Auto-Reconnect Engine
 *
 * Centralizes:
 * 1. Crystal-clear voice capture (echoCancellation, noiseSuppression, autoGainControl).
 * 2. Adaptive HD video constraints with progressive fallback (720p -> 480p -> basic -> audio-only)
 *    so calls & live rooms never fail on lower-end webcams/Chromebooks.
 * 3. Strict camera/microphone track & media element release on call/room end so repeated calls
 *    never hit locked-device errors.
 * 4. Automatic ICE restart & disconnect recovery on brief network drops.
 */

export const CRYSTAL_CLEAR_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: { ideal: 1 },
  sampleRate: { ideal: 48000 },
};

export interface AcquireMediaOptions {
  wantVideo: boolean;
  wantAudio?: boolean;
  facingMode?: 'user' | 'environment';
  lowBandwidth?: boolean;
  noiseSuppression?: boolean;
  retryDelayMs?: number;
}

export interface AcquireMediaResult {
  stream: MediaStream | null;
  hasVideo: boolean;
  hasAudio: boolean;
  degradedToAudioOnly: boolean;
  lastError: unknown;
}

export function buildCrystalClearAudioConstraints(
  noiseSuppression = true
): MediaTrackConstraints {
  return {
    echoCancellation: true,
    noiseSuppression,
    autoGainControl: true,
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48000 },
  };
}

export type NetworkGenerationTier = '2g' | '3g' | '4g' | '5g' | '6g' | '7g' | '8g' | 'wifi' | 'unknown';

export interface AdaptiveNetworkProfile {
  generation: NetworkGenerationTier;
  effectiveType: string;
  downlinkMbps: number | null;
  rttMs: number | null;
  tier: 'low' | 'moderate' | 'hd' | 'full_hd' | 'ultra_hd';
  futureGenReady: boolean;
}

/**
 * Future-ready adaptive network classifier supporting 2G/3G/4G/5G/6G/7G/8G & Wi-Fi.
 * Automatically infers high-capacity future generations from NetworkInformation strings,
 * downlink Mbps, and RTT latency while gracefully degrading on constrained cellular links.
 */
export function detectAdaptiveNetworkProfile(lowBandwidthOverride = false): AdaptiveNetworkProfile {
  if (typeof navigator === 'undefined') {
    return {
      generation: 'unknown',
      effectiveType: 'unknown',
      downlinkMbps: null,
      rttMs: null,
      tier: lowBandwidthOverride ? 'low' : 'hd',
      futureGenReady: true,
    };
  }

  const conn = (
    navigator as unknown as {
      connection?: {
        effectiveType?: string;
        type?: string;
        downlink?: number;
        rtt?: number;
      };
    }
  ).connection;

  const rawEffective = String(conn?.effectiveType || '').trim().toLowerCase();
  const rawType = String(conn?.type || '').trim().toLowerCase();
  const downlinkMbps = typeof conn?.downlink === 'number' && Number.isFinite(conn.downlink) ? conn.downlink : null;
  const rttMs = typeof conn?.rtt === 'number' && Number.isFinite(conn.rtt) ? conn.rtt : null;

  if (lowBandwidthOverride || rawEffective === '2g' || rawEffective === 'slow-2g') {
    return {
      generation: '2g',
      effectiveType: rawEffective || '2g',
      downlinkMbps,
      rttMs,
      tier: 'low',
      futureGenReady: true,
    };
  }

  if (rawEffective === '3g' || (downlinkMbps !== null && downlinkMbps > 0 && downlinkMbps < 2)) {
    return {
      generation: '3g',
      effectiveType: rawEffective || '3g',
      downlinkMbps,
      rttMs,
      tier: 'moderate',
      futureGenReady: true,
    };
  }

  if (rawEffective === '8g' || (downlinkMbps !== null && downlinkMbps >= 250)) {
    return {
      generation: '8g',
      effectiveType: rawEffective || '8g',
      downlinkMbps,
      rttMs,
      tier: 'ultra_hd',
      futureGenReady: true,
    };
  }

  if (rawEffective === '7g' || (downlinkMbps !== null && downlinkMbps >= 120)) {
    return {
      generation: '7g',
      effectiveType: rawEffective || '7g',
      downlinkMbps,
      rttMs,
      tier: 'ultra_hd',
      futureGenReady: true,
    };
  }

  if (rawEffective === '6g' || (downlinkMbps !== null && downlinkMbps >= 50)) {
    return {
      generation: '6g',
      effectiveType: rawEffective || '6g',
      downlinkMbps,
      rttMs,
      tier: 'ultra_hd',
      futureGenReady: true,
    };
  }

  if (rawEffective === '5g' || (downlinkMbps !== null && downlinkMbps >= 15)) {
    return {
      generation: '5g',
      effectiveType: rawEffective || '5g',
      downlinkMbps,
      rttMs,
      tier: 'full_hd',
      futureGenReady: true,
    };
  }

  if (rawType === 'wifi' || rawType === 'ethernet') {
    return {
      generation: 'wifi',
      effectiveType: rawEffective || rawType,
      downlinkMbps,
      rttMs,
      tier: downlinkMbps !== null && downlinkMbps >= 20 ? 'full_hd' : 'hd',
      futureGenReady: true,
    };
  }

  return {
    generation: rawEffective === '4g' ? '4g' : 'unknown',
    effectiveType: rawEffective || '4g',
    downlinkMbps,
    rttMs,
    tier: 'hd',
    futureGenReady: true,
  };
}

export function buildAdaptiveVideoConstraints(
  facingMode: 'user' | 'environment' = 'user',
  options?: {
    lowBandwidth?: boolean;
    moderateBandwidth?: boolean;
    fullHd?: boolean;
    ultraHd?: boolean;
  }
): MediaTrackConstraints {
  if (options?.lowBandwidth) {
    return {
      facingMode: { ideal: facingMode },
      width: { ideal: 480, max: 640 },
      height: { ideal: 360, max: 480 },
      frameRate: { ideal: 18, max: 24 },
    };
  }
  if (options?.moderateBandwidth) {
    return {
      facingMode: { ideal: facingMode },
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 24, max: 30 },
    };
  }
  if (options?.ultraHd) {
    return {
      facingMode: { ideal: facingMode },
      width: { ideal: 1920, min: 640 },
      height: { ideal: 1080, min: 360 },
      frameRate: { ideal: 30, max: 60 },
    };
  }
  if (options?.fullHd) {
    return {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280, min: 640 },
      height: { ideal: 720, min: 360 },
      frameRate: { ideal: 30, max: 30 },
    };
  }
  return {
    facingMode: { ideal: facingMode },
    width: { ideal: 1280, min: 640 },
    height: { ideal: 720, min: 360 },
    frameRate: { ideal: 30, max: 30 },
  };
}

/**
 * Acquires crystal-clear audio + adaptive HD video with graceful fallback so hardware
 * limitations or transient WebView permission delays never break call setup.
 */
export async function acquireCrystalClearMediaStream(
  options: AcquireMediaOptions
): Promise<AcquireMediaResult> {
  const {
    wantVideo,
    wantAudio = true,
    facingMode = 'user',
    lowBandwidth = false,
    noiseSuppression = true,
    retryDelayMs = 180,
  } = options;

  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return {
      stream: null,
      hasVideo: false,
      hasAudio: false,
      degradedToAudioOnly: false,
      lastError: new Error('MediaDevices.getUserMedia is unavailable in this browser context.'),
    };
  }

  const netProfile = detectAdaptiveNetworkProfile(lowBandwidth);
  const isSlowNet = netProfile.tier === 'low';
  const isModerateNet = netProfile.tier === 'moderate';

  const audioConstraint: MediaTrackConstraints | boolean = wantAudio
    ? buildCrystalClearAudioConstraints(noiseSuppression)
    : false;

  const attempts: MediaStreamConstraints[] = [];

  if (wantVideo) {
    attempts.push({
      audio: audioConstraint,
      video: buildAdaptiveVideoConstraints(facingMode, {
        lowBandwidth: isSlowNet,
        moderateBandwidth: isModerateNet,
        fullHd: netProfile.tier === 'full_hd',
        ultraHd: netProfile.tier === 'ultra_hd',
      }),
    });
    if (netProfile.tier === 'ultra_hd') {
      attempts.push({
        audio: audioConstraint,
        video: buildAdaptiveVideoConstraints(facingMode, { fullHd: true }),
      });
    }
    attempts.push({
      audio: audioConstraint,
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 24, max: 30 },
      },
    });
    attempts.push({
      audio: wantAudio ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : false,
      video: true,
    });
    if (wantAudio) {
      attempts.push({ audio: true, video: true });
      attempts.push({ audio: audioConstraint, video: false });
      attempts.push({ audio: true, video: false });
    }
  } else if (wantAudio) {
    attempts.push({ audio: audioConstraint, video: false });
    attempts.push({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    attempts.push({ audio: true, video: false });
  } else {
    return {
      stream: null,
      hasVideo: false,
      hasAudio: false,
      degradedToAudioOnly: false,
      lastError: null,
    };
  }

  let lastError: unknown = null;
  for (let i = 0; i < attempts.length; i += 1) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(attempts[i]);
      stream.getTracks().forEach((track) => {
        track.enabled = true;
      });
      const hasVideo = stream.getVideoTracks().some((t) => t.readyState === 'live');
      const hasAudio = stream.getAudioTracks().some((t) => t.readyState === 'live');
      const degraded = wantVideo && !hasVideo && hasAudio;
      return {
        stream,
        hasVideo,
        hasAudio,
        degradedToAudioOnly: degraded,
        lastError: degraded ? lastError : null,
      };
    } catch (err) {
      lastError = err;
      // Short retry on first attempt in case Android WebView permission dialog just resolved
      if (i === 0 && retryDelayMs > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, retryDelayMs));
        try {
          const retried = await navigator.mediaDevices.getUserMedia(attempts[0]);
          retried.getTracks().forEach((track) => {
            track.enabled = true;
          });
          const hasVideo = retried.getVideoTracks().some((t) => t.readyState === 'live');
          const hasAudio = retried.getAudioTracks().some((t) => t.readyState === 'live');
          const degraded = wantVideo && !hasVideo && hasAudio;
          return {
            stream: retried,
            hasVideo,
            hasAudio,
            degradedToAudioOnly: degraded,
            lastError: degraded ? lastError : null,
          };
        } catch (retryErr) {
          lastError = retryErr;
        }
      }
    }
  }

  return {
    stream: null,
    hasVideo: false,
    hasAudio: false,
    degradedToAudioOnly: false,
    lastError,
  };
}

/**
 * Strictly disables, stops, and releases all tracks on a MediaStream and detaches
 * any bound <video>/<audio> elements so camera/mic hardware is immediately freed
 * for subsequent audio and video calls.
 */
export function stopAndReleaseMediaStream(
  stream: MediaStream | null | undefined,
  ...elements: Array<HTMLMediaElement | null | undefined>
): void {
  if (stream) {
    try {
      const tracks = stream.getTracks();
      for (const track of tracks) {
        try {
          track.enabled = false;
          track.onended = null;
          track.stop();
        } catch {
          // Ignore individual track stop error
        }
      }
    } catch {
      // Ignore stream release error
    }
  }

  for (const el of elements) {
    if (!el) continue;
    try {
      el.pause();
    } catch {
      // Ignore pause error
    }
    try {
      if (el.srcObject) {
        el.srcObject = null;
      }
    } catch {
      // Ignore srcObject clear error
    }
  }
}

export type PeerFailureReason = 'ice_failed' | 'turn_unavailable' | 'max_attempts';

export interface PeerDiagnostics {
  iceConnectionState: string;
  connectionState: string;
  signalingState: string;
  selectedCandidatePairState?: string;
  localCandidateType?: string;
  remoteCandidateType?: string;
  localProtocol?: string;
  remoteProtocol?: string;
  candidateTypesSeen: string[];
}

/**
 * Safely collects non-secret WebRTC connection diagnostics (`iceConnectionState`,
 * `signalingState`, and `selectedCandidatePair` type such as relay/srflx/host).
 */
export async function collectPeerDiagnostics(
  pc: RTCPeerConnection | null
): Promise<PeerDiagnostics> {
  if (!pc) {
    return {
      iceConnectionState: 'none',
      connectionState: 'none',
      signalingState: 'none',
      candidateTypesSeen: [],
    };
  }
  const base: PeerDiagnostics = {
    iceConnectionState: pc.iceConnectionState || 'unknown',
    connectionState: pc.connectionState || 'unknown',
    signalingState: pc.signalingState || 'unknown',
    candidateTypesSeen: [],
  };
  if (typeof pc.getStats !== 'function') return base;
  try {
    const stats = await pc.getStats();
    const localCandidates = new Map<string, { candidateType?: string; protocol?: string }>();
    const remoteCandidates = new Map<string, { candidateType?: string; protocol?: string }>();
    const typesSeen = new Set<string>();
    let selectedPair: {
      state?: string;
      localCandidateId?: string;
      remoteCandidateId?: string;
      nominated?: boolean;
    } | null = null;

    stats.forEach((report) => {
      if (report.type === 'local-candidate') {
        const cand = report as { id: string; candidateType?: string; protocol?: string };
        localCandidates.set(cand.id, {
          candidateType: cand.candidateType,
          protocol: cand.protocol,
        });
        if (cand.candidateType) typesSeen.add(cand.candidateType);
      } else if (report.type === 'remote-candidate') {
        const cand = report as { id: string; candidateType?: string; protocol?: string };
        remoteCandidates.set(cand.id, {
          candidateType: cand.candidateType,
          protocol: cand.protocol,
        });
        if (cand.candidateType) typesSeen.add(cand.candidateType);
      } else if (report.type === 'candidate-pair') {
        const pair = report as {
          state?: string;
          selected?: boolean;
          nominated?: boolean;
          localCandidateId?: string;
          remoteCandidateId?: string;
        };
        if (pair.selected) {
          selectedPair = pair;
        } else if (!selectedPair && pair.nominated && pair.state === 'succeeded') {
          selectedPair = pair;
        }
      } else if (report.type === 'transport' && !selectedPair) {
        const transport = report as { selectedCandidatePairId?: string };
        if (transport.selectedCandidatePairId) {
          const found = stats.get(transport.selectedCandidatePairId) as
            | {
                state?: string;
                localCandidateId?: string;
                remoteCandidateId?: string;
                nominated?: boolean;
              }
            | undefined;
          if (found) selectedPair = found;
        }
      }
    });

    base.candidateTypesSeen = Array.from(typesSeen);
    const chosen = selectedPair as {
      state?: string;
      localCandidateId?: string;
      remoteCandidateId?: string;
    } | null;
    if (chosen) {
      base.selectedCandidatePairState = chosen.state;
      const local = chosen.localCandidateId
        ? localCandidates.get(chosen.localCandidateId)
        : undefined;
      const remote = chosen.remoteCandidateId
        ? remoteCandidates.get(chosen.remoteCandidateId)
        : undefined;
      if (local?.candidateType) base.localCandidateType = local.candidateType;
      if (local?.protocol) base.localProtocol = local.protocol;
      if (remote?.candidateType) base.remoteCandidateType = remote.candidateType;
      if (remote?.protocol) base.remoteProtocol = remote.protocol;
    }
  } catch {
    // Non-fatal: browser may have closed peer stats concurrently
  }
  return base;
}

export interface PeerAutoReconnectCallbacks {
  onConnected?: () => void;
  onReconnecting?: (attempt: number, maxAttempts: number) => void;
  onReconnected?: () => void;
  onPermanentFailure?: (reason: PeerFailureReason) => void;
  onIceRestartOffer?: (offerSdp: string) => void;
  maxAttempts?: number;
  disconnectGraceMs?: number;
  reconnectStallTimeoutMs?: number;
  permanentFailureGraceMs?: number;
  hasTurnRelay?: boolean;
  turnConfigFailed?: boolean;
  allowInitialIceRestart?: boolean;
  maxIceRestartOffers?: number;
}

/**
 * Monitors an RTCPeerConnection for brief network drops ('disconnected' / 'failed')
 * and Wi-Fi <-> 4G/5G network interface switches, automatically triggering pc.restartIce()
 * and bounded ICE-restart SDP renegotiation. Waits up to `permanentFailureGraceMs` (default 12s)
 * before reporting permanent failure so brief handovers recover seamlessly.
 */
export function attachPeerAutoReconnect(
  pc: RTCPeerConnection,
  callbacks: PeerAutoReconnectCallbacks = {}
): () => void {
  const hasTurnRelay = callbacks.hasTurnRelay ?? true;
  const turnConfigFailed = callbacks.turnConfigFailed ?? false;
  const maxAttempts = callbacks.maxAttempts ?? 4;
  const allowInitialIceRestart = callbacks.allowInitialIceRestart ?? true;
  const maxIceRestartOffers = callbacks.maxIceRestartOffers ?? 3;
  const disconnectGraceMs = callbacks.disconnectGraceMs ?? 1500;
  const reconnectStallTimeoutMs = callbacks.reconnectStallTimeoutMs ?? 4000;
  const permanentFailureGraceMs = callbacks.permanentFailureGraceMs ?? 12000;

  let attempts = 0;
  let iceRestartOffersSent = 0;
  let wasConnectedOnce = false;
  let disconnectTimer: number | null = null;
  let networkSwitchTimer: number | null = null;
  let reconnectWatchdogTimer: number | null = null;
  let permanentFailureTimer: number | null = null;
  let pendingRestartOfferOnStable = false;
  let restartingSdp = false;
  let permanentlyFailed = false;
  let detached = false;

  const clearTimer = () => {
    if (disconnectTimer !== null) {
      window.clearTimeout(disconnectTimer);
      disconnectTimer = null;
    }
    if (networkSwitchTimer !== null) {
      window.clearTimeout(networkSwitchTimer);
      networkSwitchTimer = null;
    }
    if (reconnectWatchdogTimer !== null) {
      window.clearTimeout(reconnectWatchdogTimer);
      reconnectWatchdogTimer = null;
    }
    if (permanentFailureTimer !== null) {
      window.clearTimeout(permanentFailureTimer);
      permanentFailureTimer = null;
    }
    pendingRestartOfferOnStable = false;
  };

  const failPermanently = (reason: PeerFailureReason) => {
    if (detached || permanentlyFailed) return;
    permanentlyFailed = true;
    clearTimer();
    void collectPeerDiagnostics(pc).then((diag) => {
      console.warn('[PKCHAT WebRTC] Permanent failure:', reason, diag);
    });
    callbacks.onPermanentFailure?.(reason);
  };

  const schedulePermanentFailureDeadline = (reason: PeerFailureReason) => {
    if (detached || permanentlyFailed || permanentFailureTimer !== null) return;
    permanentFailureTimer = window.setTimeout(() => {
      permanentFailureTimer = null;
      if (detached || permanentlyFailed || pc.connectionState === 'closed') return;
      const ice = pc.iceConnectionState;
      const conn = pc.connectionState;
      if (ice !== 'connected' && ice !== 'completed' && conn !== 'connected') {
        failPermanently(reason);
      }
    }, permanentFailureGraceMs);
  };

  const sendIceRestartOfferIfPossible = () => {
    if (detached || permanentlyFailed || pc.signalingState === 'closed' || pc.connectionState === 'closed') return;
    const canOfferRestart = wasConnectedOnce || allowInitialIceRestart;
    if (!callbacks.onIceRestartOffer || !canOfferRestart || iceRestartOffersSent >= maxIceRestartOffers) {
      return;
    }
    if (restartingSdp) return;
    if (pc.signalingState !== 'stable') {
      pendingRestartOfferOnStable = true;
      return;
    }
    pendingRestartOfferOnStable = false;
    restartingSdp = true;
    iceRestartOffersSent += 1;
    void pc
      .createOffer({ iceRestart: true })
      .then(async (offer) => {
        if (detached || pc.signalingState !== 'stable') return;
        await pc.setLocalDescription(offer);
        const sdp = pc.localDescription?.sdp || offer.sdp;
        if (sdp && !detached) {
          callbacks.onIceRestartOffer?.(sdp);
        }
      })
      .catch((err) => {
        console.warn('[PKCHAT WebRTC] ICE restart offer failed:', err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        restartingSdp = false;
      });
  };

  const triggerRestart = (reason: 'ice_drop' | 'network_switch' = 'ice_drop') => {
    if (detached || permanentlyFailed || pc.signalingState === 'closed' || pc.connectionState === 'closed') return;
    const failureReason: PeerFailureReason =
      turnConfigFailed || !hasTurnRelay ? 'turn_unavailable' : 'max_attempts';
    schedulePermanentFailureDeadline(failureReason);
    if (reason === 'ice_drop' && attempts >= maxAttempts) {
      return;
    }
    attempts = Math.min(maxAttempts, attempts + 1);
    console.warn(
      `[PKCHAT WebRTC] ICE restart attempt ${attempts}/${maxAttempts} (reason=${reason}, ice=${pc.iceConnectionState}, conn=${pc.connectionState}, sig=${pc.signalingState}, turn=${hasTurnRelay}, turnErr=${turnConfigFailed})`
    );
    callbacks.onReconnecting?.(attempts, maxAttempts);

    if (reconnectWatchdogTimer !== null) {
      window.clearTimeout(reconnectWatchdogTimer);
    }
    if (attempts < maxAttempts) {
      reconnectWatchdogTimer = window.setTimeout(() => {
        reconnectWatchdogTimer = null;
        if (detached || permanentlyFailed || pc.connectionState === 'closed') return;
        const ice = pc.iceConnectionState;
        const conn = pc.connectionState;
        if (ice !== 'connected' && ice !== 'completed' && conn !== 'connected') {
          triggerRestart('ice_drop');
        }
      }, reconnectStallTimeoutMs);
    }

    try {
      if (typeof pc.restartIce === 'function') {
        pc.restartIce();
      }
      sendIceRestartOfferIfPossible();
    } catch {
      // Peer may have closed concurrently
    }
  };

  const handleSignalingStateChange = () => {
    if (detached || permanentlyFailed) return;
    if (pendingRestartOfferOnStable && pc.signalingState === 'stable') {
      sendIceRestartOfferIfPossible();
    }
  };

  const evaluateState = () => {
    if (detached || permanentlyFailed) return;
    const ice = pc.iceConnectionState;
    const conn = pc.connectionState;

    if (ice === 'connected' || ice === 'completed' || conn === 'connected') {
      const recovering = wasConnectedOnce && (attempts > 0 || permanentFailureTimer !== null);
      clearTimer();
      wasConnectedOnce = true;
      attempts = 0;
      iceRestartOffersSent = 0;
      callbacks.onConnected?.();
      if (recovering) {
        callbacks.onReconnected?.();
      }
      return;
    }

    if (ice === 'failed' || conn === 'failed') {
      if (disconnectTimer !== null) {
        window.clearTimeout(disconnectTimer);
        disconnectTimer = null;
      }
      triggerRestart('ice_drop');
      return;
    }

    if ((ice === 'disconnected' || conn === 'disconnected') && disconnectTimer === null) {
      const failureReason: PeerFailureReason =
        turnConfigFailed || !hasTurnRelay ? 'turn_unavailable' : 'max_attempts';
      schedulePermanentFailureDeadline(failureReason);
      disconnectTimer = window.setTimeout(() => {
        disconnectTimer = null;
        if (detached || permanentlyFailed) return;
        if (
          pc.iceConnectionState === 'disconnected' ||
          pc.iceConnectionState === 'failed' ||
          pc.connectionState === 'disconnected' ||
          pc.connectionState === 'failed'
        ) {
          triggerRestart('ice_drop');
        }
      }, disconnectGraceMs);
    }
  };

  const handleNetworkOffline = () => {
    if (detached || permanentlyFailed || !wasConnectedOnce) return;
    callbacks.onReconnecting?.(Math.max(1, attempts), maxAttempts);
    const failureReason: PeerFailureReason =
      turnConfigFailed || !hasTurnRelay ? 'turn_unavailable' : 'max_attempts';
    schedulePermanentFailureDeadline(failureReason);
  };

  const handleNetworkHandoff = () => {
    if (detached || permanentlyFailed || (!wasConnectedOnce && !allowInitialIceRestart)) return;
    if (networkSwitchTimer !== null) {
      window.clearTimeout(networkSwitchTimer);
    }
    // Brief debounce for OS interface settle during Wi-Fi <-> 4G/5G handoff
    networkSwitchTimer = window.setTimeout(() => {
      networkSwitchTimer = null;
      if (detached || permanentlyFailed || pc.signalingState === 'closed' || pc.connectionState === 'closed') return;
      triggerRestart('network_switch');
    }, 500);
  };

  pc.addEventListener('iceconnectionstatechange', evaluateState);
  pc.addEventListener('connectionstatechange', evaluateState);
  pc.addEventListener('signalingstatechange', handleSignalingStateChange);

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleNetworkHandoff);
    window.addEventListener('offline', handleNetworkOffline);
  }
  const navConn =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as {
          connection?: {
            addEventListener?: (ev: string, fn: () => void) => void;
            removeEventListener?: (ev: string, fn: () => void) => void;
          };
        }).connection
      : undefined;
  navConn?.addEventListener?.('change', handleNetworkHandoff);

  return () => {
    detached = true;
    clearTimer();
    pc.removeEventListener('iceconnectionstatechange', evaluateState);
    pc.removeEventListener('connectionstatechange', evaluateState);
    pc.removeEventListener('signalingstatechange', handleSignalingStateChange);
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleNetworkHandoff);
      window.removeEventListener('offline', handleNetworkOffline);
    }
    navConn?.removeEventListener?.('change', handleNetworkHandoff);
  };
}
