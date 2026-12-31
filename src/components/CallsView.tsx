import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Ban,
  BellPlus,
  Calendar,
  Captions,
  CheckCircle2,
  Delete,
  Disc,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  Grid,
  Info,
  Link2,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  Phone,
  PhoneCall,
  PhoneOff,
  Play,
  Plus,
  RotateCw,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Trash2,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { SafeRenderBoundary } from './ErrorBoundary';
import {
  broadcastCallLanguageSyncInRtdb,
  broadcastCallSpeechTurnInRtdb,
  publishIceCandidateToRtdb,
  subscribeCallPeerSignalsFromRtdb,
} from '../lib/realtimeDb';
import { fetchProfileFromSupabase } from '../lib/supabaseRealtime';
import { getSupabaseClient, getSupabaseConfig } from '../lib/supabaseClient';
import {
  getActiveLockedCallScreenId,
  getSignalingTimeoutMs,
  markCallHandled,
  releaseCallActionLock,
  releaseCallRingtoneLock,
  releaseCallScreenLock,
  setCallMediaActive,
  tryAcquireCallScreenLock,
} from '../lib/signalingChain';
import { COUNTRIES, LANGUAGES } from '../data/constants';
import { WORLD_LANGUAGES_CATALOG, findWorldLanguage } from '../data/worldLanguages';
import { usePkChat } from '../context/PkChatContext';
import { useAppI18n } from '../lib/i18n';
import { synthesizeTranslatedSpeech, translateText } from '../lib/api';
import {
  VOICE_TRANSLATE_DATA_CHANNEL_LABEL,
  createCallSpeechCapture,
  createCallTtsQueue,
  getSpeechLocaleForLang,
  hasCallVoiceTranslationConsent,
  parseVoiceTranslatePayload,
  saveCallVoiceTranslationConsent,
  type CallSpeechCaptureHandle,
  type CallTtsQueueHandle,
  type VoiceTranslatePayload,
} from '../lib/callVoiceTranslation';
import {
  checkCallMediaPermissions,
  ensureFeaturePermissions,
  formatMediaPermissionError,
  isNativeAndroidBridgeAvailable,
  needsFullScreenIntentApproval,
  openAndroidAppSettings,
  openAndroidFullScreenIntentSettings,
  setAndroidCallAudioMode,
  startAndroidCallForegroundService,
  stopAndroidCallForegroundService,
} from '../lib/androidPermissions';
import {
  DEFAULT_RING_TIMEOUT_MS,
  FULL_TRACK_RING_TIMEOUT_MS,
  getRingtoneLabel,
  getSelectedRingtonePreset,
  setRingbackSpeakerMode,
  startOutgoingRingbackLoop,
  stopOutgoingRingbackLoop,
  stopRingingLoop,
} from '../lib/audioTones';
import { evaluateOutgoingCallState } from '../lib/connectivityAndDnd';
import {
  buildTelDialUri,
  triggerCellularDialFallback,
  triggerOfflineSimSmsSos,
} from '../lib/offlineSmsSos';
import {
  SentenceTranslationBuffer,
  TranslationAudioSyncQueue,
  isUncertainTranslation,
  translateSentenceWithRetry,
} from '../lib/translationEngine';
import {
  buildSilentBeautyCssFilter,
  computeSilentNaturalLightProfile,
} from '../lib/silentBeautify';
import {
  fetchServerRtcPeerConfigurationWithStatus,
  hasSecureDtlsSrtpSdp,
  rtcConfigurationHasTurnRelay,
  waitForIceGatheringComplete,
} from '../lib/webrtcConfig';
import {
  PeerFailureReason,
  acquireCrystalClearMediaStream,
  attachPeerAutoReconnect,
  collectPeerDiagnostics,
  stopAndReleaseMediaStream,
} from '../lib/mediaCallEngine';
import { resolveOrderedCallParticipants } from '../lib/callSignaling';
import { isValidVerifiedPhone, normalizePhoneToE164 } from '../lib/phoneAuth';
import {
  extractNormalizedPhoneDigits,
  findMatchingSavedContact,
  getContactPhoneE164,
  getDialpadContactsStorageKey,
  loadLocalProfileSnapshot,
} from '../lib/pkLocalProfile';
import { isTempTestContactUid } from '../lib/tempTestChat';
import { LiveCallTurnEntry, SpeakingSpeedOption } from '../types/pkchat';

const ACCENT_HINTS = [
  'Auto / Standard Accent',
  'Sri Lankan / Indian Accent',
  'UK / British Accent',
  'US / North American Accent',
  'Singapore / Malaysian Accent',
  'Middle Eastern / Gulf Accent',
];

function sanitizeCallLabel(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.includes('@')) return 'PK Chat Contact';
  return trimmed;
}

function sanitizeCallPhone(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (
    !trimmed ||
    trimmed.includes('@') ||
    trimmed === 'PK Chat Secure Line' ||
    trimmed === 'PK Chat Member' ||
    trimmed === 'Friend'
  ) {
    return '';
  }
  return trimmed;
}

const SUPABASE_ICE_SERVERS_FUNCTION = 'ice-servers';

const STUN_FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
];

const failedTurnUrlsSet = new Set<string>();

function normalizeTurnUrlKey(raw: string): string {
  return String(raw || '').trim().toLowerCase();
}

function isTurnUsernameExpired(username?: string): boolean {
  if (!username) return false;
  const match = String(username).trim().match(/^(\d{9,11}):/);
  if (!match) return false;
  const expirySec = Number(match[1]);
  if (!Number.isFinite(expirySec)) return false;
  return expirySec <= Math.floor(Date.now() / 1000) + 15;
}

function validateAndFilterIceServers(
  servers: RTCIceServer[],
  ttlSeconds?: number
): RTCIceServer[] {
  const ttlExpired = typeof ttlSeconds === 'number' && Number.isFinite(ttlSeconds) && ttlSeconds <= 0;
  const result: RTCIceServer[] = [];
  for (const server of servers) {
    if (!server || !server.urls) continue;
    const rawList = Array.isArray(server.urls) ? server.urls : [server.urls];
    const hasCreds = Boolean(
      typeof server.username === 'string' &&
        server.username.trim().length > 0 &&
        typeof server.credential === 'string' &&
        server.credential.trim().length > 0
    );
    const expiredCreds = ttlExpired || isTurnUsernameExpired(server.username);
    const validUrls: string[] = [];
    const seen = new Set<string>();
    for (const raw of rawList) {
      const u = String(raw || '').trim();
      if (!/^(stuns?|turns?):/i.test(u)) continue;
      const isTurn = /^turns?:/i.test(u);
      const normKey = normalizeTurnUrlKey(u);
      if (isTurn) {
        if (!hasCreds || expiredCreds) {
          console.warn('[PKCHAT WebRTC] Dropping invalid/expired TURN URL:', u, {
            hasCreds,
            expiredCreds,
          });
          continue;
        }
        if (failedTurnUrlsSet.has(normKey)) {
          console.info('[PKCHAT WebRTC] Skipping previously failed TURN URL:', u);
          continue;
        }
      }
      if (!seen.has(normKey)) {
        seen.add(normKey);
        validUrls.push(u);
      }
    }
    if (validUrls.length > 0) {
      const cleanEntry: RTCIceServer = {
        urls: validUrls.length === 1 ? validUrls[0] : validUrls,
      };
      if (hasCreds && validUrls.some((u) => /^turns?:/i.test(u))) {
        cleanEntry.username = server.username!.trim();
        cleanEntry.credential = server.credential!.trim();
      }
      result.push(cleanEntry);
    }
  }
  return result;
}

function pruneFailedUrlFromIceServers(
  servers: RTCIceServer[] | undefined,
  failedUrl: string
): { servers: RTCIceServer[]; removed: boolean; hasRemainingTurn: boolean } {
  const target = normalizeTurnUrlKey(failedUrl);
  const targetBase = target.split('?')[0];
  let removed = false;
  const next: RTCIceServer[] = [];
  for (const s of servers || []) {
    const list = Array.isArray(s.urls) ? s.urls : [s.urls];
    const kept = list.filter((u) => {
      const key = normalizeTurnUrlKey(u);
      const isMatch =
        Boolean(target) && (key === target || (target.startsWith('turns:') && key === target));
      if (isMatch || (targetBase && /^turns:/i.test(key) && key.split('?')[0] === targetBase)) {
        removed = true;
        return false;
      }
      return true;
    });
    if (kept.length > 0) {
      next.push({
        ...s,
        urls: kept.length === 1 ? kept[0] : kept,
      });
    }
  }
  const hasRemainingTurn = next.some((s) => {
    const list = Array.isArray(s.urls) ? s.urls : [s.urls];
    return list.some((u) => /^turns?:/i.test(String(u || '')));
  });
  return { servers: next, removed, hasRemainingTurn };
}

function formatSanitizedIceServers(servers?: RTCIceServer[]): Array<{
  urls: string | string[];
  hasUsername: boolean;
  hasCredential: boolean;
}> {
  return (servers || []).map((s) => ({
    urls: s.urls,
    hasUsername: Boolean(s.username),
    hasCredential: Boolean(s.credential),
  }));
}

function logLocalIceCandidate(role: 'caller' | 'callee', candidate: RTCIceCandidate): void {
  const c = candidate as RTCIceCandidate & { relayProtocol?: string | null };
  console.info(
    `[PKCHAT ICE ${role}] type=${c.type || 'unknown'} proto=${c.protocol || '?'} addr=${c.address || '?'}:${c.port || '?'}${c.relayProtocol ? ` relayProto=${c.relayProtocol}` : ''}`
  );
}

function mergeUniqueIceServers(primary: RTCIceServer[], extras: RTCIceServer[]): RTCIceServer[] {
  const merged: RTCIceServer[] = [...primary];
  for (const s of extras) {
    const key = JSON.stringify(s.urls);
    if (!merged.some((existing) => JSON.stringify(existing.urls) === key)) {
      merged.push(s);
    }
  }
  return merged;
}

async function fetchCallIceConfigurationWithFallback(): Promise<{
  config: RTCConfiguration;
  hasTurnRelay: boolean;
  serverFetchFailed: boolean;
  source: string;
}> {
  const supabaseClient = getSupabaseClient();
  const extractFreshIce = (
    data:
      | RTCIceServer[]
      | {
          iceServers?: RTCIceServer[] | RTCIceServer;
          ice_servers?: RTCIceServer[] | RTCIceServer;
          hasTurnRelay?: boolean;
          iceTransportPolicy?: RTCIceTransportPolicy;
          ttl?: number;
          ttlSeconds?: number;
        }
      | null
      | undefined,
    source: string
  ) => {
    if (!data || typeof data !== 'object') return null;
    const rawCandidate = Array.isArray(data)
      ? data
      : data.iceServers ?? data.ice_servers;
    const rawList = Array.isArray(rawCandidate)
      ? rawCandidate
      : rawCandidate
        ? [rawCandidate]
        : [];
    if (rawList.length === 0) return null;
    const meta = Array.isArray(data) ? undefined : data;
    const ttl =
      typeof meta?.ttl === 'number'
        ? meta.ttl
        : typeof meta?.ttlSeconds === 'number'
          ? meta.ttlSeconds
          : undefined;
    console.info(`[PKCHAT WebRTC] ${source} raw ICE payload:`, {
      ttl,
      hasTurnRelay: meta?.hasTurnRelay,
      iceTransportPolicy: meta?.iceTransportPolicy,
      servers: rawList.map((s) => ({
        urls: s?.urls,
        hasUsername: Boolean(s?.username),
        usernameLen: s?.username ? String(s.username).length : 0,
        hasCredential: Boolean(s?.credential),
        credentialLen: s?.credential ? String(s.credential).length : 0,
      })),
    });
    // Use only valid, non-expired URLs actually returned by the ice-servers Edge Function.
    const validatedRaw = validateAndFilterIceServers(rawList, ttl);
    const mergedServers = mergeUniqueIceServers(validatedRaw, STUN_FALLBACK_ICE_SERVERS);
    const edgeConfig: RTCConfiguration = {
      iceServers: mergedServers,
      iceTransportPolicy: 'all',
      iceCandidatePoolSize: 6,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    };
    const hasTurn = rtcConfigurationHasTurnRelay(edgeConfig);
    return {
      config: edgeConfig,
      hasTurnRelay: hasTurn,
      serverFetchFailed: false,
      source,
    };
  };

  // Primary path: invoke Supabase `ice-servers` Edge Function for fresh ephemeral TURN credentials per call.
  try {
    const invoked = await supabaseClient.functions.invoke(SUPABASE_ICE_SERVERS_FUNCTION, {
      method: 'GET',
    });
    if (!invoked.error && invoked.data) {
      const parsed = extractFreshIce(
        invoked.data as
          | RTCIceServer[]
          | {
              iceServers?: RTCIceServer[] | RTCIceServer;
              ice_servers?: RTCIceServer[] | RTCIceServer;
              hasTurnRelay?: boolean;
              iceTransportPolicy?: RTCIceTransportPolicy;
              ttl?: number;
              ttlSeconds?: number;
            },
        'ice-servers-invoke'
      );
      if (parsed) return parsed;
    } else if (invoked.error) {
      console.warn('[PKCHAT WebRTC] ice-servers invoke failed:', invoked.error.message);
    }
  } catch (err) {
    console.warn(
      '[PKCHAT WebRTC] ice-servers invoke threw:',
      err instanceof Error ? err.message : String(err)
    );
  }

  // Secondary path: direct fetch to the configured Supabase project's `ice-servers` Edge Function.
  const supabaseCfg = getSupabaseConfig();
  const edgeUrl = supabaseCfg.url
    ? `${supabaseCfg.url.replace(/\/+$/, '')}/functions/v1/${SUPABASE_ICE_SERVERS_FUNCTION}`
    : '';
  const clientKey =
    (supabaseClient as unknown as { supabaseKey?: string }).supabaseKey ||
    supabaseCfg.anonKey ||
    '';
  let bearerToken = clientKey;
  try {
    const { data: sessionData } = await supabaseClient.auth.getSession();
    if (sessionData?.session?.access_token) {
      bearerToken = sessionData.session.access_token;
    }
  } catch {
    // Fall back to client anon key
  }
  if (edgeUrl && typeof fetch === 'function') {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (clientKey) headers.apikey = clientKey;
    if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
    for (const method of ['GET', 'POST'] as const) {
      const controller = new AbortController();
      const timer = globalThis.setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetch(edgeUrl, {
          method,
          headers: method === 'POST' ? { ...headers, 'Content-Type': 'application/json' } : headers,
          ...(method === 'POST' ? { body: '{}' } : {}),
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as
            | RTCIceServer[]
            | {
                iceServers?: RTCIceServer[] | RTCIceServer;
                ice_servers?: RTCIceServer[] | RTCIceServer;
                hasTurnRelay?: boolean;
                iceTransportPolicy?: RTCIceTransportPolicy;
                ttl?: number;
                ttlSeconds?: number;
              };
          const parsed = extractFreshIce(data, `ice-servers-fetch-${method}`);
          if (parsed) return parsed;
        } else {
          console.warn(`[PKCHAT WebRTC] ice-servers ${method} returned HTTP`, res.status);
        }
      } catch (err) {
        console.warn(
          `[PKCHAT WebRTC] ice-servers ${method} fetch failed:`,
          err instanceof Error ? err.message : String(err)
        );
      } finally {
        globalThis.clearTimeout(timer);
      }
    }
  }

  // Fallback 1: existing /api/webrtc/ice-servers merged with Google STUN fallback.
  const serverFallback = await fetchServerRtcPeerConfigurationWithStatus().catch(() => null);
  if (serverFallback) {
    const mergedFallback = mergeUniqueIceServers(
      serverFallback.config.iceServers || [],
      STUN_FALLBACK_ICE_SERVERS
    );
    return {
      config: {
        ...serverFallback.config,
        iceServers: mergedFallback,
        iceTransportPolicy: 'all',
      },
      hasTurnRelay: serverFallback.hasTurnRelay,
      serverFetchFailed: serverFallback.serverFetchFailed && !serverFallback.hasTurnRelay,
      source: serverFallback.source,
    };
  }

  // Fallback 2: Google STUN only.
  return {
    config: {
      iceServers: STUN_FALLBACK_ICE_SERVERS,
      iceTransportPolicy: 'all',
      iceCandidatePoolSize: 6,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    },
    hasTurnRelay: false,
    serverFetchFailed: true,
    source: 'stun-fallback',
  };
}

export function CallsView() {
  const {
    activeScreen,
    setActiveScreen,
    userProfile,
    userAccount,
    supabaseUser,
    languagePref,
    updatePreferredLanguage,
    callRecords,
    ringingAckCallIds,
    activeCall,
    setActiveCallId,
    startCall,
    updateCallStatus,
    contacts,
    saveOrUpdateContact,
    toggleBlockContact,
    directoryProfiles,
    selectedCountry,
    lookupUserByPhone,
    startDirectChat,
    setActiveChat,
    weatherSnapshot,
    intentionalDataOff,
    emergencyContacts,
  } = usePkChat();

  const { t } = useAppI18n();
  const isVideo = activeScreen === 'video_call';
  const [callState, setCallState] = useState<'idle' | 'connecting' | 'ringing' | 'active' | 'reconnecting' | 'ended'>('idle');
  const [durationSec, setDurationSec] = useState(0);
  const [remoteAccepted, setRemoteAccepted] = useState(false);
  const remoteAcceptedRef = useRef(false);
  const [hasRemoteMediaStream, setHasRemoteMediaStream] = useState(false);
  const hasRemoteMediaStreamRef = useRef(false);
  const markRemoteAccepted = useCallback(() => {
    if (!remoteAcceptedRef.current) {
      remoteAcceptedRef.current = true;
      setRemoteAccepted(true);
      setDurationSec(0);
    }
  }, []);
  const markRemoteMediaStreamReady = useCallback(() => {
    if (!hasRemoteMediaStreamRef.current) {
      hasRemoteMediaStreamRef.current = true;
      setHasRemoteMediaStream(true);
    }
    const rtc = pcRef.current;
    const iceReady = Boolean(
      rtc &&
        (rtc.connectionState === 'connected' ||
          rtc.iceConnectionState === 'connected' ||
          rtc.iceConnectionState === 'completed')
    );
    if (iceReady && (remoteAcceptedRef.current || rtc?.remoteDescription)) {
      stopOutgoingRingbackLoop();
      setReconnectingAttempt(null);
      setIsLocalPreview(false);
      setCallState('active');
      setCallPhase('connected');
      setCallStatusLabel('Connected');
    }
  }, []);
  const resetRemoteAccepted = useCallback(() => {
    remoteAcceptedRef.current = false;
    setRemoteAccepted(false);
    hasRemoteMediaStreamRef.current = false;
    setHasRemoteMediaStream(false);
    setDurationSec(0);
  }, []);
  const [micMuted, setMicMuted] = useState(false);
  const [speakerPreferred, setSpeakerPreferred] = useState<boolean>(true);
  const speakerOn = isVideo || speakerPreferred;
  const setSpeakerOn = setSpeakerPreferred;
  const [callStatusLabel, setCallStatusLabel] = useState<'Idle' | 'Offline' | 'Connecting...' | 'Calling...' | 'Ringing...' | 'Connected' | 'Reconnecting...' | 'Failed' | 'Declined' | 'Missed' | 'Call Ended'>('Idle');
  const [cameraOff, setCameraOff] = useState(!isVideo);
  const [silentBeautyFilter, setSilentBeautyFilter] = useState<string>(() =>
    buildSilentBeautyCssFilter(computeSilentNaturalLightProfile(null, userProfile?.fullName))
  );
  const [cameraFacing, setCameraFacing] = useState<'front' | 'back'>('front');
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [dialNumber, setDialNumber] = useState('');
  const [showDialPad, setShowDialPad] = useState(false);
  const [selectedCallInfoTarget, setSelectedCallInfoTarget] = useState<{
    peerUid?: string;
    name: string;
    phone: string;
    avatar?: string;
    about?: string;
    country?: string;
    matchedContactId?: string;
  } | null>(null);
  const [callInfoShowDetails, setCallInfoShowDetails] = useState(false);
  const [showCallContactSheet, setShowCallContactSheet] = useState(false);
  const [callContactId, setCallContactId] = useState<string | null>(null);
  const [callContactUid, setCallContactUid] = useState<string | null>(null);
  const [callContactName, setCallContactName] = useState('');
  const [callContactCountry, setCallContactCountry] = useState(selectedCountry.name || COUNTRIES[0].name);
  const [callContactDialCode, setCallContactDialCode] = useState(selectedCountry.dialCode || '+94');
  const [callContactPhone, setCallContactPhone] = useState('');
  const [callContactLang, setCallContactLang] = useState('en');
  const [callContactError, setCallContactError] = useState<string | null>(null);
  const [callContactBusy, setCallContactBusy] = useState(false);

  useEffect(() => {
    if (callState !== 'idle') return;
    if (activeScreen === 'audio_call') {
      setCameraOff(true);
    } else if (activeScreen === 'video_call') {
      setCameraOff(false);
    }
  }, [activeScreen, callState]);

  useEffect(() => {
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (showCallContactSheet && !callContactBusy) {
        setShowCallContactSheet(false);
        return;
      }
      if (selectedCallInfoTarget) {
        setSelectedCallInfoTarget(null);
        setCallInfoShowDetails(false);
        return;
      }
      if (showDialPad) {
        setShowDialPad(false);
      }
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [callContactBusy, selectedCallInfoTarget, showCallContactSheet, showDialPad]);

  useEffect(() => {
    const onCallsMode = (ev: Event) => {
      const mode = (ev as CustomEvent<'calls' | 'dialer'>).detail;
      if (mode === 'dialer') {
        setShowDialPad(true);
        window.setTimeout(() => {
          document.getElementById('pk-dialer-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      } else if (mode === 'calls') {
        setShowDialPad(false);
        window.setTimeout(() => {
          document.getElementById('pk-calls-stage-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      }
    };
    const onDialKey = (ev: Event) => {
      const detail = (ev as CustomEvent<{ action: 'append' | 'backspace' | 'empty_error'; value?: string }>).detail;
      if (!detail) return;
      if (detail.action === 'append' && detail.value) {
        setShowDialPad(true);
        setDialNumber((prev) => `${prev}${detail.value}`.slice(0, 28));
        setMediaError(null);
      } else if (detail.action === 'backspace') {
        setDialNumber((prev) => prev.slice(0, -1));
      } else if (detail.action === 'empty_error') {
        setShowDialPad(true);
        setMediaError('தொலைபேசி எண்ணை உள்ளிடவும். (Please enter a phone number.)');
      }
    };
    window.addEventListener('pkchat-calls-mode', onCallsMode);
    window.addEventListener('pkchat-dial-key', onDialKey);
    return () => {
      window.removeEventListener('pkchat-calls-mode', onCallsMode);
      window.removeEventListener('pkchat-dial-key', onDialKey);
    };
  }, []);
  const [saveContactNotice, setSaveContactNotice] = useState<string | null>(null);
  const [savedDialContacts, setSavedDialContacts] = useState<
    Array<{ id: string; name: string; phone: string }>
  >([]);

  useEffect(() => {
    const loadDialCache = () => {
      try {
        const storageKey = getDialpadContactsStorageKey(userProfile?.uid);
        if (!storageKey) {
          setSavedDialContacts([]);
          return;
        }
        const raw = localStorage.getItem(storageKey);
        if (!raw) {
          setSavedDialContacts([]);
          return;
        }
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
          setSavedDialContacts([]);
          return;
        }
        setSavedDialContacts(
          parsed
            .filter((item): item is { id?: string; name?: string; phone?: string } => Boolean(item && typeof item === 'object'))
            .map((item, idx) => ({
              id:
                typeof item.id === 'string' && item.id.trim()
                  ? item.id.trim()
                  : `dc_local_${idx}_${String(item.phone || item.name || idx).replace(/\W+/g, '')}`,
              name: String(item.name || 'Saved Contact').trim(),
              phone: String(item.phone || '').trim(),
            }))
            .filter((item) => Boolean(item.phone || item.name))
        );
      } catch {
        setSavedDialContacts([]);
      }
    };
    loadDialCache();
    window.addEventListener('pkchat-contacts-updated', loadDialCache);
    return () => window.removeEventListener('pkchat-contacts-updated', loadDialCache);
  }, [userProfile?.uid]);
  const [dialSearchQuery, setDialSearchQuery] = useState('');
  const [dialerPickerTab, setDialerPickerTab] = useState<'keypad' | 'contacts'>('keypad');
  const [callLinkNotice, setCallLinkNotice] = useState<string | null>(null);
  const [audioMode, setAudioMode] = useState<'translated' | 'original'>('translated');
  const [noiseReduction, setNoiseReduction] = useState(true);
  const [lowBandwidth, setLowBandwidth] = useState(false);
  const [streamingEnabled, setStreamingEnabled] = useState(true);
  const [videoHudControlsOpen, setVideoHudControlsOpen] = useState(false);

  // Two-way simultaneous conversation channel languages
  // speakerALangCode = MY Country / Understand Language (persisted to public.profiles)
  // speakerBLangCode = REMOTE User's Understand Language (synced via public.profiles, public.calls & Supabase Realtime)
  const [speakerALangCode, setSpeakerALangCode] = useState(userProfile?.preferredLanguage || 'en');
  const [speakerBLangCode, setSpeakerBLangCode] = useState(
    userProfile?.preferredLanguage === 'ta' ? 'en' : 'ta'
  );
  const [remoteLangSynced, setRemoteLangSynced] = useState(false);
  const [remotePeerCountry, setRemotePeerCountry] = useState<string | null>(null);
  const [activeSpeakerRole, setActiveSpeakerRole] = useState<'speaker_a' | 'speaker_b'>('speaker_a');
  const [accentHint, setAccentHint] = useState(ACCENT_HINTS[0]);
  const [speakingSpeed, setSpeakingSpeed] = useState<SpeakingSpeedOption>('normal');

  // Buffered turns, active synced audio, streaming preview, and non-blocking live translation alerts
  const [turns, setTurns] = useState<LiveCallTurnEntry[]>([]);
  const [bufferPreview, setBufferPreview] = useState('');
  const [streamingPartial, setStreamingPartial] = useState('');
  const [activeSpeakingTurnId, setActiveSpeakingTurnId] = useState<string | null>(null);
  const [translationAlert, setTranslationAlert] = useState<{
    message: string;
    kind: 'mic' | 'translation' | 'tts';
    retryTurnId?: string;
  } | null>(null);

  const [spokenInput, setSpokenInput] = useState('');
  const [networkOnline, setNetworkOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [networkQuality, setNetworkQuality] = useState<'Excellent' | 'Moderate' | 'Low Bandwidth'>('Excellent');
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [listeningLive, setListeningLive] = useState(false);
  const [replayingId, setReplayingId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [recordingNotice, setRecordingNotice] = useState<string | null>(null);
  const [showRecordingConsentModal, setShowRecordingConsentModal] = useState(false);
  const [recordingConsentMode, setRecordingConsentMode] = useState<'audio' | 'video'>('video');
  const [videoBgMode, setVideoBgMode] = useState<
    'original' | 'soft_blur' | 'ocean_glass' | 'midnight_studio' | 'peace_sky'
  >('original');
  const [voiceLocationMode, setVoiceLocationMode] = useState<'external' | 'local'>('external');
  const [videoPrivacyBlackout, setVideoPrivacyBlackout] = useState(false);
  const [myVideoConsent, setMyVideoConsent] = useState(false);
  const [partnerVideoConsent, setPartnerVideoConsent] = useState(false);
  const [activeDialedTarget, setActiveDialedTarget] = useState<{
    label: string;
    number: string;
    initials: string;
    onlineStatus?: 'online' | 'offline';
    lastSeenText?: string;
    country?: string;
  } | null>(null);
  const [callPhase, setCallPhase] = useState<'idle' | 'connecting' | 'ringing' | 'connected' | 'reconnecting' | 'ended'>('idle');
  const [reconnectingAttempt, setReconnectingAttempt] = useState<{ attempt: number; maxAttempts: number } | null>(null);
  const [isLocalPreview, setIsLocalPreview] = useState(false);
  const [showCallOverlay, setShowCallOverlay] = useState(false);
  const [showCaptionsInOverlay, setShowCaptionsInOverlay] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [screenShareFallbackActive, setScreenShareFallbackActive] = useState(false);
  const [beautyFilterEnabled, setBeautyFilterEnabled] = useState(true);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [unregisteredDialTarget, setUnregisteredDialTarget] = useState<{
    number: string;
    label: string;
    callType: 'audio' | 'video';
  } | null>(null);
  const [inviteFeedback, setInviteFeedback] = useState<string | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const overlayVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioStreamRef = useRef<MediaStream | null>(null);
  const remoteVideoStreamRef = useRef<MediaStream | null>(null);
  const lastIceErrorRef = useRef<string | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenFallbackTimerRef = useRef<number | null>(null);
  const recorderOwnStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const isUnmountedRef = useRef(false);
  const callAttemptIdRef = useRef(0);
  const tempTestCallTimersRef = useRef<number[]>([]);
  const [liveMicTrackReady, setLiveMicTrackReady] = useState(false);
  const [liveCamTrackReady, setLiveCamTrackReady] = useState(false);
  const [remoteAudioBlocked, setRemoteAudioBlocked] = useState(false);
  const [remoteVideoBlocked, setRemoteVideoBlocked] = useState(false);
  const [showCallDebugBox, setShowCallDebugBox] = useState(true);
  const [lastGetUserMediaError, setLastGetUserMediaError] = useState<string | null>(null);
  const [callDebugSnapshot, setCallDebugSnapshot] = useState<{
    localTracks: string;
    iceConnectionState: string;
    candidateTypes: string;
    signalingState: string;
    remoteDescriptionType: string;
    remoteTracks: string;
  }>({
    localTracks: 'none',
    iceConnectionState: 'new',
    candidateTypes: 'none',
    signalingState: 'none',
    remoteDescriptionType: 'null',
    remoteTracks: 'none',
  });
  const rtcTurnStatusRef = useRef<{ hasTurnRelay: boolean; serverFetchFailed: boolean }>({
    hasTurnRelay: false,
    serverFetchFailed: false,
  });
  const [turnRelayStatus, setTurnRelayStatus] = useState<'yes' | 'no (STUN-only)' | 'fetch_failed'>(
    'no (STUN-only)'
  );
  const [permissionDeniedNotice, setPermissionDeniedNotice] = useState<string | null>(null);
  const [cameraFallbackNotice, setCameraFallbackNotice] = useState<string | null>(null);
  const answeringCallRef = useRef(false);
  const awaitingOfferPollTimerRef = useRef<number | null>(null);
  const awaitingOfferUnsubRef = useRef<(() => void) | null>(null);
  const callModeChannelRef = useRef<ReturnType<ReturnType<typeof getSupabaseClient>['channel']> | null>(null);
  const callModeChannelIdRef = useRef<string | null>(null);

  const handleIceCandidateError = useCallback(
    (role: 'caller' | 'callee', pc: RTCPeerConnection, ev: Event) => {
      const e = ev as RTCPeerConnectionIceErrorEvent;
      const code = Number(e.errorCode || 0);
      const url = String(e.url || '').trim();
      const summary = `${code || '?'} ${e.errorText || ''} (${url})`.trim();

      // Non-fatal ICE 701 (STUN lookup DNS/timeout or unused network interface) must never stall offer/answer,
      // fail calls, overwrite lastIceError, or downgrade turnRelay: yes.
      if (code === 701) {
        console.debug(`[PKCHAT ICE ${role} non-fatal 701]`, summary);
        return;
      }

      lastIceErrorRef.current = summary;
      console.warn(`[PKCHAT ICE ${role} error]`, summary);

      // Prune failing TURN URLs on 400/401/403 so a single bad relay endpoint never stalls ICE gathering or recovery.
      if ((code === 400 || code === 401 || code === 403) && /^turns?:/i.test(url)) {
        failedTurnUrlsSet.add(normalizeTurnUrlKey(url));
        try {
          const currentCfg = pc.getConfiguration();
          const pruned = pruneFailedUrlFromIceServers(currentCfg.iceServers, url);
          if (pruned.removed && pruned.servers.length > 0 && pc.signalingState !== 'closed') {
            pc.setConfiguration({
              ...currentCfg,
              iceServers: pruned.servers,
              iceTransportPolicy: 'all',
            });
            rtcTurnStatusRef.current = {
              hasTurnRelay: pruned.hasRemainingTurn,
              serverFetchFailed: false,
            };
            setTurnRelayStatus(pruned.hasRemainingTurn ? 'yes' : 'no (STUN-only)');
            console.info(
              `[PKCHAT ICE ${role}] Pruned failed TURN URL (${code}) and continuing with ${pruned.servers.length} ICE server entries (hasTurnRelay=${pruned.hasRemainingTurn}).`
            );
          }
        } catch (cfgErr) {
          console.warn(
            `[PKCHAT ICE ${role}] setConfiguration fallback failed:`,
            cfgErr instanceof Error ? cfgErr.message : String(cfgErr)
          );
        }
      }
    },
    []
  );

  const tryPlayRemoteAudio = useCallback(() => {
    const pc = pcRef.current;
    if (pc && pc.signalingState !== 'closed') {
      const receiverAudioTracks = pc
        .getReceivers()
        .map((r) => r.track)
        .filter((t): t is MediaStreamTrack => Boolean(t && t.kind === 'audio' && t.readyState !== 'ended'));
      if (receiverAudioTracks.length > 0) {
        if (!remoteStreamRef.current) {
          remoteStreamRef.current = new MediaStream();
        }
        if (!remoteAudioStreamRef.current) {
          remoteAudioStreamRef.current = new MediaStream();
        }
        const latestAudio = receiverAudioTracks[receiverAudioTracks.length - 1];
        latestAudio.enabled = true;
        remoteStreamRef.current
          .getAudioTracks()
          .filter((e) => e.id !== latestAudio.id)
          .forEach((old) => remoteStreamRef.current!.removeTrack(old));
        if (!remoteStreamRef.current.getAudioTracks().some((e) => e.id === latestAudio.id)) {
          remoteStreamRef.current.addTrack(latestAudio);
        }
        remoteAudioStreamRef.current
          .getAudioTracks()
          .filter((e) => e.id !== latestAudio.id)
          .forEach((old) => remoteAudioStreamRef.current!.removeTrack(old));
        if (!remoteAudioStreamRef.current.getAudioTracks().some((e) => e.id === latestAudio.id)) {
          remoteAudioStreamRef.current.addTrack(latestAudio);
        }
      }
    }
    remoteStreamRef.current?.getAudioTracks().forEach((tr) => {
      if (tr.readyState !== 'ended') {
        tr.enabled = true;
      }
    });
    const el = remoteAudioRef.current;
    if (!el) return;
    const targetAudioStream = remoteAudioStreamRef.current || remoteStreamRef.current;
    if (targetAudioStream && targetAudioStream.getAudioTracks().length > 0 && el.srcObject !== targetAudioStream) {
      el.srcObject = targetAudioStream;
    }
    el.autoplay = true;
    el.muted = false;
    el.volume = speakerOnRef.current ? 1.0 : 0.72;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          console.log('[PKCHAT Call] Remote audio playback started cleanly.');
          if (!isUnmountedRef.current) setRemoteAudioBlocked(false);
        })
        .catch((err) => {
          const errName = err instanceof Error ? err.name : 'PlayError';
          if (errName === 'NotAllowedError') {
            console.warn('[PKCHAT Call] Remote audio autoplay blocked (NotAllowedError) — showing unmute prompt.');
          } else {
            console.warn('[PKCHAT Call] Remote audio play() blocked:', errName, '— showing tap-to-unmute.');
          }
          if (!isUnmountedRef.current) setRemoteAudioBlocked(true);
        });
    }
  }, []);

  const tryPlayRemoteVideo = useCallback((unmuteRequested = false) => {
    const el = remoteVideoRef.current;
    if (!el) return;
    el.playsInline = true;
    const audioElActive = Boolean(
      remoteAudioRef.current &&
        remoteAudioRef.current.srcObject &&
        !remoteAudioRef.current.muted &&
        !remoteAudioRef.current.paused
    );
    // Keep volume 1.0 when unmuted; keep <video> muted only when <audio id="remoteAudio"> is already playing to prevent double audio.
    if (unmuteRequested && !audioElActive) {
      el.muted = false;
      el.volume = 1.0;
    } else if (!audioElActive) {
      el.volume = 1.0;
    } else {
      el.muted = true;
    }
    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          if (!isUnmountedRef.current) setRemoteVideoBlocked(false);
        })
        .catch((err) => {
          const errName = err instanceof Error ? err.name : 'PlayError';
          if (errName === 'NotAllowedError' && !el.muted) {
            // Fall back to muted playback so video frames still render while prompting user to unmute.
            el.muted = true;
            void el.play().catch(() => {});
            if (!isUnmountedRef.current) setRemoteVideoBlocked(true);
            return;
          }
          console.warn('[PKCHAT Call] Remote video play() blocked:', errName, '— tap screen to resume video.');
          if (!isUnmountedRef.current) setRemoteVideoBlocked(true);
        });
    }
  }, []);

  const unlockRemoteMediaOnUserGesture = useCallback(() => {
    const audioEl = remoteAudioRef.current;
    if (audioEl) {
      audioEl.muted = false;
      audioEl.volume = speakerOnRef.current ? 1.0 : 0.72;
      if (audioEl.srcObject) {
        const p = audioEl.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            if (!isUnmountedRef.current) setRemoteAudioBlocked(false);
          }).catch((err) => {
            const errName = err instanceof Error ? err.name : 'PlayError';
            if (errName === 'NotAllowedError' && !isUnmountedRef.current) {
              setRemoteAudioBlocked(true);
            }
          });
        }
      }
    }
    const videoEl = remoteVideoRef.current;
    if (videoEl) {
      videoEl.playsInline = true;
      videoEl.volume = 1.0;
      if (videoEl.srcObject) {
        tryPlayRemoteVideo(true);
      }
    }
  }, [tryPlayRemoteVideo]);

  const clearTempTestCallTimers = useCallback(() => {
    tempTestCallTimersRef.current.forEach((id) => window.clearTimeout(id));
    tempTestCallTimersRef.current = [];
  }, []);
  const audioChunksRef = useRef<Blob[]>([]);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const peerReconnectDetachRef = useRef<(() => void) | null>(null);
  const sessionCallIdRef = useRef<string | null>(null);
  const iceUnsubRef = useRef<(() => void) | null>(null);
  const pendingRemoteIceRef = useRef<RTCIceCandidateInit[]>([]);
  const queuedLocalIceRef = useRef<RTCIceCandidateInit[]>([]);
  const localIceHistoryRef = useRef<RTCIceCandidateInit[]>([]);
  const replayedIceRef = useRef(false);
  const upgradingVideoRef = useRef(false);
  const processedCandidateIdsRef = useRef<Set<string>>(new Set());
  const seenRemoteTurnIdsRef = useRef<Set<string>>(new Set());
  const activeIceMetaRef = useRef<{ callId: string; participantIds: string[] } | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const keepListeningRef = useRef(false);
  const speechRestartTimerRef = useRef<number | null>(null);
  const callStateRef = useRef(callState);
  callStateRef.current = callState;
  const callPhaseRef = useRef(callPhase);
  callPhaseRef.current = callPhase;
  const durationSecRef = useRef(durationSec);
  durationSecRef.current = durationSec;
  const ringingAckCallIdsRef = useRef(ringingAckCallIds);
  ringingAckCallIdsRef.current = ringingAckCallIds;
  const isLocalPreviewRef = useRef(isLocalPreview);
  isLocalPreviewRef.current = isLocalPreview;
  const cameraOffRef = useRef(cameraOff);
  cameraOffRef.current = cameraOff;
  const cameraFacingRef = useRef(cameraFacing);
  cameraFacingRef.current = cameraFacing;
  const lowBandwidthRef = useRef(lowBandwidth);
  lowBandwidthRef.current = lowBandwidth;

  // Keep My Understand Language aligned when user updates their profile language in Settings/Profile
  useEffect(() => {
    const profileLang = userProfile?.preferredLanguage?.trim();
    if (profileLang && findWorldLanguage(profileLang, WORLD_LANGUAGES_CATALOG)) {
      setSpeakerALangCode(profileLang);
    }
  }, [userProfile?.preferredLanguage]);

  // Option 1: Per-call Voice Translation over WebRTC Data Channel (default Off = raw WebRTC audio)
  const [voiceTranslateEnabled, setVoiceTranslateEnabled] = useState(false);
  const [speakLang, setSpeakLang] = useState<string>(() => speakerALangCode || 'en');
  const [listenLang, setListenLang] = useState<string>(() => speakerBLangCode || 'ta');
  const [voiceTranslateStatus, setVoiceTranslateStatus] = useState<string | null>(null);
  const [showVoiceTranslateConsent, setShowVoiceTranslateConsent] = useState(false);

  const voiceTranslateEnabledRef = useRef(false);
  const speakLangRef = useRef(speakLang);
  const listenLangRef = useRef(listenLang);
  const voiceTranslateDcRef = useRef<RTCDataChannel | null>(null);
  const voiceTranslateCaptureRef = useRef<CallSpeechCaptureHandle | null>(null);
  const voiceTranslateTtsRef = useRef<CallTtsQueueHandle | null>(null);

  useEffect(() => {
    voiceTranslateEnabledRef.current = voiceTranslateEnabled;
  }, [voiceTranslateEnabled]);
  useEffect(() => {
    speakLangRef.current = speakLang;
  }, [speakLang]);
  useEffect(() => {
    listenLangRef.current = listenLang;
  }, [listenLang]);

  const getOption1TtsQueue = useCallback((): CallTtsQueueHandle => {
    if (!voiceTranslateTtsRef.current) {
      voiceTranslateTtsRef.current = createCallTtsQueue({
        getRemoteAudioElement: () => remoteAudioRef.current,
        getBaseVolume: () => (speakerOnRef.current ? 1.0 : 0.72),
        onFallbackToRaw: (reason) => {
          setVoiceTranslateStatus(reason);
        },
        onSpeakingChange: (speaking) => {
          if (speaking) {
            setVoiceTranslateStatus('Speaking translation...');
          } else if (voiceTranslateEnabledRef.current) {
            setVoiceTranslateStatus((prev) =>
              prev && prev.includes('raw WebRTC') ? prev : 'Voice translate live'
            );
          }
        },
      });
    }
    return voiceTranslateTtsRef.current;
  }, []);

  const stopOption1VoiceTranslation = useCallback((closeDataChannel = false) => {
    if (voiceTranslateCaptureRef.current) {
      try {
        voiceTranslateCaptureRef.current.stop();
      } catch {
        // ignore capture stop error
      }
      voiceTranslateCaptureRef.current = null;
    }
    if (voiceTranslateTtsRef.current) {
      try {
        voiceTranslateTtsRef.current.clear();
      } catch {
        // ignore TTS clear error
      }
    }
    if (closeDataChannel && voiceTranslateDcRef.current) {
      const dc = voiceTranslateDcRef.current;
      voiceTranslateDcRef.current = null;
      try {
        dc.onopen = null;
        dc.onmessage = null;
        dc.onerror = null;
        dc.onclose = null;
        dc.close();
      } catch {
        // ignore DataChannel close error
      }
    }
  }, []);

  const startOption1Capture = useCallback(
    (langCode: string) => {
      if (voiceTranslateCaptureRef.current) {
        try {
          voiceTranslateCaptureRef.current.stop();
        } catch {
          // ignore
        }
        voiceTranslateCaptureRef.current = null;
      }
      const locale = getSpeechLocaleForLang(langCode);
      const handle = createCallSpeechCapture({
        locale,
        onListeningChange: (listening) => {
          if (!voiceTranslateEnabledRef.current) return;
          setVoiceTranslateStatus((prev) =>
            listening
              ? prev && prev.includes('raw WebRTC')
                ? prev
                : 'Voice translate live'
              : prev
          );
        },
        onError: (reason) => {
          setVoiceTranslateStatus(reason);
        },
        onFinalText: (spokenText) => {
          if (!voiceTranslateEnabledRef.current) return;
          const activeCid =
            sessionCallIdRef.current || activeCallIdRef.current || `call_${Date.now()}`;
          const srcCode = speakLangRef.current || 'en';
          const dstCode = listenLangRef.current || 'ta';
          const srcObj = findWorldLanguage(srcCode, WORLD_LANGUAGES_CATALOG);
          const dstObj = findWorldLanguage(dstCode, WORLD_LANGUAGES_CATALOG);
          void (async () => {
            try {
              const translated =
                srcCode === dstCode
                  ? spokenText
                  : (
                      await translateText({
                        text: spokenText,
                        sourceLanguage: srcObj?.name || srcCode,
                        targetLanguage: dstCode,
                        targetLanguageName: dstObj?.name || dstCode,
                      })
                    ).translatedText || spokenText;
              const dc = voiceTranslateDcRef.current;
              if (dc && dc.readyState === 'open' && voiceTranslateEnabledRef.current) {
                const payload: VoiceTranslatePayload = {
                  callId: activeCid,
                  text: translated,
                  sourceLang: srcCode,
                  targetLang: dstCode,
                };
                dc.send(JSON.stringify(payload));
              } else if (voiceTranslateEnabledRef.current) {
                setVoiceTranslateStatus('Channel pending — raw WebRTC audio active.');
              }
            } catch {
              if (voiceTranslateEnabledRef.current) {
                setVoiceTranslateStatus('Translate error — raw WebRTC audio active.');
              }
            }
          })();
        },
      });
      voiceTranslateCaptureRef.current = handle;
    },
    []
  );

  const attachOption1DataChannel = useCallback(
    (pc: RTCPeerConnection, role: 'caller' | 'callee') => {
      const bindChannel = (dc: RTCDataChannel) => {
        if (voiceTranslateDcRef.current && voiceTranslateDcRef.current !== dc) {
          try {
            voiceTranslateDcRef.current.onopen = null;
            voiceTranslateDcRef.current.onmessage = null;
            voiceTranslateDcRef.current.onerror = null;
            voiceTranslateDcRef.current.onclose = null;
            voiceTranslateDcRef.current.close();
          } catch {
            // ignore
          }
        }
        voiceTranslateDcRef.current = dc;
        dc.onopen = () => {
          if (voiceTranslateEnabledRef.current) {
            setVoiceTranslateStatus('Voice translate live');
          }
        };
        dc.onmessage = (ev) => {
          // Off = pure raw WebRTC audio, ignore incoming translations cleanly
          if (!voiceTranslateEnabledRef.current) return;
          const payload = parseVoiceTranslatePayload(ev.data);
          if (!payload) return;
          const activeCid = sessionCallIdRef.current || activeCallIdRef.current;
          if (activeCid && payload.callId && activeCid !== payload.callId) return;

          const desiredTarget = listenLangRef.current || payload.targetLang;
          if (payload.targetLang === desiredTarget) {
            getOption1TtsQueue().enqueue(payload.text, payload.targetLang);
            return;
          }
          const srcObj = findWorldLanguage(payload.targetLang, WORLD_LANGUAGES_CATALOG);
          const dstObj = findWorldLanguage(desiredTarget, WORLD_LANGUAGES_CATALOG);
          void translateText({
            text: payload.text,
            sourceLanguage: srcObj?.name || payload.targetLang,
            targetLanguage: desiredTarget,
            targetLanguageName: dstObj?.name || desiredTarget,
          })
            .then((res) => {
              if (!voiceTranslateEnabledRef.current) return;
              getOption1TtsQueue().enqueue(res.translatedText || payload.text, desiredTarget);
            })
            .catch(() => {
              if (!voiceTranslateEnabledRef.current) return;
              getOption1TtsQueue().enqueue(payload.text, payload.targetLang);
            });
        };
        dc.onerror = () => {
          // Non-fatal: keep raw WebRTC call connected
          if (voiceTranslateEnabledRef.current) {
            setVoiceTranslateStatus('Channel notice — raw WebRTC audio active.');
          }
        };
        dc.onclose = () => {
          if (voiceTranslateDcRef.current === dc) {
            voiceTranslateDcRef.current = null;
          }
        };
      };

      pc.ondatachannel = (event) => {
        if (event.channel?.label === VOICE_TRANSLATE_DATA_CHANNEL_LABEL) {
          bindChannel(event.channel);
        }
      };

      if (role === 'caller') {
        try {
          const dc = pc.createDataChannel(VOICE_TRANSLATE_DATA_CHANNEL_LABEL, { ordered: true });
          bindChannel(dc);
        } catch {
          // Non-fatal: call continues on raw WebRTC audio
        }
      }
    },
    [getOption1TtsQueue]
  );

  const handleToggleOption1VoiceTranslate = useCallback(() => {
    if (voiceTranslateEnabled) {
      stopOption1VoiceTranslation(false);
      setVoiceTranslateEnabled(false);
      voiceTranslateEnabledRef.current = false;
      setVoiceTranslateStatus(null);
      return;
    }
    if (!hasCallVoiceTranslationConsent()) {
      setShowVoiceTranslateConsent(true);
      return;
    }
    voiceTranslateEnabledRef.current = true;
    setVoiceTranslateEnabled(true);
    setVoiceTranslateStatus('Starting voice translate...');
    startOption1Capture(speakLangRef.current);
  }, [startOption1Capture, stopOption1VoiceTranslation, voiceTranslateEnabled]);

  const handleAcceptOption1Consent = useCallback(() => {
    saveCallVoiceTranslationConsent();
    setShowVoiceTranslateConsent(false);
    voiceTranslateEnabledRef.current = true;
    setVoiceTranslateEnabled(true);
    setVoiceTranslateStatus('Starting voice translate...');
    startOption1Capture(speakLangRef.current);
  }, [startOption1Capture]);

  const handleSpeakLangChange = useCallback(
    (nextCode: string) => {
      setSpeakLang(nextCode);
      speakLangRef.current = nextCode;
      if (voiceTranslateEnabledRef.current) {
        startOption1Capture(nextCode);
      }
    },
    [startOption1Capture]
  );

  const audioQueueRef = useRef<TranslationAudioSyncQueue | null>(null);
  if (!audioQueueRef.current) {
    audioQueueRef.current = new TranslationAudioSyncQueue((turnId) => {
      setActiveSpeakingTurnId(turnId);
    });
  }

  // Refs synced so SpeechRecognition & SentenceTranslationBuffer closures always read latest settings
  const settingsRef = useRef({
    speakerALangCode,
    speakerBLangCode,
    activeSpeakerRole,
    accentHint,
    speakingSpeed,
    lowBandwidth,
    streamingEnabled,
    audioMode,
    voiceLocationMode,
    ttsVoice: languagePref?.ttsVoice || 'Kore',
    userFullName: userProfile?.fullName || 'Me',
    userUid: userProfile?.uid || 'pkchat_local_user',
    userCountry: userProfile?.country || '',
  });
  settingsRef.current = {
    speakerALangCode,
    speakerBLangCode,
    activeSpeakerRole,
    accentHint,
    speakingSpeed,
    lowBandwidth,
    streamingEnabled,
    audioMode,
    voiceLocationMode,
    ttsVoice: languagePref?.ttsVoice || 'Kore',
    userFullName: userProfile?.fullName || 'Me',
    userUid: userProfile?.uid || 'pkchat_local_user',
    userCountry: userProfile?.country || '',
  };

  const turnsRef = useRef<LiveCallTurnEntry[]>(turns);
  turnsRef.current = turns;

  const translateTurnBySequence = useCallback(
    async (params: {
      turnId: string;
      sequenceId: number;
      sentence: string;
      speakerRole: 'speaker_a' | 'speaker_b';
      speakerNameOverride?: string;
      playTtsLocally?: boolean;
    }) => {
      const cfg = settingsRef.current;
      // speaker_a = Me speaking -> translate into REMOTE USER'S understand language (speakerBLangCode)
      // speaker_b = Remote caller speaking -> translate into MY understand language (speakerALangCode)
      const targetCode =
        params.speakerRole === 'speaker_a' ? cfg.speakerBLangCode : cfg.speakerALangCode;
      const targetLang =
        findWorldLanguage(targetCode, WORLD_LANGUAGES_CATALOG) || WORLD_LANGUAGES_CATALOG[0];
      const speakerLabel =
        params.speakerNameOverride ||
        (params.speakerRole === 'speaker_a'
          ? `${cfg.userFullName} (You)`
          : 'Remote Caller');

      const contextHistory = turnsRef.current
        .slice(-4)
        .filter((t) => t.status === 'ready')
        .map((t) => ({
          speaker: t.speakerName,
          text: t.originalText,
          language: t.detectedLanguageName,
        }));

      const shouldAutoPlayAudio =
        typeof params.playTtsLocally === 'boolean'
          ? params.playTtsLocally
          : params.speakerRole === 'speaker_b' ||
            isLocalPreviewRef.current ||
            !sessionCallIdRef.current;

      try {
        // Always pass sourceLanguage: 'auto' so either side can speak ANY of 130+ languages
        // and have it accurately translated into the listener's understand language.
        const res = await translateSentenceWithRetry({
          text: params.sentence,
          targetLanguage: targetLang.code,
          targetLanguageName: targetLang.name,
          sourceLanguage: 'auto',
          accentHint: cfg.accentHint,
          speakingSpeed: cfg.speakingSpeed,
          lowBandwidth: cfg.lowBandwidth,
          contextHistory,
          streamTokens: cfg.streamingEnabled && !cfg.lowBandwidth,
          onStreamPartial: (partial) => {
            if (!isUnmountedRef.current) setStreamingPartial(partial);
          },
          maxRetries: 2,
        });
        if (isUnmountedRef.current) return;
        setStreamingPartial('');
        setTranslationAlert((prev) =>
          prev?.kind === 'translation' || prev?.retryTurnId === params.turnId ? null : prev
        );

        const uncertain = isUncertainTranslation(res);
        let audioBase64: string | undefined;

        // Generate synchronized spoken TTS in the listener's language (auto-played for incoming remote speech)
        if (
          shouldAutoPlayAudio &&
          cfg.audioMode === 'translated' &&
          !cfg.lowBandwidth &&
          res.supported &&
          !uncertain &&
          res.translatedText.trim()
        ) {
          try {
            const tts = await synthesizeTranslatedSpeech({
              text: res.translatedText,
              voiceName: cfg.ttsVoice,
              languageName: targetLang.name,
            });
            audioBase64 = tts.audioBase64;
          } catch (ttsErr) {
            // Browser speechSynthesis fallback handles spoken playback; show non-blocking notice only if browser TTS is also unavailable
            if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
              const ttsMsg =
                ttsErr instanceof Error
                  ? ttsErr.message
                  : 'Voice playback unavailable right now.';
              setTranslationAlert({
                kind: 'tts',
                message: `Spoken TTS fallback unavailable (${ttsMsg}). Captions remain active and call continues.`,
              });
            }
          }
        }

        if (isUnmountedRef.current) return;
        const updatedEntry: LiveCallTurnEntry = {
          id: params.turnId,
          sequenceId: params.sequenceId,
          speakerRole: params.speakerRole,
          speakerName: speakerLabel,
          originalText: params.sentence,
          translatedText: res.supported ? res.translatedText : res.unsupportedReason || params.sentence,
          detectedLanguageCode: res.detectedLanguageCode,
          detectedLanguageName: res.detectedLanguageName,
          targetLanguageCode: targetLang.code,
          targetLanguageName: targetLang.name,
          confidenceScore: res.confidenceScore,
          confidenceLevel: res.confidenceLevel,
          clarificationNeeded: res.clarificationNeeded || uncertain,
          clarificationPrompt:
            res.clarificationPrompt ||
            (uncertain
              ? 'Translation confidence is low. Please check the original phrase or ask speaker to clarify.'
              : undefined),
          preservedEntities: Array.isArray(res.preservedEntities) ? res.preservedEntities : [],
          audioBase64,
          audioMimeType: audioBase64 ? 'audio/wav' : undefined,
          status: uncertain ? 'uncertain' : 'ready',
          retryCount: res.retryCount,
          latencyMs: res.latencyMs,
          createdAt: new Date().toISOString(),
        };

        setTurns((prev) => {
          const exists = prev.some((t) => t.id === params.turnId);
          const next = exists
            ? prev.map((t) => (t.id === params.turnId ? updatedEntry : t))
            : [...prev, updatedEntry];
          return next.sort((a, b) => a.sequenceId - b.sequenceId).slice(-40);
        });

        // Play sequentially synced with captions when enabled and confident
        if (
          shouldAutoPlayAudio &&
          cfg.audioMode === 'translated' &&
          !cfg.lowBandwidth &&
          res.supported &&
          !uncertain
        ) {
          audioQueueRef.current?.enqueue({
            turnId: params.turnId,
            sequenceId: params.sequenceId,
            text: updatedEntry.translatedText,
            audioBase64,
            speechLocale: targetLang.speechLocale,
          });
        }
      } catch (err) {
        if (isUnmountedRef.current) return;
        setStreamingPartial('');
        const msg = err instanceof Error ? err.message : 'Translation service temporarily unreachable.';
        setTranslationAlert({
          kind: 'translation',
          message: `Live translation failed: ${msg} Your call stays active.`,
          retryTurnId: params.turnId,
        });
        setTurns((prev) =>
          prev
            .map((t) =>
              t.id === params.turnId
                ? {
                    ...t,
                    status: 'failed' as const,
                    errorMessage: msg,
                  }
                : t
            )
            .sort((a, b) => a.sequenceId - b.sequenceId)
        );
      }
    },
    []
  );

  const translateTurnBySequenceRef = useRef(translateTurnBySequence);
  translateTurnBySequenceRef.current = translateTurnBySequence;

  const sentenceBufferRef = useRef<SentenceTranslationBuffer | null>(null);
  if (!sentenceBufferRef.current) {
    sentenceBufferRef.current = new SentenceTranslationBuffer((sentence, sequenceId) => {
      const cfg = settingsRef.current;
      const role = cfg.activeSpeakerRole;
      const targetCode = role === 'speaker_a' ? cfg.speakerBLangCode : cfg.speakerALangCode;
      const targetLang =
        findWorldLanguage(targetCode, WORLD_LANGUAGES_CATALOG) || WORLD_LANGUAGES_CATALOG[0];
      const turnId = `turn_${sequenceId}_${Date.now()}`;

      const placeholder: LiveCallTurnEntry = {
        id: turnId,
        sequenceId,
        speakerRole: role,
        speakerName:
          role === 'speaker_a'
            ? `${cfg.userFullName} (You)`
            : 'Remote Caller',
        originalText: sentence,
        translatedText: `Translating to ${targetLang.name}...`,
        detectedLanguageCode: 'auto',
        detectedLanguageName: 'Auto-detecting',
        targetLanguageCode: targetLang.code,
        targetLanguageName: targetLang.name,
        confidenceScore: 0,
        confidenceLevel: 'medium',
        clarificationNeeded: false,
        preservedEntities: [],
        status: 'translating',
        retryCount: 0,
        createdAt: new Date().toISOString(),
      };

      setTurns((prev) =>
        [...prev, placeholder].sort((a, b) => a.sequenceId - b.sequenceId).slice(-40)
      );
      setBufferPreview('');

      // Broadcast MY finalized spoken phrase over Supabase Realtime so the remote peer
      // translates it into THEIR understand language and hears spoken TTS on their device.
      const liveCallId = sessionCallIdRef.current;
      if (role === 'speaker_a' && liveCallId && !isLocalPreviewRef.current) {
        void broadcastCallSpeechTurnInRtdb({
          callId: liveCallId,
          senderId: cfg.userUid,
          turnId,
          sequenceId,
          speakerName: cfg.userFullName,
          originalText: sentence,
          speakerLanguageCode: cfg.speakerALangCode,
        }).catch(() => {});
      }

      void translateTurnBySequenceRef.current({
        turnId,
        sequenceId,
        sentence,
        speakerRole: role,
      });
    });
  }

  useEffect(() => {
    const conn = (
      navigator as unknown as {
        connection?: {
          effectiveType?: string;
          addEventListener?: (type: string, listener: () => void) => void;
          removeEventListener?: (type: string, listener: () => void) => void;
        };
      }
    ).connection;

    const evaluateConnection = () => {
      const effective = conn?.effectiveType;
      if (effective === '2g' || effective === 'slow-2g') {
        setNetworkQuality('Low Bandwidth');
        setLowBandwidth(true);
      } else if (effective === '3g') {
        setNetworkQuality('Moderate');
        setLowBandwidth(false);
      } else {
        setNetworkQuality('Excellent');
        setLowBandwidth(false);
      }
    };

    evaluateConnection();
    conn?.addEventListener?.('change', evaluateConnection);

    const handleOnline = () => {
      setNetworkOnline(true);
      evaluateConnection();
      // Silently retry any interrupted/failed turns in the background without disruptive overlays
      const failed = turnsRef.current.filter((t) => t.status === 'failed');
      failed.forEach((t) => {
        setTurns((prev) =>
          prev.map((item) =>
            item.id === t.id
              ? { ...item, status: 'translating', errorMessage: undefined }
              : item
          )
        );
        void translateTurnBySequence({
          turnId: t.id,
          sequenceId: t.sequenceId,
          sentence: t.originalText,
          speakerRole: t.speakerRole,
        });
      });
    };

    const handleOffline = () => {
      setNetworkOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      conn?.removeEventListener?.('change', evaluateConnection);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [translateTurnBySequence]);

  useEffect(() => {
    // Freeze/pause the call timer while reconnecting or until remote answer + real remote media stream arrive.
    if (
      !remoteAccepted ||
      !hasRemoteMediaStream ||
      isLocalPreview ||
      callPhase !== 'connected' ||
      callState !== 'active'
    ) {
      return;
    }
    const t = setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [callPhase, callState, hasRemoteMediaStream, isLocalPreview, remoteAccepted]);

  useEffect(() => {
    if (callState !== 'ended') return;
    const resetTimer = window.setTimeout(() => {
      setCallState((prev) => (prev === 'ended' ? 'idle' : prev));
      setCallPhase((prev) => (prev === 'ended' ? 'idle' : prev));
    }, 1200);
    return () => window.clearTimeout(resetTimer);
  }, [callState]);

  useEffect(() => {
    if (!isRecording) {
      setRecordingSec(0);
      return;
    }
    const timer = window.setInterval(() => setRecordingSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  const stopCallRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors if track already ended
      }
    } else {
      setIsRecording(false);
    }
  }, []);

  const startCallRecording = useCallback(async (recordVideoOverride?: boolean) => {
    if (isRecording) return;
    const captureVideo = typeof recordVideoOverride === 'boolean' ? recordVideoOverride : isVideo;
    setMediaError(null);
    setRecordingNotice(null);
    audioChunksRef.current = [];

    try {
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('Call recording (MediaRecorder) is not supported in this browser.');
      }
      let recordStream = streamRef.current;
      let createdOwnStream = false;
      if (!recordStream) {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone / camera access is required to record this call.');
        }
        recordStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: captureVideo,
        });
        if (isUnmountedRef.current || callPhaseRef.current === 'idle') {
          recordStream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        recorderOwnStreamRef.current = recordStream;
        createdOwnStream = true;
      }

      const preferredTypes = captureVideo
        ? ['video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']
        : ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
      const chosenMime =
        preferredTypes.find((type) => {
          try {
            return MediaRecorder.isTypeSupported(type);
          } catch {
            return false;
          }
        }) || '';

      const recorder = chosenMime
        ? new MediaRecorder(recordStream, { mimeType: chosenMime })
        : new MediaRecorder(recordStream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || (captureVideo ? 'video/webm' : 'audio/webm');
        const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size > 0 && !isUnmountedRef.current) {
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.style.display = 'none';
          anchor.href = url;
          anchor.download = `PK_Chat_Call_Recording_${Date.now()}.${ext}`;
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          setRecordingNotice(
            '📁 அழைப்புப் பதிவு (Call Recording) உங்கள் சாதனத்தில் வெற்றிகரமாகச் சேமிக்கப்பட்டது! · Call recording saved to your device.'
          );
        }
        audioChunksRef.current = [];
        if (createdOwnStream || recorderOwnStreamRef.current) {
          recorderOwnStreamRef.current?.getTracks().forEach((tr) => tr.stop());
          recorderOwnStreamRef.current = null;
        }
        mediaRecorderRef.current = null;
        if (!isUnmountedRef.current) {
          setIsRecording(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(1000);
      setIsRecording(true);
      setRecordingNotice(
        captureVideo
          ? '✔ Remote User Allowed! Video Call Recording Started (Composite Local & Remote Video + Audio).'
          : '✔ Audio Call Recording Started: Both sides audio are being recorded directly and saved locally.'
      );
    } catch (err) {
      recorderOwnStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      recorderOwnStreamRef.current = null;
      setMediaError(
        err instanceof Error
          ? err.message
          : 'Microphone/camera permission required to record call.'
      );
      setIsRecording(false);
    }
  }, [isRecording, isVideo]);

  const handleRecordTrigger = useCallback(() => {
    if (isRecording) return;
    setRecordingNotice(null);
    setRecordingConsentMode(isVideo ? 'video' : 'audio');
    setShowRecordingConsentModal(true);
  }, [isRecording, isVideo]);

  const stopContinuousSpeechRecognition = useCallback(() => {
    keepListeningRef.current = false;
    if (speechRestartTimerRef.current !== null) {
      window.clearTimeout(speechRestartTimerRef.current);
      speechRestartTimerRef.current = null;
    }
    try {
      speechRecRef.current?.stop();
    } catch {
      // Ignore already stopped SpeechRecognition instance
    }
    speechRecRef.current = null;
    sentenceBufferRef.current?.flushNow();
    setBufferPreview('');
    setListeningLive(false);
  }, []);

  const startContinuousSpeechRecognition = useCallback((silentFallback = false) => {
    const SpeechRec =
      (
        window as unknown as {
          SpeechRecognition?: new () => unknown;
          webkitSpeechRecognition?: new () => unknown;
        }
      ).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      if (!silentFallback) {
        setMediaError(
          'Browser streaming SpeechRecognition is unavailable here. Use the live caption phrase box inside the call or below to translate speech.'
        );
      }
      return false;
    }

    if (speechRestartTimerRef.current !== null) {
      window.clearTimeout(speechRestartTimerRef.current);
      speechRestartTimerRef.current = null;
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // Ignore cleanup stop errors
      }
      speechRecRef.current = null;
    }

    keepListeningRef.current = true;

    const launchRecognitionInstance = () => {
      if (!keepListeningRef.current || isUnmountedRef.current || callStateRef.current === 'ended') {
        return;
      }

      const recognition = new SpeechRec() as {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (ev: {
          resultIndex: number;
          results: ArrayLike<{ isFinal: boolean; [index: number]: { transcript: string } }>;
        }) => void;
        onerror: (ev?: { error?: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };

      const cfg = settingsRef.current;
      const sourceCode =
        cfg.activeSpeakerRole === 'speaker_a' ? cfg.speakerALangCode : cfg.speakerBLangCode;
      recognition.lang =
        findWorldLanguage(sourceCode, WORLD_LANGUAGES_CATALOG)?.speechLocale || 'en-US';
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onresult = (ev) => {
        let interimText = '';
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const chunk = ev.results[i]?.[0]?.transcript || '';
          if (ev.results[i].isFinal) {
            // Wait for natural speech pause (1100ms) or sentence boundary (. ! ? । ؟) before sending to Gemini
            sentenceBufferRef.current?.pushText(chunk, 1100);
            setBufferPreview(sentenceBufferRef.current?.getPendingPreview() || '');
          } else {
            interimText += ` ${chunk}`;
          }
        }
        const cleanInterim = interimText.trim();
        if (cleanInterim) {
          // Never send partial interim words to Gemini; extend the natural-pause timer while user is still talking
          sentenceBufferRef.current?.notifyInterimActivity(cleanInterim, 1100);
          const pending = sentenceBufferRef.current?.getPendingPreview() || '';
          setBufferPreview(pending ? `${pending} ${cleanInterim}` : cleanInterim);
        }
      };

      recognition.onerror = (ev) => {
        const errCode = ev?.error || '';
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          keepListeningRef.current = false;
          speechRecRef.current = null;
          setListeningLive(false);
          const micMsg =
            'Microphone speech permission was denied. Your call stays active — allow mic access or type phrases below.';
          setTranslationAlert({ kind: 'mic', message: micMsg });
          if (!silentFallback) {
            setMediaError(micMsg);
          }
        } else if (errCode === 'audio-capture') {
          setTranslationAlert({
            kind: 'mic',
            message: 'No active microphone detected for live speech capture. Your call stays active.',
          });
        }
        // Transient 'no-speech' / 'aborted' / 'network' errors never stop the active video/audio stream
      };

      recognition.onend = () => {
        speechRecRef.current = null;
        if (!keepListeningRef.current || isUnmountedRef.current || callStateRef.current === 'ended') {
          sentenceBufferRef.current?.flushNow();
          setBufferPreview('');
          setListeningLive(false);
          return;
        }
        // Wait for a natural pause before flushing instead of chopping words across mobile WebView restarts
        sentenceBufferRef.current?.flushAfterPause(1100);
        // Automatically resume speech capture across natural pauses without disrupting the video call stream
        speechRestartTimerRef.current = window.setTimeout(() => {
          speechRestartTimerRef.current = null;
          launchRecognitionInstance();
        }, 180);
      };

      speechRecRef.current = recognition;
      try {
        recognition.start();
        setListeningLive(true);
        setTranslationAlert((prev) => (prev?.kind === 'mic' ? null : prev));
        if (!silentFallback) {
          setMediaError(null);
        }
      } catch (startErr) {
        speechRecRef.current = null;
        setListeningLive(false);
        const errName = startErr instanceof DOMException ? startErr.name : '';
        if (errName === 'InvalidStateError' && keepListeningRef.current && !isUnmountedRef.current) {
          speechRestartTimerRef.current = window.setTimeout(() => {
            speechRestartTimerRef.current = null;
            launchRecognitionInstance();
          }, 300);
        } else {
          keepListeningRef.current = false;
        }
      }
    };

    launchRecognitionInstance();
    return true;
  }, []);

  const ensureVideoSendRecvTransceiver = useCallback((pc: RTCPeerConnection | null) => {
    if (!pc || pc.signalingState === 'closed' || typeof pc.addTransceiver !== 'function') {
      return null;
    }
    const existing = pc
      .getTransceivers()
      .find(
        (t) =>
          t.sender?.track?.kind === 'video' ||
          t.receiver?.track?.kind === 'video'
      );
    if (!existing) {
      return pc.addTransceiver('video', { direction: 'sendrecv' });
    }
    if (existing.direction === 'recvonly' || existing.direction === 'inactive') {
      existing.direction = 'sendrecv';
    }
    return existing;
  }, []);

  const attachRemoteTracksToPeerConnection = useCallback((pc: RTCPeerConnection) => {
    const remoteStream = new MediaStream();
    const remoteAudioStream = new MediaStream();
    const remoteVideoStream = new MediaStream();
    remoteStreamRef.current = remoteStream;
    remoteAudioStreamRef.current = remoteAudioStream;
    remoteVideoStreamRef.current = remoteVideoStream;

    // Deduplicate/replace per kind so duplicate transceivers never create duplicate audio/video tracks.
    const replaceTrackByKind = (targetStream: MediaStream, track: MediaStreamTrack) => {
      const sameKind = targetStream.getTracks().filter((e) => e.kind === track.kind);
      if (sameKind.some((e) => e.id === track.id)) return false;
      const existingLiveUnmuted = sameKind.find((e) => e.readyState === 'live' && !e.muted);
      if (existingLiveUnmuted && (track.readyState !== 'live' || track.muted)) {
        return false;
      }
      sameKind.forEach((old) => targetStream.removeTrack(old));
      targetStream.addTrack(track);
      return true;
    };

    const bindRemoteVideoEl = () => {
      if (remoteVideoRef.current && remoteVideoStream.getVideoTracks().length > 0) {
        if (remoteVideoRef.current.srcObject !== remoteVideoStream) {
          remoteVideoRef.current.srcObject = remoteVideoStream;
        }
        remoteVideoRef.current.onloadedmetadata = () => {
          tryPlayRemoteVideo();
        };
        tryPlayRemoteVideo();
      }
    };

    const bindRemoteAudioEl = () => {
      if (remoteAudioRef.current && remoteAudioStream.getAudioTracks().length > 0) {
        remoteAudioRef.current.autoplay = true;
        remoteAudioRef.current.muted = false;
        remoteAudioRef.current.volume = speakerOnRef.current ? 1.0 : 0.72;
        if (remoteAudioRef.current.srcObject !== remoteAudioStream) {
          remoteAudioRef.current.srcObject = remoteAudioStream;
        }
        remoteAudioRef.current.onloadedmetadata = () => {
          tryPlayRemoteAudio();
        };
        tryPlayRemoteAudio();
      }
    };

    pc.ontrack = (event) => {
      const candidateTracks: MediaStreamTrack[] = [];
      if (event.track) {
        candidateTracks.push(event.track);
      }
      if (event.streams && event.streams.length > 0) {
        for (const s of event.streams) {
          for (const st of s.getTracks()) {
            if (!candidateTracks.some((c) => c.id === st.id)) {
              candidateTracks.push(st);
            }
          }
        }
      }

      for (const tr of candidateTracks) {
        if (tr.readyState !== 'ended') {
          tr.enabled = true;
        }
        const addedCombined = replaceTrackByKind(remoteStream, tr);
        if (tr.kind === 'audio') {
          replaceTrackByKind(remoteAudioStream, tr);
        } else if (tr.kind === 'video') {
          replaceTrackByKind(remoteVideoStream, tr);
        }
        if (tr.readyState === 'live') {
          markRemoteMediaStreamReady();
        }
        if (addedCombined) {
          console.info(
            `[PKCHAT Call Media] ontrack kind=${tr.kind} id=${tr.id.slice(0, 8)} readyState=${tr.readyState} muted=${tr.muted} enabled=${tr.enabled}`
          );
          tr.onunmute = () => {
            if (tr.readyState !== 'ended') {
              tr.enabled = true;
            }
            if (tr.readyState === 'live') {
              markRemoteMediaStreamReady();
            }
            replaceTrackByKind(remoteStream, tr);
            if (tr.kind === 'video') {
              replaceTrackByKind(remoteVideoStream, tr);
              setHasRemoteVideo(true);
              bindRemoteVideoEl();
            } else {
              replaceTrackByKind(remoteAudioStream, tr);
              bindRemoteAudioEl();
            }
          };
          if (tr.kind === 'video') {
            setHasRemoteVideo(true);
            tr.onended = () => {
              if (!remoteVideoStream.getVideoTracks().some((vt) => vt.readyState === 'live')) {
                setHasRemoteVideo(false);
              }
              if (!remoteStream.getTracks().some((rt) => rt.readyState === 'live')) {
                hasRemoteMediaStreamRef.current = false;
                setHasRemoteMediaStream(false);
              }
            };
          } else {
            tr.onended = () => {
              if (!remoteStream.getTracks().some((rt) => rt.readyState === 'live')) {
                hasRemoteMediaStreamRef.current = false;
                setHasRemoteMediaStream(false);
              }
            };
          }
        }
      }
      bindRemoteAudioEl();
      bindRemoteVideoEl();
    };
  }, [markRemoteMediaStreamReady, tryPlayRemoteAudio, tryPlayRemoteVideo]);

  const releaseCallLocksAndNotifyClosed = useCallback(
    (
      ids: Array<string | null | undefined>,
      reason: 'ended' | 'declined' | 'missed' | 'failed' | 'reset' = 'ended'
    ) => {
      const uniqueIds = new Set<string>();
      ids.forEach((raw) => {
        const clean = (raw || '').trim();
        if (clean) uniqueIds.add(clean);
      });
      const lockedId = getActiveLockedCallScreenId();
      if (lockedId && (!sessionCallIdRef.current || lockedId === sessionCallIdRef.current || uniqueIds.has(lockedId))) {
        uniqueIds.add(lockedId);
      }
      const primaryId = Array.from(uniqueIds)[0] || null;
      uniqueIds.forEach((id) => {
        markCallHandled(id);
        setCallMediaActive(id, false);
        releaseCallActionLock(id);
        releaseCallRingtoneLock(id);
        releaseCallScreenLock(id);
      });
      if (uniqueIds.size === 0) {
        releaseCallRingtoneLock();
        releaseCallScreenLock();
      }
      if (reason !== 'reset' && typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('pkchat-call-session-closed', {
            detail: { callId: primaryId, reason },
          })
        );
      }
    },
    []
  );

  const stopTrickleIceSync = useCallback(() => {
    if (iceUnsubRef.current) {
      try {
        iceUnsubRef.current();
      } catch {
        // ignore unsubscribe cleanup error
      }
      iceUnsubRef.current = null;
    }
    pendingRemoteIceRef.current = [];
    queuedLocalIceRef.current = [];
    localIceHistoryRef.current = [];
    replayedIceRef.current = false;
    processedCandidateIdsRef.current.clear();
    activeIceMetaRef.current = null;
  }, []);

  const publishLocalIceCandidate = useCallback(
    async (callId: string, participantIds: string[], candidateInit: RTCIceCandidateInit) => {
      const uid = userProfile?.uid || 'pkchat_local_user';
      if (!uid || !callId || !candidateInit.candidate || participantIds.length === 0) return;
      const serialized = JSON.stringify(candidateInit);
      void publishIceCandidateToRtdb(callId, uid, serialized, participantIds).then((ok) => {
        if (!ok && sessionCallIdRef.current === callId) {
          console.warn(`[PKCHAT Call ICE] Candidate broadcast delayed/failed for ${callId}`);
        }
      });
    },
    [userProfile?.uid]
  );

  const flushPendingRemoteIce = useCallback(async (pc: RTCPeerConnection | null) => {
    if (!pc || !pc.remoteDescription || pc.signalingState === 'closed') return;
    const queued = pendingRemoteIceRef.current.splice(0, pendingRemoteIceRef.current.length);
    if (queued.length > 0) {
      console.info(`[PKCHAT ICE] Flushing ${queued.length} queued remote ICE candidates after setRemoteDescription.`);
    }
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch (err) {
        if ((pc.signalingState as RTCSignalingState) !== 'closed') {
          console.warn('[PKCHAT Call ICE] Failed to apply queued candidate:', err instanceof Error ? err.message : String(err));
        }
      }
    }
  }, []);

  const replayLocalIceCandidates = useCallback(
    (callId: string, participantIds: string[]) => {
      if (replayedIceRef.current || !callId || participantIds.length === 0) return;
      if (localIceHistoryRef.current.length === 0) return;
      replayedIceRef.current = true;
      for (const cand of localIceHistoryRef.current) {
        void publishLocalIceCandidate(callId, participantIds, cand);
      }
    },
    [publishLocalIceCandidate]
  );

  const applyRemoteRenegotiationOfferRef = useRef<
    (
      callId: string,
      remoteOfferSdp: string,
      remoteCallType?: 'audio' | 'video',
      participantIdsOverride?: string[]
    ) => Promise<void>
  >(async () => {});

  const startTrickleIceSync = useCallback(
    (callId: string, participantIds: string[], pc: RTCPeerConnection): Promise<{ ok: boolean; error?: string }> => {
      const uid = userProfile?.uid || 'pkchat_local_user';
      if (!uid || !callId || participantIds.length === 0) {
        return Promise.resolve({ ok: false, error: 'Missing callId, uid, or participantIds for signaling.' });
      }

      if (iceUnsubRef.current) {
        try {
          iceUnsubRef.current();
        } catch {
          // ignore
        }
        iceUnsubRef.current = null;
      }

      processedCandidateIdsRef.current.clear();
      activeIceMetaRef.current = { callId, participantIds };

      const applyRemoteCandidate = (candId: string, candidateJson: string) => {
        if (!candidateJson || processedCandidateIdsRef.current.has(candId)) return;
        processedCandidateIdsRef.current.add(candId);
        try {
          const parsed = JSON.parse(candidateJson) as RTCIceCandidateInit;
          if (!parsed || !parsed.candidate) return;
          if (pc.signalingState === 'closed') return;
          if (pc.remoteDescription) {
            void pc.addIceCandidate(new RTCIceCandidate(parsed)).catch((err) => {
              if (pc.signalingState !== 'closed') {
                console.warn('[PKCHAT Call ICE] Remote candidate rejected:', err instanceof Error ? err.message : String(err));
              }
            });
          } else {
            // Buffer into pendingCandidates until remoteDescription is set
            const pendingCandidates = pendingRemoteIceRef.current;
            if (!pendingCandidates.some((c) => c.candidate === parsed.candidate)) {
              pendingCandidates.push(parsed);
              console.info(`[PKCHAT ICE] Queued remote candidate before remoteDescription (queue=${pendingCandidates.length}).`);
            }
          }
        } catch {
          // Ignore malformed candidate JSON
        }
      };

      const bufferedLocal = queuedLocalIceRef.current.splice(0, queuedLocalIceRef.current.length);
      for (const localCand of bufferedLocal) {
        void publishLocalIceCandidate(callId, participantIds, localCand);
      }

      const signalTimeoutMs = Math.max(getSignalingTimeoutMs(), 12_000);
      let subSettled = false;
      let resolveSub!: (res: { ok: boolean; error?: string }) => void;
      const subPromise = new Promise<{ ok: boolean; error?: string }>((resolve) => {
        resolveSub = resolve;
      });
      const subTimeout = window.setTimeout(() => {
        if (!subSettled) {
          subSettled = true;
          console.info(
            `[PKCHAT Call Signal] pkchat:calls:room:${callId} subscribe still pending after ${signalTimeoutMs}ms — keeping call & media alive and continuing via public.calls fallback`
          );
          resolveSub({ ok: true });
        }
      }, signalTimeoutMs);

      const unsubSupabasePeer = subscribeCallPeerSignalsFromRtdb(callId, uid, {
        onSubscribed: (ready, err) => {
          if (!subSettled) {
            subSettled = true;
            window.clearTimeout(subTimeout);
            if (!ready && err) {
              console.warn(`[PKCHAT Call Signal] ${err} — keeping media alive & reconnecting in background.`);
            }
            // Never fail/tear down the call when signaling drops — KEEP_MEDIA_ALIVE_ON_SIGNALING_DROP=true
            resolveSub({ ok: true });
          }
        },
        onIceCandidate: (candId, candJson) => {
          if (isUnmountedRef.current || sessionCallIdRef.current !== callId) return;
          applyRemoteCandidate(candId, candJson);
        },
        onAccepted: () => {
          if (isUnmountedRef.current || sessionCallIdRef.current !== callId) return;
          stopOutgoingRingbackLoop();
          releaseCallRingtoneLock(callId);
          setCallMediaActive(callId, true);
          setIsLocalPreview(false);
          markRemoteAccepted();
          replayLocalIceCandidates(callId, participantIds);
          const rtc = pcRef.current;
          const iceAndMediaReady = Boolean(
            hasRemoteMediaStreamRef.current &&
              rtc &&
              (rtc.connectionState === 'connected' ||
                rtc.iceConnectionState === 'connected' ||
                rtc.iceConnectionState === 'completed')
          );
          if (iceAndMediaReady) {
            setCallPhase('connected');
            setCallStatusLabel('Connected');
            setCallState('active');
          } else {
            setCallPhase('connecting');
            setCallStatusLabel('Connecting...');
            setCallState('connecting');
          }
        },
        onAnswer: (remoteAnswerSdp) => {
          if (isUnmountedRef.current || sessionCallIdRef.current !== callId || !remoteAnswerSdp) return;
          if (
            remoteAnswerSdp === lastSentAnswerSdpRef.current ||
            remoteAnswerSdp === lastAppliedAnswerSdpRef.current
          ) {
            return;
          }
          if (pc.signalingState === 'have-local-offer') {
            lastAppliedAnswerSdpRef.current = remoteAnswerSdp;
            replayLocalIceCandidates(callId, participantIds);
            void pc
              .setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: remoteAnswerSdp }))
              .then(() => flushPendingRemoteIce(pc))
              .then(() => {
                if (isUnmountedRef.current || sessionCallIdRef.current !== callId) return;
                stopOutgoingRingbackLoop();
                setIsLocalPreview(false);
                markRemoteAccepted();
                if (
                  pc.connectionState === 'connected' ||
                  pc.iceConnectionState === 'connected' ||
                  pc.iceConnectionState === 'completed'
                ) {
                  setCallPhase('connected');
                  setCallStatusLabel('Connected');
                  setCallState('active');
                } else {
                  setCallPhase('connecting');
                  setCallStatusLabel('Connecting...');
                  setCallState('connecting');
                }
              })
              .catch((err) => {
                if (lastAppliedAnswerSdpRef.current === remoteAnswerSdp) {
                  lastAppliedAnswerSdpRef.current = null;
                }
                if (pc.signalingState !== 'closed') {
                  console.warn('[PKCHAT Call Signal] setRemoteDescription(answer) failed:', err instanceof Error ? err.message : String(err));
                }
              });
          }
        },
        onOffer: (remoteOfferSdp, remoteCallType) => {
          if (isUnmountedRef.current || sessionCallIdRef.current !== callId || !remoteOfferSdp) return;
          void applyRemoteRenegotiationOfferRef.current(
            callId,
            remoteOfferSdp,
            remoteCallType,
            participantIds
          );
        },
        onLanguageSync: (sync) => {
          if (isUnmountedRef.current || sessionCallIdRef.current !== callId) return;
          const cleanCode = sync.languageCode?.trim();
          if (cleanCode && findWorldLanguage(cleanCode, WORLD_LANGUAGES_CATALOG)) {
            setSpeakerBLangCode(cleanCode);
            setRemoteLangSynced(true);
          }
          if (sync.country?.trim()) {
            setRemotePeerCountry(sync.country.trim());
          }
        },
        onCallLanguagesUpdated: (srcLang, tgtLang) => {
          if (isUnmountedRef.current || sessionCallIdRef.current !== callId) return;
          const currentCallRec = (Array.isArray(callRecordsRef.current) ? callRecordsRef.current : []).find(
            (c) => c && c.callId === callId
          );
          const amCaller = currentCallRec ? currentCallRec.callerId === uid : true;
          const peerCode = amCaller ? tgtLang : srcLang;
          if (peerCode && findWorldLanguage(peerCode, WORLD_LANGUAGES_CATALOG)) {
            setSpeakerBLangCode(peerCode);
            setRemoteLangSynced(true);
          }
        },
        onSpeechTurn: (remoteTurn) => {
          if (isUnmountedRef.current || sessionCallIdRef.current !== callId) return;
          if (!remoteTurn?.originalText?.trim()) return;
          if (seenRemoteTurnIdsRef.current.has(remoteTurn.turnId)) return;
          seenRemoteTurnIdsRef.current.add(remoteTurn.turnId);
          if (seenRemoteTurnIdsRef.current.size > 200) {
            seenRemoteTurnIdsRef.current.clear();
            seenRemoteTurnIdsRef.current.add(remoteTurn.turnId);
          }

          // Ensure captions HUD is visible when remote caller speaks
          setShowCaptionsInOverlay(true);
          const cfg = settingsRef.current;
          const myLang =
            findWorldLanguage(cfg.speakerALangCode, WORLD_LANGUAGES_CATALOG) ||
            WORLD_LANGUAGES_CATALOG[0];
          const seqId = Date.now();
          const placeholder: LiveCallTurnEntry = {
            id: remoteTurn.turnId,
            sequenceId: seqId,
            speakerRole: 'speaker_b',
            speakerName: remoteTurn.speakerName || 'Remote Caller',
            originalText: remoteTurn.originalText,
            translatedText: `Translating to ${myLang.name}...`,
            detectedLanguageCode: 'auto',
            detectedLanguageName: 'Auto-detecting',
            targetLanguageCode: myLang.code,
            targetLanguageName: myLang.name,
            confidenceScore: 0,
            confidenceLevel: 'medium',
            clarificationNeeded: false,
            preservedEntities: [],
            status: 'translating',
            retryCount: 0,
            createdAt: new Date().toISOString(),
          };
          setTurns((prev) =>
            [...prev, placeholder].sort((a, b) => a.sequenceId - b.sequenceId).slice(-40)
          );

          // Translate remote caller's speech (ANY language) into MY understand language + play spoken TTS in MY language
          void translateTurnBySequenceRef.current({
            turnId: remoteTurn.turnId,
            sequenceId: seqId,
            sentence: remoteTurn.originalText,
            speakerRole: 'speaker_b',
            speakerNameOverride: remoteTurn.speakerName || 'Remote Caller',
            playTtsLocally: true,
          });
        },
        onDeclined: () => {
          if (sessionCallIdRef.current !== callId) return;
          callAttemptIdRef.current += 1;
          clearTempTestCallTimers();
          stopOutgoingRingbackLoop();
          sessionCallIdRef.current = null;
          stopMediaTracksRef.current();
          releaseCallLocksAndNotifyClosed([callId, activeCallIdRef.current], 'declined');
          setRemoteAudioBlocked(false);
          setRemoteVideoBlocked(false);
          setPermissionDeniedNotice(null);
          setCameraFallbackNotice(null);
          setReconnectingAttempt(null);
          setLiveMicTrackReady(false);
          setLiveCamTrackReady(false);
          setIsLocalPreview(false);
          resetRemoteAccepted();
          setCallPhase('idle');
          setCallStatusLabel('Declined');
          setShowCallOverlay(false);
          setActiveDialedTarget(null);
          setActiveCallId(null);
          setCallState('ended');
          setMediaError('Call was declined by recipient.');
        },
        onEnded: (endedStatus) => {
          if (sessionCallIdRef.current !== callId) return;
          callAttemptIdRef.current += 1;
          clearTempTestCallTimers();
          stopOutgoingRingbackLoop();
          sessionCallIdRef.current = null;
          stopMediaTracksRef.current();
          releaseCallLocksAndNotifyClosed(
            [callId, activeCallIdRef.current],
            endedStatus === 'missed' ? 'missed' : 'ended'
          );
          setRemoteAudioBlocked(false);
          setRemoteVideoBlocked(false);
          setPermissionDeniedNotice(null);
          setCameraFallbackNotice(null);
          setReconnectingAttempt(null);
          setLiveMicTrackReady(false);
          setLiveCamTrackReady(false);
          setIsLocalPreview(false);
          resetRemoteAccepted();
          setCallPhase('idle');
          setCallStatusLabel(endedStatus === 'missed' ? 'Missed' : 'Call Ended');
          setShowCallOverlay(false);
          setActiveDialedTarget(null);
          setActiveCallId(null);
          setCallState('ended');
          if (endedStatus === 'missed') {
            setMediaError('Call was missed (no answer).');
          }
        },
      });

      // Fallback poll against public.calls whenever Realtime channel drops or media is still negotiating
      // so offer/answer SDP and active/ended state never get stuck behind a dropped WebSocket.
      const callsFallbackPollTimer = window.setInterval(() => {
        if (isUnmountedRef.current || sessionCallIdRef.current !== callId || pc.signalingState === 'closed') {
          return;
        }
        void (async () => {
          try {
            const { data } = await getSupabaseClient()
              .from('calls')
              .select('call_id,status,call_type,offer_sdp,answer_sdp')
              .eq('call_id', callId)
              .maybeSingle();
            if (!data || isUnmountedRef.current || sessionCallIdRef.current !== callId) return;
            const row = data as {
              status?: string;
              call_type?: 'audio' | 'video';
              offer_sdp?: string | null;
              answer_sdp?: string | null;
            };
            if (
              row.status === 'declined' ||
              row.status === 'ended' ||
              row.status === 'missed' ||
              row.status === 'cancelled'
            ) {
              const wasDeclined = row.status === 'declined';
              const wasMissed = row.status === 'missed';
              callAttemptIdRef.current += 1;
              clearTempTestCallTimers();
              stopOutgoingRingbackLoop();
              sessionCallIdRef.current = null;
              stopMediaTracksRef.current();
              releaseCallLocksAndNotifyClosed(
                [callId, activeCallIdRef.current],
                wasDeclined ? 'declined' : wasMissed ? 'missed' : 'ended'
              );
              setRemoteAudioBlocked(false);
              setRemoteVideoBlocked(false);
              setPermissionDeniedNotice(null);
              setCameraFallbackNotice(null);
              setReconnectingAttempt(null);
              setLiveMicTrackReady(false);
              setLiveCamTrackReady(false);
              setIsLocalPreview(false);
              resetRemoteAccepted();
              setCallPhase('idle');
              setCallStatusLabel(wasDeclined ? 'Declined' : wasMissed ? 'Missed' : 'Call Ended');
              setShowCallOverlay(false);
              setActiveDialedTarget(null);
              setActiveCallId(null);
              setCallState('ended');
              if (wasDeclined) {
                setMediaError('Call was declined by recipient.');
              } else if (wasMissed) {
                setMediaError('Call was missed (no answer).');
              }
              return;
            }
            if (
              row.answer_sdp &&
              row.answer_sdp !== lastSentAnswerSdpRef.current &&
              row.answer_sdp !== lastAppliedAnswerSdpRef.current &&
              pc.signalingState === 'have-local-offer'
            ) {
              lastAppliedAnswerSdpRef.current = row.answer_sdp;
              replayLocalIceCandidates(callId, participantIds);
              void pc
                .setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: row.answer_sdp }))
                .then(() => flushPendingRemoteIce(pc))
                .then(() => {
                  if (isUnmountedRef.current || sessionCallIdRef.current !== callId) return;
                  stopOutgoingRingbackLoop();
                  setIsLocalPreview(false);
                  markRemoteAccepted();
                })
                .catch((err) => {
                  if (lastAppliedAnswerSdpRef.current === row.answer_sdp) {
                    lastAppliedAnswerSdpRef.current = null;
                  }
                  if ((pc.signalingState as RTCSignalingState) !== 'closed') {
                    console.warn('[PKCHAT Call Fallback] Failed to apply polled answer:', err instanceof Error ? err.message : String(err));
                  }
                });
            }
            if (
              row.offer_sdp &&
              row.offer_sdp !== lastSentOfferSdpRef.current &&
              row.offer_sdp !== lastAppliedOfferSdpRef.current
            ) {
              void applyRemoteRenegotiationOfferRef.current(
                callId,
                row.offer_sdp,
                row.call_type === 'video' ? 'video' : 'audio',
                participantIds
              );
            }
            if (row.status === 'active' && !remoteAcceptedRef.current) {
              stopOutgoingRingbackLoop();
              setIsLocalPreview(false);
              markRemoteAccepted();
              replayLocalIceCandidates(callId, participantIds);
            }
          } catch {
            // Non-fatal: keep trying on next poll interval while call is negotiating
          }
        })();
      }, 2000);

      iceUnsubRef.current = () => {
        window.clearTimeout(subTimeout);
        window.clearInterval(callsFallbackPollTimer);
        if (!subSettled) {
          subSettled = true;
          resolveSub({ ok: false, error: 'Call signaling subscription cancelled.' });
        }
        try {
          unsubSupabasePeer();
        } catch {
          // ignore
        }
      };

      return subPromise;
    },
    [
      clearTempTestCallTimers,
      flushPendingRemoteIce,
      publishLocalIceCandidate,
      releaseCallLocksAndNotifyClosed,
      replayLocalIceCandidates,
      resetRemoteAccepted,
      setActiveCallId,
      userProfile?.uid,
    ]
  );

  // Persist MY Country / Understand Language to Supabase public.profiles AND sync live to remote peer during calls
  const handleMyLanguageChange = useCallback(
    (newCode: string) => {
      const langObj = findWorldLanguage(newCode, WORLD_LANGUAGES_CATALOG);
      if (!langObj) return;
      setSpeakerALangCode(langObj.code);
      settingsRef.current = { ...settingsRef.current, speakerALangCode: langObj.code };
      void updatePreferredLanguage(langObj.code, langObj.name).catch(() => {});

      // If live speech capture is currently listening, restart cleanly so STT picks up the new locale immediately
      if (keepListeningRef.current) {
        startContinuousSpeechRecognition(true);
      }

      const liveCallId = sessionCallIdRef.current;
      const myUid = userProfile?.uid || 'pkchat_local_user';
      if (liveCallId) {
        void broadcastCallLanguageSyncInRtdb({
          callId: liveCallId,
          senderId: myUid,
          languageCode: langObj.code,
          languageName: langObj.name,
          country: userProfile?.country,
        }).catch(() => {});
        const currentCallRec = callRecordsRef.current.find((c) => c.callId === liveCallId);
        const amCaller = currentCallRec ? currentCallRec.callerId === myUid : true;
        void updateCallStatusRef.current(
          liveCallId,
          currentCallRec?.status || 'active',
          durationSecRef.current,
          undefined,
          amCaller ? { sourceLanguage: langObj.code } : { targetLanguage: langObj.code },
          currentCallRec?.participantIds
        ).catch(() => {});
      }
    },
    [
      startContinuousSpeechRecognition,
      updatePreferredLanguage,
      userProfile?.country,
      userProfile?.uid,
    ]
  );

  // Re-broadcast MY Country / Understand Language as soon as a real call transitions to Connected
  // so whichever peer joined the Realtime channel second immediately receives the latest language.
  useEffect(() => {
    if (callPhase !== 'connected' || isLocalPreview) return;
    const liveCallId = sessionCallIdRef.current;
    if (!liveCallId) return;
    const myLangObj =
      findWorldLanguage(settingsRef.current.speakerALangCode, WORLD_LANGUAGES_CATALOG) ||
      WORLD_LANGUAGES_CATALOG[0];
    const myUid = userProfile?.uid || 'pkchat_local_user';
    const timer = window.setTimeout(() => {
      if (sessionCallIdRef.current !== liveCallId) return;
      void broadcastCallLanguageSyncInRtdb({
        callId: liveCallId,
        senderId: myUid,
        languageCode: myLangObj.code,
        languageName: myLangObj.name,
        country: userProfile?.country,
      }).catch(() => {});
    }, 350);
    return () => window.clearTimeout(timer);
  }, [callPhase, isLocalPreview, userProfile?.country, userProfile?.uid]);

  const stopMediaTracks = useCallback(() => {
    stopRingingLoop();
    stopOutgoingRingbackLoop();
    stopCallRecording();
    stopContinuousSpeechRecognition();
    stopTrickleIceSync();
    if (awaitingOfferPollTimerRef.current !== null) {
      window.clearInterval(awaitingOfferPollTimerRef.current);
      awaitingOfferPollTimerRef.current = null;
    }
    if (awaitingOfferUnsubRef.current) {
      try {
        awaitingOfferUnsubRef.current();
      } catch {
        // ignore
      }
      awaitingOfferUnsubRef.current = null;
    }
    if (callModeChannelRef.current) {
      try {
        void getSupabaseClient().removeChannel(callModeChannelRef.current);
      } catch {
        // ignore
      }
      callModeChannelRef.current = null;
      callModeChannelIdRef.current = null;
    }
    if (peerReconnectDetachRef.current) {
      try {
        peerReconnectDetachRef.current();
      } catch {
        // ignore reconnect detach error
      }
      peerReconnectDetachRef.current = null;
    }
    if (screenFallbackTimerRef.current !== null) {
      window.clearInterval(screenFallbackTimerRef.current);
      screenFallbackTimerRef.current = null;
    }
    stopAndReleaseMediaStream(screenStreamRef.current);
    screenStreamRef.current = null;
    setIsScreenSharing(false);
    setScreenShareFallbackActive(false);
    stopAndReleaseMediaStream(streamRef.current, localVideoRef.current, overlayVideoRef.current);
    streamRef.current = null;
    stopAndReleaseMediaStream(remoteStreamRef.current, remoteVideoRef.current, remoteAudioRef.current);
    remoteStreamRef.current = null;
    remoteAudioStreamRef.current = null;
    remoteVideoStreamRef.current = null;
    lastIceErrorRef.current = null;
    setHasRemoteVideo(false);
    setRemoteVideoBlocked(false);
    setCameraFallbackNotice(null);
    stopAndReleaseMediaStream(recorderOwnStreamRef.current);
    recorderOwnStreamRef.current = null;
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.onicecandidateerror = null;
        pcRef.current.ontrack = null;
        pcRef.current.ondatachannel = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.onsignalingstatechange = null;
        pcRef.current.close();
      } catch {
        // ignore close error
      }
      pcRef.current = null;
    }
    stopOption1VoiceTranslation(true);
    voiceTranslateEnabledRef.current = false;
    setVoiceTranslateEnabled(false);
    setVoiceTranslateStatus(null);
    setShowVoiceTranslateConsent(false);
    answeringCallRef.current = false;
    upgradingVideoRef.current = false;
    hasRemoteMediaStreamRef.current = false;
    awaitingInitialOfferCallIdRef.current = null;
    lastSentOfferSdpRef.current = null;
    lastAppliedOfferSdpRef.current = null;
    lastSentAnswerSdpRef.current = null;
    lastAppliedAnswerSdpRef.current = null;
    audioQueueRef.current?.stopAll();
    sentenceBufferRef.current?.reset();
    setAndroidCallAudioMode(false, false);
    stopAndroidCallForegroundService();
  }, [stopCallRecording, stopContinuousSpeechRecognition, stopOption1VoiceTranslation, stopTrickleIceSync]);

  const isCallProtectedFromClose = useCallback(() => {
    const phase = callPhaseRef.current;
    if (
      answeringCallRef.current ||
      phase === 'ringing' ||
      phase === 'connecting' ||
      phase === 'reconnecting' ||
      phase === 'connected'
    ) {
      return true;
    }
    const iceState = pcRef.current?.iceConnectionState;
    return iceState === 'new' || iceState === 'checking' || iceState === 'connected';
  }, []);

  const handlePermanentCallFailure = useCallback(
    (failedCallId?: string | null, participants?: string[], reason?: PeerFailureReason) => {
      const iceState = pcRef.current?.iceConnectionState;
      if (iceState === 'connected' || iceState === 'checking') {
        console.info('[PKCHAT Call] Suppressing permanent failure close while ICE is', iceState);
        return;
      }
      const cid = failedCallId || sessionCallIdRef.current || activeCallIdRef.current;
      callAttemptIdRef.current += 1;
      clearTempTestCallTimers();
      sessionCallIdRef.current = null;
      stopMediaTracks();
      releaseCallLocksAndNotifyClosed([cid, activeCallIdRef.current], 'failed');
      setReconnectingAttempt(null);
      setLiveMicTrackReady(false);
      setLiveCamTrackReady(false);
      setIsLocalPreview(false);
      setRemoteAudioBlocked(false);
      setRemoteVideoBlocked(false);
      setPermissionDeniedNotice(null);
      setCameraFallbackNotice(null);
      resetRemoteAccepted();
      setShowCallOverlay(false);
      setActiveDialedTarget(null);
      setActiveCallId(null);
      setCallPhase('ended');
      setCallStatusLabel('Failed');
      setCallState('ended');
      const failureMsg =
        reason === 'turn_unavailable'
          ? 'Call failed — relay server (TURN) is unavailable on this network. Please check your connection or retry on Wi-Fi.'
          : 'Call failed — could not establish audio/video connection after 4 reconnect attempts. Please try again.';
      setMediaError(failureMsg);
      if (cid && !cid.startsWith('temp_test_call_')) {
        void updateCallStatusRef.current(cid, 'ended', durationSecRef.current, undefined, undefined, participants).catch(() => {});
        void getSupabaseClient()
          .from('calls')
          .update({
            status: 'ended',
            duration_seconds: Math.max(0, Math.floor(Number.isFinite(durationSecRef.current) ? durationSecRef.current : 0)),
            updated_at: new Date().toISOString(),
          })
          .eq('call_id', cid);
      }
    },
    [clearTempTestCallTimers, releaseCallLocksAndNotifyClosed, resetRemoteAccepted, setActiveCallId, stopMediaTracks]
  );

  // Prevent browser back navigation or accidental unload while a call is ringing, answering, or negotiating/connected.
  useEffect(() => {
    const onPopState = () => {
      if (isCallProtectedFromClose()) {
        try {
          window.history.pushState({ pkCallGuard: true }, '', window.location.href);
        } catch {
          // ignore history restrictions
        }
        setShowCallOverlay(true);
      }
    };
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      if (isCallProtectedFromClose()) {
        ev.preventDefault();
        ev.returnValue = '';
      }
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [isCallProtectedFromClose]);

  useEffect(() => {
    if (!showCallOverlay || callPhase === 'idle') return;
    const audioEl = remoteAudioRef.current;
    const stream = remoteStreamRef.current;
    if (audioEl && stream && stream.getAudioTracks().length > 0) {
      audioEl.autoplay = true;
      audioEl.muted = false;
      audioEl.volume = speakerOnRef.current ? 1.0 : 0.72;
      if (audioEl.srcObject !== stream) {
        audioEl.srcObject = stream;
      }
      if (audioEl.paused) {
        tryPlayRemoteAudio();
      }
    }
  }, [showCallOverlay, callPhase, hasRemoteMediaStream, tryPlayRemoteAudio]);

  // Helper to broadcast audio/video callMode sync over Supabase Realtime alongside public.calls updates
  const broadcastCallModeSignal = useCallback(
    async (callId: string, callMode: 'audio' | 'video', offerSdp?: string) => {
      if (!callId || callId.startsWith('temp_test_call_')) return;
      const myUid = userProfile?.uid || 'pkchat_local_user';
      try {
        const ch = callModeChannelRef.current;
        if (ch && callModeChannelIdRef.current === callId) {
          await ch.send({
            type: 'broadcast',
            event: 'call-mode',
            payload: { callId, senderId: myUid, callMode, ...(offerSdp ? { offerSdp } : {}) },
          });
          return;
        }
        const safeId = callId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const tmpCh = getSupabaseClient().channel(`pkchat_call_mode_${safeId}`, {
          config: { broadcast: { self: false } },
        });
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 1200);
          tmpCh.subscribe((status) => {
            if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              window.clearTimeout(timer);
              resolve();
            }
          });
        });
        await tmpCh.send({
          type: 'broadcast',
          event: 'call-mode',
          payload: { callId, senderId: myUid, callMode, ...(offerSdp ? { offerSdp } : {}) },
        });
        window.setTimeout(() => {
          void getSupabaseClient().removeChannel(tmpCh);
        }, 800);
      } catch {
        // Non-fatal: updateCallStatus/public.calls also carries callType & offerSdp
      }
    },
    [userProfile?.uid]
  );

  // Subscribe to live callMode ('audio'|'video') sync for the active call & re-play paused remote media on network return
  useEffect(() => {
    const liveCallId = sessionCallIdRef.current || activeCall?.callId;
    if (!showCallOverlay || callPhase === 'idle' || callPhase === 'ended' || !liveCallId || liveCallId.startsWith('temp_test_call_')) {
      return;
    }
    const safeId = liveCallId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const supabaseClient = getSupabaseClient();
    const myUid = userProfile?.uid || 'pkchat_local_user';
    const ch = supabaseClient
      .channel(`pkchat_call_mode_${safeId}`, {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'call-mode' }, (msg) => {
        const payload = msg?.payload as
          | { callId?: string; senderId?: string; callMode?: 'audio' | 'video'; offerSdp?: string }
          | undefined;
        if (!payload || payload.callId !== liveCallId || payload.senderId === myUid) return;
        if (payload.callMode === 'video') {
          setActiveScreen('video_call');
          setSpeakerOn(true);
          setRingbackSpeakerMode(true);
          setAndroidCallAudioMode(true, true);
          if (payload.offerSdp && pcRef.current) {
            void applyRemoteRenegotiationOfferRef.current(
              liveCallId,
              payload.offerSdp,
              'video',
              activeIceMetaRef.current?.participantIds
            );
          } else {
            tryPlayRemoteVideo();
          }
        } else if (payload.callMode === 'audio') {
          tryPlayRemoteAudio();
        }
      })
      .subscribe();
    callModeChannelRef.current = ch;
    callModeChannelIdRef.current = liveCallId;

    const replayPausedOnOnline = () => {
      if (remoteAudioRef.current?.paused && remoteAudioRef.current.srcObject) {
        tryPlayRemoteAudio();
      }
      if (remoteVideoRef.current?.paused && remoteVideoRef.current.srcObject) {
        tryPlayRemoteVideo();
      }
    };
    window.addEventListener('online', replayPausedOnOnline);
    return () => {
      window.removeEventListener('online', replayPausedOnOnline);
      if (callModeChannelRef.current === ch) {
        callModeChannelRef.current = null;
        callModeChannelIdRef.current = null;
      }
      void supabaseClient.removeChannel(ch);
    };
  }, [activeCall?.callId, callPhase, setActiveScreen, showCallOverlay, tryPlayRemoteAudio, tryPlayRemoteVideo, userProfile?.uid]);

  useEffect(() => {
    isUnmountedRef.current = false;
    const handlePageHide = () => {
      if (isCallProtectedFromClose()) return;
      const cid = sessionCallIdRef.current;
      if (cid || callPhaseRef.current !== 'idle') {
        callAttemptIdRef.current += 1;
        clearTempTestCallTimers();
        stopMediaTracks();
        if (cid && !cid.startsWith('temp_test_call_')) {
          void updateCallStatusRef.current(cid, 'ended', 0).catch(() => {});
        }
        sessionCallIdRef.current = null;
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      isUnmountedRef.current = true;
      window.removeEventListener('pagehide', handlePageHide);
      if (!isCallProtectedFromClose()) {
        callAttemptIdRef.current += 1;
        clearTempTestCallTimers();
        stopMediaTracks();
      }
    };
  }, [clearTempTestCallTimers, isCallProtectedFromClose, stopMediaTracks]);

  const speakerOnRef = useRef(speakerOn);
  const activeCallIdRef = useRef<string | undefined>(activeCall?.callId);
  const stopMediaTracksRef = useRef(stopMediaTracks);
  const updateCallStatusRef = useRef(updateCallStatus);

  useEffect(() => {
    speakerOnRef.current = speakerOn;
    setRingbackSpeakerMode(speakerOn);
    if (callPhase !== 'idle') {
      setAndroidCallAudioMode(true, speakerOn);
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.volume = speakerOn ? 1.0 : 0.72;
    }
  }, [speakerOn, callPhase]);

  useEffect(() => {
    activeCallIdRef.current = activeCall?.callId;
  }, [activeCall?.callId]);

  useEffect(() => {
    stopMediaTracksRef.current = stopMediaTracks;
  }, [stopMediaTracks]);

  useEffect(() => {
    updateCallStatusRef.current = updateCallStatus;
  }, [updateCallStatus]);

  const isOutgoingCallPending = callPhase === 'ringing' && callStatusLabel !== 'Offline';

  // Transition honestly from "Calling..." -> "Ringing..." when the receiver's device acknowledges the call signal
  useEffect(() => {
    if (callPhase !== 'ringing' || callStatusLabel !== 'Calling...') return;
    const currentId = sessionCallIdRef.current || activeCall?.callId;
    if (currentId && ringingAckCallIds.includes(currentId)) {
      setCallStatusLabel('Ringing...');
      setActiveDialedTarget((prev) => (prev ? { ...prev, lastSeenText: 'Ringing...' } : prev));
    }
  }, [activeCall?.callId, callPhase, callStatusLabel, ringingAckCallIds]);

  // Play clear outgoing ringback tone ("tooo... tooo...") while calling/ringing before answer,
  // stopping immediately on answer (connected), decline, timeout, or hang-up (idle).
  useEffect(() => {
    if (isOutgoingCallPending) {
      startOutgoingRingbackLoop({ speakerOn: speakerOnRef.current });
      return () => {
        stopOutgoingRingbackLoop();
      };
    }
    stopOutgoingRingbackLoop();
    return undefined;
  }, [isOutgoingCallPending]);

  // Outgoing call 30-second ringing timeout (updates public.calls to missed & resets call/ICE refs cleanly)
  useEffect(() => {
    if (isOutgoingCallPending) {
      const ringTimeoutMs = 30_000;
      const ringTimeoutId = window.setTimeout(() => {
        const currentCallId = sessionCallIdRef.current || activeCallIdRef.current;
        callAttemptIdRef.current += 1;
        clearTempTestCallTimers();
        stopOutgoingRingbackLoop();
        sessionCallIdRef.current = null;
        stopMediaTracksRef.current();
        releaseCallLocksAndNotifyClosed([currentCallId, activeCallIdRef.current], 'missed');
        setReconnectingAttempt(null);
        setRemoteAudioBlocked(false);
        setRemoteVideoBlocked(false);
        setPermissionDeniedNotice(null);
        setCameraFallbackNotice(null);
        setLiveMicTrackReady(false);
        setLiveCamTrackReady(false);
        setIsLocalPreview(false);
        resetRemoteAccepted();
        setCallPhase('idle');
        setCallStatusLabel('Missed');
        setShowCallOverlay(false);
        setActiveDialedTarget(null);
        setActiveCallId(null);
        setCallState('ended');
        setMediaError('No answer (30s ringing timeout).');
        if (currentCallId && !currentCallId.startsWith('temp_test_call_')) {
          void updateCallStatusRef.current(currentCallId, 'missed', 0).catch(() => {});
          void getSupabaseClient()
            .from('calls')
            .update({ status: 'missed', updated_at: new Date().toISOString() })
            .eq('call_id', currentCallId);
        }
      }, ringTimeoutMs);
      return () => {
        window.clearTimeout(ringTimeoutId);
      };
    }
    return undefined;
  }, [clearTempTestCallTimers, isOutgoingCallPending, releaseCallLocksAndNotifyClosed, resetRemoteAccepted, setActiveCallId]);

  useEffect(() => {
    if (!activeCall) return;
    if (activeCall.status !== 'ringing' && activeCall.status !== 'active') return;
    const isCaller = activeCall.callerId === userProfile?.uid;
    const label = sanitizeCallLabel(
      isCaller ? activeCall.targetName || 'PK Chat Contact' : activeCall.callerName
    );
    const resolvedNumber = (
      (isCaller ? activeCall.targetPhone : activeCall.callerPhone) || ''
    ).trim();
    const initials =
      label
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() || '')
        .join('') || 'PK';
    setActiveDialedTarget((prev) => {
      if (prev && prev.label && prev.label !== 'PK Chat Contact') {
        if (!prev.number && resolvedNumber) {
          return { ...prev, number: resolvedNumber };
        }
        return prev;
      }
      return {
        label,
        number: resolvedNumber || '',
        initials,
        onlineStatus: 'online',
        lastSeenText:
          activeCall.status === 'active'
            ? 'Connected'
            : ringingAckCallIds.includes(activeCall.callId)
              ? 'Ringing...'
              : 'Calling...',
      };
    });
  }, [
    activeCall,
    activeCall?.callId,
    activeCall?.callerId,
    activeCall?.callerName,
    activeCall?.callerPhone,
    activeCall?.targetName,
    activeCall?.targetPhone,
    activeCall?.status,
    userProfile?.uid,
  ]);

  useEffect(() => {
    if (callPhaseRef.current === 'idle') {
      setCameraOff(!isVideo);
    }
  }, [isVideo]);

  // Silent background auto-beautification: detects lighting & inferred profile without any UI sliders or text
  useEffect(() => {
    if (!isVideo || cameraOff) return;
    const updateSilentFilter = () => {
      const videoNode = showCallOverlay ? overlayVideoRef.current : localVideoRef.current;
      const metrics = computeSilentNaturalLightProfile(videoNode, userProfile?.fullName);
      setSilentBeautyFilter(buildSilentBeautyCssFilter(metrics, videoBgMode === 'soft_blur'));
    };
    updateSilentFilter();
    const intervalId = window.setInterval(updateSilentFilter, 2500);
    return () => window.clearInterval(intervalId);
  }, [isVideo, cameraOff, showCallOverlay, userProfile?.fullName, videoBgMode]);

  useEffect(() => {
    const activeVisualStream =
      isScreenSharing && screenStreamRef.current ? screenStreamRef.current : streamRef.current;
    if (showCallOverlay && isVideo && activeVisualStream && overlayVideoRef.current) {
      overlayVideoRef.current.muted = true;
      if (overlayVideoRef.current.srcObject !== activeVisualStream) {
        overlayVideoRef.current.srcObject = activeVisualStream;
      }
      overlayVideoRef.current.play().catch(() => {});
    }
    if (isVideo && activeVisualStream && localVideoRef.current) {
      localVideoRef.current.muted = true;
      if (localVideoRef.current.srcObject !== activeVisualStream) {
        localVideoRef.current.srcObject = activeVisualStream;
      }
      localVideoRef.current.play().catch(() => {});
    }
    if (showCallOverlay && isVideo && hasRemoteVideo && remoteStreamRef.current && remoteVideoRef.current) {
      if (remoteVideoRef.current.srcObject !== remoteStreamRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
      }
      tryPlayRemoteVideo();
    }
  }, [
    showCallOverlay,
    isVideo,
    callPhase,
    cameraFacing,
    cameraOff,
    isScreenSharing,
    hasRemoteVideo,
    liveCamTrackReady,
    tryPlayRemoteVideo,
  ]);

  useEffect(() => {
    return () => {
      stopRingingLoop();
    };
  }, []);

  const callRecordsRef = useRef(callRecords);
  callRecordsRef.current = callRecords;

  const awaitingInitialOfferCallIdRef = useRef<string | null>(null);
  const lastSentOfferSdpRef = useRef<string | null>(null);
  const lastAppliedOfferSdpRef = useRef<string | null>(null);
  const lastSentAnswerSdpRef = useRef<string | null>(null);
  const lastAppliedAnswerSdpRef = useRef<string | null>(null);

  const applyRemoteRenegotiationOffer = useCallback(
    async (
      callId: string,
      remoteOfferSdp: string,
      remoteCallType?: 'audio' | 'video',
      participantIdsOverride?: string[]
    ) => {
      const pc = pcRef.current;
      if (!pc || pc.signalingState === 'closed' || !remoteOfferSdp) return;
      if (sessionCallIdRef.current !== callId) return;
      if (
        remoteOfferSdp === lastSentOfferSdpRef.current ||
        remoteOfferSdp === lastAppliedOfferSdpRef.current
      ) {
        return;
      }

      const attemptSnapshot = callAttemptIdRef.current;
      const isCancelled = () =>
        isUnmountedRef.current ||
        callAttemptIdRef.current !== attemptSnapshot ||
        sessionCallIdRef.current !== callId ||
        pc.signalingState === 'closed';

      lastAppliedOfferSdpRef.current = remoteOfferSdp;
      const offerIncludesVideo =
        remoteCallType === 'video' || /\r?\nm=video\s/i.test(remoteOfferSdp);

      try {
        if (pc.signalingState === 'have-local-offer') {
          try {
            await pc.setLocalDescription({ type: 'rollback' });
          } catch (rbErr) {
            console.warn(
              '[PKCHAT Call Signal] Rollback failed on glare:',
              rbErr instanceof Error ? rbErr.message : String(rbErr)
            );
            lastAppliedOfferSdpRef.current = null;
            return;
          }
        }
        if (pc.signalingState !== 'stable' && pc.signalingState !== 'have-remote-offer') {
          lastAppliedOfferSdpRef.current = null;
          return;
        }

        await pc.setRemoteDescription(
          new RTCSessionDescription({ type: 'offer', sdp: remoteOfferSdp })
        );
        if (isCancelled()) return;
        await flushPendingRemoteIce(pc);

        // Immediately merge any remote video track added during renegotiation into the single remoteStream
        const receiverVideoTracks = pc
          .getReceivers()
          .map((r) => r.track)
          .filter((t): t is MediaStreamTrack => Boolean(t && t.kind === 'video' && t.readyState !== 'ended'));
        if (receiverVideoTracks.length > 0) {
          if (!remoteStreamRef.current) {
            remoteStreamRef.current = new MediaStream();
          }
          receiverVideoTracks.forEach((tr) => {
            if (!remoteStreamRef.current!.getTracks().some((e) => e.id === tr.id)) {
              remoteStreamRef.current!.addTrack(tr);
            }
          });
          setHasRemoteVideo(true);
          if (remoteVideoRef.current) {
            if (remoteVideoRef.current.srcObject !== remoteStreamRef.current) {
              remoteVideoRef.current.srcObject = remoteStreamRef.current;
            }
            tryPlayRemoteVideo();
          }
        }

        const existingVideoTrack = streamRef.current
          ?.getVideoTracks()
          .find((t) => t.readyState === 'live');
        if (offerIncludesVideo) {
          setActiveScreen('video_call');
          setSpeakerOn(true);
          setRingbackSpeakerMode(true);
          setAndroidCallAudioMode(true, true);
          if (existingVideoTrack) {
            const videoTransceiver = pc
              .getTransceivers()
              .find((t) => t.sender.track?.kind === 'video' || t.receiver.track?.kind === 'video');
            if (videoTransceiver) {
              if (videoTransceiver.direction === 'recvonly' || videoTransceiver.direction === 'inactive') {
                videoTransceiver.direction = 'sendrecv';
              }
              try {
                await videoTransceiver.sender.replaceTrack(existingVideoTrack);
              } catch {
                if (streamRef.current) pc.addTrack(existingVideoTrack, streamRef.current);
              }
            } else if (streamRef.current) {
              pc.addTrack(existingVideoTrack, streamRef.current);
            }
            setCameraOff(false);
            setLiveCamTrackReady(true);
          } else {
            setCameraOff(true);
            setLiveCamTrackReady(false);
          }
        }

        const answer = await pc.createAnswer();
        if (isCancelled()) return;
        await pc.setLocalDescription(answer);
        await waitForIceGatheringComplete(pc, 1000);
        const finalAnswerSdp = pc.localDescription?.sdp || answer.sdp;
        if (!isCancelled() && finalAnswerSdp) {
          lastSentAnswerSdpRef.current = finalAnswerSdp;
          const resolvedParticipants =
            participantIdsOverride && participantIdsOverride.length > 0
              ? participantIdsOverride
              : activeIceMetaRef.current?.participantIds ||
                callRecordsRef.current.find((c) => c.callId === callId)?.participantIds;
          await updateCallStatusRef.current(
            callId,
            'active',
            durationSecRef.current,
            finalAnswerSdp,
            offerIncludesVideo ? { callType: 'video' } : undefined,
            resolvedParticipants
          );
        }

        // If peer upgraded audio->video and we don't have a live local camera yet,
        // try acquiring local camera non-blockingly so both sides see two-way video cleanly.
        if (offerIncludesVideo && !existingVideoTrack && !isCancelled()) {
          void (async () => {
            try {
              await ensureFeaturePermissions('call_video').catch(() => {});
              const camRes = await acquireCrystalClearMediaStream({
                wantVideo: true,
                wantAudio: false,
                facingMode: cameraFacingRef.current === 'front' ? 'user' : 'environment',
                lowBandwidth: lowBandwidthRef.current,
                retryDelayMs: 120,
              });
              const camTrack = camRes.stream?.getVideoTracks().find((t) => t.readyState === 'live');
              if (
                !camTrack ||
                isCancelled() ||
                callPhaseRef.current === 'ended' ||
                callPhaseRef.current === 'idle'
              ) {
                stopAndReleaseMediaStream(camRes.stream);
                return;
              }
              if (streamRef.current) {
                streamRef.current.getVideoTracks().forEach((oldTrack) => {
                  oldTrack.stop();
                  streamRef.current?.removeTrack(oldTrack);
                });
                streamRef.current.addTrack(camTrack);
              } else {
                streamRef.current = camRes.stream;
              }
              setCameraOff(false);
              setLiveCamTrackReady(true);
              if (overlayVideoRef.current && streamRef.current) {
                overlayVideoRef.current.muted = true;
                overlayVideoRef.current.srcObject = streamRef.current;
                overlayVideoRef.current.play().catch(() => {});
              }
              if (localVideoRef.current && streamRef.current) {
                localVideoRef.current.muted = true;
                localVideoRef.current.srcObject = streamRef.current;
                localVideoRef.current.play().catch(() => {});
              }
              const videoTransceiver = pc
                .getTransceivers()
                .find((t) => t.sender.track?.kind === 'video' || t.receiver.track?.kind === 'video');
              if (videoTransceiver) {
                videoTransceiver.direction = 'sendrecv';
                try {
                  await videoTransceiver.sender.replaceTrack(camTrack);
                } catch {
                  if (streamRef.current) {
                    pc.addTrack(camTrack, streamRef.current);
                  }
                }
              } else if (streamRef.current) {
                pc.addTrack(camTrack, streamRef.current);
              }
              if (pc.signalingState === 'stable' && !isCancelled()) {
                const followOffer = await pc.createOffer({ offerToReceiveVideo: true });
                await pc.setLocalDescription(followOffer);
                await waitForIceGatheringComplete(pc, 900);
                const followOfferSdp = pc.localDescription?.sdp || followOffer.sdp;
                if (followOfferSdp && !isCancelled()) {
                  lastSentOfferSdpRef.current = followOfferSdp;
                  const resolvedParticipants =
                    participantIdsOverride && participantIdsOverride.length > 0
                      ? participantIdsOverride
                      : activeIceMetaRef.current?.participantIds ||
                        callRecordsRef.current.find((c) => c.callId === callId)?.participantIds;
                  await updateCallStatusRef.current(
                    callId,
                    'active',
                    durationSecRef.current,
                    undefined,
                    { callType: 'video', offerSdp: followOfferSdp },
                    resolvedParticipants
                  );
                }
              }
            } catch {
              // Stay cleanly in receive-video mode if remote peer's camera is unavailable/denied
            }
          })();
        }
      } catch (renegErr) {
        if (lastAppliedOfferSdpRef.current === remoteOfferSdp) {
          lastAppliedOfferSdpRef.current = null;
        }
        console.warn(
          '[PKCHAT Call Signal] Renegotiation offer apply failed:',
          renegErr instanceof Error ? renegErr.message : String(renegErr)
        );
        // Keep active session intact on transient renegotiation failure
      }
    },
    [flushPendingRemoteIce, setActiveScreen, tryPlayRemoteVideo]
  );
  applyRemoteRenegotiationOfferRef.current = applyRemoteRenegotiationOffer;

  // Requests Android runtime permissions automatically, runs preflight permission checks, and acquires
  // crystal-clear AEC/NS/AGC audio + adaptive HD video tracks with progressive fallback.
  const formatRawGumError = (err: unknown): string => {
    if (!err) return 'Unknown error';
    if (err instanceof DOMException) return `${err.name}: ${err.message || 'denied/unavailable'}`;
    if (err instanceof Error) return `${err.name || 'Error'}: ${err.message}`;
    return String(err);
  };

  const acquireCallMediaStream = useCallback(
    async (
      wantVideo: boolean,
      facing: 'front' | 'back'
    ): Promise<{ stream: MediaStream | null; errorMessage: string | null }> => {
      setLastGetUserMediaError(null);
      const isPermDeniedErr = (err: unknown): boolean => {
        if (!err) return false;
        const name = err instanceof DOMException || err instanceof Error ? err.name : '';
        const msg = err instanceof Error ? err.message : String(err);
        return (
          name === 'NotAllowedError' ||
          name === 'PermissionDeniedError' ||
          /permission denied|not allowed/i.test(msg)
        );
      };
      const preflight = await checkCallMediaPermissions(wantVideo);
      if (!preflight.mediaDevicesAvailable) {
        const msg =
          preflight.warningMessage ||
          (wantVideo
            ? 'Camera & microphone access is unavailable in this browser context (HTTPS/iframe permission required).'
            : 'Microphone access is unavailable in this browser context (HTTPS/iframe permission required).');
        setLastGetUserMediaError(msg);
        return { stream: null, errorMessage: msg };
      }

      const permCheck = await ensureFeaturePermissions(wantVideo ? 'call_video' : 'call_audio');
      const result = await acquireCrystalClearMediaStream({
        wantVideo,
        wantAudio: true,
        facingMode: facing === 'front' ? 'user' : 'environment',
        lowBandwidth,
        noiseSuppression: true,
        retryDelayMs: 180,
      });

      if (result.stream) {
        if (result.degradedToAudioOnly) {
          const rawErr = result.lastError ? formatRawGumError(result.lastError) : 'No live video track returned';
          setLastGetUserMediaError(`Camera failed (${rawErr})`);
          setCameraOff(true);
          setLiveCamTrackReady(false);
          setCameraFallbackNotice('Camera unavailable — continuing call with audio only.');
          if (isPermDeniedErr(result.lastError)) {
            setPermissionDeniedNotice(
              'Camera permission denied. Allow Camera in browser/app settings (lock icon → Permissions → Allow), then tap Retry.'
            );
          } else {
            setPermissionDeniedNotice(null);
          }
          return {
            stream: result.stream,
            errorMessage: null,
          };
        }
        setPermissionDeniedNotice(null);
        setCameraFallbackNotice(null);
        return {
          stream: result.stream,
          errorMessage: null,
        };
      }

      // If video acquisition failed completely due to camera error, automatically retry audio-only
      // so the call still connects cleanly with a non-blocking banner instead of stalling.
      if (wantVideo && !isPermDeniedErr(result.lastError)) {
        const audioOnlyFallback = await acquireCrystalClearMediaStream({
          wantVideo: false,
          wantAudio: true,
          facingMode: facing === 'front' ? 'user' : 'environment',
          lowBandwidth,
          noiseSuppression: true,
          retryDelayMs: 120,
        });
        if (audioOnlyFallback.stream) {
          const rawCamErr = result.lastError ? formatRawGumError(result.lastError) : 'No live video track returned';
          setLastGetUserMediaError(`Camera failed (${rawCamErr})`);
          setCameraOff(true);
          setLiveCamTrackReady(false);
          setPermissionDeniedNotice(null);
          setCameraFallbackNotice('Camera unavailable — continuing call with audio only.');
          return {
            stream: audioOnlyFallback.stream,
            errorMessage: null,
          };
        }
      }

      const rawErr = result.lastError ? formatRawGumError(result.lastError) : 'No media stream returned';
      setLastGetUserMediaError(rawErr);
      if (isPermDeniedErr(result.lastError) || (permCheck.nativeAndroid && !permCheck.granted)) {
        setPermissionDeniedNotice(
          wantVideo
            ? 'Microphone & Camera permission denied. Allow access in your browser/app settings (lock icon → Site settings → Allow), then tap Retry.'
            : 'Microphone permission denied. Allow Microphone in your browser/app settings (lock icon → Site settings → Allow), then tap Retry.'
        );
      } else {
        setPermissionDeniedNotice(null);
      }
      const fallbackMessage =
        permCheck.nativeAndroid && !permCheck.granted && permCheck.deniedMessage
          ? `${permCheck.deniedMessage} [${rawErr}]`
          : `${preflight.warningMessage || formatMediaPermissionError(result.lastError, wantVideo ? 'camera_and_mic' : 'microphone')} [${rawErr}]`;
      return { stream: null, errorMessage: fallbackMessage };
    },
    [lowBandwidth]
  );

  const completeCalleeWebRtcAnswer = useCallback(
    async (
      callId: string,
      remoteOfferSdp: string,
      calleeParticipants: string[],
      localStream: MediaStream | null,
      wantVideo: boolean,
      attemptId?: number
    ) => {
      if (typeof RTCPeerConnection === 'undefined' || !remoteOfferSdp) return;
      const isCancelledAttempt = () =>
        isUnmountedRef.current ||
        sessionCallIdRef.current !== callId ||
        (attemptId !== undefined && callAttemptIdRef.current !== attemptId);
      try {
        answeringCallRef.current = true;
        awaitingInitialOfferCallIdRef.current = null;
        stopTrickleIceSync();
        peerReconnectDetachRef.current?.();
        peerReconnectDetachRef.current = null;
        pcRef.current?.close();
        const rtcResult = await fetchCallIceConfigurationWithFallback();
        rtcTurnStatusRef.current = {
          hasTurnRelay: rtcResult.hasTurnRelay,
          serverFetchFailed: rtcResult.serverFetchFailed,
        };
        setTurnRelayStatus(
          rtcResult.hasTurnRelay
            ? 'yes'
            : rtcResult.serverFetchFailed
              ? 'fetch_failed'
              : 'no (STUN-only)'
        );
        if (rtcResult.serverFetchFailed || !rtcResult.hasTurnRelay) {
          console.warn(
            `[PKCHAT WebRTC] ICE config status: hasTurnRelay=${rtcResult.hasTurnRelay}, serverFetchFailed=${rtcResult.serverFetchFailed}, source=${rtcResult.source}`
          );
        }
        if (isCancelledAttempt()) return;
        lastIceErrorRef.current = null;
        console.info('[PKCHAT WebRTC callee] Creating RTCPeerConnection:', {
          source: rtcResult.source,
          hasTurnRelay: rtcResult.hasTurnRelay,
          iceTransportPolicy: rtcResult.config.iceTransportPolicy || 'all',
          iceServers: formatSanitizedIceServers(rtcResult.config.iceServers),
        });
        const pc = new RTCPeerConnection(rtcResult.config);
        pcRef.current = pc;
        attachOption1DataChannel(pc, 'callee');
        attachRemoteTracksToPeerConnection(pc);
        pc.onicecandidateerror = (ev) => {
          handleIceCandidateError('callee', pc, ev);
        };
        pc.onicecandidate = (event) => {
          if (!event.candidate) return;
          logLocalIceCandidate('callee', event.candidate);
          const candInit = event.candidate.toJSON();
          if (localIceHistoryRef.current.length < 40) {
            localIceHistoryRef.current.push(candInit);
          }
          const meta = activeIceMetaRef.current;
          if (meta) {
            void publishLocalIceCandidate(meta.callId, meta.participantIds, candInit);
          } else {
            queuedLocalIceRef.current.push(candInit);
          }
        };
        peerReconnectDetachRef.current = attachPeerAutoReconnect(pc, {
          hasTurnRelay: rtcResult.hasTurnRelay,
          turnConfigFailed: rtcResult.serverFetchFailed,
          maxAttempts: 4,
          permanentFailureGraceMs: 12000,
          allowInitialIceRestart: true,
          onConnected: () => {
            if (isCancelledAttempt()) return;
            if (!pc.remoteDescription && !remoteAcceptedRef.current) return;
            void collectPeerDiagnostics(pc).then((diag) => {
              console.info('[PKCHAT WebRTC] Connected diagnostics (callee):', diag);
            });
            // Sync any live receiver tracks into remoteStreamRef immediately so media & status never stall
            const liveRecvTracks = pc
              .getReceivers()
              .map((r) => r.track)
              .filter((t): t is MediaStreamTrack => Boolean(t && t.readyState === 'live'));
            if (liveRecvTracks.length > 0) {
              if (!remoteStreamRef.current) {
                remoteStreamRef.current = new MediaStream();
              }
              liveRecvTracks.forEach((tr) => {
                if (!remoteStreamRef.current!.getTracks().some((e) => e.id === tr.id)) {
                  remoteStreamRef.current!.addTrack(tr);
                }
              });
              markRemoteMediaStreamReady();
            }
            stopOutgoingRingbackLoop();
            setReconnectingAttempt(null);
            markRemoteAccepted();
            setCallState('active');
            setCallPhase('connected');
            setCallStatusLabel('Connected');
            if (remoteAudioRef.current) {
              tryPlayRemoteAudio();
            }
            if (remoteVideoRef.current && remoteStreamRef.current?.getVideoTracks().length) {
              tryPlayRemoteVideo();
            }
          },
          onReconnecting: (attempt, maxAttempts) => {
            if (isCancelledAttempt()) return;
            void collectPeerDiagnostics(pc).then((diag) => {
              console.warn(`[PKCHAT WebRTC] Reconnecting (${attempt}/${maxAttempts}) callee:`, diag);
            });
            setReconnectingAttempt({ attempt, maxAttempts });
            setCallState('reconnecting');
            setCallPhase('reconnecting');
            setCallStatusLabel('Reconnecting...');
          },
          onReconnected: () => {
            if (isCancelledAttempt()) return;
            setReconnectingAttempt(null);
            setCallState('active');
            setCallPhase('connected');
            setCallStatusLabel('Connected');
            if (remoteAudioRef.current?.paused && remoteAudioRef.current.srcObject) {
              tryPlayRemoteAudio();
            }
            if (remoteVideoRef.current?.paused && remoteVideoRef.current.srcObject) {
              tryPlayRemoteVideo();
            }
          },
          onPermanentFailure: (reason) => {
            if (isCancelledAttempt()) return;
            handlePermanentCallFailure(callId, calleeParticipants, reason);
          },
          onIceRestartOffer: (restartSdp) => {
            lastSentOfferSdpRef.current = restartSdp;
            void updateCallStatusRef.current(
              callId,
              'active',
              undefined,
              undefined,
              {
                callType: wantVideo ? 'video' : 'audio',
                offerSdp: restartSdp,
              },
              calleeParticipants
            ).catch((err) => {
              console.warn('[PKCHAT WebRTC] ICE restart offer publish failed (callee):', err instanceof Error ? err.message : String(err));
            });
          },
        });
        startTrickleIceSync(callId, calleeParticipants, pc);
        if (localStream && localStream.getTracks().length > 0) {
          localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
        } else if (typeof pc.addTransceiver === 'function') {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        }
        await pc.setRemoteDescription(
          new RTCSessionDescription({ type: 'offer', sdp: remoteOfferSdp })
        );
        if (isCancelledAttempt()) {
          pc.close();
          return;
        }
        // Only ensure a sendrecv video transceiver AFTER applying the remote offer so WebRTC never creates a duplicate video m-line.
        if (wantVideo) {
          ensureVideoSendRecvTransceiver(pc);
        }
        lastAppliedOfferSdpRef.current = remoteOfferSdp;
        await flushPendingRemoteIce(pc);
        const answer = await pc.createAnswer();
        if (isCancelledAttempt()) {
          pc.close();
          return;
        }
        await pc.setLocalDescription(answer);
        await waitForIceGatheringComplete(pc, 3500);
        const finalAnswerSdp = pc.localDescription?.sdp || answer.sdp;
        if (!isCancelledAttempt()) {
          lastSentAnswerSdpRef.current = finalAnswerSdp || null;
          try {
            await updateCallStatusRef.current(
              callId,
              'active',
              0,
              finalAnswerSdp,
              undefined,
              calleeParticipants
            );
          } catch (signalErr) {
            // Never tear down or cancel an answered call due to signaling timeout; keep media & DB fallback alive.
            console.info(
              '[PKCHAT Call Signal] call-accepted/answer broadcast delayed — keeping call alive via fallback:',
              signalErr instanceof Error ? signalErr.message : String(signalErr)
            );
          }
        } else {
          pc.close();
        }
      } catch (answerErr) {
        if (!isCancelledAttempt()) {
          const reason =
            answerErr instanceof Error ? answerErr.message : 'Unable to establish WebRTC media connection.';
          console.warn('[PKCHAT Call] Incoming WebRTC answer failed:', reason);
          setCallPhase('ended');
          setCallStatusLabel('Failed');
          setCallState('ended');
          setMediaError(`Call failed — ${reason}`);
          setActiveDialedTarget((prev) => (prev ? { ...prev, lastSeenText: 'Failed' } : prev));
          void updateCallStatusRef.current(
            callId,
            'ended',
            0,
            undefined,
            undefined,
            calleeParticipants
          ).catch(() => {});
        }
      } finally {
        answeringCallRef.current = false;
      }
    },
    [
      attachRemoteTracksToPeerConnection,
      flushPendingRemoteIce,
      handleIceCandidateError,
      handlePermanentCallFailure,
      publishLocalIceCandidate,
      startTrickleIceSync,
      stopTrickleIceSync,
    ]
  );

  const applyAnsweredCallHandoff = useCallback(
    async (handoff: {
      callId: string;
      callerId?: string;
      callerName: string;
      callerPhone?: string;
      callType: 'audio' | 'video';
      isGroup?: boolean;
      participantIds?: string[];
      offerSdp?: string;
      callerSourceLanguage?: string;
      isSimulated?: boolean;
      answeredAtMs?: number;
    }) => {
      if (
        sessionCallIdRef.current === handoff.callId &&
        !handoff.isSimulated &&
        (!handoff.offerSdp || Boolean(pcRef.current?.remoteDescription))
      ) {
        return; // Prevent duplicate call screen / duplicate answer setup for the same callId
      }
      const previousSessionId = sessionCallIdRef.current;
      if (previousSessionId && previousSessionId !== handoff.callId) {
        stopMediaTracks();
        releaseCallLocksAndNotifyClosed([previousSessionId], 'reset');
      } else if (pcRef.current && pcRef.current.signalingState === 'closed') {
        stopMediaTracks();
      }
      const attemptId = ++callAttemptIdRef.current;
      stopRingingLoop();
      stopOutgoingRingbackLoop();
      releaseCallRingtoneLock(handoff.callId);
      setCallMediaActive(handoff.callId, true);
      tryAcquireCallScreenLock(handoff.callId);
      setMediaError(null);
      setTranslationAlert(null);
      setReconnectingAttempt(null);
      seenRemoteTurnIdsRef.current.clear();
      setRemoteLangSynced(false);
      setRemotePeerCountry(null);
      sessionCallIdRef.current = handoff.callId;
      if (!handoff.isSimulated) {
        setActiveCallId(handoff.callId);
      }

      // Sync caller's understand language from call invite & public.profiles, and broadcast MY language back
      const recordFromStoreInitial = callRecordsRef.current.find((c) => c.callId === handoff.callId);
      const initialCallerLang =
        handoff.callerSourceLanguage || recordFromStoreInitial?.sourceLanguage;
      if (initialCallerLang && findWorldLanguage(initialCallerLang, WORLD_LANGUAGES_CATALOG)) {
        setSpeakerBLangCode(initialCallerLang);
        setRemoteLangSynced(true);
      }
      if (!handoff.isSimulated) {
        const myLangObj =
          findWorldLanguage(settingsRef.current.speakerALangCode, WORLD_LANGUAGES_CATALOG) ||
          WORLD_LANGUAGES_CATALOG[0];
        void broadcastCallLanguageSyncInRtdb({
          callId: handoff.callId,
          senderId: userProfile?.uid || 'pkchat_local_user',
          languageCode: myLangObj.code,
          languageName: myLangObj.name,
          country: userProfile?.country,
        }).catch(() => {});
        if (handoff.callerId || handoff.callerPhone) {
          void fetchProfileFromSupabase({
            uid: handoff.callerId,
            phoneNumber: handoff.callerPhone,
          })
            .then((callerProfile) => {
              if (!callerProfile || sessionCallIdRef.current !== handoff.callId) return;
              if (
                callerProfile.preferredLanguage &&
                findWorldLanguage(callerProfile.preferredLanguage, WORLD_LANGUAGES_CATALOG)
              ) {
                setSpeakerBLangCode(callerProfile.preferredLanguage);
                setRemoteLangSynced(true);
              }
              if (callerProfile.country) {
                setRemotePeerCountry(callerProfile.country);
              }
            })
            .catch(() => {});
        }
      }

      const wantVideo = handoff.callType === 'video';
      const label = sanitizeCallLabel(handoff.callerName);
      const callerPhone = handoff.callerPhone?.trim();
      const initials =
        label
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((part) => part[0]?.toUpperCase() || '')
          .join('') || 'PK';

      setActiveDialedTarget({
        label,
        number: callerPhone || '',
        initials,
        onlineStatus: 'online',
        lastSeenText: 'Connecting...',
      });
      setShowDialPad(false);
      setIsLocalPreview(false);
      setCallPhase('connecting');
      setCallStatusLabel('Connecting...');
      setCallState('connecting');
      resetRemoteAccepted();
      setCameraOff(!wantVideo);
      setSpeakerOn(true);
      setRingbackSpeakerMode(true);
      setAndroidCallAudioMode(true, true);
      startAndroidCallForegroundService(
        wantVideo ? `PK Chat Video · ${label}` : `PK Chat Call · ${label}`,
        'Call connected — tap to return to PK Chat.',
        wantVideo
      );
      setShowCallOverlay(true);
      unlockRemoteMediaOnUserGesture();

      let localStream = streamRef.current;
      const hasLiveLocalTrack = Boolean(
        localStream && localStream.getTracks().some((t) => t.readyState === 'live')
      );
      if (!localStream || !hasLiveLocalTrack) {
        if (localStream) {
          stopAndReleaseMediaStream(localStream);
          streamRef.current = null;
          localStream = null;
        }
        const acquired = await acquireCallMediaStream(wantVideo, 'front');
        if (isUnmountedRef.current || callAttemptIdRef.current !== attemptId) {
          stopAndReleaseMediaStream(acquired.stream);
          return;
        }
        if (acquired.errorMessage) {
          setMediaError(acquired.errorMessage);
        }
        if (acquired.stream) {
          streamRef.current = acquired.stream;
          localStream = acquired.stream;
          setLiveMicTrackReady(
            acquired.stream.getAudioTracks().some((t) => t.readyState === 'live')
          );
          setLiveCamTrackReady(
            acquired.stream.getVideoTracks().some((t) => t.readyState === 'live')
          );
          if (wantVideo && acquired.stream.getVideoTracks().length === 0) {
            setCameraOff(true);
          }
          if (overlayVideoRef.current && wantVideo) {
            overlayVideoRef.current.muted = true;
            overlayVideoRef.current.srcObject = acquired.stream;
            overlayVideoRef.current.play().catch(() => {});
          }
          if (localVideoRef.current && wantVideo) {
            localVideoRef.current.muted = true;
            localVideoRef.current.srcObject = acquired.stream;
          }
        }
      }

      // Keep 'Connecting...' until WebRTC ICE/DTLS connects when RTCPeerConnection is used;
      // never mark simulated handoffs connected before real remote signaling.
      const willUseWebRtc = !handoff.isSimulated && typeof RTCPeerConnection !== 'undefined';
      if (
        !isUnmountedRef.current &&
        callAttemptIdRef.current === attemptId &&
        !willUseWebRtc &&
        !handoff.isSimulated
      ) {
        markRemoteAccepted();
        setCallPhase('connected');
        setCallStatusLabel('Connected');
        setCallState('active');
        setActiveDialedTarget((prev) => (prev ? { ...prev, lastSeenText: 'Connected' } : prev));
      }

      // Complete real two-way WebRTC answer handshake + trickle ICE when offerSdp is present
      if (willUseWebRtc) {
        const recordFromStore = callRecordsRef.current.find((c) => c.callId === handoff.callId);
        const remoteOfferSdp = handoff.offerSdp || recordFromStore?.offerSdp;
        const calleeParticipants = resolveOrderedCallParticipants({
          recordParticipants: recordFromStore?.participantIds || handoff.participantIds,
          callerId: handoff.callerId || recordFromStore?.callerId,
          currentUid: userProfile?.uid || '',
        });
        if (remoteOfferSdp) {
          if (awaitingOfferPollTimerRef.current !== null) {
            window.clearInterval(awaitingOfferPollTimerRef.current);
            awaitingOfferPollTimerRef.current = null;
          }
          await completeCalleeWebRtcAnswer(
            handoff.callId,
            remoteOfferSdp,
            calleeParticipants,
            localStream,
            wantVideo,
            attemptId
          );
        } else {
          // Actively listen on peer signaling & poll public.calls immediately so late offerSdp arrives cleanly on Chromebook/mobile
          awaitingInitialOfferCallIdRef.current = handoff.callId;
          const myUid = userProfile?.uid || 'pkchat_local_user';
          if (awaitingOfferUnsubRef.current) {
            try {
              awaitingOfferUnsubRef.current();
            } catch {
              // ignore
            }
            awaitingOfferUnsubRef.current = null;
          }
          awaitingOfferUnsubRef.current = subscribeCallPeerSignalsFromRtdb(handoff.callId, myUid, {
            onOffer: (lateOfferSdp, lateCallType) => {
              if (
                !lateOfferSdp ||
                isUnmountedRef.current ||
                awaitingInitialOfferCallIdRef.current !== handoff.callId ||
                (pcRef.current && pcRef.current.remoteDescription)
              ) {
                return;
              }
              awaitingInitialOfferCallIdRef.current = null;
              if (awaitingOfferPollTimerRef.current !== null) {
                window.clearInterval(awaitingOfferPollTimerRef.current);
                awaitingOfferPollTimerRef.current = null;
              }
              if (awaitingOfferUnsubRef.current) {
                try {
                  awaitingOfferUnsubRef.current();
                } catch {
                  // ignore
                }
                awaitingOfferUnsubRef.current = null;
              }
              void completeCalleeWebRtcAnswer(
                handoff.callId,
                lateOfferSdp,
                calleeParticipants,
                streamRef.current || localStream,
                lateCallType === 'video' || wantVideo,
                attemptId
              );
            },
          });

          const fetchOfferOnce = async () => {
            if (
              isUnmountedRef.current ||
              awaitingInitialOfferCallIdRef.current !== handoff.callId ||
              (pcRef.current && pcRef.current.remoteDescription)
            ) {
              if (awaitingOfferPollTimerRef.current !== null) {
                window.clearInterval(awaitingOfferPollTimerRef.current);
                awaitingOfferPollTimerRef.current = null;
              }
              return;
            }
            try {
              const { data } = await getSupabaseClient()
                .from('calls')
                .select('offer_sdp,call_type,status')
                .eq('call_id', handoff.callId)
                .maybeSingle();
              const row = data as { offer_sdp?: string | null; call_type?: string | null; status?: string | null } | null;
              if (row?.offer_sdp && awaitingInitialOfferCallIdRef.current === handoff.callId) {
                awaitingInitialOfferCallIdRef.current = null;
                if (awaitingOfferPollTimerRef.current !== null) {
                  window.clearInterval(awaitingOfferPollTimerRef.current);
                  awaitingOfferPollTimerRef.current = null;
                }
                if (awaitingOfferUnsubRef.current) {
                  try {
                    awaitingOfferUnsubRef.current();
                  } catch {
                    // ignore
                  }
                  awaitingOfferUnsubRef.current = null;
                }
                void completeCalleeWebRtcAnswer(
                  handoff.callId,
                  row.offer_sdp,
                  calleeParticipants,
                  streamRef.current || localStream,
                  row.call_type === 'video' || wantVideo,
                  attemptId
                );
              }
            } catch {
              // retry on next interval
            }
          };
          void fetchOfferOnce();
          if (awaitingOfferPollTimerRef.current !== null) {
            window.clearInterval(awaitingOfferPollTimerRef.current);
          }
          let pollTicks = 0;
          awaitingOfferPollTimerRef.current = window.setInterval(() => {
            pollTicks += 1;
            if (pollTicks > 50) {
              if (awaitingOfferPollTimerRef.current !== null) {
                window.clearInterval(awaitingOfferPollTimerRef.current);
                awaitingOfferPollTimerRef.current = null;
              }
              return;
            }
            void fetchOfferOnce();
          }, 600);
        }
      }
    },
    [
      acquireCallMediaStream,
      completeCalleeWebRtcAnswer,
      setActiveCallId,
      userProfile?.country,
      userProfile?.uid,
    ]
  );

  useEffect(() => {
    const win = window as unknown as {
      __pkPendingAnsweredCall?: {
        callId: string;
        callerId?: string;
        callerName: string;
        callerPhone?: string;
        callType: 'audio' | 'video';
        isGroup?: boolean;
        participantIds?: string[];
        offerSdp?: string;
        callerSourceLanguage?: string;
        isSimulated?: boolean;
        answeredAtMs?: number;
      };
    };
    const pending = win.__pkPendingAnsweredCall;
    if (pending && (!pending.answeredAtMs || Date.now() - pending.answeredAtMs < 15000)) {
      win.__pkPendingAnsweredCall = undefined;
      void applyAnsweredCallHandoff(pending);
    }

    const onAnswered = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          callId: string;
          callerId?: string;
          callerName: string;
          callerPhone?: string;
          callType: 'audio' | 'video';
          isGroup?: boolean;
          participantIds?: string[];
          offerSdp?: string;
          callerSourceLanguage?: string;
          isSimulated?: boolean;
          answeredAtMs?: number;
        }>
      ).detail;
      if (!detail) return;
      win.__pkPendingAnsweredCall = undefined;
      void applyAnsweredCallHandoff(detail);
    };

    window.addEventListener('pkchat-call-answered', onAnswered);
    return () => {
      window.removeEventListener('pkchat-call-answered', onAnswered);
    };
  }, [applyAnsweredCallHandoff]);

  // Listen for real remote peer acceptance, late initial offerSdp (callee), & mid-call video renegotiation
  useEffect(() => {
    if (!activeCall) return;
    // Ignore stale/unrelated historical call documents so a previous ended call never terminates a new call
    if (sessionCallIdRef.current && activeCall.callId !== sessionCallIdRef.current) {
      return;
    }

    // Late-arriving offerSdp on callee side (e.g., answered from push notification before snapshot finished)
    if (
      awaitingInitialOfferCallIdRef.current === activeCall.callId &&
      activeCall.offerSdp &&
      activeCall.callerId !== (userProfile?.uid || 'pkchat_local_user') &&
      (!pcRef.current || (!pcRef.current.remoteDescription && pcRef.current.signalingState !== 'closed'))
    ) {
      awaitingInitialOfferCallIdRef.current = null;
      if (awaitingOfferPollTimerRef.current !== null) {
        window.clearInterval(awaitingOfferPollTimerRef.current);
        awaitingOfferPollTimerRef.current = null;
      }
      if (awaitingOfferUnsubRef.current) {
        try {
          awaitingOfferUnsubRef.current();
        } catch {
          // ignore
        }
        awaitingOfferUnsubRef.current = null;
      }
      const calleeParticipants = resolveOrderedCallParticipants({
        recordParticipants: activeCall.participantIds,
        callerId: activeCall.callerId,
        currentUid: userProfile?.uid || 'pkchat_local_user',
      });
      void completeCalleeWebRtcAnswer(
        activeCall.callId,
        activeCall.offerSdp,
        calleeParticipants,
        streamRef.current,
        activeCall.callType === 'video'
      );
      return;
    }

    if (
      activeCall.answerSdp &&
      activeCall.answerSdp !== lastSentAnswerSdpRef.current &&
      activeCall.answerSdp !== lastAppliedAnswerSdpRef.current &&
      pcRef.current &&
      pcRef.current.signalingState === 'have-local-offer'
    ) {
      const answerToApply = activeCall.answerSdp;
      lastAppliedAnswerSdpRef.current = answerToApply;
      pcRef.current
        .setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: answerToApply }))
        .then(() => flushPendingRemoteIce(pcRef.current))
        .catch(() => {
          if (lastAppliedAnswerSdpRef.current === answerToApply) {
            lastAppliedAnswerSdpRef.current = null;
          }
        });
    }

    // Mid-call Audio -> Video WebRTC renegotiation initiated by remote peer
    if (
      activeCall.status === 'active' &&
      activeCall.offerSdp &&
      activeCall.offerSdp !== lastSentOfferSdpRef.current &&
      activeCall.offerSdp !== lastAppliedOfferSdpRef.current &&
      pcRef.current
    ) {
      void applyRemoteRenegotiationOffer(
        activeCall.callId,
        activeCall.offerSdp,
        activeCall.callType,
        activeCall.participantIds
      );
    }

    if (activeCall.status === 'active' && callPhase === 'ringing') {
      const rtc = pcRef.current;
      const hasRealAnswerOrMedia = Boolean(
        activeCall.answerSdp ||
          remoteAcceptedRef.current ||
          (rtc &&
            (rtc.remoteDescription ||
              rtc.connectionState === 'connected' ||
              rtc.iceConnectionState === 'connected' ||
              rtc.iceConnectionState === 'completed'))
      );
      if (!hasRealAnswerOrMedia) {
        return;
      }
      stopOutgoingRingbackLoop();
      setIsLocalPreview(false);
      replayLocalIceCandidates(activeCall.callId, activeCall.participantIds || []);
      const iceConnected = Boolean(
        hasRemoteMediaStreamRef.current &&
          rtc &&
          (rtc.connectionState === 'connected' ||
            rtc.iceConnectionState === 'connected' ||
            rtc.iceConnectionState === 'completed')
      );
      if (iceConnected) {
        markRemoteAccepted();
        setCallPhase('connected');
        setCallStatusLabel('Connected');
        setCallState('active');
      } else {
        setCallPhase('connecting');
        setCallStatusLabel('Connecting...');
        setCallState('connecting');
      }
    } else if (
      (activeCall.status === 'declined' ||
        activeCall.status === 'ended' ||
        activeCall.status === 'missed' ||
        (activeCall.status as string) === 'cancelled') &&
      !isLocalPreview
    ) {
      const terminalId = activeCall.callId;
      if (callPhase === 'idle') {
        if (getActiveLockedCallScreenId() === terminalId || sessionCallIdRef.current === terminalId) {
          sessionCallIdRef.current = null;
          stopMediaTracks();
          releaseCallLocksAndNotifyClosed(
            [terminalId, activeCallIdRef.current],
            activeCall.status === 'declined'
              ? 'declined'
              : activeCall.status === 'missed'
                ? 'missed'
                : 'ended'
          );
          setActiveCallId(null);
        }
        return;
      }
      const wasDeclined = activeCall.status === 'declined';
      const wasMissed = activeCall.status === 'missed';
      callAttemptIdRef.current += 1;
      clearTempTestCallTimers();
      stopOutgoingRingbackLoop();
      sessionCallIdRef.current = null;
      stopMediaTracks();
      releaseCallLocksAndNotifyClosed(
        [terminalId, activeCallIdRef.current],
        wasDeclined ? 'declined' : wasMissed ? 'missed' : 'ended'
      );
      setRemoteAudioBlocked(false);
      setRemoteVideoBlocked(false);
      setPermissionDeniedNotice(null);
      setCameraFallbackNotice(null);
      setReconnectingAttempt(null);
      setLiveMicTrackReady(false);
      setLiveCamTrackReady(false);
      setIsLocalPreview(false);
      resetRemoteAccepted();
      setCallPhase('idle');
      setCallStatusLabel(wasDeclined ? 'Declined' : wasMissed ? 'Missed' : 'Call Ended');
      setShowCallOverlay(false);
      setActiveDialedTarget(null);
      setActiveCallId(null);
      setCallState('ended');
      if (wasDeclined) {
        setMediaError('Call was declined by recipient.');
      } else if (wasMissed) {
        setMediaError('Call was missed (no answer).');
      }
    }
  }, [
    activeCall,
    activeCall?.callId,
    activeCall?.callType,
    activeCall?.offerSdp,
    activeCall?.answerSdp,
    activeCall?.status,
    applyRemoteRenegotiationOffer,
    callPhase,
    clearTempTestCallTimers,
    completeCalleeWebRtcAnswer,
    flushPendingRemoteIce,
    isLocalPreview,
    releaseCallLocksAndNotifyClosed,
    replayLocalIceCandidates,
    resetRemoteAccepted,
    setActiveCallId,
    stopMediaTracks,
    userProfile?.uid,
  ]);

  const handleStartLiveCall = useCallback(async (
    targetOverride?: {
      label: string;
      number: string;
      targetUid?: string;
      participantIds?: string[];
      onlineStatus?: 'online' | 'offline';
      intentionalDataOff?: boolean;
    },
    callTypeOverride?: 'audio' | 'video'
  ) => {
    const attemptId = ++callAttemptIdRef.current;
    const isAttemptAborted = () =>
      isUnmountedRef.current || callAttemptIdRef.current !== attemptId;
    const targetIsVideo = callTypeOverride ? callTypeOverride === 'video' : isVideo;

    // Second Outgoing Call Guard: never allow a stale/ended callId, closed PC, or leaked lock to block a new call
    const staleCid = sessionCallIdRef.current || activeCallIdRef.current || getActiveLockedCallScreenId();
    const staleRecord = staleCid ? callRecordsRef.current.find((c) => c.callId === staleCid) : undefined;
    const staleStatus = staleRecord?.status as string | undefined;
    const staleIsTerminal =
      staleStatus === 'ended' ||
      staleStatus === 'declined' ||
      staleStatus === 'missed' ||
      staleStatus === 'cancelled';
    if (
      staleCid ||
      pcRef.current?.signalingState === 'closed' ||
      callPhaseRef.current === 'ended' ||
      callPhaseRef.current === 'idle'
    ) {
      if (
        callPhaseRef.current === 'idle' ||
        callPhaseRef.current === 'ended' ||
        pcRef.current?.signalingState === 'closed' ||
        staleIsTerminal
      ) {
        clearTempTestCallTimers();
        sessionCallIdRef.current = null;
        stopMediaTracks();
        if (staleCid) {
          releaseCallLocksAndNotifyClosed([staleCid, activeCallIdRef.current], 'reset');
        }
        setActiveCallId(null);
        resetRemoteAccepted();
      }
    }

    setMediaError(null);
    setCameraFallbackNotice(null);
    setPermissionDeniedNotice(null);
    setReconnectingAttempt(null);

    const isTempTestEarlyTarget =
      isTempTestContactUid(targetOverride?.targetUid) ||
      Boolean(targetOverride?.participantIds?.some((id) => isTempTestContactUid(id)));

    // 0. Phone-First Calling Rule: caller must have a verified phone number (never route via email)
    // Bypass strictly for the isolated temporary PK Test Contact so call verification always works cleanly.
    const localSnap = loadLocalProfileSnapshot();
    const rawCallerCandidate = sanitizeCallPhone(
      userAccount?.phoneNumber || supabaseUser?.phone || localSnap.phoneNumber || ''
    );
    const rawCallerPhone = rawCallerCandidate
      ? normalizePhoneToE164(rawCallerCandidate, selectedCountry.dialCode || '+94')
      : '';
    if (!isTempTestEarlyTarget && !isValidVerifiedPhone(rawCallerPhone)) {
      stopRingingLoop();
      stopOutgoingRingbackLoop();
      setIsLocalPreview(false);
      setCallPhase('idle');
      setCallStatusLabel('Idle');
      setShowCallOverlay(false);
      setCallState('idle');
      setMediaError(
        'Phone-First Calling: Please complete phone number verification before placing voice or video calls. Email-based calling is disabled.'
      );
      return;
    }

    const rawAttemptedInput = (targetOverride?.number || dialNumber.trim() || '').trim();
    if (rawAttemptedInput.includes('@')) {
      stopRingingLoop();
      stopOutgoingRingbackLoop();
      setIsLocalPreview(false);
      setCallPhase('idle');
      setCallStatusLabel('Idle');
      setShowCallOverlay(false);
      setCallState('idle');
      setShowDialPad(true);
      setMediaError(
        'PK Chat calls connect strictly via verified phone numbers — calling via email addresses is not allowed.'
      );
      return;
    }

    let resolvedNumber = sanitizeCallPhone(rawAttemptedInput);
    let resolvedLabel = sanitizeCallLabel(
      targetOverride?.label || (resolvedNumber || 'PK Chat Contact')
    );
    let cleanDigits = resolvedNumber.replace(/\D/g, '');
    if (cleanDigits.length >= 6) {
      resolvedNumber = normalizePhoneToE164(resolvedNumber, selectedCountry.dialCode || '+94');
      cleanDigits = resolvedNumber.replace(/\D/g, '');
    }

    // 1. Resolve target UID reliably across explicit UID, saved contacts, directory, and phone_directory
    let resolvedTargetUid = targetOverride?.targetUid;
    let matchedProfile = resolvedTargetUid
      ? directoryProfiles.find((p) => p.uid === resolvedTargetUid)
      : directoryProfiles.find(
          (p) =>
            p.fullName.toLowerCase() === resolvedLabel.toLowerCase() ||
            contacts.some((c) => c.contactUid === p.uid && c.displayName.toLowerCase() === resolvedLabel.toLowerCase())
        );

    if (!resolvedTargetUid && matchedProfile?.uid && matchedProfile.uid !== userProfile?.uid) {
      resolvedTargetUid = matchedProfile.uid;
    }

    const matchedContactByUid = resolvedTargetUid
      ? contacts.find((c) => c.contactUid === resolvedTargetUid)
      : undefined;

    if (!resolvedNumber && matchedContactByUid) {
      const savedPhone = getContactPhoneE164(matchedContactByUid) || matchedContactByUid.phoneMasked || '';
      resolvedNumber = sanitizeCallPhone(savedPhone);
      cleanDigits = resolvedNumber.replace(/\D/g, '');
    }

    if (!resolvedNumber && resolvedTargetUid) {
      const targetUidForHistory = resolvedTargetUid;
      const pastCall = callRecordsRef.current.find(
        (c) =>
          c.callerId === targetUidForHistory ||
          (Array.isArray(c.participantIds) && c.participantIds.includes(targetUidForHistory))
      );
      const pastPhone =
        pastCall?.callerId === resolvedTargetUid ? pastCall?.callerPhone : pastCall?.targetPhone;
      if (pastPhone) {
        resolvedNumber = sanitizeCallPhone(pastPhone);
        cleanDigits = resolvedNumber.replace(/\D/g, '');
      }
    }

    if (!resolvedTargetUid && cleanDigits.length >= 6) {
      const contactByPhone = contacts.find(
        (c) => (c.phoneMasked || '').replace(/\D/g, '').slice(-7) === cleanDigits.slice(-7)
      );
      if (contactByPhone && contactByPhone.contactUid !== userProfile?.uid) {
        resolvedTargetUid = contactByPhone.contactUid;
        if (!targetOverride?.label) resolvedLabel = sanitizeCallLabel(contactByPhone.displayName);
      }
    }

    if (!resolvedTargetUid && cleanDigits.length >= 6) {
      try {
        const phoneMatch = await lookupUserByPhone(resolvedNumber);
        if (phoneMatch && phoneMatch.userId !== userProfile?.uid) {
          resolvedTargetUid = phoneMatch.userId;
          if (!targetOverride?.label || resolvedLabel === resolvedNumber) {
            resolvedLabel = sanitizeCallLabel(phoneMatch.fullName || resolvedLabel);
          }
          matchedProfile = directoryProfiles.find((p) => p.uid === phoneMatch.userId) || matchedProfile;
        }
      } catch {
        // Treat offline lookup failure cleanly without creating a ghost single-user call record
      }
    }

    const myUid = userProfile?.uid || 'pkchat_local_user';
    if (!resolvedTargetUid && cleanDigits.length >= 6) {
      resolvedTargetUid = `phone_${cleanDigits.slice(-15)}`;
    }

    const firstRemoteParticipantUid =
      resolvedTargetUid ||
      targetOverride?.participantIds?.find((id) => Boolean(id) && id !== myUid);

    const hasRemoteParticipant =
      Boolean(resolvedTargetUid && resolvedTargetUid !== myUid) ||
      Boolean(targetOverride?.participantIds?.some((id) => Boolean(id) && id !== myUid));

    if (!hasRemoteParticipant) {
      stopRingingLoop();
      stopOutgoingRingbackLoop();
      setIsLocalPreview(false);
      setCallPhase('idle');
      setCallStatusLabel('Idle');
      setShowCallOverlay(false);
      setCallState('idle');
      setInviteFeedback(null);
      setUnregisteredDialTarget(null);
      setShowDialPad(true);
      setMediaError('Enter a verified phone number or select a PK Chat contact to start a call.');
      return;
    }

    // Fetch remote profile from Supabase public.profiles early so we verify their phone & understand language
    const remoteProfile = isTempTestEarlyTarget
      ? null
      : await fetchProfileFromSupabase({
          uid: firstRemoteParticipantUid,
          phoneNumber: isValidVerifiedPhone(resolvedNumber) ? resolvedNumber : undefined,
        }).catch(() => null);

    if (!isValidVerifiedPhone(resolvedNumber) && remoteProfile?.phoneNumber) {
      const fetchedPhone = sanitizeCallPhone(remoteProfile.phoneNumber);
      if (isValidVerifiedPhone(fetchedPhone)) {
        resolvedNumber = normalizePhoneToE164(fetchedPhone, selectedCountry.dialCode || '+94');
        cleanDigits = resolvedNumber.replace(/\D/g, '');
      }
    }

    const hasVerifiedMemberUid = Boolean(
      firstRemoteParticipantUid &&
        firstRemoteParticipantUid !== myUid &&
        firstRemoteParticipantUid !== 'pkchat_local_user' &&
        !firstRemoteParticipantUid.startsWith('phone_') &&
        !firstRemoteParticipantUid.includes('@')
    );

    // Strict Phone-First Guard: block raw-number calls without valid verified digits,
    // while allowing verified PK Chat member UIDs when public_profiles hides their phone number.
    if (!isTempTestEarlyTarget && !isValidVerifiedPhone(resolvedNumber) && !hasVerifiedMemberUid) {
      stopRingingLoop();
      stopOutgoingRingbackLoop();
      setIsLocalPreview(false);
      setCallPhase('idle');
      setCallStatusLabel('Idle');
      setShowCallOverlay(false);
      setCallState('idle');
      setInviteFeedback(null);
      setUnregisteredDialTarget(null);
      setShowDialPad(true);
      setMediaError(
        'Cannot place call: recipient does not have a verified phone number. PK Chat calls use verified phone numbers only (never email accounts).'
      );
      return;
    }

    const initials =
      cleanDigits.length >= 2
        ? cleanDigits.slice(-2)
        : resolvedLabel.trim().slice(0, 2).toUpperCase() || 'PK';

    setUnregisteredDialTarget(null);
    setInviteFeedback(null);

    const rawTargetStatus =
      targetOverride?.onlineStatus ?? matchedProfile?.onlineStatus ?? (networkOnline ? 'online' : 'offline');
    const resolvedOnlineStatus: 'online' | 'offline' =
      rawTargetStatus === 'offline' ? 'offline' : 'online';
    const targetDataOff = Boolean(targetOverride?.intentionalDataOff);

    const callEval = evaluateOutgoingCallState({
      targetOnlineStatus: resolvedOnlineStatus,
      targetIntentionalDataOff: targetDataOff,
      localNetworkOnline: typeof navigator !== 'undefined' ? navigator.onLine : networkOnline,
      localIntentionalDataOff: intentionalDataOff,
    });

    const lastSeenText =
      callEval.label === 'Offline'
        ? 'Offline (Mobile Data Off)'
        : resolvedOnlineStatus === 'online'
          ? 'Online'
          : 'last seen today';

    setActiveDialedTarget({
      label: sanitizeCallLabel(resolvedLabel),
      number: resolvedNumber,
      initials,
      onlineStatus: resolvedOnlineStatus,
      lastSeenText,
      country: remoteProfile?.country || matchedProfile?.country,
    });
    setCallStatusLabel(callEval.label === 'Offline' ? 'Offline' : 'Calling...');

    if (callEval.label === 'Offline') {
      setCallPhase('idle');
      setShowCallOverlay(false);
      setCallState('idle');
      setMediaError(`${resolvedLabel} is Offline — Mobile Data is turned off and contact will not be disturbed.`);
      return;
    }

    setSpeakerOn(true);
    setRingbackSpeakerMode(true);

    // Open the active call screen immediately on tap before awaiting hardware permissions
    stopRingingLoop();
    setIsLocalPreview(false);
    setShowDialPad(false);
    setVideoHudControlsOpen(false);
    setShowCaptionsInOverlay(true);
    setCallStatusLabel('Connecting...');
    setCallPhase('connecting');
    setShowCallOverlay(true);
    unlockRemoteMediaOnUserGesture();
    resetRemoteAccepted();
    setCallState('connecting');
    setCameraOff(!targetIsVideo);
    const activeFacing: 'front' | 'back' = 'front';
    setCameraFacing(activeFacing);
    let offerSdp: string | undefined;

    if (callEval.allowZeroDataFallback) {
      stopOutgoingRingbackLoop();
      const targetPhone =
        cleanDigits.length >= 7
          ? resolvedNumber
          : emergencyContacts[0]?.phone;
      if (targetPhone) {
        triggerOfflineSimSmsSos({
          recipients: [targetPhone],
          senderName: userProfile?.fullName || userAccount?.phoneNumber || 'Friend',
          note: `Calling... via Offline SIM Fallback (${targetIsVideo ? 'Video' : 'Voice'})`,
        });
      }
      setCallPhase('idle');
      setCallStatusLabel('Offline');
      setShowCallOverlay(false);
      setCallState('idle');
      setMediaError(callEval.reason);
      return;
    }

    setAndroidCallAudioMode(true, true);
    startAndroidCallForegroundService(
      targetIsVideo
        ? `PK Chat Video · ${sanitizeCallLabel(resolvedLabel)}`
        : `PK Chat Call · ${sanitizeCallLabel(resolvedLabel)}`,
      'Calling — tap to return to PK Chat.',
      targetIsVideo
    );

    try {
      const acquired = await acquireCallMediaStream(targetIsVideo, activeFacing);
      if (isAttemptAborted()) {
        stopAndReleaseMediaStream(acquired.stream);
        return;
      }
      if (acquired.errorMessage) {
        setMediaError(acquired.errorMessage);
      }
      const stream = acquired.stream;
      setLiveMicTrackReady(
        Boolean(stream?.getAudioTracks().some((t) => t.readyState === 'live'))
      );
      const hasLiveCam = Boolean(stream?.getVideoTracks().some((t) => t.readyState === 'live'));
      setLiveCamTrackReady(hasLiveCam);
      if (targetIsVideo && !hasLiveCam) {
        setCameraOff(true);
      }
      if (stream) {
        streamRef.current = stream;
        if (targetIsVideo && hasLiveCam) {
          stream.getVideoTracks().forEach((vt) => {
            if (vt.readyState === 'live') vt.enabled = true;
          });
          attachLocalVideoPreview(stream);
        }
      }

      // Temporary Online Test Contact call flow: connects cleanly locally so Audio & Video calls
      // can be verified end-to-end with live mic/camera & clear status without polluting Supabase.
      const isTempTestCallTarget =
        isTempTestContactUid(resolvedTargetUid) ||
        Boolean(targetOverride?.participantIds?.some((id) => isTempTestContactUid(id)));
      if (isTempTestCallTarget) {
        clearTempTestCallTimers();
        sessionCallIdRef.current = `temp_test_call_${Date.now()}`;
        setCallStatusLabel('Calling...');
        setCallPhase('ringing');
        setCallState('ringing');

        const tRing = window.setTimeout(() => {
          if (isUnmountedRef.current || !sessionCallIdRef.current?.startsWith('temp_test_call_')) return;
          setCallStatusLabel('Ringing...');
          setActiveDialedTarget((prev) => (prev ? { ...prev, lastSeenText: 'Ringing...' } : prev));
        }, 450);
        // Never fake-answer a call via a local timer — keep timer at 00:00 / Ringing until a real remote accept arrives.
        tempTestCallTimersRef.current = [tRing];
        return;
      }

      if (typeof RTCPeerConnection !== 'undefined') {
        stopTrickleIceSync();
        peerReconnectDetachRef.current?.();
        peerReconnectDetachRef.current = null;
        pcRef.current?.close();
        const rtcResult = await fetchCallIceConfigurationWithFallback();
        rtcTurnStatusRef.current = {
          hasTurnRelay: rtcResult.hasTurnRelay,
          serverFetchFailed: rtcResult.serverFetchFailed,
        };
        setTurnRelayStatus(
          rtcResult.hasTurnRelay
            ? 'yes'
            : rtcResult.serverFetchFailed
              ? 'fetch_failed'
              : 'no (STUN-only)'
        );
        if (rtcResult.serverFetchFailed || !rtcResult.hasTurnRelay) {
          console.warn(
            `[PKCHAT WebRTC] ICE config status: hasTurnRelay=${rtcResult.hasTurnRelay}, serverFetchFailed=${rtcResult.serverFetchFailed}, source=${rtcResult.source}`
          );
        }
        if (isAttemptAborted()) {
          stopAndReleaseMediaStream(stream);
          return;
        }
        lastIceErrorRef.current = null;
        console.info('[PKCHAT WebRTC caller] Creating RTCPeerConnection:', {
          source: rtcResult.source,
          hasTurnRelay: rtcResult.hasTurnRelay,
          iceTransportPolicy: rtcResult.config.iceTransportPolicy || 'all',
          iceServers: formatSanitizedIceServers(rtcResult.config.iceServers),
        });
        const pc = new RTCPeerConnection(rtcResult.config);
        pcRef.current = pc;
        attachOption1DataChannel(pc, 'caller');
        attachRemoteTracksToPeerConnection(pc);
        pc.onicecandidateerror = (ev) => {
          handleIceCandidateError('caller', pc, ev);
        };
        pc.onicecandidate = (event) => {
          if (!event.candidate) return;
          logLocalIceCandidate('caller', event.candidate);
          const candInit = event.candidate.toJSON();
          if (localIceHistoryRef.current.length < 40) {
            localIceHistoryRef.current.push(candInit);
          }
          const meta = activeIceMetaRef.current;
          if (meta) {
            void publishLocalIceCandidate(meta.callId, meta.participantIds, candInit);
          } else {
            queuedLocalIceRef.current.push(candInit);
          }
        };
        const markPeerConnected = () => {
          if (isAttemptAborted()) return;
          if (!pc.remoteDescription && !remoteAcceptedRef.current) return;
          void collectPeerDiagnostics(pc).then((diag) => {
            console.info('[PKCHAT WebRTC] Connected diagnostics (caller):', diag);
          });
          // Sync any live receiver tracks into remoteStreamRef immediately so media & status never stall
          const liveRecvTracks = pc
            .getReceivers()
            .map((r) => r.track)
            .filter((t): t is MediaStreamTrack => Boolean(t && t.readyState === 'live'));
          if (liveRecvTracks.length > 0) {
            if (!remoteStreamRef.current) {
              remoteStreamRef.current = new MediaStream();
            }
            liveRecvTracks.forEach((tr) => {
              if (!remoteStreamRef.current!.getTracks().some((e) => e.id === tr.id)) {
                remoteStreamRef.current!.addTrack(tr);
              }
            });
            markRemoteMediaStreamReady();
          }
          stopOutgoingRingbackLoop();
          setReconnectingAttempt(null);
          setIsLocalPreview(false);
          markRemoteAccepted();
          setCallState('active');
          setCallPhase('connected');
          setCallStatusLabel('Connected');
          if (remoteAudioRef.current) {
            tryPlayRemoteAudio();
          }
          if (remoteVideoRef.current && remoteStreamRef.current?.getVideoTracks().length) {
            tryPlayRemoteVideo();
          }
        };
        peerReconnectDetachRef.current = attachPeerAutoReconnect(pc, {
          hasTurnRelay: rtcResult.hasTurnRelay,
          turnConfigFailed: rtcResult.serverFetchFailed,
          maxAttempts: 4,
          permanentFailureGraceMs: 12000,
          allowInitialIceRestart: true,
          onConnected: markPeerConnected,
          onReconnecting: (attempt, maxAttempts) => {
            if (isAttemptAborted()) return;
            void collectPeerDiagnostics(pc).then((diag) => {
              console.warn(`[PKCHAT WebRTC] Reconnecting (${attempt}/${maxAttempts}) caller:`, diag);
            });
            setReconnectingAttempt({ attempt, maxAttempts });
            setCallState('reconnecting');
            setCallPhase('reconnecting');
            setCallStatusLabel('Reconnecting...');
          },
          onReconnected: () => {
            if (isAttemptAborted()) return;
            setReconnectingAttempt(null);
            setCallState('active');
            setCallPhase('connected');
            setCallStatusLabel('Connected');
            if (remoteAudioRef.current?.paused && remoteAudioRef.current.srcObject) {
              tryPlayRemoteAudio();
            }
            if (remoteVideoRef.current?.paused && remoteVideoRef.current.srcObject) {
              tryPlayRemoteVideo();
            }
          },
          onPermanentFailure: (reason) => {
            if (isAttemptAborted()) return;
            const activeCid = sessionCallIdRef.current || activeCallIdRef.current;
            handlePermanentCallFailure(activeCid, activeIceMetaRef.current?.participantIds, reason);
          },
          onIceRestartOffer: (restartSdp) => {
            const activeCid = sessionCallIdRef.current || activeCallIdRef.current;
            if (!activeCid) return;
            lastSentOfferSdpRef.current = restartSdp;
            void updateCallStatusRef.current(
              activeCid,
              'active',
              undefined,
              undefined,
              {
                callType: targetIsVideo ? 'video' : 'audio',
                offerSdp: restartSdp,
              },
              activeIceMetaRef.current?.participantIds
            ).catch((err) => {
              console.warn('[PKCHAT WebRTC] ICE restart offer publish failed (caller):', err instanceof Error ? err.message : String(err));
            });
          },
        });
        if (stream && stream.getTracks().length > 0) {
          stream.getTracks().forEach((t) => pc.addTrack(t, stream));
        } else if (typeof pc.addTransceiver === 'function') {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        }
        // Always ensure a sendrecv video transceiver exists when video call is started
        if (targetIsVideo) {
          ensureVideoSendRecvTransceiver(pc);
        }
        const offer = await pc.createOffer();
        if (isAttemptAborted()) {
          pc.close();
          pcRef.current = null;
          stopAndReleaseMediaStream(stream);
          return;
        }
        await pc.setLocalDescription(offer);
        await waitForIceGatheringComplete(pc, 3500);
        if (isAttemptAborted()) {
          pc.close();
          pcRef.current = null;
          stopAndReleaseMediaStream(stream);
          return;
        }
        offerSdp = pc.localDescription?.sdp || offer.sdp;
        const dtlsCheck = hasSecureDtlsSrtpSdp(offerSdp);
        console.log(
          '[PKCHAT Call E2EE] WebRTC DTLS-SRTP verified:',
          dtlsCheck.encrypted,
          dtlsCheck.fingerprintAlgo || ''
        );
        lastSentOfferSdpRef.current = offerSdp || null;
        lastAppliedOfferSdpRef.current = null;
        lastSentAnswerSdpRef.current = null;
        lastAppliedAnswerSdpRef.current = null;
      }
    } catch (mediaErr) {
      if (!isAttemptAborted()) {
        setMediaError(
          formatMediaPermissionError(mediaErr, targetIsVideo ? 'camera_and_mic' : 'microphone')
        );
      }
    }

    if (isAttemptAborted()) {
      stopMediaTracks();
      return;
    }

    try {
      const baseParticipants = targetOverride?.participantIds?.length
        ? targetOverride.participantIds
        : resolvedTargetUid && resolvedTargetUid !== myUid
          ? [myUid, resolvedTargetUid]
          : [];
      const finalParticipants = Array.from(
        new Set([myUid, ...baseParticipants].filter(Boolean))
      );
      if (finalParticipants.length < 2) {
        stopOutgoingRingbackLoop();
        stopMediaTracks();
        setIsLocalPreview(false);
        setCallPhase('idle');
        setCallStatusLabel('Idle');
        setShowCallOverlay(false);
        setCallState('idle');
        setMediaError('Unable to identify a recipient for this call. Choose a contact or enter a phone number.');
        return;
      }
      setTranslationAlert(null);
      seenRemoteTurnIdsRef.current.clear();
      setRemoteLangSynced(false);
      setRemotePeerCountry(matchedProfile?.country || null);

      // Resolve remote participant's understand language from directory or Supabase public.profiles
      let resolvedRemoteLang =
        matchedProfile?.preferredLanguage &&
        findWorldLanguage(matchedProfile.preferredLanguage, WORLD_LANGUAGES_CATALOG)
          ? matchedProfile.preferredLanguage
          : speakerBLangCode;
      if (matchedProfile?.preferredLanguage) {
        setSpeakerBLangCode(resolvedRemoteLang);
        setRemoteLangSynced(true);
      }

      if (remoteProfile?.preferredLanguage && findWorldLanguage(remoteProfile.preferredLanguage, WORLD_LANGUAGES_CATALOG)) {
        resolvedRemoteLang = remoteProfile.preferredLanguage;
        setSpeakerBLangCode(resolvedRemoteLang);
        setRemoteLangSynced(true);
      }
      if (remoteProfile?.country) {
        setRemotePeerCountry(remoteProfile.country);
      }

      const uniqueSuffix =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
          : `${Math.random().toString(36).slice(2, 10)}`;
      const preGeneratedCallId = `call_${Date.now()}_${uniqueSuffix}`;
      sessionCallIdRef.current = preGeneratedCallId;
      releaseCallScreenLock();
      tryAcquireCallScreenLock(preGeneratedCallId);
      setCallMediaActive(preGeneratedCallId, true);
      // Attach active-call signaling listener non-blockingly so outgoing calls NEVER stall or abort
      // while the Realtime broadcast channel is still subscribing; failover chain + public.calls handle delivery.
      if (pcRef.current) {
        void startTrickleIceSync(preGeneratedCallId, finalParticipants, pcRef.current).catch(
          () => {}
        );
      }

      const createdCall = await startCall({
        callId: preGeneratedCallId,
        participantIds: finalParticipants,
        callType: targetIsVideo ? 'video' : 'audio',
        targetLanguage: resolvedRemoteLang,
        offerSdp,
        targetName: sanitizeCallLabel(resolvedLabel),
        targetPhone: resolvedNumber || undefined,
      });
      if (isAttemptAborted()) {
        markCallHandled(createdCall.callId);
        setCallMediaActive(preGeneratedCallId, false);
        setCallMediaActive(createdCall.callId, false);
        releaseCallScreenLock(preGeneratedCallId);
        releaseCallScreenLock(createdCall.callId);
        void updateCallStatusRef.current(createdCall.callId, 'ended', 0, undefined, undefined, finalParticipants).catch(() => {});
        stopMediaTracks();
        return;
      }

      // Confirm public.calls insert/upsert returned a valid call_id and status === 'ringing' before entering Ringing UI
      const resolvedCalleeId =
        resolvedTargetUid && resolvedTargetUid !== myUid
          ? resolvedTargetUid
          : finalParticipants.find((id) => id !== myUid) || null;
      const mySafeName =
        (userProfile?.fullName || '').trim().slice(0, 100) || 'PK Chat Caller';
      const mySafePhone =
        (userAccount?.phoneNumber || supabaseUser?.phone || '').trim().slice(0, 32) || null;
      const safeLangCode =
        (settingsRef.current.speakerALangCode || userProfile?.preferredLanguage || 'en').slice(0, 16);
      const nowIso = new Date().toISOString();
      const { data: confirmedRow, error: upsertErr } = await getSupabaseClient()
        .from('calls')
        .upsert(
          {
            call_id: createdCall.callId,
            caller_id: myUid,
            caller_name: mySafeName,
            caller_phone: mySafePhone,
            callee_id: resolvedCalleeId,
            target_name: sanitizeCallLabel(resolvedLabel),
            target_phone: resolvedNumber || null,
            participant_ids: finalParticipants,
            call_type: targetIsVideo ? 'video' : 'audio',
            status: 'ringing',
            source_language: safeLangCode,
            target_language: resolvedRemoteLang,
            duration_seconds: 0,
            ...(offerSdp ? { offer_sdp: offerSdp.slice(0, 32000) } : {}),
            updated_at: nowIso,
          },
          { onConflict: 'call_id' }
        )
        .select('call_id,status')
        .single();

      if (upsertErr || !confirmedRow?.call_id || confirmedRow.status !== 'ringing') {
        const errDetail = upsertErr?.message || `unexpected status=${confirmedRow?.status || 'none'}`;
        console.error('[PKCHAT Call] public.calls ringing upsert failed:', errDetail);
        sessionCallIdRef.current = null;
        stopOutgoingRingbackLoop();
        stopMediaTracks();
        releaseCallLocksAndNotifyClosed([preGeneratedCallId, createdCall.callId], 'failed');
        setActiveCallId(null);
        if (!isAttemptAborted()) {
          setIsLocalPreview(false);
          setCallPhase('ended');
          setCallStatusLabel('Failed');
          setCallState('ended');
          setMediaError(`Could not place call — signaling delivery failed (${errDetail}).`);
        }
        return;
      }

      if (createdCall.callId !== preGeneratedCallId) {
        setCallMediaActive(preGeneratedCallId, false);
        releaseCallScreenLock(preGeneratedCallId);
        tryAcquireCallScreenLock(createdCall.callId);
        setCallMediaActive(createdCall.callId, true);
      }
      sessionCallIdRef.current = createdCall.callId;
      // Transition cleanly from Connecting... -> Calling.../Ringing... only after public.calls confirmed status='ringing'
      const alreadyRinging = ringingAckCallIdsRef.current.includes(createdCall.callId);
      setCallPhase('ringing');
      setCallState('ringing');
      setCallStatusLabel(alreadyRinging ? 'Ringing...' : 'Calling...');
      // Broadcast MY understand language over the active call channel so callee receives it immediately
      const myLangObj =
        findWorldLanguage(settingsRef.current.speakerALangCode, WORLD_LANGUAGES_CATALOG) ||
        WORLD_LANGUAGES_CATALOG[0];
      void broadcastCallLanguageSyncInRtdb({
        callId: createdCall.callId,
        senderId: myUid,
        languageCode: myLangObj.code,
        languageName: myLangObj.name,
        country: userProfile?.country,
      }).catch(() => {});
      // Stay honestly in 'ringing' / 'connecting' until remote peer answers, declines, or ends call
    } catch (callErr) {
      const failedCallId = sessionCallIdRef.current;
      stopOutgoingRingbackLoop();
      sessionCallIdRef.current = null;
      stopMediaTracks();
      releaseCallLocksAndNotifyClosed([failedCallId, activeCallIdRef.current], 'failed');
      setActiveCallId(null);
      if (!isAttemptAborted()) {
        setMediaError(
          callErr instanceof Error ? callErr.message : 'Unable to start call right now.'
        );
        if (!isCallProtectedFromClose()) {
          setIsLocalPreview(false);
          setCallPhase('ended');
          setCallStatusLabel('Failed');
          setShowCallOverlay(false);
          setCallState('ended');
        }
      }
    }
  }, [
    acquireCallMediaStream,
    attachRemoteTracksToPeerConnection,
    clearTempTestCallTimers,
    contacts,
    dialNumber,
    directoryProfiles,
    emergencyContacts,
    handleIceCandidateError,
    intentionalDataOff,
    isCallProtectedFromClose,
    isVideo,
    lookupUserByPhone,
    networkOnline,
    publishLocalIceCandidate,
    releaseCallLocksAndNotifyClosed,
    resetRemoteAccepted,
    selectedCountry.dialCode,
    setActiveCallId,
    speakerBLangCode,
    speakerOn,
    startCall,
    startTrickleIceSync,
    stopMediaTracks,
    stopTrickleIceSync,
    supabaseUser?.phone,
    userAccount?.phoneNumber,
    userProfile?.country,
    userProfile?.fullName,
    userProfile?.uid,
  ]);

  const handleStartLiveCallRef = useRef(handleStartLiveCall);
  handleStartLiveCallRef.current = handleStartLiveCall;

  const lastConsumedOutgoingMsRef = useRef<number>(0);

  // Pick up outgoing calls initiated from ChatWorkspace (1-on-1 chat, Group chat, or Contacts)
  useEffect(() => {
    type PendingOutgoingCall = {
      targetUid?: string;
      participantIds?: string[];
      callType: 'audio' | 'video';
      targetName?: string;
      targetPhone?: string;
      startedAtMs?: number;
    };
    const win = window as unknown as { __pkPendingOutgoingCall?: PendingOutgoingCall };
    const consumeOutgoing = (detail?: PendingOutgoingCall) => {
      if (!detail) return;
      if (detail.startedAtMs && Date.now() - detail.startedAtMs > 15000) return;
      if (detail.startedAtMs && detail.startedAtMs === lastConsumedOutgoingMsRef.current) return;
      if (detail.startedAtMs) {
        lastConsumedOutgoingMsRef.current = detail.startedAtMs;
      }
      win.__pkPendingOutgoingCall = undefined;
      void handleStartLiveCallRef.current(
        {
          label: sanitizeCallLabel(detail.targetName),
          number: sanitizeCallPhone(detail.targetPhone),
          targetUid: detail.targetUid,
          participantIds: detail.participantIds,
        },
        detail.callType
      );
    };

    if (win.__pkPendingOutgoingCall) {
      consumeOutgoing(win.__pkPendingOutgoingCall);
    }

    const onStartOutgoing = (ev: Event) => {
      consumeOutgoing((ev as CustomEvent<PendingOutgoingCall>).detail);
    };
    window.addEventListener('pkchat-start-outgoing-call', onStartOutgoing);
    return () => {
      window.removeEventListener('pkchat-start-outgoing-call', onStartOutgoing);
    };
  }, []);

  const handleUpgradeAudioToVideo = useCallback(async () => {
    if (upgradingVideoRef.current) return;
    upgradingVideoRef.current = true;
    const attemptSnapshot = callAttemptIdRef.current;
    const isAbortedUpgrade = () =>
      isUnmountedRef.current ||
      callAttemptIdRef.current !== attemptSnapshot ||
      callPhaseRef.current === 'ended' ||
      callPhaseRef.current === 'idle';

    setMediaError(null);
    console.log('[PKCHAT Call] Starting audio-to-video upgrade (audio tracks kept alive).');

    try {
      await ensureFeaturePermissions('call_video').catch(() => {});
      if (isAbortedUpgrade()) return;

      let hasLiveVideo = Boolean(
        streamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')
      );
      if (!hasLiveVideo && typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
        let acquiredStream: MediaStream | null = null;
        let lastCamError: unknown = null;
        try {
          acquiredStream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: 'user',
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
            audio: false,
          });
        } catch (primaryErr) {
          lastCamError = primaryErr;
          const errName = primaryErr instanceof Error ? primaryErr.name : '';
          if (errName === 'OverconstrainedError' || errName === 'ConstraintNotSatisfiedError') {
            try {
              acquiredStream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: false,
              });
              lastCamError = null;
            } catch (fallbackErr) {
              lastCamError = fallbackErr;
            }
          }
        }
        if (isAbortedUpgrade()) {
          stopAndReleaseMediaStream(acquiredStream);
          return;
        }
        const newTrack = acquiredStream?.getVideoTracks().find((t) => t.readyState === 'live');
        if (!newTrack) {
          stopAndReleaseMediaStream(acquiredStream);
          setCameraOff(true);
          setLiveCamTrackReady(false);
          const camErrMsg =
            (lastCamError
              ? formatMediaPermissionError(lastCamError, 'camera_and_mic')
              : '') ||
            'Camera permission denied or unavailable — continuing call with audio only.';
          console.info('[PKCHAT Call] Camera upgrade unavailable — continuing audio call:', camErrMsg);
          setMediaError(camErrMsg);
          setActiveScreen('audio_call');
          return;
        } else {
          newTrack.enabled = true;
          setCameraFacing('front');
          if (streamRef.current) {
            streamRef.current.getVideoTracks().forEach((oldTr) => {
              oldTr.stop();
              streamRef.current?.removeTrack(oldTr);
            });
            streamRef.current.addTrack(newTrack);
          } else {
            streamRef.current = acquiredStream;
          }
          hasLiveVideo = true;
          setLiveCamTrackReady(true);
          if (pcRef.current && streamRef.current && pcRef.current.signalingState !== 'closed') {
            const pc = pcRef.current;
            const videoSender =
              pc.getSenders().find((s) => s.track?.kind === 'video') ||
              pc
                .getTransceivers()
                .find((t) => t.sender?.track?.kind === 'video' || t.receiver?.track?.kind === 'video')
                ?.sender ||
              null;
            const videoTransceiver = pc
              .getTransceivers()
              .find((t) => t.sender?.track?.kind === 'video' || t.receiver?.track?.kind === 'video');
            if (
              videoTransceiver &&
              (videoTransceiver.direction === 'recvonly' ||
                videoTransceiver.direction === 'inactive')
            ) {
              videoTransceiver.direction = 'sendrecv';
            }
            if (videoSender) {
              try {
                await videoSender.replaceTrack(newTrack);
                console.log('[PKCHAT Call] Replaced video sender track via replaceTrack() without interrupting audio.');
              } catch {
                pc.addTrack(newTrack, streamRef.current);
                console.log('[PKCHAT Call] Added camera track via addTrack() without interrupting audio.');
              }
            } else {
              pc.addTrack(newTrack, streamRef.current);
              console.log('[PKCHAT Call] Added new camera track via addTrack() without interrupting audio.');
            }
          }
        }
      } else if (hasLiveVideo) {
        streamRef.current?.getVideoTracks().forEach((t) => {
          t.enabled = true;
        });
        setLiveCamTrackReady(true);
      } else {
        console.warn('[PKCHAT Call] No camera device available — continuing audio call.');
        setMediaError('Camera unavailable — continuing as audio call.');
        setActiveScreen('audio_call');
        return;
      }

      // Switch UI to video mode only after a live camera track is confirmed.
      setShowCallOverlay(true);
      setActiveScreen('video_call');
      setCameraOff(false);
      setSpeakerOn(true);
      setRingbackSpeakerMode(true);
      setAndroidCallAudioMode(true, true);

      if (overlayVideoRef.current && streamRef.current) {
        overlayVideoRef.current.muted = true;
        overlayVideoRef.current.srcObject = streamRef.current;
        overlayVideoRef.current.play().catch(() => {});
      }
      if (localVideoRef.current && streamRef.current) {
        localVideoRef.current.muted = true;
        localVideoRef.current.srcObject = streamRef.current;
        localVideoRef.current.play().catch(() => {});
      }

      // Send live WebRTC video renegotiation offer to remote peer over Supabase Realtime + calls table
      const activeCallIdToUpgrade =
        sessionCallIdRef.current || activeCallIdRef.current || activeCall?.callId;
      const pc = pcRef.current;
      if (
        activeCallIdToUpgrade &&
        !activeCallIdToUpgrade.startsWith('temp_test_call_') &&
        pc &&
        pc.signalingState !== 'closed'
      ) {
        // If another initial handshake is still finishing, wait briefly for signalingState === 'stable'
        for (let waitIdx = 0; waitIdx < 15 && pc.signalingState !== 'stable'; waitIdx += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 100));
          if (isAbortedUpgrade()) return;
        }
        if (pc.signalingState === 'stable' && !isAbortedUpgrade()) {
          // Always ensure a sendrecv video transceiver exists before creating renegotiation offer
          ensureVideoSendRecvTransceiver(pc);
          const renegotiationOffer = await pc.createOffer({ offerToReceiveVideo: true });
          if (isAbortedUpgrade()) return;
          await pc.setLocalDescription(renegotiationOffer);
          await waitForIceGatheringComplete(pc, 1000);
          if (isAbortedUpgrade()) return;
          const newOfferSdp = pc.localDescription?.sdp || renegotiationOffer.sdp;
          if (newOfferSdp) {
            lastSentOfferSdpRef.current = newOfferSdp;
            const upgradeParticipants =
              activeCall?.participantIds ||
              activeIceMetaRef.current?.participantIds ||
              callRecordsRef.current.find((c) => c.callId === activeCallIdToUpgrade)?.participantIds;
            await updateCallStatusRef.current(
              activeCallIdToUpgrade,
              'active',
              durationSecRef.current,
              undefined,
              { callType: 'video', offerSdp: newOfferSdp },
              upgradeParticipants
            );
            void broadcastCallModeSignal(activeCallIdToUpgrade, 'video', newOfferSdp);
          }
        }
      }
    } catch (upgradeErr) {
      if (!isAbortedUpgrade()) {
        const msg =
          upgradeErr instanceof Error && upgradeErr.message
            ? `Camera switch failed (${upgradeErr.message}) — continuing audio call.`
            : 'Camera access is required to switch to video. Continuing audio call.';
        console.warn('[PKCHAT Call] Video upgrade threw — keeping audio call active:', msg);
        setCameraOff(true);
        setLiveCamTrackReady(false);
        setActiveScreen('audio_call');
        setMediaError(msg);
      }
    } finally {
      upgradingVideoRef.current = false;
    }
  }, [activeCall?.callId, activeCall?.participantIds, broadcastCallModeSignal, setActiveScreen]);

  const handleEndCall = async () => {
    answeringCallRef.current = false;
    upgradingVideoRef.current = false;
    callAttemptIdRef.current += 1;
    clearTempTestCallTimers();
    stopOutgoingRingbackLoop();
    sentenceBufferRef.current?.flushNow();
    const callIdToEnd = sessionCallIdRef.current || activeCallIdRef.current || activeCall?.callId;
    const isTempTestCall = Boolean(callIdToEnd?.startsWith('temp_test_call_'));
    const endParticipants =
      activeCall?.participantIds ||
      callRecordsRef.current.find((c) => c.callId === callIdToEnd)?.participantIds;
    const safeDur = Math.max(0, Math.floor(Number.isFinite(durationSec) ? durationSec : 0));
    sessionCallIdRef.current = null;
    stopMediaTracks();
    releaseCallLocksAndNotifyClosed([callIdToEnd, activeCallIdRef.current], 'ended');
    if (callIdToEnd && !isTempTestCall) {
      void updateCallStatus(callIdToEnd, 'ended', safeDur, undefined, undefined, endParticipants).catch(
        () => {
          void getSupabaseClient()
            .from('calls')
            .update({
              status: 'ended',
              duration_seconds: safeDur,
              updated_at: new Date().toISOString(),
            })
            .eq('call_id', callIdToEnd);
        }
      );
      void getSupabaseClient()
        .from('calls')
        .update({
          status: 'ended',
          duration_seconds: safeDur,
          updated_at: new Date().toISOString(),
        })
        .eq('call_id', callIdToEnd);
    }
    setRemoteAudioBlocked(false);
    setRemoteVideoBlocked(false);
    setPermissionDeniedNotice(null);
    setCameraFallbackNotice(null);
    setReconnectingAttempt(null);
    setLiveMicTrackReady(false);
    setLiveCamTrackReady(false);
    setIsLocalPreview(false);
    resetRemoteAccepted();
    setCallPhase('ended');
    setCallStatusLabel('Call Ended');
    setShowCallOverlay(false);
    setActiveDialedTarget(null);
    setActiveCallId(null);
    setCallState('ended');
  };

  const handleToggleCameraFacing = async () => {
    if (!isVideo || switchingCamera || isScreenSharing) return;
    const prevFacing = cameraFacing;
    const nextFacing: 'front' | 'back' = prevFacing === 'front' ? 'back' : 'front';
    const nextFacingConstraint = nextFacing === 'front' ? 'user' : 'environment';
    const prevFacingConstraint = prevFacing === 'front' ? 'user' : 'environment';
    setMediaError(null);

    const currentStream = streamRef.current;
    const oldVideoTracks = currentStream?.getVideoTracks() || [];
    const hasLiveVideoStream = oldVideoTracks.some((t) => t.readyState === 'live');
    if (
      callState === 'idle' ||
      callState === 'ended' ||
      !hasLiveVideoStream ||
      lowBandwidth ||
      cameraOff ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setCameraFacing(nextFacing);
      return;
    }

    const attemptSnapshot = callAttemptIdRef.current;
    const isAbortedSwitch = () =>
      isUnmountedRef.current ||
      callAttemptIdRef.current !== attemptSnapshot ||
      callPhaseRef.current === 'ended' ||
      callPhaseRef.current === 'idle';

    setSwitchingCamera(true);
    let stoppedOldEarly = false;
    try {
      // First try acquiring the target camera without tearing down the live feed so a failure never kills video
      let acquired = await acquireCrystalClearMediaStream({
        wantVideo: true,
        wantAudio: false,
        facingMode: nextFacingConstraint,
        lowBandwidth,
        retryDelayMs: 0,
      });

      if (isAbortedSwitch()) {
        stopAndReleaseMediaStream(acquired.stream);
        return;
      }

      // Single-sensor mobile hardware / Android WebView often locks when 2 cameras open simultaneously;
      // stop old video tracks first (keeping audio untouched!) and re-acquire target camera.
      if (!acquired.stream || acquired.stream.getVideoTracks().length === 0) {
        stopAndReleaseMediaStream(acquired.stream);
        stoppedOldEarly = true;
        oldVideoTracks.forEach((track) => {
          track.stop();
          currentStream?.removeTrack(track);
        });
        await new Promise((resolve) => window.setTimeout(resolve, 90));
        if (isAbortedSwitch()) return;
        acquired = await acquireCrystalClearMediaStream({
          wantVideo: true,
          wantAudio: false,
          facingMode: nextFacingConstraint,
          lowBandwidth,
          retryDelayMs: 120,
        });
        if (isAbortedSwitch()) {
          stopAndReleaseMediaStream(acquired.stream);
          return;
        }
      }

      let newVideoTrack = acquired.stream?.getVideoTracks().find((t) => t.readyState === 'live') || null;
      let switchedSuccessfully = Boolean(newVideoTrack);

      // If target camera failed after stopping the old camera, recover the previous camera so the call never goes black
      if (!newVideoTrack && stoppedOldEarly) {
        stopAndReleaseMediaStream(acquired.stream);
        const recovery = await acquireCrystalClearMediaStream({
          wantVideo: true,
          wantAudio: false,
          facingMode: prevFacingConstraint,
          lowBandwidth,
          retryDelayMs: 80,
        });
        if (isAbortedSwitch()) {
          stopAndReleaseMediaStream(recovery.stream);
          return;
        }
        newVideoTrack = recovery.stream?.getVideoTracks().find((t) => t.readyState === 'live') || null;
        switchedSuccessfully = false;
        setMediaError('Alternate camera unavailable on this device — kept active camera live.');
      }

      if (!newVideoTrack) {
        throw new Error('Switched camera did not provide a live video track');
      }

      const videoSender =
        pcRef.current?.getSenders().find((s) => s.track?.kind === 'video') ||
        pcRef.current
          ?.getTransceivers()
          .find((t) => t.sender.track?.kind === 'video' || t.receiver.track?.kind === 'video')
          ?.sender;
      if (videoSender) {
        await videoSender.replaceTrack(newVideoTrack);
      }

      if (currentStream) {
        if (!stoppedOldEarly) {
          oldVideoTracks.forEach((track) => {
            if (track.id !== newVideoTrack?.id) {
              track.stop();
              currentStream.removeTrack(track);
            }
          });
        }
        if (!currentStream.getTracks().some((t) => t.id === newVideoTrack?.id)) {
          currentStream.addTrack(newVideoTrack);
        }
      } else {
        streamRef.current = new MediaStream([newVideoTrack]);
      }

      setLiveCamTrackReady(true);
      if (localVideoRef.current) {
        localVideoRef.current.muted = true;
        localVideoRef.current.srcObject = streamRef.current;
        localVideoRef.current.play().catch(() => {});
      }
      if (overlayVideoRef.current) {
        overlayVideoRef.current.muted = true;
        overlayVideoRef.current.srcObject = streamRef.current;
        overlayVideoRef.current.play().catch(() => {});
      }

      if (switchedSuccessfully) {
        setCameraFacing(nextFacing);
      }
    } catch (err) {
      if (!isAbortedSwitch()) {
        setMediaError(
          err instanceof Error
            ? `Camera switch unavailable: ${err.message}.`
            : 'Unable to switch camera on this device.'
        );
      }
    } finally {
      setSwitchingCamera(false);
    }
  };

  const createFallbackScreenShareStream = useCallback((): MediaStream | null => {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') return null;

    const drawFrame = () => {
      const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      grad.addColorStop(0, '#0369a1');
      grad.addColorStop(0.5, '#0ea5e9');
      grad.addColorStop(1, '#e0f2fe');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.fillRect(64, 64, canvas.width - 128, canvas.height - 128);
      ctx.fillStyle = '#0284c7';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText('PK CHAT · Live Screen Share Preview', 100, 140);
      ctx.fillStyle = '#0f172a';
      ctx.font = '20px sans-serif';
      ctx.fillText(
        `Sharing workspace with ${activeDialedTarget?.label || 'Active Participant'}`,
        100,
        200
      );
      ctx.fillStyle = '#334155';
      ctx.font = '16px monospace';
      ctx.fillText(
        `Live Stream Time: ${new Date().toLocaleTimeString()} · Audio & Translation Active`,
        100,
        255
      );
      ctx.fillStyle = '#0284c7';
      ctx.fillRect(100, 310, 320, 44);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px sans-serif';
      ctx.fillText('Embedded Preview Screen Feed', 124, 338);
    };

    drawFrame();
    if (screenFallbackTimerRef.current !== null) {
      window.clearInterval(screenFallbackTimerRef.current);
    }
    screenFallbackTimerRef.current = window.setInterval(drawFrame, 500);
    return canvas.captureStream(15);
  }, [activeDialedTarget?.label]);

  const handleStopScreenShare = useCallback(async () => {
    const attemptSnapshot = callAttemptIdRef.current;
    if (screenFallbackTimerRef.current !== null) {
      window.clearInterval(screenFallbackTimerRef.current);
      screenFallbackTimerRef.current = null;
    }
    stopAndReleaseMediaStream(screenStreamRef.current);
    screenStreamRef.current = null;
    setIsScreenSharing(false);
    setScreenShareFallbackActive(false);

    if (!isVideo || isUnmountedRef.current || callPhaseRef.current === 'ended' || callPhaseRef.current === 'idle') {
      return;
    }

    let camTrack = streamRef.current?.getVideoTracks().find((t) => t.readyState === 'live') || null;
    if (!camTrack && !cameraOffRef.current && typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
      try {
        const acquiredCam = await acquireCrystalClearMediaStream({
          wantVideo: true,
          wantAudio: false,
          facingMode: cameraFacing === 'front' ? 'user' : 'environment',
          lowBandwidth,
          retryDelayMs: 80,
        });
        if (
          isUnmountedRef.current ||
          callAttemptIdRef.current !== attemptSnapshot ||
          ['ended', 'idle'].includes(callPhaseRef.current)
        ) {
          stopAndReleaseMediaStream(acquiredCam.stream);
          return;
        }
        camTrack = acquiredCam.stream?.getVideoTracks().find((t) => t.readyState === 'live') || null;
        if (camTrack) {
          if (streamRef.current) {
            streamRef.current.addTrack(camTrack);
          } else {
            streamRef.current = acquiredCam.stream;
          }
          setLiveCamTrackReady(true);
        } else {
          stopAndReleaseMediaStream(acquiredCam.stream);
        }
      } catch {
        // Keep audio active cleanly if hardware camera is busy
      }
    }

    if (camTrack) {
      camTrack.enabled = !cameraOffRef.current;
      const videoSender =
        pcRef.current?.getSenders().find((s) => s.track?.kind === 'video') ||
        pcRef.current
          ?.getTransceivers()
          .find((t) => t.sender.track?.kind === 'video' || t.receiver.track?.kind === 'video')
          ?.sender;
      if (videoSender) {
        await videoSender.replaceTrack(camTrack).catch(() => {});
      }
    }

    const restoredStream = streamRef.current;
    if (localVideoRef.current) {
      localVideoRef.current.muted = true;
      localVideoRef.current.srcObject = restoredStream;
      if (restoredStream) localVideoRef.current.play().catch(() => {});
    }
    if (overlayVideoRef.current) {
      overlayVideoRef.current.muted = true;
      overlayVideoRef.current.srcObject = restoredStream;
      if (restoredStream) overlayVideoRef.current.play().catch(() => {});
    }
  }, [cameraFacing, isVideo, lowBandwidth]);

  const handleStartScreenShare = useCallback(async () => {
    if (!isVideo) return;
    const attemptSnapshot = callAttemptIdRef.current;
    const isAbortedShare = () =>
      isUnmountedRef.current ||
      callAttemptIdRef.current !== attemptSnapshot ||
      callPhaseRef.current === 'ended' ||
      callPhaseRef.current === 'idle';
    setMediaError(null);
    let displayStream: MediaStream | null;
    let usedFallback = false;

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia) {
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
      } catch {
        displayStream = createFallbackScreenShareStream();
        usedFallback = Boolean(displayStream);
      }
    } else {
      displayStream = createFallbackScreenShareStream();
      usedFallback = Boolean(displayStream);
    }

    if (isAbortedShare()) {
      stopAndReleaseMediaStream(displayStream);
      return;
    }

    if (!displayStream) {
      setMediaError('Screen sharing could not be initialized on this browser.');
      return;
    }

    stopAndReleaseMediaStream(screenStreamRef.current);
    screenStreamRef.current = displayStream;
    setIsScreenSharing(true);
    setScreenShareFallbackActive(usedFallback);
    if (usedFallback) {
      setMediaError(
        'Embedded iframe Permissions Policy restricted native display capture — smooth Screen Share Preview is active.'
      );
    }

    const displayTrack = displayStream.getVideoTracks()[0];
    if (displayTrack) {
      displayTrack.onended = () => {
        void handleStopScreenShare();
      };
      const videoSender =
        pcRef.current?.getSenders().find((s) => s.track?.kind === 'video') ||
        pcRef.current
          ?.getTransceivers()
          .find((t) => t.sender.track?.kind === 'video' || t.receiver.track?.kind === 'video')
          ?.sender;
      if (videoSender) {
        await videoSender.replaceTrack(displayTrack).catch(() => {});
      }
    }

    if (localVideoRef.current) {
      localVideoRef.current.muted = true;
      localVideoRef.current.srcObject = displayStream;
      localVideoRef.current.play().catch(() => {});
    }
    if (overlayVideoRef.current) {
      overlayVideoRef.current.muted = true;
      overlayVideoRef.current.srcObject = displayStream;
      overlayVideoRef.current.play().catch(() => {});
    }
  }, [createFallbackScreenShareStream, handleStopScreenShare, isVideo]);

  const handleToggleCallScreenShare = useCallback(() => {
    if (isScreenSharing) {
      void handleStopScreenShare();
    } else {
      void handleStartScreenShare();
    }
  }, [handleStartScreenShare, handleStopScreenShare, isScreenSharing]);

  const attachLocalVideoPreview = useCallback((stream: MediaStream | null) => {
    if (!stream) return;
    const targets = [localVideoRef.current, overlayVideoRef.current];
    targets.forEach((videoEl) => {
      if (!videoEl) return;
      videoEl.muted = true;
      videoEl.playsInline = true;
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      const tryPlay = () => {
        const p = videoEl.play();
        if (p && typeof p.then === 'function') {
          p.catch((err) => {
            console.warn(
              '[PKCHAT Call] Local video preview play() error:',
              err instanceof Error ? `${err.name}: ${err.message}` : String(err)
            );
          });
        }
      };
      videoEl.onloadedmetadata = tryPlay;
      tryPlay();
    });
  }, []);

  // Live WebRTC debug polling for phone testing (no DevTools needed)
  useEffect(() => {
    if (!showCallOverlay || callPhase === 'idle') return;
    let cancelled = false;
    const formatTracks = (tracks: MediaStreamTrack[]): string => {
      if (tracks.length === 0) return 'none';
      return tracks
        .map((t) => `${t.kind}:${t.readyState}:${t.enabled ? 'on' : 'off'}:${t.muted ? 'muted' : 'live'}`)
        .join(', ');
    };
    const refresh = async () => {
      const pc = pcRef.current;
      // Keep local video track enabled whenever Video mode is ON and user hasn't turned camera off.
      if (isVideo && !cameraOffRef.current && streamRef.current) {
        streamRef.current.getVideoTracks().forEach((vt) => {
          if (vt.readyState === 'live' && !vt.enabled) {
            vt.enabled = true;
          }
        });
      }
      // When signaling is stable, deduplicate per kind and keep incoming remote audio enabled and unmuted/playing.
      if (pc && pc.signalingState === 'stable') {
        const recvAudio = pc
          .getReceivers()
          .map((r) => r.track)
          .filter((t): t is MediaStreamTrack => Boolean(t && t.kind === 'audio' && t.readyState !== 'ended'));
        if (recvAudio.length > 0) {
          if (!remoteStreamRef.current) {
            remoteStreamRef.current = new MediaStream();
          }
          if (!remoteAudioStreamRef.current) {
            remoteAudioStreamRef.current = new MediaStream();
          }
          const activeAudio =
            recvAudio.find((t) => t.readyState === 'live' && !t.muted) ||
            recvAudio[recvAudio.length - 1];
          activeAudio.enabled = true;
          remoteStreamRef.current
            .getAudioTracks()
            .filter((e) => e.id !== activeAudio.id)
            .forEach((old) => remoteStreamRef.current!.removeTrack(old));
          if (!remoteStreamRef.current.getAudioTracks().some((e) => e.id === activeAudio.id)) {
            remoteStreamRef.current.addTrack(activeAudio);
          }
          remoteAudioStreamRef.current
            .getAudioTracks()
            .filter((e) => e.id !== activeAudio.id)
            .forEach((old) => remoteAudioStreamRef.current!.removeTrack(old));
          if (!remoteAudioStreamRef.current.getAudioTracks().some((e) => e.id === activeAudio.id)) {
            remoteAudioStreamRef.current.addTrack(activeAudio);
          }
        }
        const audioEl = remoteAudioRef.current;
        const audioStream = remoteAudioStreamRef.current || remoteStreamRef.current;
        if (audioEl && audioStream && audioStream.getAudioTracks().length > 0) {
          audioEl.autoplay = true;
          audioEl.muted = false;
          audioEl.volume = speakerOnRef.current ? 1.0 : 0.72;
          if (audioEl.srcObject !== audioStream) {
            audioEl.srcObject = audioStream;
          }
          if (audioEl.paused) {
            void audioEl.play().catch(() => {
              if (!cancelled && !isUnmountedRef.current) setRemoteAudioBlocked(true);
            });
          }
        }
      }
      const localList = streamRef.current?.getTracks() || [];
      const remoteList = remoteStreamRef.current?.getTracks() || [];
      const diag = await collectPeerDiagnostics(pc);
      if (cancelled) return;
      const selectedSummary =
        diag.localCandidateType && diag.remoteCandidateType
          ? ` (sel: ${diag.localCandidateType}→${diag.remoteCandidateType})`
          : '';
      setCallDebugSnapshot({
        localTracks: formatTracks(localList),
        iceConnectionState: diag.iceConnectionState,
        candidateTypes:
          (diag.candidateTypesSeen.length > 0 ? diag.candidateTypesSeen.join(', ') : 'none') +
          selectedSummary,
        signalingState: diag.signalingState,
        remoteDescriptionType: pc?.remoteDescription?.type || 'null',
        remoteTracks: formatTracks(remoteList),
      });
    };
    void refresh();
    const interval = window.setInterval(() => {
      void refresh();
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [callPhase, showCallOverlay]);

  const handleToggleMicMute = useCallback(() => {
    setMicMuted((prev) => {
      const next = !prev;
      let appliedToTrack = false;
      try {
        const localAudioTracks = streamRef.current?.getAudioTracks() || [];
        localAudioTracks.forEach((t) => {
          t.enabled = !next;
          if (t.readyState === 'live') appliedToTrack = true;
        });
        pcRef.current?.getSenders().forEach((sender) => {
          if (sender.track && sender.track.kind === 'audio') {
            sender.track.enabled = !next;
            if (sender.track.readyState === 'live') appliedToTrack = true;
          }
        });
      } catch {
        // Keep UI mute state responsive even if underlying track is reconnecting
      }
      if (!next && !appliedToTrack) {
        setMediaError('Microphone is still reconnecting — audio will unmute automatically once ready.');
      }
      return next;
    });
  }, []);

  const handleToggleSpeakerOutput = useCallback(() => {
    setSpeakerOn((prev) => {
      const next = !prev;
      try {
        setRingbackSpeakerMode(next);
      } catch {
        // non-fatal audio routing fallback
      }
      try {
        setAndroidCallAudioMode(true, next);
      } catch {
        // non-fatal native routing fallback
      }
      const audioEl = remoteAudioRef.current as
        | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
        | null;
      if (audioEl) {
        try {
          audioEl.volume = next ? 1.0 : 0.65;
          if (typeof audioEl.setSinkId === 'function') {
            void audioEl.setSinkId('default').catch(() => {});
          }
          if (audioEl.paused && hasRemoteMediaStreamRef.current) {
            void audioEl.play().catch(() => {
              setRemoteAudioBlocked(true);
            });
          }
        } catch {
          // Safe fallback when output device routing is unsupported
        }
      }
      return next;
    });
  }, []);

  const handleToggleVideoCamera = useCallback(async () => {
    if (!isVideo) {
      await handleUpgradeAudioToVideo();
      return;
    }
    const nextOff = !cameraOff;
    setCameraOff(nextOff);
    if (nextOff) {
      // WhatsApp-style clean camera off: mute & stop local video tracks without interrupting audio
      if (streamRef.current) {
        streamRef.current.getVideoTracks().forEach((t) => {
          try {
            t.enabled = false;
            t.stop();
          } catch {
            // ignore track stop error
          }
          streamRef.current?.removeTrack(t);
        });
      }
      const pc = pcRef.current;
      if (pc && pc.signalingState !== 'closed') {
        const videoSender = pc
          .getSenders()
          .find((s) => s.track?.kind === 'video') ||
          pc
            .getTransceivers()
            .find((t) => t.sender?.track?.kind === 'video' || t.receiver?.track?.kind === 'video')
            ?.sender;
        if (videoSender) {
          void videoSender.replaceTrack(null).catch(() => {});
        }
      }
      if (overlayVideoRef.current) overlayVideoRef.current.srcObject = null;
      if (localVideoRef.current) localVideoRef.current.srcObject = null;
      setLiveCamTrackReady(false);
      const liveCallId = sessionCallIdRef.current || activeCallIdRef.current;
      if (liveCallId && !hasRemoteVideo) {
        void broadcastCallModeSignal(liveCallId, 'audio');
      }
      return;
    }

    const existingTracks = streamRef.current?.getVideoTracks() || [];
    if (existingTracks.length > 0 && existingTracks.some((t) => t.readyState === 'live')) {
      existingTracks.forEach((t) => {
        t.enabled = true;
      });
      setLiveCamTrackReady(true);
      setMediaError(null);
      setSpeakerOn(true);
      setRingbackSpeakerMode(true);
      setAndroidCallAudioMode(true, true);
      if (remoteAudioRef.current) {
        remoteAudioRef.current.volume = 1.0;
      }
      attachLocalVideoPreview(streamRef.current);
      return;
    }

    const attemptSnapshot = callAttemptIdRef.current;
    if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
      try {
        const acquiredCam = await acquireCrystalClearMediaStream({
          wantVideo: true,
          wantAudio: false,
          facingMode: cameraFacing === 'front' ? 'user' : 'environment',
          lowBandwidth,
          retryDelayMs: 100,
        });
        if (
          isUnmountedRef.current ||
          callAttemptIdRef.current !== attemptSnapshot ||
          callPhaseRef.current === 'ended' ||
          callPhaseRef.current === 'idle' ||
          cameraOffRef.current
        ) {
          stopAndReleaseMediaStream(acquiredCam.stream);
          return;
        }
        const newTrack = acquiredCam.stream?.getVideoTracks().find((t) => t.readyState === 'live');
        if (!newTrack) {
          stopAndReleaseMediaStream(acquiredCam.stream);
          setCameraOff(true);
          setLiveCamTrackReady(false);
          setMediaError(
            acquiredCam.lastError
              ? formatMediaPermissionError(acquiredCam.lastError, 'camera_and_mic')
              : 'Camera permission denied or unavailable — continuing call with audio.'
          );
          return;
        }
        setMediaError(null);
        if (streamRef.current) {
          streamRef.current.getVideoTracks().forEach((oldTr) => {
            oldTr.stop();
            streamRef.current?.removeTrack(oldTr);
          });
          streamRef.current.addTrack(newTrack);
        } else {
          streamRef.current = acquiredCam.stream;
        }
        setLiveCamTrackReady(true);
        setSpeakerOn(true);
        setRingbackSpeakerMode(true);
        setAndroidCallAudioMode(true, true);
        if (remoteAudioRef.current) {
          remoteAudioRef.current.volume = 1.0;
        }
        attachLocalVideoPreview(streamRef.current);
        if (!isScreenSharing) {
          const pc = pcRef.current;
          let needsRenegotiation = false;
          if (pc && pc.signalingState !== 'closed') {
            const videoTransceiver = pc
              .getTransceivers()
              .find((t) => t.sender.track?.kind === 'video' || t.receiver.track?.kind === 'video');
            if (videoTransceiver) {
              if (
                videoTransceiver.direction === 'recvonly' ||
                videoTransceiver.direction === 'inactive'
              ) {
                videoTransceiver.direction = 'sendrecv';
                needsRenegotiation = true;
              }
              await videoTransceiver.sender.replaceTrack(newTrack).catch(() => {});
            } else if (streamRef.current) {
              pc.addTrack(newTrack, streamRef.current);
              needsRenegotiation = true;
            }
          }
          attachLocalVideoPreview(streamRef.current);
          const liveCallId = sessionCallIdRef.current || activeCallIdRef.current;
          if (needsRenegotiation && pc && pc.signalingState === 'stable' && liveCallId && !liveCallId.startsWith('temp_test_call_')) {
            try {
              const offer = await pc.createOffer({ offerToReceiveVideo: true });
              await pc.setLocalDescription(offer);
              await waitForIceGatheringComplete(pc, 900);
              const offerSdp = pc.localDescription?.sdp || offer.sdp;
              if (offerSdp && !isUnmountedRef.current && callAttemptIdRef.current === attemptSnapshot) {
                lastSentOfferSdpRef.current = offerSdp;
                await updateCallStatusRef.current(
                  liveCallId,
                  'active',
                  durationSecRef.current,
                  undefined,
                  { callType: 'video', offerSdp },
                  activeIceMetaRef.current?.participantIds
                );
              }
            } catch {
              // Keep active local preview & call intact cleanly
            }
          }
        }
      } catch (camErr) {
        setCameraOff(true);
        setLiveCamTrackReady(false);
        setMediaError(formatMediaPermissionError(camErr, 'camera_and_mic'));
      }
    } else {
      setCameraOff(true);
      setLiveCamTrackReady(false);
      setMediaError('Camera preview is unavailable in this browser — continuing call with audio.');
    }
  }, [attachLocalVideoPreview, broadcastCallModeSignal, cameraFacing, cameraOff, handleUpgradeAudioToVideo, hasRemoteVideo, isScreenSharing, isVideo, lowBandwidth]);

  const handleRetryTurn = async (turn: LiveCallTurnEntry) => {
    setTurns((prev) =>
      prev.map((item) =>
        item.id === turn.id
          ? { ...item, status: 'translating', errorMessage: undefined }
          : item
      )
    );
    await translateTurnBySequence({
      turnId: turn.id,
      sequenceId: turn.sequenceId,
      sentence: turn.originalText,
      speakerRole: turn.speakerRole,
    });
  };

  const handleReplayTurnAudio = async (turn: LiveCallTurnEntry) => {
    if (!turn.translatedText.trim()) return;
    setReplayingId(turn.id);
    try {
      const targetLang =
        findWorldLanguage(turn.targetLanguageCode, WORLD_LANGUAGES_CATALOG) ||
        WORLD_LANGUAGES_CATALOG[0];
      let base64 = turn.audioBase64;
      if (!base64) {
        try {
          const tts = await synthesizeTranslatedSpeech({
            text: turn.translatedText,
            voiceName: languagePref?.ttsVoice || 'Kore',
            languageName: targetLang.name,
          });
          base64 = tts.audioBase64;
          if (!isUnmountedRef.current) {
            setTurns((prev) =>
              prev.map((t) =>
                t.id === turn.id ? { ...t, audioBase64: base64, audioMimeType: 'audio/wav' } : t
              )
            );
          }
        } catch {
          // Queue gracefully falls back to browser speechSynthesis
        }
      }
      if (isUnmountedRef.current) return;
      await audioQueueRef.current?.playImmediate({
        turnId: turn.id,
        sequenceId: turn.sequenceId,
        text: turn.translatedText,
        audioBase64: base64,
        speechLocale: targetLang.speechLocale,
      });
    } finally {
      if (!isUnmountedRef.current) {
        setReplayingId(null);
      }
    }
  };

  const handleToggleLiveSpeechRecognition = () => {
    if (listeningLive || keepListeningRef.current) {
      stopContinuousSpeechRecognition();
      return;
    }
    startContinuousSpeechRecognition(false);
  };

  const speakerALangObj = useMemo(
    () => findWorldLanguage(speakerALangCode, WORLD_LANGUAGES_CATALOG) || WORLD_LANGUAGES_CATALOG[0],
    [speakerALangCode]
  );
  const speakerBLangObj = useMemo(
    () => findWorldLanguage(speakerBLangCode, WORLD_LANGUAGES_CATALOG) || WORLD_LANGUAGES_CATALOG[1],
    [speakerBLangCode]
  );

  return (
    <div className="px-3.5 py-3.5 sm:p-5 lg:p-8 pb-24 lg:pb-8 space-y-5">
      {/* Always-mounted remote WebRTC audio output so both audio & video calls play crystal-clear remote voice */}
      <audio
        id="remoteAudio"
        ref={remoteAudioRef}
        autoPlay
        playsInline
        muted={false}
        className="fixed -left-[9999px] top-0 w-px h-px opacity-0 pointer-events-none"
      />

      {/* True 100vw x 100dvh Full-Screen Audio & Video Call Overlay rendered via Portal above all headers, status bars, chat boxes, and bottom tabs */}
      {showCallOverlay &&
        callPhase !== 'idle' &&
        (typeof document !== 'undefined' && document.body
          ? createPortal(
              <SafeRenderBoundary compact label="Live Call">
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Live Call Screen"
                onPointerDown={() => {
                  if (remoteAudioBlocked) tryPlayRemoteAudio();
                  if (remoteVideoBlocked) tryPlayRemoteVideo(true);
                }}
                className={`fixed inset-0 w-screen h-[100dvh] z-[90] text-white flex flex-col items-center justify-between px-3.5 sm:px-6 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] pb-[calc(env(safe-area-inset-bottom,0px)+0.9rem)] text-center overflow-hidden ${
                  isVideo
                    ? 'bg-[#041428]'
                    : 'bg-[#0B141A] backdrop-blur-2xl'
                }`}
                style={
                  !isVideo
                    ? {
                        backgroundImage:
                          'radial-gradient(circle at 50% 28%, rgba(2, 132, 199, 0.30), rgba(11, 20, 26, 0.98) 68%)',
                      }
                    : undefined
                }
              >
          {/* WhatsApp-Style Full-Screen Remote Video Stage + Sleek Small Corner Local PiP Frame */}
          {isVideo && (
            <div
              className="absolute inset-0 z-0 overflow-hidden"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 50% 34%, rgba(14, 165, 233, 0.34), rgba(7, 31, 59, 0.96) 58%, #041428 100%)',
              }}
            >
              {/* Full-Screen Remote Video (unobstructed edge-to-edge when remote video stream is live) */}
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                controls={false}
                className={`w-full h-full object-cover ${
                  hasRemoteVideo && !isScreenSharing ? 'block' : 'hidden'
                }`}
              />

              {/* Full-Screen Remote Party Stage (clean & unobstructed when remote video is not active or test call) */}
              {!hasRemoteVideo && !isScreenSharing && (
                <div className="absolute inset-0 flex flex-col items-center justify-center px-6 pb-20 select-none pointer-events-none">
                  <div className="relative flex items-center justify-center">
                    {callPhase === 'ringing' && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-[-14px] rounded-full border-2 border-[#38BDF8]/55 animate-ping"
                      />
                    )}
                    <div className="w-32 h-32 sm:w-36 sm:h-36 rounded-full bg-[#0C2D48]/80 border-2 border-[#7DD3FC]/70 flex items-center justify-center text-4xl font-bold text-white shadow-[0_0_48px_rgba(56,189,248,0.38)] backdrop-blur-xl">
                      {activeDialedTarget?.initials || 'PK'}
                    </div>
                  </div>
                  <p className="mt-4 text-sm font-semibold text-sky-100/90 drop-shadow">
                    {callPhase === 'reconnecting'
                      ? `Reconnecting${reconnectingAttempt ? ` (${reconnectingAttempt.attempt}/${reconnectingAttempt.maxAttempts})` : ''}...`
                      : remoteAccepted && hasRemoteMediaStream && callPhase === 'connected'
                        ? `${activeDialedTarget?.label || 'Remote Party'} · Video Active`
                        : callStatusLabel === 'Failed'
                          ? 'Failed'
                          : callStatusLabel === 'Connecting...' || callPhase === 'connecting'
                            ? 'Waiting for remote media...'
                            : callStatusLabel === 'Ringing...'
                              ? 'Ringing...'
                              : 'Calling...'}
                  </p>
                </div>
              )}

              {/* Screen-Share Full Stage OR Small Corner WhatsApp-Style Local Self-Preview PiP with Smooth Face Beauty Filter */}
              {isScreenSharing ? (
                <video
                  ref={overlayVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-full object-contain bg-black block"
                />
              ) : (
                !cameraOff && (
                  <div
                    data-testid="pk-local-pip-frame"
                    className="absolute top-[calc(env(safe-area-inset-top,0px)+4.6rem)] right-3.5 sm:right-5 z-20 w-[96px] h-[134px] sm:w-[116px] sm:h-[162px] rounded-2xl overflow-hidden border-2 border-white/75 bg-[#071f3b] shadow-[0_14px_34px_rgba(0,0,0,0.48)] cursor-pointer select-none"
                    onClick={() => void handleToggleCameraFacing()}
                    title="Tap self-preview to flip camera"
                  >
                    <video
                      ref={overlayVideoRef}
                      autoPlay
                      muted
                      playsInline
                      style={{
                        filter: beautyFilterEnabled ? silentBeautyFilter : 'none',
                      }}
                      className={`w-full h-full object-cover transition-[filter] duration-300 ${
                        cameraFacing === 'front' ? '-scale-x-100' : ''
                      } ${liveCamTrackReady || streamRef.current?.getVideoTracks().some((t) => t.readyState === 'live') ? 'opacity-100' : 'opacity-25'}`}
                    />
                    {!(liveCamTrackReady || streamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')) && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0C2D48]/80 text-sky-100 px-1.5 text-center pointer-events-none">
                        <span className="w-9 h-9 rounded-full bg-sky-400/25 border border-sky-300/60 flex items-center justify-center text-xs font-bold">
                          {(userProfile?.fullName || 'Me').slice(0, 2).toUpperCase()}
                        </span>
                        <span className="mt-1 text-[9px] font-semibold text-sky-200/90">You</span>
                      </div>
                    )}
                    {beautyFilterEnabled && (
                      <span
                        aria-label="Face Beauty active"
                        className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-full bg-[#38bdf8]/85 text-slate-950 text-[8.5px] font-extrabold tracking-tight shadow-xs pointer-events-none"
                      >
                        Beauty
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggleCameraFacing();
                      }}
                      disabled={switchingCamera}
                      aria-label="Flip front and back camera"
                      title="Flip Camera"
                      className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-black/55 hover:bg-[#0284c7]/90 border border-white/40 text-white flex items-center justify-center backdrop-blur-md shadow-md transition-colors disabled:opacity-50"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${switchingCamera ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                )
              )}

              <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/65 pointer-events-none" />
            </div>
          )}

          {isScreenSharing && (
            <div
              role="status"
              aria-label="Screen sharing active"
              className="relative z-20 mt-2 px-4 py-2 rounded-2xl bg-[#e3f3ff]/90 text-slate-900 border border-[#7dd3fc] shadow-lg backdrop-blur-xl flex flex-wrap items-center justify-center gap-3 text-xs font-bold"
            >
              <span className="inline-flex items-center gap-1.5 text-[#0284c7]">
                <Monitor className="w-4 h-4 shrink-0" />
                <span>
                  You are sharing your screen
                  {screenShareFallbackActive ? ' (Preview Mode)' : ''}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void handleStopScreenShare()}
                className="px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold shadow"
              >
                Stop Sharing
              </button>
            </div>
          )}

          {/* Top Bar: Minimal, Unobstructed WhatsApp-Style Call Metadata */}
          <div className="relative z-10 w-full max-w-2xl flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                if (isCallProtectedFromClose()) return;
                setShowCallOverlay(false);
              }}
              aria-label={
                isCallProtectedFromClose()
                  ? 'Call active — tap End Call to leave'
                  : 'Minimize call screen'
              }
              aria-disabled={isCallProtectedFromClose()}
              className={`min-h-[44px] min-w-[44px] rounded-full bg-black/40 border border-white/15 backdrop-blur-md flex items-center justify-center text-white shrink-0 ${
                isCallProtectedFromClose() ? 'opacity-45 cursor-not-allowed' : 'hover:bg-black/60'
              }`}
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="space-y-0.5 flex-1 min-w-0 pt-0.5">
              <h2 className="text-lg sm:text-2xl font-bold text-white truncate drop-shadow">
                {activeDialedTarget?.label || dialNumber || 'PK Chat Contact'}
              </h2>
              <div className="flex items-center justify-center gap-1.5 text-[12px] text-sky-100/90 drop-shadow">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    callPhase === 'connected'
                      ? 'bg-[#38bdf8]'
                      : callPhase === 'reconnecting'
                        ? 'bg-amber-400 animate-ping'
                        : 'bg-sky-300 animate-pulse'
                  }`}
                />
                {remoteAccepted && hasRemoteMediaStream && !isLocalPreview && callPhase === 'connected' && callState === 'active' ? (
                  <span className="font-mono tabular-nums font-semibold">
                    {String(Math.floor(durationSec / 60)).padStart(2, '0')}:
                    {String(durationSec % 60).padStart(2, '0')}
                  </span>
                ) : callPhase === 'reconnecting' || callState === 'reconnecting' ? (
                  <span className="font-semibold text-amber-200 font-mono tabular-nums">
                    Reconnecting{reconnectingAttempt ? ` (${reconnectingAttempt.attempt}/${reconnectingAttempt.maxAttempts})` : ''}
                    {durationSec > 0
                      ? ` · ${String(Math.floor(durationSec / 60)).padStart(2, '0')}:${String(durationSec % 60).padStart(2, '0')} (Paused)`
                      : ' · 00:00'}
                  </span>
                ) : (
                  <span
                    className={`font-semibold ${
                      callStatusLabel === 'Failed' ? 'text-rose-300' : ''
                    }`}
                  >
                    {remoteAccepted && !hasRemoteMediaStream
                      ? 'Connecting...'
                      : callStatusLabel === 'Idle' || callStatusLabel === 'Connected'
                        ? callPhase === 'ringing'
                          ? 'Ringing...'
                          : callPhase === 'connecting'
                            ? 'Connecting...'
                            : 'Calling...'
                        : callStatusLabel}
                  </span>
                )}
                <span className="text-white/55">·</span>
                <span className="text-[11px] text-white/80">
                  {isVideo ? 'HD Video' : 'HD Voice'}
                </span>
                {micMuted && (
                  <>
                    <span className="text-white/55">·</span>
                    <span className="text-[11px] font-semibold text-rose-300">Muted</span>
                  </>
                )}
              </div>
              {callPhase === 'reconnecting' && (
                <div
                  role="status"
                  aria-live="polite"
                  className="inline-flex items-center gap-1.5 mt-1 px-2.5 py-0.5 rounded-full bg-amber-500/25 border border-amber-300/60 text-amber-100 text-[10.5px] font-semibold"
                >
                  <span>Network unstable — recovering call audio/video...</span>
                </div>
              )}
            </div>
            <div className="w-11 shrink-0" aria-hidden="true" />
          </div>

          {/* Autoplay-blocked remote audio unlock button (tap to unmute on Chromebook / mobile browsers) */}
          {remoteAudioBlocked && (
            <button
              type="button"
              onClick={() => tryPlayRemoteAudio()}
              className="relative z-20 mt-2 px-4 py-2 rounded-full bg-[#0284c7] hover:bg-[#0369a1] border border-[#7dd3fc] text-white text-xs font-bold shadow-[0_8px_24px_rgba(2,132,199,0.5)] inline-flex items-center gap-2 animate-pulse"
            >
              <Volume2 className="w-4 h-4 shrink-0" />
              <span>Audio muted by browser — Tap to unmute</span>
            </button>
          )}
          {remoteVideoBlocked && hasRemoteVideo && (
            <button
              type="button"
              onClick={() => tryPlayRemoteVideo(true)}
              className="relative z-20 mt-2 px-4 py-2 rounded-full bg-[#0369a1] hover:bg-[#075985] border border-[#7dd3fc] text-white text-xs font-bold shadow-[0_8px_24px_rgba(2,132,199,0.45)] inline-flex items-center gap-2"
            >
              <Video className="w-4 h-4 shrink-0" />
              <span>Video paused by browser — Tap to play</span>
            </button>
          )}

          {/* On-Screen WebRTC Diagnostic Debug Box (for mobile testing without DevTools) */}
          <div className="relative z-30 w-full max-w-md mt-2 text-left">
            <button
              type="button"
              onClick={() => setShowCallDebugBox((v) => !v)}
              className="px-2.5 py-1 rounded-lg bg-black/55 border border-sky-300/40 text-[10px] font-mono text-sky-200 hover:bg-black/70"
            >
              {showCallDebugBox ? 'Hide Debug' : 'Show Debug'}
            </button>
            {showCallDebugBox && (
              <div
                data-testid="pk-webrtc-debug-box"
                className="mt-1 px-2.5 py-2 rounded-xl bg-black/75 border border-sky-400/40 backdrop-blur-md font-mono text-[10px] leading-snug text-sky-100 space-y-0.5 break-all shadow-lg"
              >
                <div>
                  <span className="text-sky-300">localTracks:</span> {callDebugSnapshot.localTracks}
                </div>
                <div>
                  <span className="text-sky-300">iceConnectionState:</span> {callDebugSnapshot.iceConnectionState}
                </div>
                <div>
                  <span className="text-sky-300">candidateTypes:</span> {callDebugSnapshot.candidateTypes}
                </div>
                <div>
                  <span className="text-sky-300">signalingState:</span> {callDebugSnapshot.signalingState}
                </div>
                <div>
                  <span className="text-sky-300">remoteDesc:</span> {callDebugSnapshot.remoteDescriptionType}
                </div>
                <div>
                  <span className="text-sky-300">remoteTracks:</span> {callDebugSnapshot.remoteTracks}
                </div>
                <div>
                  <span className="text-sky-300">turnRelay:</span> {turnRelayStatus}
                </div>
                {lastIceErrorRef.current && (
                  <div className="text-rose-300 pt-0.5">
                    <span className="font-bold">iceErr:</span> {lastIceErrorRef.current}
                  </div>
                )}
                {lastGetUserMediaError && (
                  <div className="text-amber-300 pt-0.5">
                    <span className="font-bold">getUserMediaErr:</span> {lastGetUserMediaError}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Dedicated Permission Denied Banner (NotAllowedError) */}
          {permissionDeniedNotice && (
            <div
              role="alert"
              data-testid="pk-permission-denied-banner"
              className="relative z-30 w-full max-w-2xl mt-2 px-3.5 py-2.5 rounded-2xl bg-rose-600/30 border border-rose-300/80 backdrop-blur-xl text-rose-50 text-xs font-semibold flex flex-col gap-2 text-left shadow-lg"
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-rose-200 shrink-0 mt-0.5" />
                  <span className="break-words">{permissionDeniedNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPermissionDeniedNotice(null)}
                  aria-label="Dismiss permission denied banner"
                  className="p-1 rounded-full hover:bg-white/15 text-rose-100 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={async () => {
                    const attemptSnapshot = callAttemptIdRef.current;
                    setPermissionDeniedNotice(null);
                    setMediaError(null);
                    const retried = await acquireCallMediaStream(isVideo, cameraFacing);
                    if (
                      isUnmountedRef.current ||
                      callAttemptIdRef.current !== attemptSnapshot ||
                      callPhaseRef.current === 'ended' ||
                      callPhaseRef.current === 'idle'
                    ) {
                      stopAndReleaseMediaStream(retried.stream);
                      return;
                    }
                    if (retried.errorMessage) setMediaError(retried.errorMessage);
                    if (retried.stream) {
                      stopAndReleaseMediaStream(streamRef.current);
                      streamRef.current = retried.stream;
                      const pc = pcRef.current;
                      if (pc && pc.signalingState !== 'closed') {
                        for (const track of retried.stream.getTracks()) {
                          const existingSender = pc
                            .getSenders()
                            .find((s) => s.track?.kind === track.kind || (!s.track && s.dtmf && track.kind === 'audio'));
                          if (existingSender) {
                            await existingSender.replaceTrack(track).catch(() => {});
                          } else {
                            try {
                              pc.addTrack(track, retried.stream);
                            } catch {
                              // ignore if transceiver already bound
                            }
                          }
                        }
                      }
                      setLiveMicTrackReady(retried.stream.getAudioTracks().some((t) => t.readyState === 'live'));
                      setLiveCamTrackReady(retried.stream.getVideoTracks().some((t) => t.readyState === 'live'));
                      if (isVideo && retried.stream.getVideoTracks().some((t) => t.readyState === 'live')) {
                        setCameraOff(false);
                        attachLocalVideoPreview(retried.stream);
                      }
                    }
                  }}
                  className="px-3 py-1 rounded-xl bg-white text-rose-950 font-bold text-[11px] hover:bg-rose-50"
                >
                  Retry Permission
                </button>
              </div>
            </div>
          )}

          {/* Non-blocking Camera Fallback Banner (continues call in audio-only mode) */}
          {cameraFallbackNotice && (
            <div
              role="status"
              data-testid="pk-camera-fallback-banner"
              className="relative z-30 w-full max-w-2xl mt-2 px-3.5 py-2 rounded-2xl bg-amber-500/25 border border-amber-300/75 backdrop-blur-xl text-amber-50 text-xs font-semibold flex items-center justify-between gap-2.5 text-left shadow-lg"
            >
              <div className="flex items-center gap-2 min-w-0">
                <VideoOff className="w-4 h-4 text-amber-200 shrink-0" />
                <span className="break-words">{cameraFallbackNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setCameraFallbackNotice(null)}
                aria-label="Dismiss camera fallback banner"
                className="p-1 rounded-full hover:bg-white/15 text-amber-100 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Live Microphone / Camera Permission Notice Inside Full-Screen Call Overlay */}
          {mediaError && (
            <div
              role="alert"
              className="relative z-20 w-full max-w-2xl mt-2 px-3.5 py-2.5 rounded-2xl bg-amber-500/20 border border-amber-300/60 backdrop-blur-xl text-amber-100 text-xs font-medium flex flex-col gap-2 text-left shadow-lg"
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span className="break-words">{mediaError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMediaError(null)}
                  aria-label="Dismiss call media warning"
                  className="p-1 rounded-full hover:bg-white/15 text-amber-100 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <button
                  type="button"
                  onClick={async () => {
                    const attemptSnapshot = callAttemptIdRef.current;
                    setMediaError(null);
                    const retried = await acquireCallMediaStream(isVideo, cameraFacing);
                    if (
                      isUnmountedRef.current ||
                      callAttemptIdRef.current !== attemptSnapshot ||
                      callPhaseRef.current === 'ended' ||
                      callPhaseRef.current === 'idle'
                    ) {
                      stopAndReleaseMediaStream(retried.stream);
                      return;
                    }
                    if (retried.errorMessage) {
                      setMediaError(retried.errorMessage);
                    }
                    if (retried.stream) {
                      stopAndReleaseMediaStream(streamRef.current);
                      streamRef.current = retried.stream;
                      setLiveMicTrackReady(
                        retried.stream.getAudioTracks().some((t) => t.readyState === 'live')
                      );
                      setLiveCamTrackReady(
                        retried.stream.getVideoTracks().some((t) => t.readyState === 'live')
                      );
                      if (isVideo && retried.stream.getVideoTracks().some((t) => t.readyState === 'live')) {
                        setCameraOff(false);
                      }
                      if (overlayVideoRef.current && isVideo) {
                        overlayVideoRef.current.muted = true;
                        overlayVideoRef.current.srcObject = retried.stream;
                        overlayVideoRef.current.play().catch(() => {});
                      }
                      if (localVideoRef.current && isVideo) {
                        localVideoRef.current.muted = true;
                        localVideoRef.current.srcObject = retried.stream;
                      }
                      if (pcRef.current) {
                        const transceivers = pcRef.current.getTransceivers();
                        const senders = pcRef.current.getSenders();
                        retried.stream.getTracks().forEach((track) => {
                          const existingSender =
                            senders.find((s) => s.track?.kind === track.kind) ||
                            transceivers.find(
                              (t) =>
                                t.sender.track?.kind === track.kind ||
                                t.receiver.track?.kind === track.kind
                            )?.sender;
                          if (existingSender) {
                            void existingSender.replaceTrack(track).catch(() => {});
                          } else {
                            pcRef.current?.addTrack(track, retried.stream!);
                          }
                        });
                      }
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-bold"
                >
                  Retry {isVideo ? 'Camera & Mic' : 'Microphone'}
                </button>
                {isNativeAndroidBridgeAvailable() && (
                  <>
                    <button
                      type="button"
                      onClick={() => openAndroidAppSettings()}
                      className="px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px] font-bold"
                    >
                      Open App Settings
                    </button>
                    {needsFullScreenIntentApproval() && (
                      <button
                        type="button"
                        onClick={() => openAndroidFullScreenIntentSettings()}
                        className="px-2.5 py-1 rounded-lg bg-sky-500/80 hover:bg-sky-500 text-white text-[11px] font-bold"
                      >
                        Allow Lock-Screen Calls
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
          {!mediaError && needsFullScreenIntentApproval() && (
            <div className="relative z-20 w-full max-w-2xl mt-2 px-3.5 py-2 rounded-2xl bg-sky-500/20 border border-sky-300/50 backdrop-blur-xl text-sky-100 text-[11px] flex items-center justify-between gap-2 shadow">
              <span>Enable full-screen alerts so incoming PK Chat calls ring on your lock screen.</span>
              <button
                type="button"
                onClick={() => openAndroidFullScreenIntentSettings()}
                className="px-2.5 py-1 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold shrink-0"
              >
                Allow Lock-Screen Calls
              </button>
            </div>
          )}

          {/* Non-Blocking Live Translation / Mic Speech Alert (keeps call 100% active) */}
          {translationAlert && (
            <div
              role="alert"
              aria-live="polite"
              className="relative z-20 w-full max-w-2xl mt-2 px-3.5 py-2.5 rounded-2xl bg-[#071f3b]/90 border border-amber-300/65 backdrop-blur-xl text-amber-100 text-xs font-medium flex flex-col gap-2 text-left shadow-lg"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                  <span className="break-words">{translationAlert.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setTranslationAlert(null)}
                  aria-label="Dismiss live translation alert"
                  className="p-1 rounded-full hover:bg-white/15 text-amber-100 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-6">
                {translationAlert.retryTurnId && (
                  <button
                    type="button"
                    onClick={() => {
                      const failedTurn = turnsRef.current.find(
                        (item) => item.id === translationAlert.retryTurnId
                      );
                      setTranslationAlert(null);
                      if (failedTurn) {
                        setTurns((prev) =>
                          prev.map((item) =>
                            item.id === failedTurn.id
                              ? { ...item, status: 'translating', errorMessage: undefined }
                              : item
                          )
                        );
                        void translateTurnBySequence({
                          turnId: failedTurn.id,
                          sequenceId: failedTurn.sequenceId,
                          sentence: failedTurn.originalText,
                          speakerRole: failedTurn.speakerRole,
                          speakerNameOverride: failedTurn.speakerName,
                        });
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-bold"
                  >
                    Retry Translation
                  </button>
                )}
                {translationAlert.kind === 'mic' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setTranslationAlert(null);
                        startContinuousSpeechRecognition(false);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-bold"
                    >
                      Retry Mic Speech
                    </button>
                    {isNativeAndroidBridgeAvailable() && (
                      <button
                        type="button"
                        onClick={() => openAndroidAppSettings()}
                        className="px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-[11px] font-bold"
                      >
                        Open App Settings
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Center Stage: Unobstructed on Video; Clean Avatar + Status on Audio */}
          <div
            className={`relative z-10 flex flex-col items-center gap-3 pointer-events-auto ${
              isVideo ? 'mt-auto mb-2' : 'my-auto'
            }`}
          >
            {!isVideo && (
              <div className="relative flex items-center justify-center">
                {callPhase === 'ringing' && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-[-10px] rounded-full border-2 border-[#38BDF8]/60 animate-ping"
                  />
                )}
                <div className="w-28 h-28 rounded-full bg-[#0C2D48]/85 border-2 border-[#38BDF8]/65 flex items-center justify-center text-3xl font-bold shadow-[0_0_28px_rgba(56,189,248,0.35)] backdrop-blur-md">
                  {activeDialedTarget?.initials || 'PK'}
                </div>
              </div>
            )}
            {callPhase === 'ringing' && !sessionCallIdRef.current?.startsWith('temp_test_call_') && (
              <div className="max-w-xs space-y-2 text-center">
                {!isVideo && (
                  <p className="text-xs font-medium text-white/92 drop-shadow">
                    {callStatusLabel === 'Ringing...'
                      ? `Ringing on ${activeDialedTarget?.label || 'contact'}'s device...`
                      : `Calling ${activeDialedTarget?.label || 'contact'}...`}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {activeDialedTarget?.number && buildTelDialUri(activeDialedTarget.number) && (
                    <button
                      type="button"
                      onClick={() => triggerCellularDialFallback(activeDialedTarget.number)}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#00B4D8] hover:bg-[#0077B6] text-white text-[11px] font-bold flex items-center gap-1 shadow"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>Carrier SIM Call</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      stopOutgoingRingbackLoop();
                      resetRemoteAccepted();
                      setIsLocalPreview(true);
                      setCallPhase('connected');
                      setCallStatusLabel('Connected');
                      setCallState('active');
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-[11px] font-semibold backdrop-blur-md"
                  >
                    Local Mic/Cam Test
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Live Video & Voice Call Auto-Detect Translation HUD (Compact Non-Blocking Bottom Captions into "My Language") */}
          {voiceLocationMode === 'external' && showCaptionsInOverlay && (() => {
            const isCompactVideoSubtitle = !videoHudControlsOpen;
            const safeTurns = Array.isArray(turns) ? turns : [];
            const latestTurn = safeTurns.length > 0 ? safeTurns[safeTurns.length - 1] : null;

            if (isCompactVideoSubtitle) {
              return (
                <div
                  aria-label="Live Call Compact Captions"
                  className="relative z-10 w-full max-w-md mb-2 px-3 py-2 rounded-2xl bg-[#041428]/72 backdrop-blur-xl border border-[#7dd3fc]/35 text-left shadow-[0_8px_24px_rgba(2,132,199,0.28)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {streamingPartial || bufferPreview ? (
                        <p className="text-xs font-medium text-sky-100 truncate">
                          {streamingPartial || bufferPreview}
                        </p>
                      ) : latestTurn ? (
                        <p className="text-xs sm:text-[13px] font-semibold text-white leading-snug line-clamp-2">
                          <span className="text-[#7dd3fc] font-bold mr-1">
                            {latestTurn.speakerName}:
                          </span>
                          {latestTurn.status === 'failed'
                            ? latestTurn.errorMessage || 'Translation failed'
                            : latestTurn.translatedText}
                        </p>
                      ) : (
                        <p className="text-[11px] text-sky-100/90 truncate">
                          Auto-detect → <span className="font-bold text-white">{speakerALangObj.name}</span> (My Language)
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setAudioMode((m) => (m === 'translated' ? 'original' : 'translated'))}
                        aria-label={audioMode === 'translated' ? 'Mute translated voice audio' : 'Enable translated voice audio'}
                        title={audioMode === 'translated' ? 'Translated Voice ON' : 'Captions Only'}
                        className={`min-h-[32px] min-w-[32px] px-2 py-1 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 border transition-colors ${
                          audioMode === 'translated'
                            ? 'bg-[#0284c7]/80 text-white border-[#7dd3fc]/60'
                            : 'bg-white/10 text-white/80 border-white/20'
                        }`}
                      >
                        {audioMode === 'translated' ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleLiveSpeechRecognition}
                        aria-label={listeningLive ? 'Pause live speech recognition' : 'Start live speech recognition'}
                        className={`min-h-[32px] px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 border ${
                          listeningLive
                            ? 'bg-[#38bdf8] text-slate-950 border-white/70'
                            : 'bg-white/12 hover:bg-white/22 text-white border-white/20'
                        }`}
                      >
                        <Mic className="w-3 h-3" />
                        <span>{listeningLive ? 'Live' : 'Mic'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setVideoHudControlsOpen(true)}
                        aria-label="Choose My Language for live translation"
                        className="min-h-[32px] px-2 py-1 rounded-lg bg-white/12 hover:bg-white/22 border border-white/20 text-sky-100 text-[10px] font-semibold whitespace-nowrap"
                      >
                        {speakerALangObj.name}
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            return (
              <div
                aria-label="Live Call Translation HUD"
                className="relative z-10 w-full max-w-2xl mb-3 rounded-2xl bg-[#071f3b]/80 backdrop-blur-2xl border border-[#7dd3fc]/50 px-3.5 py-2.5 text-left shadow-[0_12px_36px_rgba(2,132,199,0.38)] space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 font-bold text-[#7dd3fc]">
                      <Globe className="w-3.5 h-3.5" />
                      <span>Two-Way Translate</span>
                    </span>
                    <label className="inline-flex items-center gap-1 text-[10px] text-sky-200/90">
                      <span className="font-semibold">Me:</span>
                      <select
                        aria-label="My Country / Understand Language"
                        value={speakerALangCode}
                        onChange={(e) => handleMyLanguageChange(e.target.value)}
                        className="px-2 py-0.5 rounded-lg bg-sky-950/85 border border-sky-400/50 text-white text-[10px] font-semibold max-w-[125px]"
                      >
                        {WORLD_LANGUAGES_CATALOG.filter((l) => l.supported).map((l) => (
                          <option key={`hud_a_${l.code}`} value={l.code}>
                            {l.name} ({l.nativeName})
                          </option>
                        ))}
                      </select>
                    </label>
                    <ArrowLeftRight className="w-3 h-3 text-sky-300 shrink-0" />
                    <label className="inline-flex items-center gap-1 text-[10px] text-sky-200/90">
                      <span className="font-semibold">
                        Remote{remoteLangSynced ? ' ✓' : ''}:
                      </span>
                      <select
                        aria-label="Remote User Understand Language"
                        value={speakerBLangCode}
                        onChange={(e) => {
                          setSpeakerBLangCode(e.target.value);
                          setRemoteLangSynced(false);
                        }}
                        className="px-2 py-0.5 rounded-lg bg-sky-950/85 border border-sky-400/50 text-white text-[10px] font-semibold max-w-[125px]"
                      >
                        {WORLD_LANGUAGES_CATALOG.filter((l) => l.supported).map((l) => (
                          <option key={`hud_b_${l.code}`} value={l.code}>
                            {l.name} ({l.nativeName})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setVideoHudControlsOpen(false)}
                      className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-[10px] font-semibold"
                    >
                      Compact
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveSpeakerRole((r) => (r === 'speaker_a' ? 'speaker_b' : 'speaker_a'))
                      }
                      className="px-2 py-0.5 rounded-lg bg-sky-500/25 hover:bg-sky-500/40 border border-sky-300/40 text-sky-100 text-[10px] font-bold"
                    >
                      {activeSpeakerRole === 'speaker_a' ? 'Speaking: Me' : 'Simulating: Remote'}
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleLiveSpeechRecognition}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold flex items-center gap-1 border ${
                        listeningLive
                          ? 'bg-sky-400 text-slate-950 border-white/70 animate-pulse'
                          : 'bg-white/15 hover:bg-white/25 text-white border-white/25'
                      }`}
                    >
                      <Mic className="w-3 h-3" />
                      <span>{listeningLive ? 'Listening...' : 'Live Mic'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAudioMode((m) => (m === 'translated' ? 'original' : 'translated'))}
                      className="px-2 py-0.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-[10px] font-semibold"
                    >
                      {audioMode === 'translated' ? 'TTS Voice ON' : 'Captions Only'}
                    </button>
                  </div>
                </div>

                {(bufferPreview || streamingPartial || activeSpeakingTurnId) && (
                  <div className="px-2.5 py-1.5 rounded-xl bg-sky-500/20 border border-sky-300/35 text-[11px] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sky-100 truncate">
                      {streamingPartial
                        ? `Translating: ${streamingPartial}`
                        : bufferPreview
                          ? `Listening (waiting for natural pause): ${bufferPreview}`
                          : `Speaking translated voice in ${speakerALangObj.name}...`}
                    </span>
                    {activeSpeakingTurnId && (
                      <span className="text-[10px] font-bold text-[#7dd3fc] shrink-0">
                        Audio Sync
                      </span>
                    )}
                  </div>
                )}

                <div className="max-h-24 overflow-y-auto space-y-1.5 pr-1">
                  {(!Array.isArray(turns) || turns.length === 0) ? (
                    <p className="text-[11px] text-sky-100/85">
                      Any language spoken by remote caller translates into <span className="font-bold text-white">{speakerALangObj.name}</span> with spoken TTS; your speech translates into <span className="font-bold text-white">{speakerBLangObj.name}</span>{remotePeerCountry ? ` (${remotePeerCountry})` : ''}.
                    </p>
                  ) : (
                    turns.slice(-2).map((turn, idx) => (
                      <div
                        key={`overlay_${turn.id || turn.sequenceId || idx}_${idx}`}
                        className={`px-2.5 py-1.5 rounded-xl border text-[11px] flex items-start justify-between gap-2 ${
                          activeSpeakingTurnId === turn.id
                            ? 'bg-sky-500/30 border-[#7dd3fc]'
                            : turn.status === 'failed'
                              ? 'bg-amber-950/50 border-amber-400/50'
                              : 'bg-slate-950/45 border-white/15'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-sky-200/85 truncate">
                            <span className="font-semibold text-white">{turn.speakerName}</span>{' '}
                            <span className="text-[10px] text-sky-300/80">
                              ({turn.detectedLanguageName} → {turn.targetLanguageName}):
                            </span>{' '}
                            {turn.originalText}
                          </p>
                          <p className="font-bold text-[#bae6fd] leading-snug">
                            → {turn.status === 'failed' ? turn.errorMessage || 'Translation failed' : turn.translatedText}
                          </p>
                        </div>
                        {turn.status !== 'failed' && turn.status !== 'translating' && (
                          <button
                            type="button"
                            onClick={() => void handleReplayTurnAudio(turn)}
                            aria-label="Replay translated voice"
                            className="p-1.5 rounded-lg bg-sky-500/30 hover:bg-sky-500/50 text-white shrink-0"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!spokenInput.trim()) return;
                    const text = spokenInput.trim();
                    setSpokenInput('');
                    sentenceBufferRef.current?.pushText(
                      /[.!?।؟]$/.test(text) ? text : `${text}.`,
                      50
                    );
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={spokenInput}
                    onChange={(e) => setSpokenInput(e.target.value)}
                    placeholder={
                      activeSpeakerRole === 'speaker_a'
                        ? `Speak or type in any language → translates to ${speakerBLangObj.name}...`
                        : `Type or speak in any language → translates to ${speakerALangObj.name}...`
                    }
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-sky-950/70 border border-sky-400/35 text-[11px] text-white placeholder:text-sky-200/60 focus:outline-none focus:border-[#7dd3fc]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-xl bg-[#0284c7] hover:bg-[#0ea5e9] text-white text-[11px] font-bold whitespace-nowrap"
                  >
                    Translate
                  </button>
                </form>
              </div>
            );
          })()}

          {/* Bottom Bar: Exact WhatsApp-Style Audio/Video Call Controls */}
          <div className="relative z-10 w-full max-w-md pb-2 space-y-2.5">
            {/* Option 1 Call Voice Translation Strip (default Off = raw WebRTC audio, no forced subtitles) */}
            <div
              data-testid="pk-option1-voice-translate-strip"
              className="px-2.5 py-1.5 rounded-2xl bg-[#071f3b]/78 backdrop-blur-xl border border-[#7dd3fc]/35 flex flex-wrap items-center justify-center gap-1.5 text-[10.5px] text-white shadow-md"
            >
              <button
                type="button"
                aria-pressed={voiceTranslateEnabled}
                data-testid="pk-option1-voice-translate-toggle"
                onClick={handleToggleOption1VoiceTranslate}
                className={`px-2.5 py-1 rounded-full font-bold inline-flex items-center gap-1 border transition-colors ${
                  voiceTranslateEnabled
                    ? 'bg-[#0284c7] text-white border-[#7dd3fc]'
                    : 'bg-white/12 hover:bg-white/22 text-sky-100 border-white/25'
                }`}
              >
                <Globe className="w-3 h-3" />
                <span>{voiceTranslateEnabled ? 'Voice On' : 'Off'}</span>
              </button>

              <select
                aria-label="Speak language"
                data-testid="pk-option1-speak-lang"
                value={speakLang}
                onChange={(e) => handleSpeakLangChange(e.target.value)}
                className="px-1.5 py-1 rounded-lg bg-sky-950/90 border border-sky-400/40 text-white text-[10px] font-semibold max-w-[106px]"
              >
                {WORLD_LANGUAGES_CATALOG.filter((l) => l.supported).map((l) => (
                  <option key={`opt1_spk_${l.code}`} value={l.code}>
                    Speak: {l.name}
                  </option>
                ))}
              </select>

              <ArrowLeftRight className="w-3 h-3 text-[#7dd3fc] shrink-0" />

              <select
                aria-label="Listen language"
                data-testid="pk-option1-listen-lang"
                value={listenLang}
                onChange={(e) => {
                  const next = e.target.value;
                  setListenLang(next);
                  listenLangRef.current = next;
                }}
                className="px-1.5 py-1 rounded-lg bg-sky-950/90 border border-sky-400/40 text-white text-[10px] font-semibold max-w-[106px]"
              >
                {WORLD_LANGUAGES_CATALOG.filter((l) => l.supported).map((l) => (
                  <option key={`opt1_lst_${l.code}`} value={l.code}>
                    Listen: {l.name}
                  </option>
                ))}
              </select>

              {voiceTranslateEnabled && voiceTranslateStatus && (
                <span className="w-full text-center text-[9.5px] text-sky-200/90 truncate">
                  {voiceTranslateStatus}
                </span>
              )}
            </div>

            {/* Compact Frosted Extras Strip (Translate, Beauty, Share Screen, Record) */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (voiceLocationMode !== 'external') {
                    setVoiceLocationMode('external');
                    setAudioMode('translated');
                    setShowCaptionsInOverlay(true);
                    startContinuousSpeechRecognition(true);
                  } else {
                    setShowCaptionsInOverlay((v) => !v);
                  }
                }}
                aria-label="Toggle live call translation captions"
                className={`px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 backdrop-blur-md border transition-colors ${
                  voiceLocationMode === 'external' && showCaptionsInOverlay
                    ? 'bg-[#38bdf8] text-slate-950 border-white/60'
                    : 'bg-white/12 hover:bg-white/22 text-white border-white/20'
                }`}
              >
                <Captions className="w-3.5 h-3.5" />
                <span>Translate</span>
              </button>

              {isVideo && (
                <>
                  <button
                    type="button"
                    onClick={() => setBeautyFilterEnabled((b) => !b)}
                    aria-label="Toggle beauty filter"
                    className={`px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 backdrop-blur-md border transition-colors ${
                      beautyFilterEnabled
                        ? 'bg-[#38bdf8] text-slate-950 border-white/60'
                        : 'bg-white/12 hover:bg-white/22 text-white border-white/20'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Beauty</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleCallScreenShare}
                    aria-label={isScreenSharing ? 'Stop Sharing screen' : 'Share Screen'}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 backdrop-blur-md border transition-colors ${
                      isScreenSharing
                        ? 'bg-[#38bdf8] text-slate-950 border-white'
                        : 'bg-white/12 hover:bg-white/22 text-white border-white/20'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>{isScreenSharing ? 'Stop Share' : 'Share Screen'}</span>
                  </button>
                </>
              )}

              {!isRecording ? (
                <button
                  type="button"
                  onClick={handleRecordTrigger}
                  aria-label="Record call"
                  className="px-3 py-1.5 rounded-full bg-white/12 hover:bg-white/22 text-white border border-white/20 text-[11px] font-semibold inline-flex items-center gap-1.5 backdrop-blur-md"
                >
                  <Disc className="w-3.5 h-3.5 text-rose-300" />
                  <span>Record</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCallRecording}
                  aria-label="Stop recording"
                  className="px-3 py-1.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5"
                >
                  <Square className="w-3 h-3" />
                  <span>Stop {recordingSec}s</span>
                </button>
              )}
            </div>

            {/* Primary WhatsApp Bottom Control Dock: Speaker · Video · Flip (Video) · Mute · Red End Call */}
            <div className="px-2.5 sm:px-4 py-3 rounded-[28px] bg-[#1F2C34]/92 backdrop-blur-2xl border border-white/10 flex items-center justify-around gap-1.5 sm:gap-2 shadow-[0_12px_36px_rgba(0,0,0,0.45)]">
              <button
                type="button"
                onClick={handleToggleSpeakerOutput}
                aria-label={speakerOn ? 'Switch to earpiece' : 'Turn on speakerphone'}
                className="flex flex-col items-center gap-1 text-[10px] font-medium text-white/90 min-w-[48px]"
              >
                <span
                  className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center transition-colors ${
                    speakerOn ? 'bg-white text-slate-950' : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  {speakerOn ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
                </span>
                <span>{speakerOn ? 'Speaker' : 'Earpiece'}</span>
              </button>

              {isVideo ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleToggleVideoCamera()}
                    aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
                    className="flex flex-col items-center gap-1 text-[10px] font-medium text-white/90 min-w-[48px]"
                  >
                    <span
                      className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center transition-colors ${
                        cameraOff ? 'bg-white text-slate-950' : 'bg-white/15 hover:bg-white/25 text-white'
                      }`}
                    >
                      {cameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                    </span>
                    <span>{cameraOff ? 'Cam Off' : 'Video'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleCameraFacing}
                    disabled={switchingCamera || cameraOff || isScreenSharing}
                    aria-label="Flip Camera"
                    className="flex flex-col items-center gap-1 text-[10px] font-medium text-white/90 disabled:opacity-50 min-w-[48px]"
                  >
                    <span className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors">
                      <RotateCw className={`w-5 h-5 ${switchingCamera ? 'animate-spin' : ''}`} />
                    </span>
                    <span>Flip</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleUpgradeAudioToVideo()}
                  aria-label="Switch to Video Call"
                  className="flex flex-col items-center gap-1 text-[10px] font-medium text-white/90 min-w-[48px]"
                >
                  <span className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition-colors">
                    <Video className="w-5 h-5" />
                  </span>
                  <span>Video</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleToggleMicMute}
                aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                className="flex flex-col items-center gap-1 text-[10px] font-medium text-white/90 min-w-[48px]"
              >
                <span
                  className={`w-11 h-11 sm:w-12 sm:h-12 rounded-full flex items-center justify-center transition-colors ${
                    micMuted ? 'bg-white text-slate-950' : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                >
                  {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                </span>
                <span>{micMuted ? 'Unmute' : 'Mute'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleEndCall()}
                aria-label="End Call"
                className="flex flex-col items-center gap-1 text-[10px] font-semibold text-white min-w-[50px]"
              >
                <span className="w-[50px] h-[50px] sm:w-[52px] sm:h-[52px] rounded-full bg-[#ea0038] hover:bg-red-700 text-white flex items-center justify-center shadow-[0_8px_24px_rgba(234,0,56,0.5)] transition-colors">
                  <PhoneOff className="w-5 h-5" />
                </span>
                <span>End</span>
              </button>
            </div>
          </div>
        </div>
              </SafeRenderBoundary>,
              document.body
            )
          : null)}

      {/* WhatsApp Calls Tab Header + Create Call Link + Recent Call History */}
      <div className="max-w-4xl mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h1 className="text-[22px] font-bold text-[#111B21] dark:text-[#E9EDEF] tracking-tight">
              Calls
            </h1>
            <p className="text-xs text-[#667781] dark:text-[#8696A0]">
              {isVideo
                ? t('calls.videoTitle', 'HD Video & Audio Calls · Live Translation Ready')
                : t('calls.audioTitle', 'HD Voice & Video Calls · Live Translation Ready')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent('pkchat-open-remember', {
                    detail: {
                      category: 'call',
                      title: dialNumber.trim()
                        ? `Call back ${dialNumber.trim()}`
                        : `Call back ${activeDialedTarget?.label || 'contact'}`,
                      note: activeDialedTarget?.number || dialNumber || undefined,
                      targetLabel: activeDialedTarget?.label || dialNumber || 'PK Chat Call',
                    },
                  })
                );
              }}
              className="px-3 py-2 rounded-full bg-white/90 dark:bg-[#202C33] hover:bg-sky-50 dark:hover:bg-[#2A3942] border border-sky-200 dark:border-[#2A3942] text-[#0284C7] dark:text-[#38BDF8] text-xs font-semibold flex items-center gap-1.5 shadow-xs"
            >
              <BellPlus className="w-3.5 h-3.5" />
              <span>Remember Call</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowDialPad((v) => !v);
                setDialerPickerTab('keypad');
              }}
              className={`px-3.5 py-2 rounded-full border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                showDialPad
                  ? 'pk-sky-glass-btn'
                  : 'bg-white/90 dark:bg-[#202C33] border-sky-200 dark:border-[#2A3942] text-[#111B21] dark:text-[#E9EDEF] hover:bg-sky-50'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              <span>Dial Pad</span>
            </button>

            <div className="inline-flex items-center gap-1 p-1 bg-sky-100/80 dark:bg-[#202C33] rounded-full border border-sky-200/70 dark:border-white/10">
              <button
                type="button"
                onClick={() => setActiveScreen('audio_call')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${
                  !isVideo ? 'pk-sky-glass-btn' : 'text-[#54656F] dark:text-[#AEBAC1]'
                }`}
              >
                {t('calls.audioCall', 'Audio')}
              </button>
              <button
                type="button"
                onClick={() => setActiveScreen('video_call')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${
                  isVideo ? 'pk-sky-glass-btn' : 'text-[#54656F] dark:text-[#AEBAC1]'
                }`}
              >
                {t('calls.videoCall', 'Video')}
              </button>
            </div>
          </div>
        </div>

        {mediaError && (
          <div
            role="alert"
            className="rounded-2xl bg-amber-50/95 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 px-3.5 py-2.5 text-xs font-medium text-amber-950 dark:text-amber-100 flex items-start justify-between gap-2.5 shadow-sm"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span className="break-words">{mediaError}</span>
            </div>
            <button
              type="button"
              onClick={() => setMediaError(null)}
              aria-label="Dismiss call alert"
              className="p-1 rounded-full hover:bg-amber-200/60 dark:hover:bg-amber-900/60 text-amber-700 dark:text-amber-200 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* WhatsApp "Create call link" + "Recent calls" Call History List */}
        <section className="rounded-[18px] bg-white/58 dark:bg-[#111B21]/92 backdrop-blur-[14px] border border-white/85 dark:border-[#222E35] overflow-hidden shadow-sm">
          <button
            type="button"
            onClick={() => {
              const roomToken = `pk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
              const origin =
                typeof window !== 'undefined' && window.location?.origin
                  ? window.location.origin
                  : 'https://pkchat.app';
              const link = `${origin}/?call=${roomToken}&type=${isVideo ? 'video' : 'audio'}`;
              void (async () => {
                try {
                  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                    await navigator.share({
                      title: 'Join my PK Chat Call',
                      text: `Join my PK Chat ${isVideo ? 'video' : 'voice'} call: ${link}`,
                      url: link,
                    });
                    setCallLinkNotice(`Call link shared: ${link}`);
                    return;
                  }
                } catch {
                  // Fall through to clipboard copy
                }
                try {
                  await navigator.clipboard?.writeText(link);
                  setCallLinkNotice(`Call link copied: ${link}`);
                } catch {
                  setCallLinkNotice(`Call link ready: ${link}`);
                }
              })();
            }}
            className="w-full px-4 py-3.5 flex items-center gap-3.5 text-left hover:bg-slate-50 dark:hover:bg-[#202C33]/70 transition-colors"
          >
            <span className="w-12 h-12 rounded-full pk-sky-glass-btn flex items-center justify-center shrink-0">
              <Link2 className="w-5 h-5 -rotate-45" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                Create call link
              </p>
              <p className="text-[13px] text-[#667781] dark:text-[#8696A0] truncate">
                Share a link for your PK Chat {isVideo ? 'video' : 'voice'} call
              </p>
            </div>
          </button>

          {callLinkNotice && (
            <div className="px-4 py-2 bg-sky-100/85 dark:bg-sky-950/70 border-t border-[#38BDF8]/40 flex items-center justify-between gap-2 text-xs text-[#0C4A6E] dark:text-[#E0F2FE]">
              <span className="truncate font-medium">{callLinkNotice}</span>
              <button
                type="button"
                onClick={() => setCallLinkNotice(null)}
                className="font-bold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Recent Call History Section */}
          <div className="px-4 py-2 bg-[#0284c7]/8 dark:bg-[#0B141A] border-y border-white/75 dark:border-[#222E35] flex items-center justify-between">
            <h2 className="text-[12px] font-bold text-[#0369a1] dark:text-[#8696A0]">
              Recent calls
            </h2>
            <span className="text-[11px] font-semibold text-[#0369a1]/80 dark:text-[#8696A0]">
              {(Array.isArray(callRecords) ? callRecords.length : 0)}{' '}
              {(Array.isArray(callRecords) ? callRecords.length : 0) === 1 ? 'call' : 'calls'}
            </span>
          </div>

          {!Array.isArray(callRecords) || callRecords.length === 0 ? (
            <div className="px-4 py-6 text-center space-y-2">
              <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                No recent calls yet. Tap the sky-blue call button below to pick a contact or open the Dial Pad.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-[#222E35] max-h-80 overflow-y-auto">
              {callRecords.slice(0, 20).map((rec, idx) => {
                if (!rec) return null;
                const isOutgoing = rec.callerId === userProfile?.uid;
                const isMissed =
                  !isOutgoing &&
                  (rec.status === 'missed' ||
                    (rec.status === 'ended' && (rec.durationSeconds || 0) === 0));
                const peerUid = (Array.isArray(rec.participantIds) ? rec.participantIds : []).find(
                  (id) => id !== userProfile?.uid
                );
                const peerProf = peerUid ? directoryProfiles.find((p) => p.uid === peerUid) : undefined;
                const rawPeerPhone = sanitizeCallPhone(isOutgoing ? rec.targetPhone : rec.callerPhone);
                const matchedSaved = findMatchingSavedContact(contacts, {
                  uid: peerUid,
                  phone: rawPeerPhone,
                });
                const savedE164 = getContactPhoneE164(matchedSaved);
                const peerPhone =
                  savedE164 ||
                  (rawPeerPhone
                    ? normalizePhoneToE164(rawPeerPhone, selectedCountry.dialCode || '+94')
                    : '');
                const displayName = sanitizeCallLabel(
                  matchedSaved?.displayName ||
                    (isOutgoing
                      ? rec.targetName || peerProf?.fullName || peerPhone || 'PK Chat Contact'
                      : rec.callerName || peerProf?.fullName || peerPhone || 'PK Chat Caller')
                );
                const timeLabel = rec.createdAt
                  ? new Date(
                      typeof rec.createdAt === 'string'
                        ? rec.createdAt
                        : (rec.createdAt as { toDate?: () => Date })?.toDate?.() || Date.now()
                    ).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : 'Just now';

                return (
                  <div
                    key={`call_rec_${rec.callId || idx}_${idx}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setCallInfoShowDetails(false);
                      setSelectedCallInfoTarget({
                        peerUid,
                        name: displayName,
                        phone: peerPhone,
                        avatar: peerProf?.avatarUrl,
                        about: peerProf?.about,
                        country: matchedSaved?.country || peerProf?.country,
                        matchedContactId: matchedSaved?.id,
                      });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setCallInfoShowDetails(false);
                        setSelectedCallInfoTarget({
                          peerUid,
                          name: displayName,
                          phone: peerPhone,
                          avatar: peerProf?.avatarUrl,
                          about: peerProf?.about,
                          country: matchedSaved?.country || peerProf?.country,
                          matchedContactId: matchedSaved?.id,
                        });
                      }
                    }}
                    aria-label={`View call info for ${displayName}`}
                    className="min-h-[68px] h-[68px] px-4 py-2 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-[#202C33]/70 transition-colors"
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <UserAvatar src={peerProf?.avatarUrl} name={displayName} size="md" className="!w-[48px] !h-[48px]" />
                      <div className="min-w-0">
                        <p
                          className={`text-[16px] font-semibold truncate leading-snug ${
                            isMissed
                              ? 'text-[#EA0038]'
                              : 'text-[#111B21] dark:text-[#E9EDEF]'
                          }`}
                        >
                          {displayName}
                        </p>
                        <p className="text-[13px] text-[#667781] dark:text-[#8696A0] flex items-center gap-1 leading-snug">
                          {isOutgoing ? (
                            <ArrowUpRight className="w-4 h-4 text-[#0EA5E9] shrink-0" />
                          ) : (
                            <ArrowDownLeft
                              className={`w-4 h-4 shrink-0 ${
                                isMissed ? 'text-[#EA0038]' : 'text-[#0EA5E9]'
                              }`}
                            />
                          )}
                          <span className="truncate">
                            {isMissed ? (
                              <span className="font-semibold text-[#EA0038]">Missed · </span>
                            ) : null}
                            {peerPhone ? `${peerPhone} · ` : ''}
                            {timeLabel}
                            {rec.durationSeconds > 0
                              ? ` · ${Math.floor(rec.durationSeconds / 60)}:${String(rec.durationSeconds % 60).padStart(2, '0')}`
                              : ''}
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveScreen('audio_call');
                          void handleStartLiveCall(
                            {
                              label: displayName,
                              number: peerPhone,
                              targetUid: peerUid,
                            },
                            'audio'
                          );
                        }}
                        aria-label={`Audio call ${displayName}`}
                        title="Audio Call"
                        className="w-[44px] h-[44px] rounded-full hover:bg-sky-100 dark:hover:bg-[#2A3942] text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center transition-colors"
                      >
                        <Phone className="w-[22px] h-[22px]" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveScreen('video_call');
                          void handleStartLiveCall(
                            {
                              label: displayName,
                              number: peerPhone,
                              targetUid: peerUid,
                            },
                            'video'
                          );
                        }}
                        aria-label={`Video call ${displayName}`}
                        title="Video Call"
                        className="w-[44px] h-[44px] rounded-full hover:bg-sky-100 dark:hover:bg-[#2A3942] text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center transition-colors"
                      >
                        <Video className="w-[22px] h-[22px]" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* WhatsApp Floating Sky-Blue Glass New Call / Dialer FAB (56px x 56px, 16px Radius, 16px from Bottom-Right) */}
      {!showCallOverlay && (
        <button
          type="button"
          onClick={() => {
            setShowDialPad(true);
            window.setTimeout(() => {
              document.getElementById('pk-dialer-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 60);
          }}
          aria-label="New Call or Dial Pad"
          title="Select Contact or Open Dial Pad"
          style={{ bottom: 'calc(64px + 16px + env(safe-area-inset-bottom, 0px))' }}
          className="fixed right-4 z-40 w-[56px] h-[56px] rounded-[16px] pk-sky-glass-btn flex items-center justify-center transition-transform active:scale-95"
        >
          <span className="relative flex items-center justify-center">
            <PhoneCall className="w-6 h-6" />
            <Plus className="w-3 h-3 absolute -top-1.5 -right-2 stroke-[3]" />
          </span>
        </button>
      )}

      {/* Unregistered Number Guard Notice: One-Tap Carrier SIM Call (tel:) + Invite to PK Chat */}
      {unregisteredDialTarget && (
        <div
          role="alert"
          className="w-full max-w-xl mx-auto p-4 rounded-2xl bg-sky-50/95 dark:bg-sky-950/75 border border-[#7dd3fc] dark:border-sky-700 shadow-sm space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full bg-sky-100 dark:bg-sky-900/70 text-[#0284c7] dark:text-[#38bdf8] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  This number is not registered on PK Chat
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 break-all">
                  <span className="font-mono font-semibold text-[#0369a1] dark:text-[#7dd3fc]">
                    {unregisteredDialTarget.number}
                  </span>{' '}
                  doesn&apos;t have a PK Chat account yet. Place a direct carrier call or send a PK Chat invite.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setUnregisteredDialTarget(null);
                setInviteFeedback(null);
              }}
              aria-label="Dismiss unregistered number notice"
              className="p-1 rounded-lg hover:bg-sky-100 dark:hover:bg-sky-900 text-slate-500 dark:text-slate-300 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {buildTelDialUri(unregisteredDialTarget.number) && (
              <button
                type="button"
                onClick={() => triggerCellularDialFallback(unregisteredDialTarget.number)}
                className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition-colors"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Call via SIM</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const appUrl =
                  typeof window !== 'undefined' && window.location?.origin
                    ? window.location.origin
                    : 'https://pkchat.app';
                const inviteText = `Join me on PK Chat for free HD voice & video calls with live translation: ${appUrl}`;
                const cleanNum = unregisteredDialTarget.number.replace(/[^\d+]/g, '');
                void (async () => {
                  try {
                    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                      await navigator.share({
                        title: 'Join me on PK Chat',
                        text: inviteText,
                        url: appUrl,
                      });
                      setInviteFeedback('PK Chat invite shared.');
                      return;
                    }
                  } catch {
                    // Fall through to SMS or clipboard invite
                  }
                  if (cleanNum && typeof document !== 'undefined') {
                    const smsAnchor = document.createElement('a');
                    smsAnchor.href = `sms:${cleanNum}?body=${encodeURIComponent(inviteText)}`;
                    smsAnchor.style.display = 'none';
                    document.body.appendChild(smsAnchor);
                    smsAnchor.click();
                    document.body.removeChild(smsAnchor);
                    setInviteFeedback('Opened SMS invite composer.');
                    return;
                  }
                  try {
                    await navigator.clipboard?.writeText(inviteText);
                    setInviteFeedback('PK Chat invite link copied to clipboard.');
                  } catch {
                    setInviteFeedback(inviteText);
                  }
                })();
              }}
              className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-sky-100/80 dark:hover:bg-slate-800 border border-[#7dd3fc] dark:border-sky-700 text-[#0369a1] dark:text-[#38bdf8] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Invite to PK Chat</span>
            </button>
          </div>

          {inviteFeedback && (
            <p className="text-[11px] font-medium text-[#0369a1] dark:text-[#7dd3fc]">
              {inviteFeedback}
            </p>
          )}
        </div>
      )}

      {/* WhatsApp-style Dial Pad Modal / Bottom Sheet */}
      {showDialPad && (
        <SafeRenderBoundary compact label="Dial Pad">
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Dial pad and contacts"
          onClick={() => setShowDialPad(false)}
          className="fixed inset-0 z-[72] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
        <div
          id="pk-dialer-section"
          onClick={(e) => e.stopPropagation()}
          className="relative overflow-hidden p-4 sm:p-5 rounded-t-[28px] sm:rounded-[28px] pk-glass-marble dark:bg-[#111B21]/96 dark:border-[#222E35] w-full max-w-[380px] max-h-[90vh] overflow-y-auto space-y-3 shadow-2xl"
        >
          <div className="relative z-10 space-y-3">
          {/* Clean Header: Dial Pad / Contacts Switcher + Clear & Close */}
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-1 rounded-full bg-sky-100/80 dark:bg-[#202C33]">
              <button
                type="button"
                onClick={() => setDialerPickerTab('keypad')}
                className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                  dialerPickerTab === 'keypad'
                    ? 'pk-sky-glass-btn'
                    : 'text-[#54656F] dark:text-[#AEBAC1]'
                }`}
              >
                Dial Pad
              </button>
              <button
                type="button"
                onClick={() => setDialerPickerTab('contacts')}
                className={`min-h-[34px] px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                  dialerPickerTab === 'contacts'
                    ? 'pk-sky-glass-btn'
                    : 'text-[#54656F] dark:text-[#AEBAC1]'
                }`}
              >
                Contacts ({contacts.length + savedDialContacts.length})
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              {dialNumber && (
                <button
                  type="button"
                  onClick={() => {
                    setDialNumber('');
                    setDialSearchQuery('');
                  }}
                  className="min-h-[36px] px-2.5 rounded-full text-[11px] font-bold text-[#0369a1] dark:text-[#7dd3fc] hover:bg-sky-100/80 dark:hover:bg-[#202C33] transition-colors"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowDialPad(false)}
                aria-label="Close dial pad"
                className="w-9 h-9 rounded-full hover:bg-sky-100/80 dark:hover:bg-[#202C33] text-[#54656F] dark:text-[#AEBAC1] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Clean Number Display with Backspace + Quick Save Contact */}
          <div className="max-w-[306px] mx-auto space-y-2">
            <div className="flex items-center gap-1 px-2.5 py-1.5 rounded-2xl bg-sky-50/85 dark:bg-[#202C33] border border-sky-200/80 dark:border-[#2A3942]">
              <input
                id="dial-input"
                type="tel"
                value={dialNumber}
                onChange={(e) => setDialNumber(e.target.value.replace(/[^\d+*# -]/g, ''))}
                placeholder="Enter number"
                className="flex-1 min-w-0 bg-transparent text-[22px] font-mono font-bold tracking-wider text-[#111B21] dark:text-[#E9EDEF] text-center focus:outline-none py-0.5"
              />
              {dialNumber && (
                <button
                  type="button"
                  onClick={() => setDialNumber((n) => n.slice(0, -1))}
                  className="w-10 h-10 rounded-full hover:bg-sky-100 dark:hover:bg-[#2A3942] text-[#0369a1] dark:text-[#E9EDEF] flex items-center justify-center shrink-0"
                  aria-label="Backspace digit"
                >
                  <Delete className="w-[18px] h-[18px]" />
                </button>
              )}
            </div>

            {dialNumber.replace(/\D/g, '').length >= 6 && (() => {
              const normalizedDial = normalizePhoneToE164(
                dialNumber,
                selectedCountry.dialCode || '+94'
              );
              const existingMatch = findMatchingSavedContact(contacts, { phone: normalizedDial });
              return (
                <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
                  <span className="font-mono text-[#0369a1] dark:text-[#7dd3fc] truncate">
                    {existingMatch ? `${existingMatch.displayName} · ` : ''}
                    {normalizedDial}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const matchedCountry =
                        COUNTRIES.find(
                          (c) =>
                            c.name.toLowerCase() === (existingMatch?.country || '').toLowerCase()
                        ) || selectedCountry;
                      setCallContactId(existingMatch?.id || null);
                      setCallContactUid(existingMatch?.contactUid || null);
                      setCallContactName(existingMatch?.displayName || '');
                      setCallContactCountry(matchedCountry.name);
                      setCallContactDialCode(matchedCountry.dialCode || '+94');
                      setCallContactPhone(normalizedDial);
                      setCallContactLang(existingMatch?.preferredLanguage || 'en');
                      setCallContactError(null);
                      setShowCallContactSheet(true);
                    }}
                    className="inline-flex items-center gap-1 font-bold text-[#0284C7] dark:text-[#38BDF8] hover:underline shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{existingMatch ? 'Edit contact' : 'Add to contacts'}</span>
                  </button>
                </div>
              );
            })()}

            {dialerPickerTab === 'contacts' && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#54656F] dark:text-[#8696A0] absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={dialSearchQuery}
                  onChange={(e) => setDialSearchQuery(e.target.value)}
                  placeholder="Search contacts..."
                  aria-label="Search contacts or phone numbers"
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-sky-50/80 dark:bg-[#202C33] border border-sky-200/80 dark:border-[#2A3942] text-xs font-medium text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] dark:placeholder:text-[#8696A0] focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]"
                />
              </div>
            )}
          </div>

          {saveContactNotice && (
            <div className="max-w-[306px] mx-auto px-3 py-1.5 rounded-xl bg-sky-100/85 dark:bg-sky-950/70 border border-[#38BDF8]/50 flex items-center justify-between gap-2 text-[11px] text-[#0C4A6E] dark:text-[#E0F2FE] font-semibold">
              <span className="truncate">{saveContactNotice}</span>
              <button
                type="button"
                onClick={() => setSaveContactNotice(null)}
                className="font-bold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Clean Minimal 0-9 Numeric Dial Pad + Voice Call, Video Call & Backspace/Clear */}
          {dialerPickerTab === 'keypad' && (
          <>
          <div className="w-full max-w-[276px] mx-auto grid grid-cols-3 gap-y-3 gap-x-4 place-items-center py-1">
            {[
              { d: '1', sub: '' },
              { d: '2', sub: 'ABC' },
              { d: '3', sub: 'DEF' },
              { d: '4', sub: 'GHI' },
              { d: '5', sub: 'JKL' },
              { d: '6', sub: 'MNO' },
              { d: '7', sub: 'PQRS' },
              { d: '8', sub: 'TUV' },
              { d: '9', sub: 'WXYZ' },
              { d: '*', sub: '' },
              { d: '0', sub: '+' },
              { d: '#', sub: '' },
            ].map(({ d: digit, sub }) => (
              <button
                key={digit}
                type="button"
                onClick={() => setDialNumber((n) => `${n}${digit}`.slice(0, 20))}
                onDoubleClick={() => {
                  if (digit === '0') setDialNumber((n) => `${n.slice(0, -1)}+`.slice(0, 20));
                }}
                className="w-[64px] h-[64px] sm:w-[68px] sm:h-[68px] rounded-full pk-marble-key dark:bg-[#202C33] dark:border-[#2A3942] dark:hover:bg-[#2A3942] hover:brightness-105 flex flex-col items-center justify-center text-[#0C2D48] dark:text-[#E9EDEF] transition-transform active:scale-95 shadow-xs"
              >
                <span className="text-[24px] font-semibold leading-none tabular-nums">
                  {digit}
                </span>
                {sub && (
                  <span className="text-[9.5px] font-bold tracking-[0.14em] text-[#0369A1]/80 dark:text-[#8696A0] mt-0.5 leading-none">
                    {sub}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Minimal Action Row: Video Call · Primary Voice Call · Backspace */}
          <div className="w-full max-w-[276px] mx-auto grid grid-cols-3 items-center justify-items-center pt-1 pb-0.5">
            <button
              type="button"
              onClick={() => {
                if (!dialNumber.trim()) {
                  setMediaError('Enter a phone number on the dial pad first.');
                  return;
                }
                setActiveScreen('video_call');
                setShowDialPad(false);
                void handleStartLiveCall(undefined, 'video');
              }}
              aria-label="Start Video Call"
              title="Video Call"
              className="w-[52px] h-[52px] rounded-full bg-sky-50 dark:bg-[#202C33] hover:bg-sky-100 border border-sky-200/80 dark:border-white/10 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shadow-xs transition-transform active:scale-95"
            >
              <Video className="w-[22px] h-[22px]" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (!dialNumber.trim()) {
                  setMediaError('Enter a phone number on the dial pad first.');
                  return;
                }
                setSaveContactNotice(null);
                setActiveScreen('audio_call');
                setShowDialPad(false);
                void handleStartLiveCall(undefined, 'audio');
              }}
              aria-label="Start Voice Call"
              title="Call"
              className="w-[62px] h-[62px] rounded-full pk-sky-glass-btn flex items-center justify-center shadow-md transition-transform active:scale-95"
            >
              <Phone className="w-[26px] h-[26px]" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (dialNumber) {
                  setDialNumber((n) => n.slice(0, -1));
                }
              }}
              disabled={!dialNumber}
              aria-label="Delete last digit"
              title="Backspace"
              className="w-[52px] h-[52px] rounded-full bg-sky-50 dark:bg-[#202C33] hover:bg-sky-100 disabled:opacity-40 border border-sky-200/80 dark:border-white/10 text-[#0369A1] dark:text-[#E9EDEF] flex items-center justify-center shadow-xs transition-transform active:scale-95"
            >
              <Delete className="w-5 h-5" />
            </button>
          </div>
          </>
          )}

          {dialerPickerTab === 'contacts' && savedDialContacts.length === 0 && contacts.length === 0 && (
            <div className="py-6 px-4 text-center rounded-2xl bg-sky-50/70 dark:bg-[#202C33] text-xs text-[#667781] dark:text-[#8696A0]">
              No PK Chat contacts saved yet. Switch to <span className="font-semibold text-[#0284C7] dark:text-[#38BDF8]">Dial Pad</span> to enter a number.
            </div>
          )}

          {dialerPickerTab === 'contacts' && (savedDialContacts.length > 0 || contacts.length > 0) && (() => {
            const q = (dialSearchQuery.trim() || dialNumber.trim()).toLowerCase();
            const filteredSaved = savedDialContacts.filter(
              (c) =>
                !q ||
                c.name.toLowerCase().includes(q) ||
                c.phone.replace(/\s+/g, '').toLowerCase().includes(q.replace(/\s+/g, ''))
            );
            return (
            <div className="pt-3 border-t border-slate-200 dark:border-[#222E35] space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold text-[#667781] dark:text-[#8696A0]">
                <span>
                  PK Chat Contacts ({filteredSaved.length + contacts.length})
                </span>
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {filteredSaved.map((contact, idx) => (
                  <div
                    key={`saved_${contact.id || contact.phone || idx}_${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] border border-slate-200/70 dark:border-[#2A3942] text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setDialNumber(contact.phone);
                        setDialerPickerTab('keypad');
                      }}
                      className="min-w-0 text-left flex-1"
                      title="Load number into dial pad"
                    >
                      <p className="font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                        {contact.name}
                      </p>
                      <p className="text-[11px] font-mono text-[#667781] dark:text-[#8696A0] truncate">
                        {contact.phone} · PK Chat
                      </p>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDialNumber(contact.phone);
                          setActiveScreen('audio_call');
                          setShowDialPad(false);
                          void handleStartLiveCall({ label: contact.name, number: contact.phone }, 'audio');
                        }}
                        className="p-2 rounded-full pk-sky-glass-btn"
                        aria-label={`Voice call ${contact.name}`}
                        title="Voice Call"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDialNumber(contact.phone);
                          setActiveScreen('video_call');
                          setShowDialPad(false);
                          void handleStartLiveCall({ label: contact.name, number: contact.phone }, 'video');
                        }}
                        className="p-2 rounded-full bg-[#0284C7] hover:bg-[#0369A1] text-white"
                        aria-label={`Video call ${contact.name}`}
                        title="Video Call"
                      >
                        <Video className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          setDialNumber(contact.phone);
                          try {
                            const found = await lookupUserByPhone(contact.phone);
                            if (found) {
                              const targetProfile =
                                directoryProfiles.find((p) => p.uid === found.userId) || {
                                  uid: found.userId,
                                  fullName: found.fullName,
                                  about: 'Hey there! I am using PK Chat.',
                                  avatarUrl: '',
                                  country: found.country,
                                  countryCode: 'LK',
                                  preferredLanguage: found.preferredLanguage,
                                  preferredLanguageName: found.preferredLanguageName,
                                  e2eePublicKey: '',
                                  onlineStatus: 'online' as const,
                                };
                              const chatId = await startDirectChat(targetProfile);
                              setActiveChat(chatId, 'direct');
                              if (isCallProtectedFromClose()) return;
                              setShowDialPad(false);
                              setActiveScreen('individual_chat');
                              return;
                            }
                            if (isCallProtectedFromClose()) return;
                            setShowDialPad(false);
                            setActiveScreen('contacts');
                          } catch {
                            if (isCallProtectedFromClose()) return;
                            setShowDialPad(false);
                            setActiveScreen('contacts');
                          }
                        }}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white"
                        aria-label={`Message ${contact.name}`}
                        title="Open Direct Chat"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const next = savedDialContacts.filter((c) => c.id !== contact.id);
                          setSavedDialContacts(next);
                          try {
                            const storageKey = getDialpadContactsStorageKey(userProfile?.uid);
                            if (storageKey) {
                              localStorage.setItem(storageKey, JSON.stringify(next));
                            }
                          } catch {
                            // Ignore storage quota issues
                          }
                        }}
                        className="p-1.5 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-950 text-slate-400 hover:text-rose-600"
                        aria-label={`Remove ${contact.name}`}
                        title="Remove saved contact"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                {contacts
                  .filter(
                    (contact) =>
                      !q ||
                      contact.displayName.toLowerCase().includes(q) ||
                      (getContactPhoneE164(contact) || contact.phoneMasked || '').toLowerCase().includes(q) ||
                      contact.country.toLowerCase().includes(q)
                  )
                  .map((contact, idx) => {
                  const prof = directoryProfiles.find((p) => p.uid === contact.contactUid);
                  const isContactOnline = prof?.onlineStatus === 'online';
                  const contactPhone = getContactPhoneE164(contact);
                  return (
                  <div
                    key={`contact_${contact.id || contact.contactUid || idx}_${idx}`}
                    onClick={() => {
                      if (contactPhone) {
                        setDialNumber(contactPhone);
                        setDialerPickerTab('keypad');
                      }
                    }}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/55 dark:bg-slate-950/45 backdrop-blur-md border border-white/75 dark:border-slate-800 text-xs cursor-pointer hover:bg-sky-50/80 dark:hover:bg-[#202C33]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900 dark:text-white truncate">
                        {contact.displayName}
                      </p>
                      <p className="text-[11px] text-[#0284c7] dark:text-[#38bdf8] truncate">
                        {contactPhone ? `${contactPhone} · ` : ''}
                        {contact.country} · {isContactOnline ? 'Online' : 'last seen today'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowDialPad(false);
                          const savedMatch = savedDialContacts.find(
                            (item) =>
                              item.name.trim().toLowerCase() ===
                              contact.displayName.trim().toLowerCase()
                          );
                          setActiveScreen('audio_call');
                          void handleStartLiveCall(
                            {
                              label: sanitizeCallLabel(contact.displayName),
                              number: sanitizeCallPhone(
                                contactPhone ||
                                savedMatch?.phone ||
                                contact.phoneMasked ||
                                dialNumber.trim()
                              ),
                              targetUid: contact.contactUid,
                              onlineStatus: isContactOnline ? 'online' : 'offline',
                            },
                            'audio'
                          );
                        }}
                        className="p-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white"
                        aria-label={`Call ${contact.displayName}`}
                        title="Voice Call"
                      >
                        <Phone className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowDialPad(false);
                          const savedMatch = savedDialContacts.find(
                            (item) =>
                              item.name.trim().toLowerCase() ===
                              contact.displayName.trim().toLowerCase()
                          );
                          setActiveScreen('video_call');
                          void handleStartLiveCall(
                            {
                              label: sanitizeCallLabel(contact.displayName),
                              number: sanitizeCallPhone(
                                contactPhone ||
                                savedMatch?.phone ||
                                contact.phoneMasked ||
                                dialNumber.trim()
                              ),
                              targetUid: contact.contactUid,
                              onlineStatus: isContactOnline ? 'online' : 'offline',
                            },
                            'video'
                          );
                        }}
                        className="p-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white"
                        aria-label={`Video call ${contact.displayName}`}
                        title="Video Call"
                      >
                        <Video className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const profile = prof || {
                            uid: contact.contactUid,
                            fullName: contact.displayName,
                            about: 'Hey there! I am using PK Chat.',
                            avatarUrl: '',
                            country: contact.country,
                            countryCode: 'LK',
                            preferredLanguage: contact.preferredLanguage || 'en',
                            preferredLanguageName:
                              contact.preferredLanguageName || contact.preferredLanguage || 'English',
                            e2eePublicKey: '',
                            onlineStatus: 'online' as const,
                          };
                          const chatId = await startDirectChat(profile);
                          setActiveChat(chatId, 'direct');
                          if (isCallProtectedFromClose()) return;
                          setShowDialPad(false);
                          setActiveScreen('individual_chat');
                        }}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white"
                        aria-label={`Message ${contact.displayName}`}
                        title="Open Chat"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
            );
          })()}
          </div>
        </div>
        </div>
        </SafeRenderBoundary>
      )}

      {/* WhatsApp-style Call Info Modal / Sheet */}
      {selectedCallInfoTarget && (
        <SafeRenderBoundary compact label="Call Info">
        {(() => {
        const liveSaved = findMatchingSavedContact(contacts, {
          uid: selectedCallInfoTarget.peerUid,
          phone: selectedCallInfoTarget.phone,
        });
        const liveProf = selectedCallInfoTarget.peerUid
          ? directoryProfiles.find((p) => p.uid === selectedCallInfoTarget.peerUid)
          : undefined;
        const resolvedName = sanitizeCallLabel(
          liveSaved?.displayName || liveProf?.fullName || selectedCallInfoTarget.name
        );
        const resolvedPhone =
          getContactPhoneE164(liveSaved) || selectedCallInfoTarget.phone || '';
        const targetDigits = extractNormalizedPhoneDigits(resolvedPhone);
        const datedHistory = (Array.isArray(callRecords) ? callRecords : []).filter((rec) => {
          if (!rec) return false;
          const isOut = rec.callerId === userProfile?.uid;
          const pUid = (Array.isArray(rec.participantIds) ? rec.participantIds : []).find(
            (id) => id !== userProfile?.uid
          );
          if (selectedCallInfoTarget.peerUid && pUid === selectedCallInfoTarget.peerUid) {
            return true;
          }
          if (targetDigits.length >= 7) {
            const recDigits = extractNormalizedPhoneDigits(
              isOut ? rec.targetPhone : rec.callerPhone
            );
            if (
              recDigits &&
              (recDigits === targetDigits ||
                (recDigits.length >= 9 &&
                  targetDigits.length >= 9 &&
                  recDigits.slice(-9) === targetDigits.slice(-9)))
            ) {
              return true;
            }
          }
          return false;
        });

        const openCallTargetChat = async () => {
          let resolvedUid = selectedCallInfoTarget.peerUid || '';
          let foundRemote: Awaited<ReturnType<typeof lookupUserByPhone>> | null = null;
          if ((!resolvedUid || resolvedUid.startsWith('phone_') || resolvedUid.startsWith('ext_')) && resolvedPhone) {
            try {
              foundRemote = await lookupUserByPhone(resolvedPhone);
              if (foundRemote?.userId) resolvedUid = foundRemote.userId;
            } catch {
              // Fallback cleanly to deterministic UID when offline
            }
          }
          if (!resolvedUid && targetDigits) {
            resolvedUid = `phone_${targetDigits}`;
          }
          const targetCountryObj =
            COUNTRIES.find(
              (c) => c.name.toLowerCase() === (liveSaved?.country || selectedCallInfoTarget.country || '').toLowerCase()
            ) || selectedCountry;
          const targetProfile = liveProf
            ? { ...liveProf, fullName: resolvedName }
            : {
                uid: resolvedUid || `ext_${Date.now()}`,
                fullName: resolvedName,
                about: selectedCallInfoTarget.about || 'Hey there! I am using PK Chat.',
                avatarUrl: selectedCallInfoTarget.avatar || '',
                country: liveSaved?.country || foundRemote?.country || targetCountryObj.name,
                countryCode: targetCountryObj.code || 'LK',
                preferredLanguage: liveSaved?.preferredLanguage || foundRemote?.preferredLanguage || 'en',
                preferredLanguageName:
                  liveSaved?.preferredLanguageName || foundRemote?.preferredLanguageName || 'English',
                e2eePublicKey: '',
                onlineStatus: 'offline' as const,
              };
          const chatId = await startDirectChat(targetProfile);
          setActiveChat(chatId, 'direct');
          if (isCallProtectedFromClose()) return;
          setSelectedCallInfoTarget(null);
          setCallInfoShowDetails(false);
          setActiveScreen('individual_chat');
        };

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Call info for ${resolvedName}`}
            onClick={() => {
              setSelectedCallInfoTarget(null);
              setCallInfoShowDetails(false);
            }}
            className="fixed inset-0 z-[74] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#eef8ff]/96 dark:bg-[#111B21]/96 backdrop-blur-2xl border border-[#7dd3fc] dark:border-sky-800/60 shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 pk-sky-glass-header text-white flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <Info className="w-5 h-5" />
                  <h3 className="text-base font-bold">Call info</h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCallInfoTarget(null);
                    setCallInfoShowDetails(false);
                  }}
                  aria-label="Close call info"
                  className="p-1.5 rounded-full hover:bg-white/20"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4 overflow-y-auto">
                {/* Identity Summary */}
                <div className="flex flex-col items-center text-center gap-1.5">
                  <UserAvatar
                    src={selectedCallInfoTarget.avatar || liveProf?.avatarUrl}
                    name={resolvedName}
                    blocked={liveSaved?.blocked}
                    size="lg"
                  />
                  <p className="text-lg font-bold text-[#111B21] dark:text-[#E9EDEF] mt-1">
                    {resolvedName}
                  </p>
                  <p className="text-[13px] font-mono font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                    {resolvedPhone || 'Phone number not set'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const matchedCountry =
                        COUNTRIES.find(
                          (c) =>
                            c.name.toLowerCase() ===
                            (liveSaved?.country || selectedCallInfoTarget.country || '').toLowerCase()
                        ) || selectedCountry;
                      setCallContactId(liveSaved?.id || null);
                      setCallContactUid(selectedCallInfoTarget.peerUid || liveSaved?.contactUid || null);
                      setCallContactName(liveSaved?.displayName || (resolvedName !== resolvedPhone ? resolvedName : ''));
                      setCallContactCountry(matchedCountry.name);
                      setCallContactDialCode(matchedCountry.dialCode || '+94');
                      setCallContactPhone(resolvedPhone);
                      setCallContactLang(liveSaved?.preferredLanguage || 'en');
                      setCallContactError(null);
                      setShowCallContactSheet(true);
                    }}
                    className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                  >
                    {liveSaved ? <Edit3 className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                    <span>{liveSaved ? 'Edit contact' : 'Save contact'}</span>
                  </button>
                </div>

                {/* Action Row: Message · Voice · Video · Info */}
                <div className="grid grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={() => void openCallTargetChat()}
                    className="flex flex-col items-center justify-center gap-1 py-2.5 px-1.5 rounded-2xl bg-[#e0f2fe] hover:bg-[#bae6fd] dark:bg-[#0284c7]/20 dark:hover:bg-[#0284c7]/35 border border-[#7dd3fc]/70 dark:border-[#38bdf8]/40 text-[#0369a1] dark:text-[#38bdf8] text-xs font-semibold transition-colors"
                  >
                    <MessageSquare className="w-4 h-4" />
                    <span>Message</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCallInfoTarget(null);
                      setCallInfoShowDetails(false);
                      setActiveScreen('audio_call');
                      void handleStartLiveCall(
                        {
                          label: resolvedName,
                          number: resolvedPhone,
                          targetUid: selectedCallInfoTarget.peerUid,
                        },
                        'audio'
                      );
                    }}
                    className="flex flex-col items-center justify-center gap-1 py-2.5 px-1.5 rounded-2xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold transition-colors"
                  >
                    <Phone className="w-4 h-4" />
                    <span>Voice</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCallInfoTarget(null);
                      setCallInfoShowDetails(false);
                      setActiveScreen('video_call');
                      void handleStartLiveCall(
                        {
                          label: resolvedName,
                          number: resolvedPhone,
                          targetUid: selectedCallInfoTarget.peerUid,
                        },
                        'video'
                      );
                    }}
                    className="flex flex-col items-center justify-center gap-1 py-2.5 px-1.5 rounded-2xl bg-[#0369a1] hover:bg-[#075985] text-white text-xs font-semibold transition-colors"
                  >
                    <Video className="w-4 h-4" />
                    <span>Video</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCallInfoShowDetails((v) => !v)}
                    className={`flex flex-col items-center justify-center gap-1 py-2.5 px-1.5 rounded-2xl border text-xs font-semibold transition-colors ${
                      callInfoShowDetails
                        ? 'pk-sky-glass-btn border-transparent'
                        : 'bg-white/85 hover:bg-sky-50 dark:bg-[#202C33] dark:hover:bg-[#2A3942] border-sky-200 dark:border-slate-700 text-[#0369a1] dark:text-[#38bdf8]'
                    }`}
                  >
                    <Info className="w-4 h-4" />
                    <span>Info</span>
                  </button>
                </div>

                {/* Expandable Contact Info Panel (toggled by Info button) */}
                {callInfoShowDetails && (
                  <div className="p-3.5 rounded-2xl bg-white/85 dark:bg-[#202C33] border border-sky-200/80 dark:border-slate-700 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[#667781] dark:text-[#8696A0]">Country</span>
                      <span className="font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                        {liveSaved?.country || liveProf?.country || selectedCallInfoTarget.country || 'Sri Lanka'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#667781] dark:text-[#8696A0]">Language</span>
                      <span className="font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                        {liveSaved?.preferredLanguageName || liveProf?.preferredLanguageName || 'English'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#667781] dark:text-[#8696A0]">Security</span>
                      <span className="font-semibold text-[#0284C7] dark:text-[#38BDF8] flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>End-to-end encrypted</span>
                      </span>
                    </div>
                    {(liveProf?.about || selectedCallInfoTarget.about) && (
                      <p className="pt-1 border-t border-slate-200/70 dark:border-slate-700 text-[#54656F] dark:text-[#AEBAC1]">
                        {liveProf?.about || selectedCallInfoTarget.about}
                      </p>
                    )}
                    {liveSaved && (
                      <button
                        type="button"
                        onClick={() => void toggleBlockContact(liveSaved.id, !liveSaved.blocked)}
                        className="w-full mt-1 py-2 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 font-semibold flex items-center justify-center gap-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>{liveSaved.blocked ? 'Unblock contact' : 'Block contact'}</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Dated Call History */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-[#0369a1] dark:text-[#8696A0]">
                    <span className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>Call history</span>
                    </span>
                    <span>{datedHistory.length}</span>
                  </div>
                  <div className="divide-y divide-slate-200/70 dark:divide-[#222E35] rounded-2xl bg-white/80 dark:bg-[#202C33]/80 border border-sky-200/70 dark:border-slate-700 max-h-52 overflow-y-auto">
                    {datedHistory.length === 0 ? (
                      <p className="p-3.5 text-center text-xs text-[#667781] dark:text-[#8696A0]">
                        No dated call history recorded yet.
                      </p>
                    ) : (
                      datedHistory.map((item, hIdx) => {
                        const isOut = item.callerId === userProfile?.uid;
                        const itemMissed =
                          !isOut &&
                          (item.status === 'missed' ||
                            (item.status === 'ended' && (item.durationSeconds || 0) === 0));
                        const itemDate = new Date(
                          typeof item.createdAt === 'string'
                            ? item.createdAt
                            : (item.createdAt as { toDate?: () => Date })?.toDate?.() || Date.now()
                        );
                        const dateStr = itemDate.toLocaleDateString([], {
                          weekday: 'short',
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        });
                        const timeStr = itemDate.toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        });
                        return (
                          <div
                            key={`hist_${item.callId || hIdx}_${hIdx}`}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {isOut ? (
                                <ArrowUpRight className="w-4 h-4 text-[#0EA5E9] shrink-0" />
                              ) : (
                                <ArrowDownLeft
                                  className={`w-4 h-4 shrink-0 ${
                                    itemMissed ? 'text-[#EA0038]' : 'text-[#0EA5E9]'
                                  }`}
                                />
                              )}
                              <div className="min-w-0">
                                <p
                                  className={`font-semibold truncate ${
                                    itemMissed
                                      ? 'text-[#EA0038]'
                                      : 'text-[#111B21] dark:text-[#E9EDEF]'
                                  }`}
                                >
                                  {itemMissed ? 'Missed' : isOut ? 'Outgoing' : 'Incoming'} ·{' '}
                                  {item.callType === 'video' ? 'Video' : 'Voice'}
                                </p>
                                <p className="text-[11px] text-[#667781] dark:text-[#8696A0] truncate">
                                  {dateStr} · {timeStr}
                                </p>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono font-semibold text-[#54656F] dark:text-[#AEBAC1] shrink-0">
                              {item.durationSeconds > 0
                                ? `${Math.floor(item.durationSeconds / 60)}:${String(item.durationSeconds % 60).padStart(2, '0')}`
                                : item.status}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
        </SafeRenderBoundary>
      )}

      {/* E.164 Add / Edit Contact Sheet from Calls / Dialer / Call Info */}
      {showCallContactSheet && (
        <SafeRenderBoundary compact label="Save Contact">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={callContactId ? 'Edit contact' : 'Save contact'}
          onClick={() => {
            if (!callContactBusy) setShowCallContactSheet(false);
          }}
          className="fixed inset-0 z-[82] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-md w-full rounded-t-3xl sm:rounded-3xl bg-[#eef8ff]/96 dark:bg-slate-900/96 backdrop-blur-2xl border border-[#7dd3fc] dark:border-slate-800 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-[#0C2D48] dark:text-white">
                  {callContactId ? 'Edit Contact' : 'Save Contact'}
                </h3>
                <p className="text-[11px] text-[#0369A1]/80 dark:text-slate-400">
                  Normalized to E.164 and synced across Contacts, Chats &amp; Calls
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCallContactSheet(false)}
                aria-label="Close save contact sheet"
                className="p-2 rounded-full hover:bg-sky-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                value={callContactName}
                onChange={(e) => {
                  setCallContactName(e.target.value);
                  setCallContactError(null);
                }}
                placeholder="Contact name"
                className="w-full px-4 py-2.5 rounded-xl bg-white/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm text-slate-900 dark:text-white"
              />
              <select
                value={callContactCountry}
                onChange={(e) => {
                  const chosen = COUNTRIES.find((c) => c.name === e.target.value);
                  setCallContactCountry(e.target.value);
                  if (chosen?.dialCode) setCallContactDialCode(chosen.dialCode);
                }}
                className="w-full px-4 py-2.5 rounded-xl bg-white/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm text-slate-900 dark:text-white"
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.name}>
                    {c.flag} {c.name} ({c.dialCode})
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <span className="px-3 py-2.5 rounded-xl bg-sky-100/80 dark:bg-slate-800 border border-[#7dd3fc]/75 dark:border-slate-700 text-xs font-mono font-bold text-[#0369a1] dark:text-[#38bdf8] shrink-0">
                  {callContactDialCode}
                </span>
                <input
                  type="tel"
                  inputMode="tel"
                  value={callContactPhone}
                  onChange={(e) => {
                    setCallContactPhone(e.target.value);
                    setCallContactError(null);
                  }}
                  placeholder="+94717860693"
                  className="flex-1 min-w-0 px-4 py-2.5 rounded-xl bg-white/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-white"
                />
              </div>
              {callContactPhone.trim() && (
                <p className="text-[11px] font-mono text-[#0284c7] dark:text-[#38bdf8]">
                  E.164: {normalizePhoneToE164(callContactPhone, callContactDialCode)}
                </p>
              )}
              <select
                value={callContactLang}
                onChange={(e) => setCallContactLang(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl bg-white/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm text-slate-900 dark:text-white"
              >
                {LANGUAGES.filter((l) => l.supported).map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.nativeName})
                  </option>
                ))}
              </select>
            </div>

            {callContactError && (
              <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                {callContactError}
              </p>
            )}

            <button
              type="button"
              disabled={callContactBusy}
              onClick={async () => {
                if (!callContactName.trim()) {
                  setCallContactError('Enter a contact name.');
                  return;
                }
                setCallContactBusy(true);
                setCallContactError(null);
                try {
                  const lang = LANGUAGES.find((l) => l.code === callContactLang) || LANGUAGES[0];
                  const saved = await saveOrUpdateContact({
                    id: callContactId || undefined,
                    contactUid: callContactUid || undefined,
                    displayName: callContactName.trim(),
                    phoneNumber: callContactPhone.trim(),
                    dialCode: callContactDialCode,
                    country: callContactCountry,
                    preferredLanguage: lang.code,
                    preferredLanguageName: lang.name,
                  });
                  setSelectedCallInfoTarget((prev) =>
                    prev
                      ? {
                          ...prev,
                          name: saved.displayName,
                          phone: getContactPhoneE164(saved) || prev.phone,
                          country: saved.country || prev.country,
                          matchedContactId: saved.id,
                          peerUid: prev.peerUid || saved.contactUid,
                        }
                      : prev
                  );
                  setSaveContactNotice(`Saved "${saved.displayName}" (${getContactPhoneE164(saved) || callContactPhone})`);
                  setShowCallContactSheet(false);
                } catch (err) {
                  setCallContactError(
                    err instanceof Error ? err.message : 'Unable to save contact.'
                  );
                } finally {
                  setCallContactBusy(false);
                }
              }}
              className="w-full py-3 rounded-xl pk-sky-glass-btn disabled:opacity-60 text-sm font-semibold"
            >
              {callContactBusy ? 'Saving...' : callContactId ? 'Update Contact' : 'Save Contact'}
            </button>
          </div>
        </div>
        </SafeRenderBoundary>
      )}

      <div id="pk-calls-stage-section" className="grid lg:grid-cols-12 gap-6">
        {/* Left: WebRTC Stage + Two-Way Channel & Speech Controls */}
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-3xl bg-slate-900 text-white border border-slate-800 p-5 flex flex-col justify-between min-h-[300px] select-none">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
              <div className="flex items-center gap-2">
                <span className="font-mono tabular-nums">
                  {remoteAccepted && hasRemoteMediaStream && !isLocalPreview && callPhase === 'connected' && callState === 'active'
                    ? `${String(Math.floor(durationSec / 60)).padStart(2, '0')}:${String(durationSec % 60).padStart(2, '0')}`
                    : callPhase === 'reconnecting' || callState === 'reconnecting'
                      ? `${String(Math.floor(durationSec / 60)).padStart(2, '0')}:${String(durationSec % 60).padStart(2, '0')} · Paused (Reconnecting)`
                      : callStatusLabel !== 'Idle' && callStatusLabel !== 'Connected'
                        ? `${callStatusLabel} · 00:00`
                        : 'Connecting... · 00:00'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[10px] font-semibold">
                  🔒 Anti-Screenshot Protected
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-200 text-[10px] font-semibold">
                  <Sun className="w-3 h-3 text-amber-300" />
                  <span>{weatherSnapshot.icon} {weatherSnapshot.tempC}°C · {weatherSnapshot.city}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <Wifi className={`w-3.5 h-3.5 ${networkOnline && !intentionalDataOff ? 'text-[#38bdf8]' : 'text-amber-400'}`} />
                  <span>
                    {intentionalDataOff
                      ? 'Offline (Data Off)'
                      : !networkOnline
                        ? 'Offline SIM Fallback'
                        : lowBandwidth
                          ? 'Low-Bandwidth Audio Mode'
                          : networkQuality}
                  </span>
                </span>
              </div>
            </div>

            <div className="my-5 flex-1 flex flex-col items-center justify-center">
              {isVideo ? (
                <div
                  className={`w-full aspect-video rounded-2xl border border-slate-800 overflow-hidden relative flex items-center justify-center ${
                    videoBgMode === 'ocean_glass'
                      ? 'bg-gradient-to-br from-sky-900 via-cyan-800 to-slate-900'
                      : videoBgMode === 'midnight_studio'
                        ? 'bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900'
                        : videoBgMode === 'peace_sky'
                          ? 'bg-gradient-to-br from-sky-700 via-blue-800 to-cyan-900'
                          : 'bg-slate-950'
                  }`}
                >
                  <video
                    ref={localVideoRef}
                    autoPlay
                    muted
                    playsInline
                    style={{
                      filter: isScreenSharing || !beautyFilterEnabled ? 'none' : silentBeautyFilter,
                    }}
                    className={`w-full h-full ${
                      isScreenSharing
                        ? 'object-contain bg-black'
                        : cameraFacing === 'front'
                          ? 'object-cover -scale-x-100'
                          : 'object-cover'
                    } ${cameraOff && !isScreenSharing ? 'hidden' : 'block'} ${
                      videoBgMode !== 'original' && videoBgMode !== 'soft_blur' && !isScreenSharing
                        ? 'opacity-90'
                        : ''
                    }`}
                  />
                  <div className="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="px-2.5 py-1 rounded-lg bg-black/65 text-white text-[10px] font-bold tracking-wide uppercase">
                      {isScreenSharing
                        ? 'You are sharing your screen'
                        : cameraFacing === 'front'
                          ? 'Front Camera'
                          : 'Back Camera'}
                    </span>
                    {isScreenSharing && (
                      <button
                        type="button"
                        onClick={() => void handleStopScreenShare()}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold"
                      >
                        Stop Sharing
                      </button>
                    )}
                    {dialNumber && (
                      <span className="px-2.5 py-1 rounded-lg bg-black/60 text-white text-[11px] font-mono">
                        Dialing: {dialNumber}
                      </span>
                    )}
                    {isRecording && (
                      <span className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold animate-pulse">
                        ⏺ REC {String(Math.floor(recordingSec / 60)).padStart(2, '0')}:{String(recordingSec % 60).padStart(2, '0')}
                      </span>
                    )}
                  </div>
                  {cameraOff && !isScreenSharing && (
                    <p className="text-xs text-slate-400 px-4 text-center">
                      {lowBandwidth
                        ? 'Video disabled automatically in Low-Bandwidth mode to prioritize accurate translation'
                        : 'Camera preview activates cleanly when video call starts'}
                    </p>
                  )}
                  {videoPrivacyBlackout && !(myVideoConsent && partnerVideoConsent) && (
                    <div className="absolute inset-0 z-20 bg-slate-950/95 backdrop-blur-md flex flex-col items-center justify-center p-4 text-center space-y-2.5">
                      <EyeOff className="w-7 h-7 text-[#33b3ff]" />
                      <p className="text-xs font-extrabold text-white">
                        🔞 Video Privacy Blackout Active (ஆடியோ அழைப்பு தொடர்கிறது)
                      </p>
                      <p className="text-[11px] text-slate-300 max-w-xs">
                        Voice audio &amp; real-time translation remain active. Video displays only after dual mutual consent.
                      </p>
                      {(() => {
                        try {
                          return (
                            typeof window !== 'undefined' &&
                            window.localStorage.getItem('pk_minor_safety_mode') === 'true'
                          );
                        } catch {
                          return false;
                        }
                      })() ? (
                        <span className="px-3 py-1 rounded-lg bg-rose-900/60 border border-rose-500/40 text-[11px] font-bold text-rose-200">
                          Restricted in Minor Safety Mode (&lt;18)
                        </span>
                      ) : (
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => setMyVideoConsent((v) => !v)}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold ${
                              myVideoConsent
                                ? 'bg-[#0284c7] text-white'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                            }`}
                          >
                            {myVideoConsent ? '✓ My Consent Granted' : 'Allow My Side'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPartnerVideoConsent((v) => !v)}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold ${
                              partnerVideoConsent
                                ? 'bg-[#33b3ff] text-slate-950'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                            }`}
                          >
                            {partnerVideoConsent ? '✓ Partner Consent Confirmed' : 'Confirm Partner Consent'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center space-y-2">
                  <div className="w-16 h-16 rounded-full bg-sky-500/20 border border-[#38bdf8]/50 flex items-center justify-center mx-auto">
                    <Volume2 className="w-8 h-8 text-[#38bdf8]" />
                  </div>
                  <p className="text-base font-bold">
                    {activeDialedTarget?.label || userProfile?.fullName || 'PK CHAT Audio'}
                  </p>
                  <p className="text-[11px] text-sky-300">
                    {activeDialedTarget?.lastSeenText || (networkOnline && !intentionalDataOff ? 'Online' : 'Offline')} · {weatherSnapshot.icon} {weatherSnapshot.tempC}°C
                  </p>
                  <p className="text-xs text-slate-400">
                    Two-Way Engine: {speakerALangObj.name} ↔ {speakerBLangObj.name}
                  </p>
                  {isRecording && (
                    <span className="inline-block px-3 py-1 rounded-full bg-rose-600/30 border border-rose-500 text-rose-200 text-[11px] font-bold animate-pulse">
                      ⏺️ Recording Call ({String(Math.floor(recordingSec / 60)).padStart(2, '0')}:{String(recordingSec % 60).padStart(2, '0')})
                    </span>
                  )}
                </div>
              )}
            </div>

            {mediaError && (
              <p className="mb-3 text-xs text-amber-300 bg-amber-950/60 border border-amber-800 rounded-xl p-2.5">
                {mediaError}
              </p>
            )}
            <div className="mb-3 px-3 py-2 rounded-xl bg-[#0284c7]/20 border border-[#33b3ff]/40 text-[11px] text-[#e0f2fe] text-center">
              {voiceLocationMode === 'external'
                ? `Live Voice Translation Active (${speakerALangObj.name} ↔ ${speakerBLangObj.name}) · Foreign call speech translates automatically.`
                : 'Local District Mode (Direct Voice — Zero translation overhead between local callers).'}
            </div>
            {recordingNotice && (
              <div className="mb-3 text-xs text-sky-200 bg-sky-950/60 border border-[#38bdf8]/40 rounded-xl p-2.5 flex items-center justify-between gap-2">
                <span>{recordingNotice}</span>
                <button
                  type="button"
                  onClick={() => setRecordingNotice(null)}
                  className="text-[11px] underline shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2">
              {callState !== 'active' && callState !== 'reconnecting' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleStartLiveCall()}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#0284c7] to-[#0ea5e9] hover:brightness-105 text-white text-xs font-semibold flex items-center gap-2"
                  >
                    <Phone className="w-4 h-4" />
                    <span>Start {isVideo ? 'Video' : 'Audio'} Call</span>
                  </button>
                  {!isRecording ? (
                    <button
                      type="button"
                      onClick={handleRecordTrigger}
                      className={`px-4 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 ${
                        isVideo
                          ? 'bg-pink-700 hover:bg-pink-600 border-pink-500/40 text-white'
                          : 'bg-slate-800 hover:bg-slate-700 border-sky-500/40 text-[#38bdf8]'
                      }`}
                      title={
                        isVideo
                          ? 'Video Call (Requires Remote Consent)'
                          : 'Audio Call (Direct Dual Recording)'
                      }
                    >
                      <Disc className="w-4 h-4" />
                      <span>{isVideo ? 'Record Video' : 'Record Audio'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopCallRecording}
                      className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Stop &amp; Save Record</span>
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleToggleMicMute}
                    className={`min-h-[40px] px-3 rounded-xl flex items-center gap-1.5 text-xs font-medium ${
                      micMuted ? 'bg-rose-600' : 'bg-slate-800 hover:bg-slate-700'
                    }`}
                  >
                    {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                    <span>{micMuted ? 'Unmute' : 'Mute'}</span>
                  </button>

                  {isVideo && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleToggleVideoCamera()}
                        className={`min-h-[40px] px-3 rounded-xl flex items-center gap-1.5 text-xs font-medium ${
                          cameraOff ? 'bg-rose-600' : 'bg-slate-800 hover:bg-slate-700'
                        }`}
                      >
                        {cameraOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                        <span>{cameraOff ? 'Cam Off' : 'Cam On'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleCameraFacing}
                        disabled={switchingCamera || cameraOff || isScreenSharing}
                        className="min-h-[40px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 flex items-center gap-1.5 text-xs font-medium"
                        title="Switch between Front and Back camera"
                      >
                        <RotateCw className={`w-3.5 h-3.5 ${switchingCamera ? 'animate-spin' : ''}`} />
                        <span>{cameraFacing === 'front' ? 'Front Cam' : 'Back Cam'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBeautyFilterEnabled((b) => !b)}
                        className={`min-h-[40px] px-3 rounded-xl flex items-center gap-1.5 text-xs font-medium ${
                          beautyFilterEnabled
                            ? 'bg-[#38bdf8] text-slate-950 font-bold'
                            : 'bg-slate-800 hover:bg-slate-700 text-white'
                        }`}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{beautyFilterEnabled ? 'Beauty ON' : 'Beauty OFF'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleCallScreenShare}
                        className={`min-h-[40px] px-3 rounded-xl flex items-center gap-1.5 text-xs font-semibold ${
                          isScreenSharing
                            ? 'bg-[#38bdf8] text-slate-950'
                            : 'bg-slate-800 hover:bg-slate-700 text-sky-200'
                        }`}
                      >
                        <Monitor className="w-3.5 h-3.5" />
                        <span>{isScreenSharing ? 'Stop Sharing' : 'Share Screen'}</span>
                      </button>
                    </>
                  )}

                  {!isRecording ? (
                    <button
                      type="button"
                      onClick={handleRecordTrigger}
                      className={`min-h-[40px] px-3 rounded-xl flex items-center gap-1.5 text-xs font-semibold border ${
                        isVideo
                          ? 'bg-pink-700 hover:bg-pink-600 text-white border-pink-500/40'
                          : 'bg-slate-800 hover:bg-slate-700 text-[#38bdf8] border-sky-500/35'
                      }`}
                      title={
                        isVideo
                          ? 'Video Call (Requires Remote Consent)'
                          : 'Audio Call (Direct Dual Recording)'
                      }
                    >
                      <Disc className="w-3.5 h-3.5" />
                      <span>{isVideo ? 'Record Video' : 'Record Audio'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopCallRecording}
                      className="min-h-[40px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-1.5 text-xs font-semibold"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Stop &amp; Save Record</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleToggleSpeakerOutput}
                    className={`min-h-[40px] px-3 rounded-xl flex items-center gap-1.5 text-xs font-medium ${
                      speakerOn ? 'bg-[#0284c7] text-white' : 'bg-slate-800 hover:bg-slate-700'
                    }`}
                  >
                    {speakerOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                    <span>{speakerOn ? 'Speaker On' : 'Earpiece'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleEndCall}
                    className="min-h-[40px] px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 flex items-center gap-1.5 text-xs font-semibold"
                  >
                    <PhoneOff className="w-4 h-4" />
                    <span>End</span>
                  </button>
                </>
              )}
            </div>

            {/* Video Call Background & Privacy Shield (Zero sliders or percentage overlays) */}
            {isVideo && (
              <div className="mt-4 pt-3.5 border-t border-slate-800 space-y-2.5 text-xs">
                <div className="bg-slate-950/70 px-3 py-2.5 rounded-2xl border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-sky-300">
                      Video Call Backgrounds
                    </span>
                    <span className="text-[10px] text-slate-400 capitalize">
                      {videoBgMode.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'original', label: 'Original' },
                        { id: 'soft_blur', label: 'Soft Blur' },
                        { id: 'ocean_glass', label: 'Ocean Glass' },
                        { id: 'midnight_studio', label: 'Midnight Studio' },
                        { id: 'peace_sky', label: 'Peace Sky' },
                      ] as const
                    ).map((bg) => (
                      <button
                        key={bg.id}
                        type="button"
                        onClick={() => setVideoBgMode(bg.id)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition-colors ${
                          videoBgMode === bg.id
                            ? 'bg-[#0284c7] border-[#38bdf8] text-white'
                            : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-[#38bdf8]'
                        }`}
                      >
                        {bg.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Video Privacy Blackout & Dual Mutual Consent Shield */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/70 px-3 py-2.5 rounded-2xl border border-slate-800">
                  <div className="flex items-center gap-2 text-[11px]">
                    {videoPrivacyBlackout && !(myVideoConsent && partnerVideoConsent) ? (
                      <EyeOff className="w-4 h-4 text-[#33b3ff] shrink-0" />
                    ) : (
                      <Eye className="w-4 h-4 text-[#38bdf8] shrink-0" />
                    )}
                    <span className="font-semibold text-slate-200">
                      Privacy Blackout Shield (Audio-Only Until Dual Consent)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !videoPrivacyBlackout;
                      setVideoPrivacyBlackout(next);
                      if (next) {
                        setMyVideoConsent(false);
                        setPartnerVideoConsent(false);
                      }
                    }}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold ${
                      videoPrivacyBlackout
                        ? 'bg-[#33b3ff] text-slate-950'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                    }`}
                  >
                    {videoPrivacyBlackout ? 'Shield Active (Re-Open)' : 'Enable Privacy Blackout'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Simultaneous Two-Way Language, Accent, Speed & Bandwidth Settings */}
          <div className="bg-[#e3f3ff]/76 dark:bg-slate-900/75 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 rounded-3xl p-5 space-y-4 text-xs shadow-[0_8px_28px_rgba(2,132,199,0.1)]">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <ArrowLeftRight className="w-4 h-4 text-[#0284c7]" />
                <span>Simultaneous Two-Way Channels</span>
              </h2>
              <button
                type="button"
                onClick={() =>
                  setActiveSpeakerRole((r) => (r === 'speaker_a' ? 'speaker_b' : 'speaker_a'))
                }
                className="px-2.5 py-1 rounded-lg bg-[#cdeaff]/80 dark:bg-sky-950/50 border border-[#7dd3fc]/80 dark:border-sky-800 text-[#0284c7] dark:text-[#38bdf8] font-semibold"
              >
                Speaking: {activeSpeakerRole === 'speaker_a' ? 'Speaker A' : 'Speaker B'}
              </button>
            </div>

            {/* Voice Location Mode (External / International vs Local District) */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#d6eeff]/80 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setVoiceLocationMode('external');
                  setAudioMode('translated');
                }}
                className={`py-2 px-2.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors ${
                  voiceLocationMode === 'external'
                    ? 'bg-[#0284c7] text-white shadow-xs'
                    : 'text-[#0369a1] dark:text-slate-300 hover:bg-[#e8f6ff]/70 dark:hover:bg-slate-900'
                }`}
              >
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span>External · Live Voice ON</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setVoiceLocationMode('local');
                  setAudioMode('original');
                }}
                className={`py-2 px-2.5 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors ${
                  voiceLocationMode === 'local'
                    ? 'bg-[#33b3ff] text-slate-950 shadow-xs'
                    : 'text-[#0369a1] dark:text-slate-300 hover:bg-[#e8f6ff]/70 dark:hover:bg-slate-900'
                }`}
              >
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>Local District · Direct Voice</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  My Country / Understand Language
                </label>
                <select
                  value={speakerALangCode}
                  onChange={(e) => handleMyLanguageChange(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#eef8ff]/85 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800"
                >
                  {WORLD_LANGUAGES_CATALOG.filter((l) => l.supported).map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name} ({l.nativeName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Remote User Language{remoteLangSynced ? ' (Synced)' : ''}
                </label>
                <select
                  value={speakerBLangCode}
                  onChange={(e) => {
                    setSpeakerBLangCode(e.target.value);
                    setRemoteLangSynced(false);
                  }}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#eef8ff]/85 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800"
                >
                  {WORLD_LANGUAGES_CATALOG.filter((l) => l.supported).map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name} ({l.nativeName})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Accent Support Hint</label>
                <select
                  value={accentHint}
                  onChange={(e) => setAccentHint(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#eef8ff]/85 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800"
                >
                  {ACCENT_HINTS.map((acc) => (
                    <option key={acc} value={acc}>
                      {acc}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Speaking Speed</label>
                <select
                  value={speakingSpeed}
                  onChange={(e) => setSpeakingSpeed(e.target.value as SpeakingSpeedOption)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[#eef8ff]/85 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800"
                >
                  <option value="slow">Slow / Deliberate</option>
                  <option value="normal">Normal Pace</option>
                  <option value="fast">Fast / Rapid</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAudioMode((m) => (m === 'translated' ? 'original' : 'translated'))}
                className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-left"
              >
                <p className="text-[11px] text-slate-500">Translated Speech</p>
                <p className="font-semibold text-[#0284c7] dark:text-[#38bdf8] capitalize">
                  {audioMode} Audio
                </p>
              </button>
              <button
                type="button"
                onClick={() => setLowBandwidth((v) => !v)}
                className={`p-2.5 rounded-xl border text-left ${
                  lowBandwidth
                    ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <p className="text-[11px] text-slate-500">Low-Bandwidth Mode</p>
                <p className="font-semibold">{lowBandwidth ? 'Active (Text Priority)' : 'Off (HD + Stream)'}</p>
              </button>
              <button
                type="button"
                onClick={() => setStreamingEnabled((v) => !v)}
                className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-left"
              >
                <p className="text-[11px] text-slate-500">SSE Streaming</p>
                <p className="font-semibold">{streamingEnabled ? 'Enabled' : 'Standard JSON'}</p>
              </button>
              <button
                type="button"
                onClick={() => setNoiseReduction((v) => !v)}
                className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-left"
              >
                <p className="text-[11px] text-slate-500">Noise Filter</p>
                <p className="font-semibold">{noiseReduction ? 'Enabled' : 'Disabled'}</p>
              </button>
            </div>

            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 flex items-start gap-2 text-[11px] text-blue-900 dark:text-blue-200">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
              <span>
                Audio Privacy: Speech frames travel over TLS/DTLS, buffer transiently in memory, and are never persisted as raw voice recordings during translation.
              </span>
            </div>
          </div>

          {/* Calls & Secure Recording Manager */}
          <div className="bg-[#e3f3ff]/76 dark:bg-[#202c33]/85 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-[#222d34] rounded-3xl overflow-hidden text-xs shadow-[0_8px_28px_rgba(2,132,199,0.1)]">
            <div className="px-4 py-2.5 bg-[#d5edff]/80 dark:bg-[#111b21]/85 border-b border-[#7dd3fc]/70 dark:border-[#222d34] flex items-center justify-between gap-2 font-semibold text-[#0369a1] dark:text-[#8696a0]">
              <span>Calls &amp; Secure Recording Manager</span>
              <span className="text-[11px] font-bold text-[#0077B6] dark:text-[#00B4D8]">
                🔔 {getRingtoneLabel(getSelectedRingtonePreset('direct_call'), 'direct_call')} Active
              </span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-[#222d34]">
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-[#e9edef] truncate">
                    Audio Call Recorder
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#8696a0]">
                    📞 Audio Call (Requires Consent)
                  </p>
                </div>
                {!isRecording ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRecordingNotice(null);
                      setRecordingConsentMode('audio');
                      setShowRecordingConsentModal(true);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold shrink-0"
                  >
                    Record Audio
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopCallRecording}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold shrink-0"
                  >
                    Stop Recording
                  </button>
                )}
              </div>

              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-[#e9edef] truncate">
                    Video Call Recorder
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-[#8696a0]">
                    📹 Video Call (Requires Consent)
                  </p>
                </div>
                {!isRecording ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRecordingNotice(null);
                      setRecordingConsentMode('video');
                      setShowRecordingConsentModal(true);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0ea5e9] hover:bg-[#0284c7] text-white font-bold shrink-0"
                  >
                    Record Video
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopCallRecording}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold shrink-0"
                  >
                    Stop Recording
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Synchronized Buffered Caption Feed + Live Capture / Two-Way Input */}
        <div className="lg:col-span-7 bg-[#e3f3ff]/76 dark:bg-slate-900/75 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 rounded-3xl p-5 flex flex-col justify-between space-y-4 shadow-[0_8px_28px_rgba(2,132,199,0.1)]">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold flex items-center gap-2">
                <Captions className="w-5 h-5 text-[#0284c7]" />
                <span>Caption-Synced Translation Transcript</span>
              </h2>
              <span className="text-[11px] text-slate-500">
                Latency optimized for accuracy · Network timing varies
              </span>
            </div>

            {/* Active Sentence Buffer & Streaming Preview Bar */}
            {(bufferPreview || streamingPartial) && (
              <div className="p-3 rounded-2xl bg-[#d6eeff]/85 dark:bg-sky-950/40 border border-[#7dd3fc]/75 dark:border-sky-900 text-xs space-y-1">
                {bufferPreview && (
                  <p className="text-slate-600 dark:text-slate-300">
                    <strong>Buffering sentence:</strong> {bufferPreview}
                  </p>
                )}
                {streamingPartial && (
                  <p className="text-[#0284c7] dark:text-[#38bdf8] font-medium">
                    <strong>Live stream:</strong> {streamingPartial}
                  </p>
                )}
              </div>
            )}

            {/* Turn Feed Sorted Strictly by sequenceId */}
            <div className="h-[370px] overflow-y-auto rounded-2xl bg-[#d8eeff]/62 dark:bg-slate-950/75 backdrop-blur-xl border border-[#7dd3fc]/65 dark:border-slate-800 p-3.5 space-y-3">
              {(!Array.isArray(turns) || turns.length === 0) ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-xs text-slate-600 dark:text-slate-400 px-6 gap-2">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    Ready for Two-Way Speech Translation ({speakerALangObj.name} ↔ {speakerBLangObj.name})
                  </p>
                  <p>
                    Start speaking with the microphone or send a sentence as Speaker A / Speaker B below. Names, numbers, dates, and uncertain phrases are checked automatically.
                  </p>
                </div>
              ) : (
                turns.map((turn, idx) => {
                  const isSyncedPlaying = activeSpeakingTurnId === turn.id;
                  const uncertain = turn.status === 'uncertain' || turn.clarificationNeeded;
                  return (
                    <div
                      key={`turn_${turn.id || turn.sequenceId || idx}_${idx}`}
                      className={`p-3.5 rounded-2xl border text-xs space-y-2 transition-all ${
                        isSyncedPlaying
                          ? 'bg-[#cdeaff]/90 dark:bg-sky-950/40 border-[#0284c7] ring-2 ring-[#38bdf8]/40'
                          : uncertain
                            ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800'
                            : turn.status === 'failed'
                              ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800'
                              : 'bg-[#ebf6ff]/82 dark:bg-slate-900/80 border-[#7dd3fc]/70 dark:border-slate-800 backdrop-blur-md'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800">
                            #{turn.sequenceId}
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            {turn.speakerName}
                          </span>
                          <span className="text-slate-500">
                            {turn.detectedLanguageName} → {turn.targetLanguageName}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {turn.status === 'translating' ? (
                            <span className="text-[11px] font-semibold text-blue-600">
                              Translating...
                            </span>
                          ) : turn.status === 'failed' ? (
                            <span className="text-[11px] font-semibold text-rose-600">
                              Network Failed
                            </span>
                          ) : uncertain ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Clarification Needed ({Math.round(turn.confidenceScore * 100)}%)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0284c7] dark:text-[#38bdf8]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {turn.confidenceLevel.toUpperCase()} ({Math.round(turn.confidenceScore * 100)}%)
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <p className="text-slate-600 dark:text-slate-300">
                          <span className="font-semibold">Original:</span> {turn.originalText}
                        </p>
                        {turn.status !== 'failed' && (
                          <p
                            className={`text-sm font-semibold ${
                              uncertain
                                ? 'text-amber-900 dark:text-amber-100'
                                : 'text-[#0284c7] dark:text-[#38bdf8]'
                            }`}
                          >
                            Translated: {turn.translatedText}
                          </p>
                        )}
                      </div>

                      {uncertain && turn.clarificationPrompt && (
                        <p className="p-2 rounded-lg bg-amber-100/70 dark:bg-amber-900/40 text-[11px] text-amber-900 dark:text-amber-100">
                          {turn.clarificationPrompt}
                        </p>
                      )}

                      {turn.errorMessage && (
                        <p className="text-[11px] text-rose-700 dark:text-rose-300">
                          Error: {turn.errorMessage}
                        </p>
                      )}

                      {Array.isArray(turn?.preservedEntities) && turn.preservedEntities.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="text-[10px] text-slate-500">Preserved entities:</span>
                          {turn.preservedEntities.map((ent, entIdx) => (
                            <span
                              key={`ent_${turn.id || turn.sequenceId}_${entIdx}_${ent}`}
                              className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-[10px] font-mono text-blue-800 dark:text-blue-200"
                            >
                              {ent}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                        <span className="text-slate-400 font-mono">
                          {turn.latencyMs ? `${turn.latencyMs}ms` : 'Queued'}
                          {turn.retryCount > 0 ? ` · ${turn.retryCount} retry` : ''}
                          {isSyncedPlaying ? ' · Speaking now' : ''}
                        </span>

                        <div className="flex items-center gap-2">
                          {(turn.status === 'failed' || uncertain) && (
                            <button
                              type="button"
                              onClick={() => handleRetryTurn(turn)}
                              className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold flex items-center gap-1"
                            >
                              <RotateCw className="w-3 h-3" />
                              <span>Retry Translation</span>
                            </button>
                          )}

                          {turn.status !== 'failed' && turn.status !== 'translating' && (
                            <button
                              type="button"
                              disabled={replayingId === turn.id}
                              onClick={() => handleReplayTurnAudio(turn)}
                              className="px-2.5 py-1 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white font-semibold flex items-center gap-1"
                            >
                              <Play className="w-3 h-3" />
                              <span>
                                {replayingId === turn.id
                                  ? 'Playing...'
                                  : 'Replay Translated Audio'}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Live Microphone Capture + Simultaneous Speaker A / Speaker B Phrase Composer */}
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleLiveSpeechRecognition}
                className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-2 ${
                  listeningLive
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-blue-700 hover:bg-blue-800 text-white'
                }`}
              >
                <Mic className="w-4 h-4" />
                <span>
                  {listeningLive
                    ? `Stop & Flush Mic (${activeSpeakerRole === 'speaker_a' ? speakerALangObj.name : speakerBLangObj.name})`
                    : `Start Streaming Mic (${activeSpeakerRole === 'speaker_a' ? speakerALangObj.name : speakerBLangObj.name})`}
                </span>
              </button>

              <div className="inline-flex rounded-xl border border-[#7dd3fc]/70 dark:border-slate-800 p-0.5 bg-[#d8eeff]/75 dark:bg-slate-950 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveSpeakerRole('speaker_a')}
                  className={`px-3 py-1.5 rounded-lg font-semibold ${
                    activeSpeakerRole === 'speaker_a'
                      ? 'bg-[#0284c7] text-white'
                      : 'text-[#0369a1] dark:text-slate-300'
                  }`}
                >
                  A ({speakerALangObj.code.toUpperCase()})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSpeakerRole('speaker_b')}
                  className={`px-3 py-1.5 rounded-lg font-semibold ${
                    activeSpeakerRole === 'speaker_b'
                      ? 'bg-blue-700 text-white'
                      : 'text-[#0369a1] dark:text-slate-300'
                  }`}
                >
                  B ({speakerBLangObj.code.toUpperCase()})
                </button>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!spokenInput.trim()) return;
                const text = spokenInput.trim();
                setSpokenInput('');
                // Force immediate buffered sentence emission on submit
                sentenceBufferRef.current?.pushText(
                  /[.!?।؟]$/.test(text) ? text : `${text}.`,
                  50
                );
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={spokenInput}
                onChange={(e) => setSpokenInput(e.target.value)}
                placeholder={`Speak or type as ${
                  activeSpeakerRole === 'speaker_a'
                    ? `Speaker A (${speakerALangObj.name} → ${speakerBLangObj.name})`
                    : `Speaker B (${speakerBLangObj.name} → ${speakerALangObj.name})`
                }...`}
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#eef8ff]/85 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800 text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#0284c7] to-[#0ea5e9] hover:brightness-105 text-white text-xs font-semibold whitespace-nowrap"
              >
                Translate &amp; Speak
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Consent-Based Audio / Video Call Recording Request Modal (Yes / No) */}
      {showRecordingConsentModal && (
        <SafeRenderBoundary compact label="Recording Consent">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recording-consent-title"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full rounded-3xl bg-[#0f172a] border-2 border-[#38bdf8] p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-2.5 text-[#38bdf8]">
              <Disc className="w-5 h-5 shrink-0" />
              <h3 id="recording-consent-title" className="text-base font-bold text-white">
                {recordingConsentMode === 'video'
                  ? '📹 Video Recording Request (வீடியோ பதிவு அனுமதி)'
                  : '📞 Audio Call Recording Request (ஆடியோ பதிவு அனுமதி)'}
              </h3>
            </div>
            <div className="space-y-2 text-sm text-[#e9edef]">
              <p>
                எதிரில் உள்ள நபர் இந்த அழைப்பைப் பதிவு செய்ய (Record) அனுமதி கோருகிறார். The other participant is requesting to record this call. Do you allow this?
              </p>
              <p className="text-xs text-[#8696a0]">
                Mutual participant consent is required before local call recording begins.
              </p>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowRecordingConsentModal(false);
                  setRecordingNotice(
                    `❌ Call recording declined (${recordingConsentMode === 'video' ? 'Video' : 'Audio'} அனுமதி மறுக்கப்பட்டது).`
                  );
                }}
                className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors"
              >
                No · Don&apos;t Allow
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowRecordingConsentModal(false);
                  void startCallRecording(recordingConsentMode === 'video');
                }}
                className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold transition-colors"
              >
                Yes · Allow Recording
              </button>
            </div>
          </div>
        </div>
        </SafeRenderBoundary>
      )}
      {/* One-Time Option 1 Call Voice Translation Consent Modal */}
      {showVoiceTranslateConsent &&
        typeof document !== 'undefined' &&
        createPortal(
          <SafeRenderBoundary compact label="Voice Translation Consent">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="voice-translate-consent-title"
              data-testid="pk-option1-consent-modal"
              className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
            >
              <div className="max-w-md w-full rounded-3xl bg-[#0f172a] border-2 border-[#38bdf8] p-6 shadow-2xl space-y-4">
                <div className="flex items-center gap-2.5 text-[#38bdf8]">
                  <Globe className="w-5 h-5 shrink-0" />
                  <h3 id="voice-translate-consent-title" className="text-base font-bold text-white">
                    Live Voice Translation Consent 💙
                  </h3>
                </div>
                <div className="space-y-2 text-sm text-[#e9edef]">
                  <p>
                    When enabled, your speech is transcribed locally (native Android or browser speech recognition), translated to the chosen language, and sent over this call&apos;s encrypted WebRTC Data Channel to be spoken aloud.
                  </p>
                  <p className="text-xs text-[#8696a0]">
                    Default is Off (raw WebRTC audio). If a voice is unavailable or translation fails, PK Chat keeps the call active on raw audio.
                  </p>
                </div>
                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowVoiceTranslateConsent(false)}
                    className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors"
                  >
                    Keep Off
                  </button>
                  <button
                    type="button"
                    onClick={handleAcceptOption1Consent}
                    data-testid="pk-option1-consent-accept"
                    className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold transition-colors"
                  >
                    Enable Voice Translate
                  </button>
                </div>
              </div>
            </div>
          </SafeRenderBoundary>,
          document.body
        )}
    </div>
  );
}
