import { WORLD_LANGUAGES_CATALOG, findWorldLanguage } from '../data/worldLanguages';

export const VOICE_TRANSLATE_DATA_CHANNEL_LABEL = 'pk_voice_translate';
export const VOICE_TRANSLATE_CONSENT_STORAGE_KEY = 'pk_option1_call_translation_consent_v1';

export interface VoiceTranslatePayload {
  callId: string;
  text: string;
  sourceLang: string;
  targetLang: string;
}

interface PkAndroidSpeechRecognizerBridge {
  isAvailable?: () => boolean;
  startListening?: (locale: string, callbackName: string) => boolean;
  stopListening?: () => void;
}

interface BrowserSpeechRecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    [index: number]: { transcript: string };
  }>;
}

interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: BrowserSpeechRecognitionResultEvent) => void) | null;
  onerror: ((ev?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognitionInstance;

declare global {
  interface Window {
    PkAndroidSpeechRecognizer?: PkAndroidSpeechRecognizerBridge;
  }
}

export function hasCallVoiceTranslationConsent(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(VOICE_TRANSLATE_CONSENT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveCallVoiceTranslationConsent(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOICE_TRANSLATE_CONSENT_STORAGE_KEY, '1');
  } catch {
    // Non-fatal: continue session cleanly even if storage is restricted
  }
}

export function parseVoiceTranslatePayload(raw: unknown): VoiceTranslatePayload | null {
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== 'object') return null;
    const candidate = obj as Record<string, unknown>;
    const callId = typeof candidate.callId === 'string' ? candidate.callId.trim() : '';
    const text = typeof candidate.text === 'string' ? candidate.text.trim().slice(0, 600) : '';
    const sourceLang = typeof candidate.sourceLang === 'string' ? candidate.sourceLang.trim() : '';
    const targetLang = typeof candidate.targetLang === 'string' ? candidate.targetLang.trim() : '';
    if (!callId || !text || !sourceLang || !targetLang) return null;
    return { callId, text, sourceLang, targetLang };
  } catch {
    return null;
  }
}

export function getSpeechLocaleForLang(code: string): string {
  const clean = (code || '').trim();
  const found = findWorldLanguage(clean, WORLD_LANGUAGES_CATALOG);
  return found?.speechLocale || (clean || 'en-US');
}

export interface CallSpeechCaptureHandle {
  mode: 'android' | 'browser' | 'none';
  stop: () => void;
}

