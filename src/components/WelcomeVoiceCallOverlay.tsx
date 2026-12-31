import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Volume2 } from 'lucide-react';
import { usePkChat } from '../context/PkChatContext';
import { PkChatOfficialAvatar } from './OfficialChannelAvatars';
import { startRingingLoop, stopRingingLoop } from '../lib/audioTones';
import { fetchWelcomeVoiceSegmentAudio, synthesizeTranslatedSpeech } from '../lib/api';
import { getSupabaseClient } from '../lib/supabaseClient';
import {
  WELCOME_VOICE_SEGMENTS,
  WELCOME_VOICE_TRIGGER_EVENT,
  getLocalizedWelcomeFoundersSignature,
  getStoredWelcomeVoicePlayed,
  recordWelcomeVoicePlayed,
  type WelcomeVoiceSegment,
} from '../lib/officialInboxEngine';

interface CachedFemaleTrack {
  audioBase64: string;
  mimeType: string;
}

type PlaybackState = 'idle' | 'ringing' | 'loading' | 'playing' | 'paused' | 'blocked' | 'error';

const ONBOARDING_SCREENS = new Set([
  'splash',
  'welcome',
  'phone_register',
  'profile_create',
  'language_select',
]);

// Tiny silent WAV used solely inside the synchronous Answer click gesture to unlock HTMLAudioElement
const SILENT_UNLOCK_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

const FEMALE_VOICE_HINT =
  /female|woman|kore|samantha|victoria|karen|moira|tessa|fiona|veena|lekha|pallavi|heera|kalpana|zira|aria|jenny|ava|emma|allison|susan|sarah|linda|google.*female/i;

function isForceWelcomeCallEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem('pk_force_welcome_call') === '1') return true;
    const search = new URLSearchParams(window.location.search || '');
    if (search.get('pk_force_welcome_call') === '1') return true;
    const rawHash = window.location.hash || '';
    const qIdx = rawHash.indexOf('?');
    if (
      qIdx >= 0 &&
      new URLSearchParams(rawHash.slice(qIdx + 1)).get('pk_force_welcome_call') === '1'
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

let sharedWelcomeAudioCtx: AudioContext | null = null;

async function unlockWelcomeAudioContext(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const win = window as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AudioCtx = win.AudioContext || win.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedWelcomeAudioCtx || sharedWelcomeAudioCtx.state === 'closed') {
      sharedWelcomeAudioCtx = new AudioCtx();
    }
    if (sharedWelcomeAudioCtx.state === 'suspended') {
      await sharedWelcomeAudioCtx.resume();
    }
  } catch {
    // Non-fatal: HTMLAudioElement.play() handles direct playback
  }
}

function pickFemaleFallbackVoice(seg: WelcomeVoiceSegment): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const loc = seg.speechLocale.toLowerCase();
  const base = seg.langCode.toLowerCase();
  return (
    voices.find((v) => v.lang.toLowerCase() === loc && FEMALE_VOICE_HINT.test(v.name)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(base) && FEMALE_VOICE_HINT.test(v.name)) ||
    voices.find((v) => FEMALE_VOICE_HINT.test(v.name)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(base)) ||
    null
  );
}

// Module-level cache & in-flight map enforcing strict single-speaker female audio reuse (v2_ Kore only)
const welcomeFemaleAudioCache = new Map<string, CachedFemaleTrack>();
const welcomeFemaleAudioInFlight = new Map<string, Promise<CachedFemaleTrack | null>>();

