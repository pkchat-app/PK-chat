/**
 * Next-Gen 3D Live Emojis, Per-Emoji Skin Tones, Web Audio Soundmojis,
 * and Synchronized Ambient Emoji Effects Engine.
 * Powered purely by Web Audio API + CSS GPU transforms (zero external audio dependencies).
 */

export type FullScreenEffectType =
  | 'rain'
  | 'sunrise'
  | 'night'
  | 'plane'
  | 'arrive'
  | 'hearts'
  | 'confetti'
  | 'sparks'
  | 'weather';

export interface SoundmojiItem {
  id: 'clap' | 'laugh' | 'drum' | 'party' | 'heart';
  emoji: string;
  label: string;
  effect?: FullScreenEffectType;
}

export const SOUNDMOJIS: SoundmojiItem[] = [
  { id: 'clap', emoji: '👏', label: 'Applause' },
  { id: 'laugh', emoji: '😂', label: 'Laugh' },
  { id: 'drum', emoji: '🥁', label: 'Drumroll' },
  { id: 'party', emoji: '🎉', label: 'Party Pop', effect: 'confetti' },
  { id: 'heart', emoji: '❤️', label: 'Heartbeat', effect: 'hearts' },
];

export const EMOJI_SKIN_TONE_MODIFIERS = [
  { id: 'default', label: 'Default', modifier: '', swatch: '#FACC15' },
  { id: 'light', label: 'Light', modifier: '\u{1F3FB}', swatch: '#FADAC1' },
  { id: 'medium_light', label: 'Medium-Light', modifier: '\u{1F3FC}', swatch: '#E2B996' },
  { id: 'medium', label: 'Medium', modifier: '\u{1F3FD}', swatch: '#C68F65' },
  { id: 'medium_dark', label: 'Medium-Dark', modifier: '\u{1F3FE}', swatch: '#9A633C' },
  { id: 'dark', label: 'Dark', modifier: '\u{1F3FF}', swatch: '#5B3A26' },
] as const;

export const SKIN_TONE_ELIGIBLE_EMOJIS = new Set<string>([
  '🖕',
  '👍',
  '👎',
  '👏',
  '🙌',
  '🙏',
  '🫶',
  '👋',
  '🤚',
  '🖐️',
  '🖐',
  '✋',
  '🖖',
  '👌',
  '🤏',
  '✌️',
  '✌',
  '🤞',
  '🤟',
  '🤘',
  '🤙',
  '💪',
  '👆',
  '👇',
  '👈',
  '👉',
  '☝️',
  '☝',
  '👊',
  '✊',
  '🤛',
  '🤜',
  '👐',
  '🤲',
  '✍️',
  '✍',
  '💅',
  '🤳',
  '🦵',
  '🦶',
  '👂',
  '👃',
  '👶',
  '👧',
  '🧒',
  '👦',
  '👩',
  '🧑',
  '👨',
  '👵',
  '🧓',
  '👴',
  '👮',
  '👷',
  '💂',
  '🕵️',
  '🕵',
  '👸',
  '🤴',
  '👼',
  '🎅',
  '🤶',
  '🦸',
  '🦹',
  '🧙',
  '🧚',
  '💁',
  '🙆',
  '🙅',
  '🙋',
  '🤦',
  '🤷',
  '🙇',
  '🚶',
  '🏃',
  '💃',
  '🕺',
  '🧘',
]);

const SKIN_TONE_STORAGE_KEY = 'pkchat_emoji_skin_tones_v1';

/**
 * Strips any Fitzpatrick skin-tone modifier (U+1F3FB..U+1F3FF) from an emoji to identify its base glyph.
 */
export function stripSkinToneModifier(emoji: string): string {
  return (emoji || '').replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '');
}

/**
 * Returns true strictly for hand/gesture emojis that legitimately support Fitzpatrick skin tones
 * (e.g. 🖕, 👍, 👏, 🙏) and false for faces/symbols/weather (e.g. 😂, ❤️, 🌧️, 🌙).
 */