export function createCallSpeechCapture(params: {
  locale: string;
  onFinalText: (text: string) => void;
  onError: (reason: string) => void;
  onListeningChange?: (listening: boolean) => void;
}): CallSpeechCaptureHandle {
  if (typeof window === 'undefined') {
    params.onError('Speech recognition unavailable.');
    return { mode: 'none', stop: () => {} };
  }

  let stopped = false;

  // 1) Prefer native Android SpeechRecognizer when exposed by Android shell
  const nativeBridge = window.PkAndroidSpeechRecognizer;
  const nativeReady =
    Boolean(nativeBridge?.startListening) &&
    (typeof nativeBridge?.isAvailable !== 'function' || nativeBridge.isAvailable() !== false);

  if (nativeReady && nativeBridge?.startListening) {
    const cbName = `__pkCallSpeechCb_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const winRecord = window as unknown as Record<string, unknown>;
    winRecord[cbName] = (payload: unknown) => {
      if (stopped) return;
      try {
        const parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
        if (parsed && typeof parsed === 'object') {
          const item = parsed as { text?: unknown; isFinal?: unknown; error?: unknown };
          if (typeof item.error === 'string' && item.error.trim()) {
            params.onError(item.error.trim());
            return;
          }
          const spoken = typeof item.text === 'string' ? item.text.trim() : '';
          if (spoken && item.isFinal !== false) {
            params.onFinalText(spoken);
          }
        }
      } catch {
        // Ignore malformed native callback payloads
      }
    };

    try {
      const started = nativeBridge.startListening(params.locale, cbName);
      if (started !== false) {
        params.onListeningChange?.(true);
        return {
          mode: 'android',
          stop: () => {
            if (stopped) return;
            stopped = true;
            try {
              nativeBridge.stopListening?.();
            } catch {
              // ignore native stop error
            }
            delete winRecord[cbName];
            params.onListeningChange?.(false);
          },
        };
      }
    } catch {
      // Fall through cleanly to browser SpeechRecognition
    }
    delete winRecord[cbName];
  }

  // 2) Browser SpeechRecognition fallback for Google AI Studio / web preview
  const winSpeech = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  const SpeechCtor = winSpeech.SpeechRecognition || winSpeech.webkitSpeechRecognition;
  if (!SpeechCtor) {
    params.onError('Speech recognition unavailable — using raw WebRTC audio.');
    params.onListeningChange?.(false);
    return { mode: 'none', stop: () => {} };
  }

  let activeRec: BrowserSpeechRecognitionInstance | null = null;
  let restartTimer: number | null = null;

  const clearRestartTimer = () => {
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
  };

  const launch = () => {
    if (stopped) return;
    try {
      const rec = new SpeechCtor();
      activeRec = rec;
      rec.lang = params.locale || 'en-US';
      rec.continuous = true;
      rec.interimResults = false;

      rec.onresult = (ev) => {
        if (stopped) return;
        let combined = '';
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const entry = ev.results[i];
          if (entry?.isFinal) {
            const part = entry[0]?.transcript || '';
            if (part.trim()) combined += ` ${part.trim()}`;
          }
        }
        const finalLine = combined.trim();
        if (finalLine) {
          params.onFinalText(finalLine);
        }
      };

      rec.onerror = (ev) => {
        if (stopped) return;
        const code = ev?.error || 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
          stopped = true;
          clearRestartTimer();
          params.onListeningChange?.(false);
          params.onError(`Mic recognition blocked (${code}) — raw WebRTC audio active.`);
          return;
        }
        if (code !== 'no-speech' && code !== 'aborted') {
          params.onError(`Speech capture error (${code}) — raw WebRTC audio active.`);
        }
      };

      rec.onend = () => {
        if (stopped) return;
        clearRestartTimer();
        restartTimer = window.setTimeout(() => {
          restartTimer = null;
          launch();
        }, 450);
      };

      rec.start();
      params.onListeningChange?.(true);
    } catch {
      if (!stopped) {
        stopped = true;
        params.onListeningChange?.(false);
        params.onError('Could not start speech recognition — raw WebRTC audio active.');
      }
    }
  };

  launch();

  return {
    mode: 'browser',
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearRestartTimer();
      const rec = activeRec;
      activeRec = null;
      if (rec) {
        try {
          rec.onresult = null;
          rec.onerror = null;
          rec.onend = null;
          rec.stop();
        } catch {
          // ignore already stopped instance
        }
      }
      params.onListeningChange?.(false);
    },
  };
}

export interface CallTtsQueueHandle {
  enqueue: (text: string, targetLangCode: string) => void;
  clear: () => void;
}

interface TtsQueueItem {
  text: string;
  targetLangCode: string;
}

function findMatchingVoice(
  voices: SpeechSynthesisVoice[],
  locale: string
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const lowerLoc = locale.toLowerCase();
  const baseLang = lowerLoc.split('-')[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === lowerLoc) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(`${baseLang}-`) || v.lang.toLowerCase() === baseLang) ||
    null
  );
}

export function createCallTtsQueue(params: {
  getRemoteAudioElement: () => HTMLAudioElement | null;
  getBaseVolume: () => number;
  onFallbackToRaw: (reason: string) => void;
  onSpeakingChange?: (speaking: boolean) => void;
}): CallTtsQueueHandle {
  const queue: TtsQueueItem[] = [];
  let speaking = false;
  let cleared = false;
  let safetyTimer: number | null = null;
  let runSeq = 0;

  const restoreRemoteVolume = () => {
    const el = params.getRemoteAudioElement();
    if (!el) return;
    try {
      el.volume = params.getBaseVolume();
    } catch {
      // ignore volume restore errors
    }
  };

  const duckRemoteVolume = () => {
    const el = params.getRemoteAudioElement();
    if (!el) return;
    try {
      el.volume = Math.min(0.15, params.getBaseVolume());
    } catch {
      // ignore volume duck errors
    }
  };

  const clearSafetyTimer = () => {
    if (safetyTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(safetyTimer);
      safetyTimer = null;
    }
  };

  const ensureVoicesLoaded = async (): Promise<SpeechSynthesisVoice[]> => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
    const current = window.speechSynthesis.getVoices();
    if (current.length > 0) return current;
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        try {
          window.speechSynthesis.removeEventListener('voiceschanged', done);
        } catch {
          // ignore
        }
        resolve(window.speechSynthesis.getVoices());
      };
      try {
        window.speechSynthesis.addEventListener('voiceschanged', done);
      } catch {
        // ignore
      }
      window.setTimeout(done, 250);
    });
  };

  const pump = async () => {
    if (speaking || cleared) return;
    const next = queue.shift();
    if (!next) {
      restoreRemoteVolume();
      params.onSpeakingChange?.(false);
      return;
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      queue.length = 0;
      restoreRemoteVolume();
      params.onSpeakingChange?.(false);
      params.onFallbackToRaw('TTS unavailable — raw WebRTC audio active.');
      return;
    }

    const mySeq = ++runSeq;
    speaking = true;
    params.onSpeakingChange?.(true);

    try {
      const locale = getSpeechLocaleForLang(next.targetLangCode);
      const voices = await ensureVoicesLoaded();
      if (cleared || runSeq !== mySeq) {
        speaking = false;
        return;
      }

      const matchedVoice = findMatchingVoice(voices, locale);
      if (!matchedVoice) {
        speaking = false;
        restoreRemoteVolume();
        params.onSpeakingChange?.(false);
        params.onFallbackToRaw(`No ${next.targetLangCode} voice — raw WebRTC audio active.`);
        if (queue.length > 0) void pump();
        return;
      }

      await new Promise<void>((resolve) => {
        let done = false;
        const finish = (errored = false) => {
          if (done) return;
          done = true;
          clearSafetyTimer();
          if (errored) {
            params.onFallbackToRaw('TTS playback error — raw WebRTC audio active.');
          }
          resolve();
        };

        try {
          duckRemoteVolume();
          const utt = new SpeechSynthesisUtterance(next.text);
          utt.voice = matchedVoice;
          utt.lang = matchedVoice.lang || locale;
          utt.rate = 1.0;
          utt.onend = () => finish(false);
          utt.onerror = () => finish(true);
          safetyTimer = window.setTimeout(() => finish(false), 18_000);
          window.speechSynthesis.speak(utt);
        } catch {
          finish(true);
        }
      });
    } catch {
      restoreRemoteVolume();
      params.onFallbackToRaw('TTS error — raw WebRTC audio active.');
    }

    if (runSeq === mySeq) {
      speaking = false;
    }
    if (!cleared && queue.length > 0) {
      void pump();
    } else if (!cleared) {
      restoreRemoteVolume();
      params.onSpeakingChange?.(false);
    }
  };

  return {
    enqueue: (text: string, targetLangCode: string) => {
      const clean = text.trim();
      if (!clean) return;
      cleared = false;
      if (queue.length >= 6) {
        queue.shift();
      }
      queue.push({ text: clean, targetLangCode });
      if (!speaking) {
        void pump();
      }
    },
    clear: () => {
      cleared = true;
      runSeq += 1;
      queue.length = 0;
      speaking = false;
      clearSafetyTimer();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore cancel errors
        }
      }
      restoreRemoteVolume();
      params.onSpeakingChange?.(false);
    },
  };
}