function loadFemaleWelcomeTrack(segment: WelcomeVoiceSegment): Promise<CachedFemaleTrack | null> {
  const cacheKey = `v2_${segment.id}`;
  const cached = welcomeFemaleAudioCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const existing = welcomeFemaleAudioInFlight.get(cacheKey);
  if (existing) return existing;

  const task = (async (): Promise<CachedFemaleTrack | null> => {
    try {
      const dedicated = await fetchWelcomeVoiceSegmentAudio(segment.id);
      if (dedicated?.audioBase64) {
        const track: CachedFemaleTrack = {
          audioBase64: dedicated.audioBase64,
          mimeType: dedicated.mimeType || 'audio/wav',
        };
        welcomeFemaleAudioCache.set(cacheKey, track);
        return track;
      }
    } catch {
      // Fall through only to single-speaker Kore TTS endpoint (never auto-fallback to browser TTS)
    }

    try {
      const direct = await synthesizeTranslatedSpeech({
        text: segment.spokenText,
        voiceName: 'Kore',
        languageName: segment.languageName,
      });
      if (direct?.audioBase64) {
        const track: CachedFemaleTrack = {
          audioBase64: direct.audioBase64,
          mimeType: direct.mimeType || 'audio/wav',
        };
        welcomeFemaleAudioCache.set(cacheKey, track);
        return track;
      }
    } catch {
      // Never auto-fallback to robotic/male browser speechSynthesis
    }
    return null;
  })().finally(() => {
    welcomeFemaleAudioInFlight.delete(cacheKey);
  });

  welcomeFemaleAudioInFlight.set(cacheKey, task);
  return task;
}