export function isSkinToneEligibleEmoji(emoji: string): boolean {
  const base = stripSkinToneModifier(emoji).trim();
  if (!base) return false;
  return SKIN_TONE_ELIGIBLE_EMOJIS.has(base) || SKIN_TONE_ELIGIBLE_EMOJIS.has(base.replace(/\uFE0F/g, ''));
}

/**
 * Applies a Fitzpatrick skin-tone modifier ONLY to eligible emojis without breaking variation selectors.
 * Non-eligible emojis (like 😂) are returned completely unchanged.
 */
export function applySkinToneToEmoji(emoji: string, modifier: string): string {
  const base = stripSkinToneModifier(emoji).trim();
  if (!isSkinToneEligibleEmoji(base)) return emoji;
  if (!modifier) return base;
  // Strip trailing variation selector-16 (U+FE0F) before adding Fitzpatrick modifier per Unicode UTS #51
  const cleanBase = base.replace(/\uFE0F$/u, '');
  return `${cleanBase}${modifier}`;
}

/**
 * Returns all 6 WhatsApp-style skin-tone variants for an eligible emoji, or `[emoji]` if ineligible.
 */
export function getSkinToneVariants(emoji: string): string[] {
  const base = stripSkinToneModifier(emoji).trim();
  if (!isSkinToneEligibleEmoji(base)) return [emoji];
  return EMOJI_SKIN_TONE_MODIFIERS.map((tone) => applySkinToneToEmoji(base, tone.modifier));
}

export function loadSavedEmojiSkinTones(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SKIN_TONE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && isSkinToneEligibleEmoji(k)) {
        out[stripSkinToneModifier(k)] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveEmojiSkinTone(emoji: string, modifier: string): Record<string, string> {
  const current = loadSavedEmojiSkinTones();
  const base = stripSkinToneModifier(emoji).trim();
  if (!isSkinToneEligibleEmoji(base)) return current;
  if (!modifier) {
    delete current[base];
  } else {
    current[base] = modifier;
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SKIN_TONE_STORAGE_KEY, JSON.stringify(current));
    } catch {
      // Non-fatal storage limit
    }
  }
  return current;
}

export const THREE_D_LIVE_EMOJIS: Array<{
  emoji: string;
  label: string;
  effect?: FullScreenEffectType;
}> = [
  { emoji: '✈️', label: 'Plane Flight', effect: 'plane' },
  { emoji: '🛫', label: 'Takeoff', effect: 'plane' },
  { emoji: '🛬', label: 'Landing', effect: 'plane' },
  { emoji: '🌧️', label: 'Rain Water', effect: 'rain' },
  { emoji: '💧', label: 'Water Drop', effect: 'rain' },
  { emoji: '🌦️', label: 'Sun Rain', effect: 'rain' },
  { emoji: '⛈️', label: 'Thunder Rain', effect: 'rain' },
  { emoji: '🌅', label: 'Good Morning', effect: 'sunrise' },
  { emoji: '☀️', label: 'Sunrise Glow', effect: 'sunrise' },
  { emoji: '🌙', label: 'Good Night', effect: 'night' },
  { emoji: '🌌', label: 'Starry Night', effect: 'night' },
  { emoji: '😴', label: 'Sweet Dreams', effect: 'night' },
  { emoji: '🌟', label: 'Starlight', effect: 'night' },
  { emoji: '🚗', label: 'On the way', effect: 'arrive' },
  { emoji: '🩵', label: 'PK I love you', effect: 'hearts' },
  { emoji: '😘', label: 'Kiss Blow', effect: 'hearts' },
  { emoji: '🎂', label: 'Birthday Cake', effect: 'confetti' },
  { emoji: '🎉', label: 'Confetti Party', effect: 'confetti' },
  { emoji: '🥳', label: 'Celebration', effect: 'confetti' },
  { emoji: '🔥', label: 'Fire Sparks', effect: 'sparks' },
  { emoji: '🚀', label: 'Rocket Launch', effect: 'sparks' },
  { emoji: '❄️', label: 'Snowfall', effect: 'weather' },
  { emoji: '😂', label: 'Joy Laugh' },
  { emoji: '🙏', label: 'Warm Thanks' },
  { emoji: '👏', label: 'Bravo Clap' },
  { emoji: '👍', label: 'Thumbs Up' },
];

export const FULL_SCREEN_EFFECT_CONFIG: Record<
  FullScreenEffectType,
  {
    title: string;
    particles: string[];
    animationClass: 'animate-pk-heart-rise' | 'animate-pk-confetti-fall';
    accentGradient: string;
    durationMs: number;
  }
> = {
  rain: {
    title: '3D Water & Rain Glass',
    particles: ['💧', '🌧️'],
    animationClass: 'animate-pk-confetti-fall',
    accentGradient: 'from-slate-900/24 via-sky-900/16 to-sky-950/22',
    durationMs: 2050,
  },
  sunrise: {
    title: '3D Realistic Sunrise',
    particles: ['🌅', '☀️'],
    animationClass: 'animate-pk-heart-rise',
    accentGradient: 'from-sky-400/10 via-amber-300/22 to-orange-400/30',
    durationMs: 2150,
  },
  night: {
    title: '3D Good Night Moon & Stars',
    particles: ['🌙', '🌟', '⭐'],
    animationClass: 'animate-pk-heart-rise',
    accentGradient: 'from-[#020817]/78 via-[#071734]/66 to-[#0b234d]/52',
    durationMs: 2150,
  },
  plane: {
    title: '3D Plane Flight',
    particles: ['✈️', '☁️'],
    animationClass: 'animate-pk-heart-rise',
    accentGradient: 'from-sky-500/12 via-cyan-400/8 to-blue-600/14',
    durationMs: 2200,
  },
  arrive: {
    title: 'On the way',
    particles: ['🚗', '💨', '📍'],
    animationClass: 'animate-pk-heart-rise',
    accentGradient: 'from-sky-500/14 via-blue-400/10 to-sky-600/16',
    durationMs: 2100,
  },
  hearts: {
    title: 'PK I love you',
    particles: ['🩵', '💙'],
    animationClass: 'animate-pk-heart-rise',
    accentGradient: 'from-cyan-400/16 via-sky-400/12 to-blue-500/16',
    durationMs: 2150,
  },
  confetti: {
    title: 'Celebration Confetti',
    particles: ['🎉', '🥳', '🎂', '🎊', '🎈'],
    animationClass: 'animate-pk-confetti-fall',
    accentGradient: 'from-sky-400/16 via-amber-400/12 to-cyan-400/16',
    durationMs: 2400,
  },
  sparks: {
    title: 'Fire & Rocket Sparks',
    particles: ['🔥', '🚀', '⚡', '💫'],
    animationClass: 'animate-pk-heart-rise',
    accentGradient: 'from-amber-500/16 via-orange-500/12 to-sky-400/14',
    durationMs: 2400,
  },
  weather: {
    title: 'Sky Snowfall',
    particles: ['❄️', '🌨️', '❄️'],
    animationClass: 'animate-pk-confetti-fall',
    accentGradient: 'from-sky-400/20 via-cyan-300/14 to-blue-500/16',
    durationMs: 2400,
  },
};

export const QUICK_REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '🙏', '👍'] as const;

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Synthesizes expressive Web Audio Soundmoji effects for 👏 😂 🥁 🎉 ❤️ without external files.
 */