function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = String(Math.floor(safe / 60)).padStart(2, '0');
  const secs = String(safe % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function WelcomeVoiceCallOverlay() {
  const { activeScreen, supabaseUser, userProfile, appLanguage } = usePkChat();
  const [phase, setPhase] = useState<'idle' | 'ringing' | 'active'>('idle');
  const [activeSegmentIdx, setActiveSegmentIdx] = useState(0);
  const [playbackState, setPlaybackState] = useState<PlaybackState>('idle');
  const [playbackErrorMsg, setPlaybackErrorMsg] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [statusNote, setStatusNote] = useState('Connecting natural female voice...');

  const runIdRef = useRef(0);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);
  const pauseTimerRef = useRef<number | null>(null);
  const launchedRef = useRef(false);
  const forcedSessionRef = useRef(false);

  const activeUid = supabaseUser?.id || userProfile?.uid || 'default';

  const stopActiveAudioElement = useCallback(() => {
    const audio = activeAudioRef.current;
    if (audio) {
      activeAudioRef.current = null;
      try {
        audio.onplaying = null;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.currentTime = 0;
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // ignore audio element teardown errors
      }
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore speechSynthesis cancel errors
      }
    }
  }, []);

  const stopAllPlayback = useCallback(() => {
    runIdRef.current += 1;
    try {
      stopRingingLoop();
    } catch {
      // ignore ringtone cleanup errors
    }
    if (ringTimeoutRef.current !== null) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    stopActiveAudioElement();
  }, [stopActiveAudioElement]);

  const persistWelcomeVoicePlayed = useCallback(
    (uid: string) => {
      const nowIso = new Date().toISOString();
      recordWelcomeVoicePlayed(uid, nowIso);
      if (supabaseUser?.id && uid === supabaseUser.id) {
        void (async () => {
          try {
            const { error } = await getSupabaseClient()
              .from('profiles')
              .update({ welcome_voice_played: true, updated_at: nowIso })
              .eq('id', supabaseUser.id);
            if (error) {
              console.debug(
                '[PKCHAT Official] welcome_voice_played column update skipped:',
                error.message
              );
            }
          } catch {
            // Non-fatal: per-user localStorage keeps welcome voice strictly one-time
          }
        })();
      }
    },
    [supabaseUser?.id]
  );

  const handleEndCall = useCallback(() => {
    stopAllPlayback();
    setPhase('idle');
    setPlaybackState('idle');
    setPlaybackErrorMsg(null);
    setElapsedSec(0);
    setActiveSegmentIdx(0);
    forcedSessionRef.current = false;
  }, [stopAllPlayback]);

  const openIncomingWelcomeCall = useCallback(
    (targetUid: string, force: boolean) => {
      if (!force) {
        if (launchedRef.current || phase !== 'idle') return;
        if (getStoredWelcomeVoicePlayed(targetUid)?.played) return;
      } else if (phase !== 'idle') {
        return;
      }
      if (activeScreen === 'audio_call' || activeScreen === 'video_call') return;

      launchedRef.current = true;
      forcedSessionRef.current = force;
      if (!force) {
        persistWelcomeVoicePlayed(targetUid);
      }

      setPlaybackErrorMsg(null);
      setActiveSegmentIdx(0);
      setElapsedSec(0);
      setPlaybackState('ringing');
      setPhase('ringing');

      // Pre-warm v2_ Kore female audio tracks silently while ringing so Answer plays promptly
      WELCOME_VOICE_SEGMENTS.forEach((seg) => {
        void loadFemaleWelcomeTrack(seg);
      });

      try {
        startRingingLoop(undefined, 'direct_call');
      } catch {
        // Autoplay restriction fallback: ringing visual still appears
      }

      if (ringTimeoutRef.current !== null) {
        window.clearTimeout(ringTimeoutRef.current);
      }
      ringTimeoutRef.current = window.setTimeout(() => {
        stopAllPlayback();
        setPhase('idle');
        setPlaybackState('idle');
        forcedSessionRef.current = false;
      }, 45_000);
    },
    [activeScreen, persistWelcomeVoicePlayed, phase, stopAllPlayback]
  );

  // Original trigger listener right after Welcome message delivery (~150ms)
  useEffect(() => {
    const onTrigger = (ev: Event) => {
      const detail = (ev as CustomEvent<{ uid?: string; fullName?: string; force?: boolean }>).detail;
      const targetUid = (detail?.uid || activeUid || 'default').trim() || 'default';
      const force = Boolean(detail?.force || isForceWelcomeCallEnabled());
      openIncomingWelcomeCall(targetUid, force);
    };

    window.addEventListener(WELCOME_VOICE_TRIGGER_EVENT, onTrigger);
    return () => {
      window.removeEventListener(WELCOME_VOICE_TRIGGER_EVENT, onTrigger);
    };
  }, [activeUid, openIncomingWelcomeCall]);

  // Direct QA re-open helper when pk_force_welcome_call=1 is set on load/refresh (no wrapper or separate screen)
  useEffect(() => {
    if (!isForceWelcomeCallEnabled()) return;
    if (ONBOARDING_SCREENS.has(activeScreen)) return;
    if (launchedRef.current || phase !== 'idle') return;
    const timer = window.setTimeout(() => {
      openIncomingWelcomeCall(activeUid, true);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [activeScreen, activeUid, openIncomingWelcomeCall, phase]);

  // Stop immediately if a real WebRTC call screen opens
  useEffect(() => {
    if ((activeScreen === 'audio_call' || activeScreen === 'video_call') && phase !== 'idle') {
      handleEndCall();
    }
  }, [activeScreen, handleEndCall, phase]);

  // Live call duration timer while answered
  useEffect(() => {
    if (phase !== 'active') return;
    const interval = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [phase]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      stopAllPlayback();
    };
  }, [stopAllPlayback]);

  const waitCleanPause = useCallback(
    (ms: number, myRunId: number): Promise<void> =>
      new Promise((resolve) => {
        if (ms <= 0 || runIdRef.current !== myRunId) {
          resolve();
          return;
        }
        pauseTimerRef.current = window.setTimeout(() => {
          pauseTimerRef.current = null;
          resolve();
        }, ms);
      }),
    []
  );

  const playFemaleTrackStrict = useCallback(
    (
      track: CachedFemaleTrack,
      audioEl: HTMLAudioElement,
      myRunId: number
    ): Promise<'playing' | 'blocked' | 'error'> =>
      new Promise((resolve) => {
        if (runIdRef.current !== myRunId) {
          resolve('error');
          return;
        }
        try {
          audioEl.onplaying = null;
          audioEl.onended = null;
          audioEl.onerror = null;
          audioEl.pause();
          audioEl.src = `data:${track.mimeType || 'audio/wav'};base64,${track.audioBase64}`;
          audioEl.preload = 'auto';
          audioEl.volume = 0.96;
          audioEl.muted = false;
          audioEl.currentTime = 0;
          activeAudioRef.current = audioEl;
          let settled = false;
          const finish = (outcome: 'playing' | 'blocked' | 'error') => {
            if (settled) return;
            settled = true;
            audioEl.onplaying = null;
            audioEl.onended = null;
            audioEl.onerror = null;
            try {
              audioEl.pause();
            } catch {
              // ignore pause errors
            }
            resolve(outcome);
          };
          audioEl.onplaying = () => {
            if (runIdRef.current === myRunId) {
              setPlaybackState('playing');
            }
          };
          audioEl.onended = () => finish('playing');
          audioEl.onerror = () => finish('error');
          void audioEl.play().catch((err: unknown) => {
            const isBlocked = err instanceof DOMException && err.name === 'NotAllowedError';
            if (runIdRef.current === myRunId) {
              setPlaybackState(isBlocked ? 'blocked' : 'error');
            }
            finish(isBlocked ? 'blocked' : 'error');
          });
        } catch {
          if (runIdRef.current === myRunId) {
            setPlaybackState('error');
          }
          resolve('error');
        }
      }),
    []
  );

  // Strictly manual opt-in female browser fallback (NEVER triggered automatically)
  const handlePlayBrowserFemaleFallback = useCallback(() => {
    stopAllPlayback();
    const myRunId = runIdRef.current;
    setPhase('active');
    setActiveSegmentIdx(0);
    setPlaybackErrorMsg(null);
    setPlaybackState('playing');
    setStatusNote(`Playing browser female voice (${WELCOME_VOICE_SEGMENTS[0].languageName})...`);

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setPlaybackState('error');
      setPlaybackErrorMsg('Browser speech synthesis is unavailable on this device.');
      return;
    }

    void (async () => {
      for (let i = 0; i < WELCOME_VOICE_SEGMENTS.length; i += 1) {
        if (runIdRef.current !== myRunId) return;
        const segment = WELCOME_VOICE_SEGMENTS[i];
        setActiveSegmentIdx(i);
        setPlaybackState('playing');
        setStatusNote(`Browser female voice: ${segment.languageName}...`);

        await new Promise<void>((resolve) => {
          try {
            window.speechSynthesis.cancel();
            const utt = new SpeechSynthesisUtterance(segment.spokenText);
            utt.lang = segment.speechLocale;
            utt.rate = segment.langCode === 'en' ? 0.96 : 0.92;
            utt.pitch = 1.08;
            const voice = pickFemaleFallbackVoice(segment);
            if (voice) utt.voice = voice;
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              resolve();
            };
            utt.onend = finish;
            utt.onerror = finish;
            pauseTimerRef.current = window.setTimeout(finish, 28_000);
            window.speechSynthesis.speak(utt);
          } catch {
            resolve();
          }
        });

        if (runIdRef.current !== myRunId) return;
        if (segment.pauseAfterMs > 0 && i < WELCOME_VOICE_SEGMENTS.length - 1) {
          setPlaybackState('paused');
          await waitCleanPause(segment.pauseAfterMs, myRunId);
        }
      }

      if (runIdRef.current !== myRunId) return;
      setPlaybackState('idle');
      setStatusNote('Thank you for joining PK Chat! 🕊️💙');
    })();
  }, [stopAllPlayback, waitCleanPause]);

  // Original Answer handler with v2_ Kore female voice (Tamil -> English -> Sinhala, ~0.7s pauses) wired directly
  const handleAnswer = useCallback(() => {
    stopAllPlayback();
    const myRunId = runIdRef.current;
    setPhase('active');
    setActiveSegmentIdx(0);
    setElapsedSec(0);
    setPlaybackErrorMsg(null);
    setPlaybackState('loading');
    setStatusNote(`Loading ${WELCOME_VOICE_SEGMENTS[0].languageName} female voice...`);

    // Synchronously prime a single reusable HTMLAudioElement inside the user click gesture
    const sharedEl = new Audio(SILENT_UNLOCK_WAV);
    sharedEl.preload = 'auto';
    sharedEl.volume = 0.96;
    sharedEl.muted = false;
    activeAudioRef.current = sharedEl;
    try {
      void sharedEl.play().catch(() => {});
    } catch {
      // Ignore silent prime errors
    }
    void unlockWelcomeAudioContext();

    void (async () => {
      const trackPromises = WELCOME_VOICE_SEGMENTS.map((seg) => loadFemaleWelcomeTrack(seg));
      let anyPlayed = false;
      let sawBlocked = false;
      let sawError = false;
      const failedLabels: string[] = [];

      for (let i = 0; i < WELCOME_VOICE_SEGMENTS.length; i += 1) {
        if (runIdRef.current !== myRunId) return;
        const segment = WELCOME_VOICE_SEGMENTS[i];
        setActiveSegmentIdx(i);
        setPlaybackState('loading');
        setStatusNote(`Speaking in ${segment.languageName}...`);

        const track = await trackPromises[i];
        if (runIdRef.current !== myRunId) return;

        if (track) {
          const outcome = await playFemaleTrackStrict(track, sharedEl, myRunId);
          if (outcome === 'playing') anyPlayed = true;
          if (outcome === 'blocked') {
            sawBlocked = true;
            failedLabels.push(`${segment.languageName} (blocked)`);
          }
          if (outcome === 'error') {
            sawError = true;
            failedLabels.push(`${segment.languageName} (play error)`);
          }
        } else {
          sawError = true;
          failedLabels.push(`${segment.languageName} (load failed)`);
          setPlaybackState('error');
          setStatusNote(`Voice track unavailable (${segment.languageName})`);
          await waitCleanPause(1200, myRunId);
        }

        if (runIdRef.current !== myRunId) return;
        if (segment.pauseAfterMs > 0 && i < WELCOME_VOICE_SEGMENTS.length - 1) {
          setPlaybackState('paused');
          await waitCleanPause(segment.pauseAfterMs, myRunId);
        }
      }

      if (runIdRef.current !== myRunId) return;
      if (sawBlocked && !anyPlayed) {
        setPlaybackState('blocked');
        setPlaybackErrorMsg(
          `Browser blocked audio autoplay (${failedLabels.join(', ')}). Tap Retry Play or Play Browser Voice Fallback (Female).`
        );
        setStatusNote('Autoplay blocked — tap Retry Play or browser female fallback.');
        return;
      }
      if (sawError) {
        setPlaybackState('error');
        setPlaybackErrorMsg(
          `Could not play Kore v2_ audio: ${failedLabels.join(', ')}. Use Retry Play or tap Play Browser Voice Fallback (Female) below.`
        );
        setStatusNote(
          anyPlayed ? 'Partial playback error.' : 'Unable to load Kore v2_ female voice audio.'
        );
        return;
      }
      setPlaybackState('idle');
      setStatusNote('Thank you for joining PK Chat! 🕊️💙');
      pauseTimerRef.current = window.setTimeout(() => {
        if (runIdRef.current === myRunId) {
          handleEndCall();
        }
      }, 900);
    })();
  }, [handleEndCall, playFemaleTrackStrict, stopAllPlayback, waitCleanPause]);

  if (phase === 'idle') {
    return null;
  }

  const currentSegment = WELCOME_VOICE_SEGMENTS[activeSegmentIdx] || WELCOME_VOICE_SEGMENTS[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="PK Chat Official Welcome Voice Call"
      data-testid="pk-welcome-voice-call-overlay"
      className="fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-[#06182c]/82 backdrop-blur-xl"
    >
      <div className="w-full max-w-sm rounded-[28px] bg-gradient-to-b from-[#0c355c]/96 via-[#082442]/96 to-[#05182e]/98 border border-[#7dd3fc]/45 shadow-[0_24px_64px_rgba(2,132,199,0.42)] text-white p-6 flex flex-col items-center text-center gap-5">
        <div className="flex flex-col items-center gap-2">
          <div className="relative">
            <span
              aria-hidden="true"
              className={`absolute -inset-2.5 rounded-2xl border border-[#38bdf8]/45 ${
                phase === 'ringing' ? 'animate-ping' : 'animate-pulse'
              }`}
            />
            <div className="relative">
              <PkChatOfficialAvatar size="list" showVerifiedBadge />
            </div>
          </div>
          <div className="mt-2 space-y-0.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#7dd3fc]">
              {phase === 'ringing' ? 'Incoming Official Welcome Call' : 'PK Chat Official · Live'}
            </p>
            <h2 className="text-xl font-extrabold tracking-tight text-white">
              PK Chat Official ✓
            </h2>
            <p className="text-xs font-medium text-sky-100/85">
              {phase === 'ringing'
                ? '🕊️💙 Welcome Voice Call · தமிழ் → English → සිංහල'
                : `${formatCallDuration(elapsedSec)} · ${statusNote}`}
            </p>
          </div>
        </div>

        {phase === 'active' && (
          <div className="w-full space-y-3">
            <div className="flex items-center justify-center gap-1.5">
              {WELCOME_VOICE_SEGMENTS.map((seg, idx) => (
                <span
                  key={seg.id}
                  className={`px-2.5 py-1 rounded-full text-[10.5px] font-bold border transition-all ${
                    idx === activeSegmentIdx
                      ? 'bg-[#0284c7] border-[#7dd3fc] text-white shadow-sm'
                      : idx < activeSegmentIdx
                        ? 'bg-sky-500/20 border-sky-400/35 text-sky-100'
                        : 'bg-white/5 border-white/15 text-sky-200/70'
                  }`}
                >
                  {seg.langCode === 'ta' ? 'தமிழ்' : seg.langCode === 'en' ? 'English' : 'සිංහල'}
                </span>
              ))}
            </div>

            <div className="flex items-center justify-center gap-1.5 h-7" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((bar) => (
                <span
                  key={bar}
                  style={{ animationDelay: `${bar * 110}ms` }}
                  className="w-1.5 h-5 rounded-full bg-[#38bdf8] animate-pulse"
                />
              ))}
              <Volume2 className="w-4 h-4 ml-1 text-[#7dd3fc]" />
            </div>

            {playbackErrorMsg && (
              <div
                role="alert"
                data-testid="pk-welcome-voice-error-banner"
                className="rounded-xl bg-amber-500/20 border border-amber-300/60 px-3 py-2.5 text-left space-y-2"
              >
                <p className="text-[11px] leading-snug text-amber-100 font-medium break-words">
                  {playbackErrorMsg}
                </p>
                <button
                  type="button"
                  onClick={handlePlayBrowserFemaleFallback}
                  data-testid="pk-welcome-voice-browser-fallback-btn"
                  className="w-full px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-bold transition-colors"
                >
                  Play Browser Voice Fallback (Female)
                </button>
              </div>
            )}

            <div className="rounded-2xl bg-white/10 border border-[#7dd3fc]/25 px-3.5 py-3 text-left space-y-1.5 max-h-48 overflow-y-auto overscroll-contain">
              <p className="text-[12px] leading-relaxed text-sky-50 whitespace-pre-line break-words">
                {currentSegment.text}
              </p>
              <p className="text-[10.5px] font-bold italic text-[#7dd3fc] break-words">
                {getLocalizedWelcomeFoundersSignature(appLanguage)}
              </p>
            </div>
          </div>
        )}

        {phase === 'ringing' && (
          <div className="rounded-2xl bg-white/8 border border-[#7dd3fc]/25 px-3.5 py-2.5 text-[11px] leading-relaxed text-sky-100/95">
            <p className="font-semibold text-white">🕊️💙 Welcome to PK Chat!</p>
            <p className="mt-1 text-[10.5px] italic text-[#7dd3fc] break-words">
              {getLocalizedWelcomeFoundersSignature(appLanguage)}
            </p>
          </div>
        )}

        <div className="flex items-center justify-center gap-6 w-full pt-1">
          <button
            type="button"
            onClick={handleEndCall}
            data-testid="pk-welcome-voice-cut-btn"
            aria-label={
              phase === 'ringing' ? 'Decline Welcome Voice Call' : 'End Welcome Voice Call'
            }
            className="flex flex-col items-center gap-1.5 group focus:outline-none"
          >
            <span className="w-14 h-14 rounded-full bg-rose-600 hover:bg-rose-500 active:scale-95 text-white shadow-lg flex items-center justify-center transition-all">
              <PhoneOff className="w-6 h-6" />
            </span>
            <span className="text-[11px] font-semibold text-rose-100">
              {phase === 'ringing' ? 'Cut' : 'End Call'}
            </span>
          </button>

          {(phase === 'ringing' ||
            (phase === 'active' && (playbackState === 'blocked' || playbackState === 'error'))) && (
            <button
              type="button"
              onClick={handleAnswer}
              data-testid="pk-welcome-voice-answer-btn"
              aria-label={
                phase === 'ringing' ? 'Answer Welcome Voice Call' : 'Retry Welcome Voice Playback'
              }
              className="flex flex-col items-center gap-1.5 group focus:outline-none"
            >
              <span className="w-14 h-14 rounded-full bg-gradient-to-br from-[#38bdf8] to-[#0284c7] hover:from-[#0ea5e9] hover:to-[#0369a1] active:scale-95 text-white shadow-lg flex items-center justify-center transition-all">
                <Phone className="w-6 h-6" />
              </span>
              <span className="text-[11px] font-semibold text-[#bae6fd]">
                {phase === 'ringing' ? 'Answer' : 'Retry Play'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