export function playSoundmojiAudio(idOrEmoji: string): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const normalized =
    idOrEmoji.includes('👏') || idOrEmoji === 'clap'
      ? 'clap'
      : idOrEmoji.includes('😂') || idOrEmoji === 'laugh'
        ? 'laugh'
        : idOrEmoji.includes('🥁') || idOrEmoji === 'drum'
          ? 'drum'
          : idOrEmoji.includes('🎉') || idOrEmoji === 'party'
            ? 'party'
            : idOrEmoji.includes('❤️') || idOrEmoji === 'heart'
              ? 'heart'
              : null;

  if (!normalized) return;

  try {
    const now = ctx.currentTime;

    if (normalized === 'clap') {
      [0, 0.09, 0.19, 0.3, 0.42].forEach((offset, i) => {
        const bufferSize = Math.floor(ctx.sampleRate * 0.06);
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let j = 0; j < bufferSize; j++) {
          data[j] = (Math.random() * 2 - 1) * Math.exp(-j / (bufferSize * 0.3));
        }
        const noise = ctx.createBufferSource();
        noise.buffer = buffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1250 + i * 160;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.22, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.06);
        noise.connect(filter).connect(gain).connect(ctx.destination);
        noise.start(now + offset);
      });
      return;
    }

    if (normalized === 'laugh') {
      [587, 523, 493, 440, 523].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const t = now + i * 0.1;
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.18, t + 0.045);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.85, t + 0.09);
        gain.gain.setValueAtTime(0.16, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.1);
      });
      return;
    }

    if (normalized === 'drum') {
      [0, 0.08, 0.16, 0.24, 0.32, 0.42].forEach((offset, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const t = now + offset;
        osc.frequency.setValueAtTime(i === 5 ? 190 : 145, t);
        osc.frequency.exponentialRampToValueAtTime(52, t + 0.09);
        gain.gain.setValueAtTime(i === 5 ? 0.34 : 0.2, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.11);
      });
      return;
    }

    if (normalized === 'party') {
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const t = now + i * 0.075;
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.16, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.25);
      });
      return;
    }

    if (normalized === 'heart') {
      [0, 0.18].forEach((offset, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const t = now + offset;
        osc.frequency.setValueAtTime(i === 0 ? 118 : 102, t);
        osc.frequency.exponentialRampToValueAtTime(48, t + 0.14);
        gain.gain.setValueAtTime(0.32, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.16);
      });
      const chime = ctx.createOscillator();
      const chimeGain = ctx.createGain();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(880, now + 0.24);
      chimeGain.gain.setValueAtTime(0.1, now + 0.24);
      chimeGain.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
      chime.connect(chimeGain).connect(ctx.destination);
      chime.start(now + 0.24);
      chime.stop(now + 0.58);
    }
  } catch {
    // Non-fatal in headless or audio-restricted environments
  }
}

/**
 * Splits a string into grapheme clusters (falling back to codepoint array when Intl.Segmenter is unavailable).
 */
function splitEmojiGraphemes(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const noSpaces = trimmed.replace(/\s+/g, '');
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      return Array.from(seg.segment(noSpaces), (s) => s.segment);
    } catch {
      // fallback below
    }
  }
  return Array.from(noSpaces);
}

/**
 * Returns true if the message consists exclusively of 1 to 3 emojis (including skin-toned gestures like 🖕🏽 or 😂).
 * Used to render clean, box-free standalone emojis directly on the chat canvas just like official WhatsApp.
 */
export function isLarge3DEmojiMessage(text: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed || trimmed.length > 36) return false;
  if (/[A-Za-z0-9]/.test(trimmed)) return false;
  const graphemes = splitEmojiGraphemes(trimmed);
  if (graphemes.length < 1 || graphemes.length > 3) return false;
  const emojiPattern = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})/u;
  return graphemes.every((g) => emojiPattern.test(g));
}

function boundedEditDistance(a: string, b: string, maxDist = 2): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  let prev = new Array<number>(lb + 1);
  let curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function normalizeGreetingTokens(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/([a-z])\1{2,}/g, '$1$1')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function isGoodWordToken(tok: string): boolean {
  if (!tok) return false;
  const collapsed = tok.replace(/([a-z])\1+/g, '$1');
  if (
    tok === 'good' ||
    tok === 'gud' ||
    tok === 'gd' ||
    tok === 'goud' ||
    tok === 'g00d' ||
    collapsed === 'god' ||
    collapsed === 'gud'
  ) {
    return true;
  }
  return tok.startsWith('g') && tok.length >= 3 && tok.length <= 5 && boundedEditDistance(tok, 'good', 1) <= 1;
}

/**
 * Smart typo-tolerant Good Morning detector (supports "good morning", "good mornig",
 * "gud morning", "gmorning", "gm", emojis, and multilingual phrases).
 */
export function isGoodMorningGreeting(text: string): boolean {
  const t = (text || '').trim();
  if (!t) return false;
  const lower = t.toLowerCase();

  if (
    t.includes('🌅') ||
    t.includes('🌄') ||
    t.includes('🌞') ||
    t.includes('☀️') ||
    t.includes('☀') ||
    t.includes('காலை வணக்கம்') ||
    t.includes('இனிய காலை') ||
    t.includes('குட் மார்னிங்') ||
    t.includes('සුභ උදෑසනක්') ||
    t.includes('सुप्रभात') ||
    t.includes('صباح الخير') ||
    t.includes('おはよう') ||
    /\b(good\s+morning|morning\s+sunshine|happy\s+morning|sunrise|kaalai\s+vanakkam|iniya\s+kaalai|suba\s+udasanak|suprabhat|bonjour|buenos\s+dias|guten\s+morgen|selamat\s+pagi)\b/i.test(
      lower
    ) ||
    /\b(g\.?\s*m\.?|gm+|gmorning|gmornig|gmornin|gmorn|goodmorning|goodmornig|goodmornin|goodmrng|gudmrng|gdmrng|gdmorning|gudmorning)\b/i.test(
      lower
    )
  ) {
    return true;
  }

  const tokens = normalizeGreetingTokens(t);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (
      tok.startsWith('g') &&
      tok.length >= 6 &&
      tok.length <= 13 &&
      (boundedEditDistance(tok, 'goodmorning', 2) <= 2 || boundedEditDistance(tok, 'gmorning', 2) <= 2)
    ) {
      return true;
    }
    if (i + 1 < tokens.length && isGoodWordToken(tok)) {
      const next = tokens[i + 1];
      if (
        next === 'mrng' ||
        next === 'mrning' ||
        next === 'morng' ||
        next === 'mornin' ||
        (next.startsWith('m') && next.length >= 4 && next.length <= 10 && boundedEditDistance(next, 'morning', 2) <= 2)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Smart typo-tolerant Good Night detector (supports "good night", "gud night",
 * "gnight", "gn", "good nite", "good nigth", emojis, and multilingual phrases).
 */
export function isGoodNightGreeting(text: string): boolean {
  const t = (text || '').trim();
  if (!t) return false;
  const lower = t.toLowerCase();

  if (
    t.includes('🌙') ||
    t.includes('😴') ||
    t.includes('🌌') ||
    t.includes('🌠') ||
    t.includes('🌟') ||
    t.includes('இரவு வணக்கம்') ||
    t.includes('இனிய இரவு') ||
    t.includes('குட் நைட்') ||
    t.includes('සුභ රාත්‍රියක්') ||
    t.includes('शुभ रात्रि') ||
    t.includes('تصبح على خير') ||
    t.includes('おやすみ') ||
    /\b(good\s+night|goodnight|sweet\s+dreams|nighty\s+night|iravu\s+vanakkam|iniya\s+iravu|suba\s+rathriyak|shubh\s+ratri|bonne\s+nuit|buenas\s+noches|gute\s+nacht|selamat\s+malam)\b/i.test(
      lower
    ) ||
    /\b(g\.?\s*n\.?|gn+|gn8|gnight|gnite|goodnite|goodnigt|goodniht|goodnght|gudnight|gudnite|gudn8|gdnight|gdnite|gdn8)\b/i.test(
      lower
    )
  ) {
    return true;
  }

  const tokens = normalizeGreetingTokens(t);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (
      tok.startsWith('g') &&
      tok.length >= 5 &&
      tok.length <= 11 &&
      (boundedEditDistance(tok, 'goodnight', 2) <= 2 || boundedEditDistance(tok, 'gnight', 2) <= 2)
    ) {
      return true;
    }
    if (i + 1 < tokens.length && isGoodWordToken(tok)) {
      const next = tokens[i + 1];
      if (
        next === 'n8' ||
        next === 'nyt' ||
        next === 'nyte' ||
        next === 'nite' ||
        next === 'nght' ||
        (next.startsWith('n') && next.length >= 3 && next.length <= 8 && boundedEditDistance(next, 'night', 2) <= 2)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Detects realistic receiver display effects when opening/receiving Rain/Water, Good Morning/Sunrise,
 * or Good Night messages (supports emojis + English, typo variants, Tamil, Tanglish, Sinhala, Hindi phrases).
 */
export function detectReceiverAmbientEffect(text: string): 'rain' | 'sunrise' | 'night' | 'plane' | null {
  const t = (text || '').trim();
  if (!t) return null;
  const lower = t.toLowerCase();

  // Rain / Water glass effect
  if (
    t.includes('🌧️') ||
    t.includes('🌧') ||
    t.includes('🌦️') ||
    t.includes('🌦') ||
    t.includes('⛈️') ||
    t.includes('⛈') ||
    t.includes('☔') ||
    t.includes('💧') ||
    t.includes('💦') ||
    t.includes('🌊') ||
    /\b(rain|raining|rainy|heavy rain|rain shower|raindrop|water pour|mazhai|malai)\b/i.test(lower) ||
    t.includes('மழை') ||
    t.includes('வடிகிறது') ||
    t.includes('වැස්ස') ||
    t.includes('बारिश')
  ) {
    return 'rain';
  }

  // Lifelike Plane Flight / Takeoff / Landing
  if (t.includes('✈️') || t.includes('✈') || t.includes('🛫') || t.includes('🛬')) {
    return 'plane';
  }

  // Good Morning / Sunrise spreading sunlight effect (with typo tolerance)
  if (isGoodMorningGreeting(t)) {
    return 'sunrise';
  }

  // Good Night darkening starry sky effect (with typo tolerance)
  if (isGoodNightGreeting(t)) {
    return 'night';
  }

  return null;
}

/**
 * Helper to detect whether a message is a Plane flight emoji message.
 */
export function isPlaneFlightMessage(text: string): boolean {
  const t = text || '';
  return t.includes('✈️') || t.includes('✈') || t.includes('🛫') || t.includes('🛬');
}

/**
 * Detects synchronized ambient chat effects for matching emojis & weather/day-time messages
 * (returns null for regular normal emojis like 😂, 👍, and Take Care).
 * Strictly isolated so unrelated sparkles/keywords never hijack another animation.
 */
export function detectFullScreenEmojiEffect(text: string): FullScreenEffectType | null {
  const lower = (text || '').toLowerCase();
  if (lower.includes('take care') || lower.includes('takecare')) {
    return null;
  }

  const receiverAmbient = detectReceiverAmbientEffect(text);
  if (receiverAmbient) return receiverAmbient;

  const t = text || '';
  if (
    t.includes('வந்து கொண்டிருக்கிறேன்') ||
    /\b(on the way)\b/i.test(t)
  ) {
    return 'arrive';
  }
  if (
    t.includes('🩵') ||
    lower.includes('pk i love you') ||
    lower.includes('pk chat i love you') ||
    t.includes('❤️') ||
    t.includes('❤') ||
    t.includes('😘') ||
    t.includes('💖') ||
    t.includes('😍')
  ) {
    return 'hearts';
  }
  if (t.includes('🎂') || t.includes('🎉') || t.includes('🥳') || t.includes('🎊') || t.includes('🎆')) {
    return 'confetti';
  }
  if (t.includes('🔥') || t.includes('🚀') || t.includes('⚡')) {
    return 'sparks';
  }
  if (t.includes('❄️') || t.includes('❄') || t.includes('🌨️') || t.includes('🌨')) {
    return 'weather';
  }
  return null;
}

/**
 * Formats a `datetime-local` input value for "Tonight 12:00 AM" (the upcoming midnight).
 */
export function getTonightMidnightDate(): Date {
  const now = new Date();
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0
  );
  return midnight;
}

export function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
