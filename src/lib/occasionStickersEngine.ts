/**
 * PK Chat — Multi-Language & Typo/Shortcut Occasion Detection + Small Emoji Classifier
 *
 * Strictly scoped to key occasions ONLY:
 *  - good_morning
 *  - good_afternoon
 *  - good_night
 *  - birthday
 *  - christmas
 *  - new_year
 *  - festival (Pongal, Diwali/Deepavali, Eid/Ramadan, Vesak, Avurudu, Holi, Onam,
 *              Navaratri/Dussehra, Lunar New Year, Hanukkah, Easter, Ugadi, Vishu, Baisakhi, etc.)
 *
 * Ordinary/small standalone emojis (1–3 emojis with no occasion words) NEVER trigger
 * occasion animations; they are classified separately for the directional mini emoji shower.
 */

export type KeyOccasionType =
  | 'good_morning'
  | 'good_afternoon'
  | 'good_night'
  | 'birthday'
  | 'christmas'
  | 'new_year'
  | 'festival';

export interface DetectedOccasion {
  type: KeyOccasionType;
  /** Compact persistence key stored in optional `occasion_key` (e.g. `good_morning`, `festival:pongal`) */
  occasionKey: string;
  /** Clean display headline shown inside the PK frosted-glass sticker card (never includes brand text) */
  headline: string;
  /** Short warm caption shown beneath the headline inside the sticker card */
  subline: string;
  /** Specific festival variant for bespoke SVG artwork */
  festivalVariant?:
    | 'pongal'
    | 'diwali'
    | 'eid'
    | 'vesak'
    | 'holi'
    | 'lunar_new_year'
    | 'easter'
    | 'hanukkah'
    | 'generic';
}

export interface SmallEmojiMessageInfo {
  emojis: string[];
  primaryEmoji: string;
  count: number;
}

const PLAYED_FX_STORAGE_KEY = 'pk_played_chat_fx_v2';
const MAX_PLAYED_FX_IDS = 180;

function readPlayedFxSet(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(PLAYED_FX_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string'));
    }
  } catch {
    // Ignore storage errors
  }
  return new Set();
}

export function hasPlayedMessageFx(messageId: string): boolean {
  if (!messageId) return true;
  return readPlayedFxSet().has(messageId);
}

export function markMessageFxPlayed(messageId: string): void {
  if (!messageId || typeof window === 'undefined') return;
  try {
    const existing = readPlayedFxSet();
    if (existing.has(messageId)) return;
    existing.add(messageId);
    const trimmed = Array.from(existing).slice(-MAX_PLAYED_FX_IDS);
    window.localStorage.setItem(PLAYED_FX_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Splits a string into grapheme clusters safely across browsers.
 */
function splitGraphemes(text: string): string[] {
  const noSpaces = text.replace(/\s+/g, '');
  if (!noSpaces) return [];
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      return Array.from(seg.segment(noSpaces), (s) => s.segment);
    } catch {
      // Fallback below
    }
  }
  return Array.from(noSpaces);
}

/**
 * Detects whether a message consists strictly of 1–3 standalone small emojis (no letters/digits/words).
 * These messages NEVER trigger full greeting/festival animations and instead play the directional mini emoji shower.
 */
export function extractSmallEmojiMessage(text: string): SmallEmojiMessageInfo | null {
  const trimmed = (text || '').trim();
  if (!trimmed || trimmed.length > 42) return null;
  // Must not contain any alphanumeric or non-emoji script characters
  if (/[\p{L}\p{N}]/u.test(trimmed)) return null;
  const graphemes = splitGraphemes(trimmed);
  if (graphemes.length < 1 || graphemes.length > 3) return null;
  const emojiPattern = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})/u;
  if (!graphemes.every((g) => emojiPattern.test(g))) return null;
  return {
    emojis: graphemes,
    primaryEmoji: graphemes[0],
    count: graphemes.length,
  };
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

function stripLatinDiacritics(str: string): string {
  try {
    return str.replace(/[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]+/g, (segment) =>
      segment.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    );
  } catch {
    return str;
  }
}

function tokenizeLatin(text: string): string[] {
  return stripLatinDiacritics(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/([a-z])\1{2,}/g, '$1$1')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function isGoodToken(tok: string): boolean {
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

function isHappyToken(tok: string): boolean {
  if (!tok) return false;
  if (tok === 'happy' || tok === 'hapy' || tok === 'happi' || tok === 'hpy' || tok === 'hap') return true;
  return tok.startsWith('h') && tok.length >= 4 && tok.length <= 7 && boundedEditDistance(tok, 'happy', 2) <= 2;
}

function isMerryToken(tok: string): boolean {
  if (!tok) return false;
  if (tok === 'merry' || tok === 'mery' || tok === 'marry' || tok === 'mry') return true;
  return tok.startsWith('m') && tok.length >= 4 && tok.length <= 6 && boundedEditDistance(tok, 'merry', 1) <= 1;
}

function matchesBirthday(raw: string, normalizedLower: string, tokens: string[]): boolean {
  // Multi-language scripts: Tamil, Sinhala, Chinese, Russian, Hindi, Arabic, Japanese, Korean, Thai, Telugu, Malayalam
  if (
    raw.includes('பிறந்தநாள்') ||
    raw.includes('பிறந்த நாள்') ||
    raw.includes('උපන්දින') ||
    raw.includes('生日快乐') ||
    raw.includes('生日快樂') ||
    raw.includes('生快') ||
    normalizedLower.includes('днем рождения') ||
    normalizedLower.includes('днём рождения') ||
    raw.includes('जन्मदिन') ||
    raw.includes('عيد ميلاد') ||
    raw.includes('お誕生日') ||
    raw.includes('誕生日おめでとう') ||
    raw.includes('생일 축하') ||
    raw.includes('생일축하') ||
    raw.includes('สุขสันต์วันเกิด') ||
    raw.includes('జన్మదిన') ||
    raw.includes('ജന്മദിന')
  ) {
    return true;
  }

  // Exact multi-language Latin & shortcuts
  if (
    /\b(hbd|hbday|h\.?b\.?d\.?|bday|b-day|happy\s+b\s*day|happy\s+birthday|many\s+more\s+happy\s+returns|pirantha\s*naal|piranthanaal|pira\s*ntha\s*nal|suba\s+upandinayak|janmadin\s+mubarak|feliz\s+cumpleanos|joyeux\s+anniversaire|bon\s+anniversaire|alles\s+gute\s+zum\s+geburtstag|buon\s+compleanno|feliz\s+aniversario|selamat\s+ulang\s+tahun|s\s+dnem\s+rozhdeniya)\b/i.test(
      normalizedLower
    )
  ) {
    return true;
  }

  // Typo-tolerant token checks
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (
      tok === 'hbd' ||
      tok === 'hbday' ||
      tok === 'bday' ||
      tok === 'brthday' ||
      tok === 'birtday' ||
      tok === 'birthdy' ||
      tok === 'bd'
    ) {
      if (tok === 'bd') {
        if (i > 0 && isHappyToken(tokens[i - 1])) return true;
        continue;
      }
      return true;
    }
    if (tok.startsWith('b') && tok.length >= 6 && tok.length <= 10 && boundedEditDistance(tok, 'birthday', 2) <= 2) {
      return true;
    }
    if (tok.startsWith('h') && tok.length >= 9 && tok.length <= 15 && boundedEditDistance(tok, 'happybirthday', 2) <= 2) {
      return true;
    }
    if (i + 1 < tokens.length && isHappyToken(tok)) {
      const next = tokens[i + 1];
      if (
        next === 'bday' ||
        next === 'bdy' ||
        (next.startsWith('b') && next.length >= 4 && next.length <= 10 && boundedEditDistance(next, 'birthday', 2) <= 2)
      ) {
        return true;
      }
    }
  }
  return false;
}

function matchesChristmas(raw: string, normalizedLower: string, tokens: string[]): boolean {
  if (
    raw.includes('கிறிஸ்துமஸ்') ||
    raw.includes('கிறிஸ்மஸ்') ||
    raw.includes('නත්තල') ||
    raw.includes('圣诞快乐') ||
    raw.includes('聖誕快樂') ||
    raw.includes('圣诞节') ||
    normalizedLower.includes('с рождеством') ||
    normalizedLower.includes('рождеством') ||
    raw.includes('क्रिसमस') ||
    raw.includes('عيد ميلاد مجيد') ||
    raw.includes('メリークリスマス') ||
    raw.includes('메리 크리스마스') ||
    raw.includes('크리스마스')
  ) {
    return true;
  }

  if (
    /\b(merry\s+christmas|merry\s+xmas|happy\s+christmas|happy\s+xmas|xmas|x-mas|x\s+mas|suba\s+naththalak|subha\s+naththalak|feliz\s+navidad|joyeux\s+noel|frohe\s+weihnachten|buon\s+natale|feliz\s+natal|selamat\s+natal|kiristhumas|christmas\s+wishes)\b/i.test(
      normalizedLower
    )
  ) {
    return true;
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === 'xmas' || tok === 'xmastime' || tok === 'chrismas' || tok === 'chirstmas' || tok === 'cristmas') {
      return true;
    }
    if (
      (tok.startsWith('c') || tok.startsWith('k')) &&
      tok.length >= 7 &&
      tok.length <= 11 &&
      boundedEditDistance(tok, 'christmas', 2) <= 2
    ) {
      return true;
    }
    if (i + 1 < tokens.length && (isMerryToken(tok) || isHappyToken(tok))) {
      const next = tokens[i + 1];
      if (
        next === 'xmas' ||
        next === 'xms' ||
        (next.length >= 6 && next.length <= 11 && boundedEditDistance(next, 'christmas', 2) <= 2)
      ) {
        return true;
      }
    }
  }
  return false;
}

function matchesNewYear(raw: string, normalizedLower: string, tokens: string[]): boolean {
  if (
    raw.includes('புத்தாண்டு') ||
    raw.includes('அலூத்') ||
    raw.includes('අලුත් අවුරුද') ||
    raw.includes('新年快乐') ||
    raw.includes('新年快樂') ||
    raw.includes('新年好') ||
    normalizedLower.includes('с новым годом') ||
    normalizedLower.includes('новым годом') ||
    raw.includes('नव वर्ष') ||
    raw.includes('नया साल') ||
    raw.includes('سنة جديدة سعيدة') ||
    raw.includes('عام جديد سعيد') ||
    raw.includes('あけましておめでとう') ||
    raw.includes('새해 복')
  ) {
    return true;
  }

  if (
    /\b(hny|h\.?n\.?y\.?|happy\s+new\s+year|happy\s+new\s+yr|happy\s+ny|new\s+year\s+wishes|puthandu|puththaandu|puthandu\s+vazhthukkal|suba\s+aluth\s+avuruddak|aluth\s+avurudu|feliz\s+ano\s+nuevo|bonne\s+annee|frohes\s+neues\s+jahr|buon\s+anno|feliz\s+ano\s+novo|selamat\s+tahun\s+baru|nav\s+varsh|naya\s+saal)\b/i.test(
      normalizedLower
    )
  ) {
    return true;
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === 'hny' || tok === 'happynewyear' || tok === 'happinewyear') return true;
    if (tok.startsWith('p') && tok.length >= 7 && tok.length <= 12 && boundedEditDistance(tok, 'puthandu', 2) <= 2) {
      return true;
    }
    if (i + 2 < tokens.length && isHappyToken(tok)) {
      const n1 = tokens[i + 1];
      const n2 = tokens[i + 2];
      if (
        (n1 === 'new' || n1 === 'nu' || boundedEditDistance(n1, 'new', 1) <= 1) &&
        (n2 === 'year' || n2 === 'yr' || n2 === 'yer' || boundedEditDistance(n2, 'year', 1) <= 1)
      ) {
        return true;
      }
    }
    if (i + 1 < tokens.length && (tok === 'new' || tok === 'nu')) {
      const next = tokens[i + 1];
      if (
        (next === 'year' || next === 'yr') &&
        (tokens.length <= 4 || tokens.some((t) => isHappyToken(t) || t === 'wishes' || t === 'wish'))
      ) {
        return true;
      }
    }
  }
  return false;
}

function matchFestival(
  raw: string,
  normalizedLower: string,
  tokens: string[]
): { key: string; headline: string; subline: string; variant: DetectedOccasion['festivalVariant'] } | null {
  // Pongal / Thai Pongal
  if (
    raw.includes('பொங்கல்') ||
    raw.includes('தைப்பொங்கல்') ||
    /\b(thai\s+pongal|pongal|ponggal|mattupongal|mattu\s+pongal|sankranti|makar\s+sankranti)\b/i.test(normalizedLower) ||
    tokens.some((t) => t.startsWith('p') && t.length >= 5 && t.length <= 8 && boundedEditDistance(t, 'pongal', 1) <= 1)
  ) {
    return {
      key: 'festival:pongal',
      headline: 'Happy Pongal',
      subline: 'Harvest warmth, abundance & joy',
      variant: 'pongal',
    };
  }

  // Diwali / Deepavali
  if (
    raw.includes('தீபாவளி') ||
    raw.includes('दिवाली') ||
    raw.includes('दीपावली') ||
    raw.includes('දීපාවලි') ||
    /\b(diwali|deepavali|deepawali|diwalee|depavali)\b/i.test(normalizedLower) ||
    tokens.some(
      (t) =>
        (t.startsWith('d') && t.length >= 5 && t.length <= 10 && (boundedEditDistance(t, 'diwali', 1) <= 1 || boundedEditDistance(t, 'deepavali', 2) <= 2))
    )
  ) {
    return {
      key: 'festival:diwali',
      headline: 'Happy Diwali',
      subline: 'Festival of lights, peace & brightness',
      variant: 'diwali',
    };
  }

  // Eid / Ramadan / Ramzan
  if (
    raw.includes('ஈத்') ||
    raw.includes('ரம்ஜான்') ||
    raw.includes('நோன்பு') ||
    raw.includes('عيد مبارك') ||
    raw.includes('رمضان') ||
    raw.includes('ईद मुबारक') ||
    /\b(eid\s+mubarak|eid\s+ul|eid\s+al|ramadan\s+mubarak|ramadan\s+kareem|ramzan\s+mubarak|happy\s+eid|happy\s+ramadan|happy\s+ramzan|selamat\s+hari\s+raya)\b/i.test(
      normalizedLower
    )
  ) {
    const isRamadan = /ramad|ramz|رمضان|ரம்ஜான்/i.test(raw + ' ' + normalizedLower);
    return {
      key: isRamadan ? 'festival:ramadan' : 'festival:eid',
      headline: isRamadan ? 'Ramadan Mubarak' : 'Eid Mubarak',
      subline: 'Peace, blessings & togetherness',
      variant: 'eid',
    };
  }

  // Vesak
  if (
    raw.includes('වෙසක්') ||
    raw.includes('வெசாக்') ||
    /\b(vesak|wesak|happy\s+vesak|suba\s+vesak|buddha\s+purnima)\b/i.test(normalizedLower)
  ) {
    return {
      key: 'festival:vesak',
      headline: 'Happy Vesak',
      subline: 'Serenity, light & compassion',
      variant: 'vesak',
    };
  }

  // Lunar / Chinese New Year
  if (
    raw.includes('春节快乐') ||
    raw.includes('春節快樂') ||
    raw.includes('恭喜发财') ||
    raw.includes('恭喜發財') ||
    /\b(lunar\s+new\s+year|chinese\s+new\s+year|gong\s+xi\s+fa\s+cai|gong\s+xi|chuc\s+mung\s+nam\s+moi|seollal)\b/i.test(
      normalizedLower
    )
  ) {
    return {
      key: 'festival:lunar_new_year',
      headline: 'Lunar New Year',
      subline: 'Prosperity, harmony & good fortune',
      variant: 'lunar_new_year',
    };
  }

  // Holi
  if (
    raw.includes('होली') ||
    raw.includes('ஹோலி') ||
    /\b(happy\s+holi|holi\s+hai|holi\s+wishes)\b/i.test(normalizedLower)
  ) {
    return {
      key: 'festival:holi',
      headline: 'Happy Holi',
      subline: 'Vibrant joy, warmth & celebration',
      variant: 'holi',
    };
  }

  // Easter
  if (
    raw.includes('ஈஸ்டர்') ||
    raw.includes('පාස්කු') ||
    raw.includes('复活节') ||
    raw.includes('復活節') ||
    normalizedLower.includes('с пасхой') ||
    /\b(happy\s+easter|easter\s+sunday|easter\s+wishes|felices\s+pascuas|joyeuses\s+paques)\b/i.test(normalizedLower)
  ) {
    return {
      key: 'festival:easter',
      headline: 'Happy Easter',
      subline: 'Hope, renewal & bright blessings',
      variant: 'easter',
    };
  }

  // Hanukkah
  if (
    raw.includes('חנוכה') ||
    /\b(hanukkah|chanukah|happy\s+hanukkah|chag\s+sameach)\b/i.test(normalizedLower)
  ) {
    return {
      key: 'festival:hanukkah',
      headline: 'Happy Hanukkah',
      subline: 'Eight nights of light & warmth',
      variant: 'hanukkah',
    };
  }

  // Other Major Regional / Cultural Festivals (Onam, Navaratri, Dussehra, Ugadi, Vishu, Baisakhi, Thaipusam, Karthigai, Thanksgiving)
  const genericFestivalMatch = normalizedLower.match(
    /\b(onam|navaratri|navratri|dussehra|vijayadashami|ugadi|vishu|baisakhi|vaisakhi|thaipusam|karthigai\s+deepam|mahashivratri|ganesh\s+chaturthi|vinayagar\s+chaturthi|janmashtami|raksha\s+bandhan|thanksgiving)\b/i
  );
  if (
    genericFestivalMatch ||
    raw.includes('ஓணம்') ||
    raw.includes('ഓണം') ||
    raw.includes('நவராத்திரி') ||
    raw.includes('தைப்பூசம்') ||
    raw.includes('கார்த்திகை தீபம்')
  ) {
    let label = 'Happy Festival';
    if (genericFestivalMatch?.[1]) {
      const clean = genericFestivalMatch[1]
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
      label = clean.toLowerCase() === 'thanksgiving' ? 'Happy Thanksgiving' : `Happy ${clean}`;
    } else if (raw.includes('ஓணம்') || raw.includes('ഓണം')) {
      label = 'Happy Onam';
    } else if (raw.includes('நவராத்திரி')) {
      label = 'Happy Navaratri';
    } else if (raw.includes('தைப்பூசம்')) {
      label = 'Happy Thaipusam';
    } else if (raw.includes('கார்த்திகை தீபம்')) {
      label = 'Happy Karthigai Deepam';
    }
    return {
      key: `festival:${label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      headline: label,
      subline: 'Warm festive wishes & bright moments',
      variant: 'generic',
    };
  }

  return null;
}

function matchesGoodMorning(raw: string, normalizedLower: string, tokens: string[]): boolean {
  // Multi-language scripts: Tamil, Sinhala, Chinese, Russian, Hindi, Arabic, Japanese, Korean, Thai, Telugu, Malayalam
  if (
    raw.includes('காலை வணக்கம்') ||
    raw.includes('இனிய காலை') ||
    raw.includes('குட் மார்னிங்') ||
    raw.includes('සුභ උදෑසනක්') ||
    raw.includes('උදෑසනක්') ||
    raw.includes('早上好') ||
    raw.includes('早安') ||
    raw.includes('早晨好') ||
    normalizedLower.includes('доброе утро') ||
    normalizedLower.includes('с добрым утром') ||
    raw.includes('सुप्रभात') ||
    raw.includes('गुड मॉर्निंग') ||
    raw.includes('صباح الخير') ||
    raw.includes('صباح النور') ||
    raw.includes('おはよう') ||
    raw.includes('좋은 아침') ||
    raw.includes('อรุณสวัสดิ์') ||
    raw.includes('శుభోదయం') ||
    raw.includes('സുപ്രഭാതം')
  ) {
    return true;
  }

  // Exact shortcuts, Tanglish, Singlish, European, SE Asian phrases
  if (
    /\b(good\s+morning|morning\s+sunshine|happy\s+morning|lovely\s+morning|kaalai\s+vanakkam|kalai\s+vanakkam|iniya\s+kaalai|iniya\s+kalai|suba\s+udasanak|subha\s+udasanak|suba\s+udesanak|subha\s+udesanak|suprabhat|bonjour|buenos\s+dias|guten\s+morgen|buongiorno|bom\s+dia|selamat\s+pagi|magandang\s+umaga|dobroye\s+utro|dobroe\s+utro|zaoshang\s+hao|zao\s+an)\b/i.test(
      normalizedLower
    ) ||
    /\b(g\.?\s*m\.?|gm+|mrng|mrning|morn|mornin|mornig|gmorning|gmornig|gmornin|gmorn|goodmorning|goodmornig|goodmornin|goodmrng|gudmrng|gdmrng|gdmorning|gudmorning|gudmorn|gdmorn)\b/i.test(
      normalizedLower
    )
  ) {
    return true;
  }

  // Typo-tolerant token checks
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
    if (i + 1 < tokens.length && isGoodToken(tok)) {
      const next = tokens[i + 1];
      if (
        next === 'mrng' ||
        next === 'mrning' ||
        next === 'morng' ||
        next === 'mornin' ||
        next === 'morn' ||
        (next.startsWith('m') && next.length >= 4 && next.length <= 10 && boundedEditDistance(next, 'morning', 2) <= 2)
      ) {
        return true;
      }
    }
  }
  return false;
}

function matchesGoodAfternoon(raw: string, normalizedLower: string, tokens: string[]): boolean {
  // Multi-language scripts: Tamil, Sinhala, Chinese, Russian, Hindi, Arabic, Japanese, Korean, Thai
  if (
    raw.includes('மதிய வணக்கம்') ||
    raw.includes('இனிய மதிய') ||
    raw.includes('குட் ஆப்டர்நூன்') ||
    raw.includes('සුභ දහවලක්') ||
    raw.includes('දහවලක්') ||
    raw.includes('下午好') ||
    raw.includes('午安') ||
    normalizedLower.includes('добрый день') ||
    raw.includes('शुभ दोपहर') ||
    raw.includes('गुड आफ्टरनून') ||
    raw.includes('مساء النور') ||
    raw.includes('نهارك سعيد') ||
    raw.includes('こんにちは') ||
    raw.includes('좋은 오후') ||
    raw.includes('สวัสดีตอนบ่าย')
  ) {
    return true;
  }

  // Exact shortcuts, Tanglish, Singlish, European, SE Asian phrases
  if (
    /\b(good\s+afternoon|happy\s+afternoon|lovely\s+afternoon|mathiya\s+vanakkam|madiya\s+vanakkam|madhiya\s+vanakkam|iniya\s+mathiyam|suba\s+dahawalak|subha\s+dahawalak|shubh\s+dopahar|buenas\s+tardes|bon\s+apres\s*midi|guten\s+tag|buon\s+pomeriggio|boa\s+tarde|selamat\s+siang|selamat\s+tengah\s+hari|magandang\s+hapon|dobry\s+den|dobryy\s+den|xiawu\s+hao)\b/i.test(
      normalizedLower
    ) ||
    /\b(g\.?\s*a\.?|ga|aftrn|aftrnoon|afternon|afternun|aftnoon|gafternoon|goodafternoon|goodaftrn|gudaftrn|gdaftrn|gudafternoon|gdafternoon|gudaftrnoon)\b/i.test(
      normalizedLower
    )
  ) {
    // Avoid matching stray "ga" inside long unrelated sentences unless short greeting or accompanied by greeting word
    if (/\bga\b/i.test(normalizedLower) && tokens.length > 4 && !tokens.some((t) => isGoodToken(t) || t === 'bro' || t === 'frnd' || t === 'friend' || t === 'all' || t === 'everyone' || t === 'dear')) {
      // Only check remaining explicit patterns below
    } else {
      return true;
    }
  }

  // Typo-tolerant token checks
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (
      tok.startsWith('g') &&
      tok.length >= 8 &&
      tok.length <= 15 &&
      (boundedEditDistance(tok, 'goodafternoon', 2) <= 2 || boundedEditDistance(tok, 'gafternoon', 2) <= 2)
    ) {
      return true;
    }
    if (i + 1 < tokens.length && isGoodToken(tok)) {
      const next = tokens[i + 1];
      if (
        next === 'aftrn' ||
        next === 'aftr' ||
        next === 'aft' ||
        next === 'afternun' ||
        next === 'aftrnoon' ||
        next === 'noon' ||
        (next.startsWith('a') && next.length >= 5 && next.length <= 12 && boundedEditDistance(next, 'afternoon', 2) <= 2)
      ) {
        return true;
      }
    }
  }
  return false;
}

function matchesGoodNight(raw: string, normalizedLower: string, tokens: string[]): boolean {
  // Multi-language scripts: Tamil, Sinhala, Chinese, Russian, Hindi, Arabic, Japanese, Korean, Thai, Telugu, Malayalam
  if (
    raw.includes('இரவு வணக்கம்') ||
    raw.includes('இனிய இரவு') ||
    raw.includes('குட் நைட்') ||
    raw.includes('සුභ රාත්‍රියක්') ||
    raw.includes('රාත්‍රියක්') ||
    raw.includes('晚安') ||
    raw.includes('晚上好梦') ||
    normalizedLower.includes('спокойной ночи') ||
    normalizedLower.includes('доброй ночи') ||
    raw.includes('शुभ रात्रि') ||
    raw.includes('गुड नाइट') ||
    raw.includes('تصبح على خير') ||
    raw.includes('ليلة سعيدة') ||
    raw.includes('おやすみ') ||
    raw.includes('잘 자') ||
    raw.includes('잘자') ||
    raw.includes('굿나잇') ||
    raw.includes('ราตรีสวัสดิ์') ||
    raw.includes('శుభరాత్రి') ||
    raw.includes('ശുഭരാത്രി')
  ) {
    return true;
  }

  // Exact shortcuts, Tanglish, Singlish, European, SE Asian phrases
  if (
    /\b(good\s+night|goodnight|sweet\s+dreams|nighty\s+night|sleep\s+tight|iravu\s+vanakkam|iniya\s+iravu|suba\s+rathriyak|subha\s+rathriyak|shubh\s+ratri|bonne\s+nuit|buenas\s+noches|gute\s+nacht|buonanotte|boa\s+noite|selamat\s+malam|magandang\s+gabi|spokoynoy\s+nochi|wan\s+an)\b/i.test(
      normalizedLower
    ) ||
    /\b(g\.?\s*n\.?|gn+|gn8|g9|g9t|nite|nyte|gnight|gnite|gnyt|goodnite|goodnigt|goodniht|goodnght|gudnight|gudnite|gudn8|gudn9|gdnight|gdnite|gdn8|gd9|gdn9)\b/i.test(
      normalizedLower
    )
  ) {
    return true;
  }

  // Typo-tolerant token checks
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
    if (i + 1 < tokens.length && isGoodToken(tok)) {
      const next = tokens[i + 1];
      if (
        next === 'n8' ||
        next === 'n9' ||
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
 * Reconstructs a `DetectedOccasion` from a persisted `occasionKey` stored in Supabase / message history.
 */
export function resolveOccasionFromKey(occasionKey?: string | null): DetectedOccasion | null {
  const key = (occasionKey || '').trim().toLowerCase();
  if (!key) return null;
  if (key === 'good_morning') {
    return {
      type: 'good_morning',
      occasionKey: 'good_morning',
      headline: 'Good Morning',
      subline: 'Fresh dawn light & calm energy',
    };
  }
  if (key === 'good_afternoon') {
    return {
      type: 'good_afternoon',
      occasionKey: 'good_afternoon',
      headline: 'Good Afternoon',
      subline: 'Bright skies & steady momentum',
    };
  }
  if (key === 'good_night') {
    return {
      type: 'good_night',
      occasionKey: 'good_night',
      headline: 'Good Night',
      subline: 'Peaceful rest under starry skies',
    };
  }
  if (key === 'birthday') {
    return {
      type: 'birthday',
      occasionKey: 'birthday',
      headline: 'Happy Birthday',
      subline: 'Wishing you joy & bright milestones',
    };
  }
  if (key === 'christmas') {
    return {
      type: 'christmas',
      occasionKey: 'christmas',
      headline: 'Merry Christmas',
      subline: 'Warmth, peace & festive light',
    };
  }
  if (key === 'new_year') {
    return {
      type: 'new_year',
      occasionKey: 'new_year',
      headline: 'Happy New Year',
      subline: 'New beginnings & luminous moments',
    };
  }
  if (key.startsWith('festival:')) {
    const slug = key.slice('festival:'.length);
    const map: Record<string, { headline: string; subline: string; variant: DetectedOccasion['festivalVariant'] }> = {
      pongal: { headline: 'Happy Pongal', subline: 'Harvest warmth, abundance & joy', variant: 'pongal' },
      diwali: { headline: 'Happy Diwali', subline: 'Festival of lights, peace & brightness', variant: 'diwali' },
      eid: { headline: 'Eid Mubarak', subline: 'Peace, blessings & togetherness', variant: 'eid' },
      ramadan: { headline: 'Ramadan Mubarak', subline: 'Peace, blessings & togetherness', variant: 'eid' },
      vesak: { headline: 'Happy Vesak', subline: 'Serenity, light & compassion', variant: 'vesak' },
      lunar_new_year: { headline: 'Lunar New Year', subline: 'Prosperity, harmony & good fortune', variant: 'lunar_new_year' },
      holi: { headline: 'Happy Holi', subline: 'Vibrant joy, warmth & celebration', variant: 'holi' },
      easter: { headline: 'Happy Easter', subline: 'Hope, renewal & bright blessings', variant: 'easter' },
      hanukkah: { headline: 'Happy Hanukkah', subline: 'Eight nights of light & warmth', variant: 'hanukkah' },
    };
    const known = map[slug];
    if (known) {
      return {
        type: 'festival',
        occasionKey: key,
        headline: known.headline,
        subline: known.subline,
        festivalVariant: known.variant,
      };
    }
    const niceName = slug
      .split('_')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    return {
      type: 'festival',
      occasionKey: key,
      headline: niceName || 'Happy Festival',
      subline: 'Warm festive wishes & bright moments',
      festivalVariant: 'generic',
    };
  }
  return null;
}

/**
 * Primary detector: recognizes ONLY Good Morning, Good Afternoon, Good Night,
 * Birthday, Christmas, New Year, and Festivals (multi-language + typos/shortcuts).
 * Returns `null` for ordinary chat messages and standalone small emojis.
 */
export function detectKeyOccasion(text: string, persistedOccasionKey?: string | null): DetectedOccasion | null {
  if (persistedOccasionKey) {
    const resolved = resolveOccasionFromKey(persistedOccasionKey);
    if (resolved) return resolved;
  }

  const raw = (text || '').trim();
  if (!raw || raw.length > 360) return null;

  // Standalone small emojis (1–3 emojis without any words) NEVER trigger occasion animations
  if (extractSmallEmojiMessage(raw)) {
    return null;
  }

  const normalizedLower = stripLatinDiacritics(raw).toLowerCase();
  const tokens = tokenizeLatin(raw);

  // Celebrations first (higher specificity than time-of-day greetings)
  if (matchesBirthday(raw, normalizedLower, tokens)) {
    return {
      type: 'birthday',
      occasionKey: 'birthday',
      headline: 'Happy Birthday',
      subline: 'Wishing you joy & bright milestones',
    };
  }
  if (matchesChristmas(raw, normalizedLower, tokens)) {
    return {
      type: 'christmas',
      occasionKey: 'christmas',
      headline: 'Merry Christmas',
      subline: 'Warmth, peace & festive light',
    };
  }
  if (matchesNewYear(raw, normalizedLower, tokens)) {
    return {
      type: 'new_year',
      occasionKey: 'new_year',
      headline: 'Happy New Year',
      subline: 'New beginnings & luminous moments',
    };
  }
  const matchedFestival = matchFestival(raw, normalizedLower, tokens);
  if (matchedFestival) {
    return {
      type: 'festival',
      occasionKey: matchedFestival.key,
      headline: matchedFestival.headline,
      subline: matchedFestival.subline,
      festivalVariant: matchedFestival.variant,
    };
  }

  // Time-of-day greetings: Morning, Afternoon, Night
  if (matchesGoodMorning(raw, normalizedLower, tokens)) {
    return {
      type: 'good_morning',
      occasionKey: 'good_morning',
      headline: 'Good Morning',
      subline: 'Fresh dawn light & calm energy',
    };
  }
  if (matchesGoodAfternoon(raw, normalizedLower, tokens)) {
    return {
      type: 'good_afternoon',
      occasionKey: 'good_afternoon',
      headline: 'Good Afternoon',
      subline: 'Bright skies & steady momentum',
    };
  }
  if (matchesGoodNight(raw, normalizedLower, tokens)) {
    return {
      type: 'good_night',
      occasionKey: 'good_night',
      headline: 'Good Night',
      subline: 'Peaceful rest under starry skies',
    };
  }

  return null;
}

const OCCASION_STRIP_PATTERNS: Record<KeyOccasionType, RegExp[]> = {
  good_morning: [
    /காலை\s*வணக்கம்|இனிய\s*காலை|குட்\s*மார்னிங்|සුභ\s*උදෑසනක්|උදෑසනක්|早上好|早安|早晨好|доброе\s+утро|с\s+добрым\s+утром|सुप्रभात|गुड\s*मॉर्निंग|صباح\s*الخير|صباح\s*النور|おはよう|좋은\s*아침|อรุณสวัสดิ์|శుభోదయం|സുപ്രഭാതം/giu,
    /\b(?:good|gud|gd|goud|g00d|happy|lovely)?\s*(?:morning|mornig|mornin|morng|mrng|mrning|morn|gmorning|gmornig|gmornin|gmorn|goodmorning|goodmornig|goodmornin|goodmrng|gudmrng|gdmrng|gdmorning|gudmorning|gudmorn|gdmorn|g\.?\s*m\.?|gm+)\b/giu,
    /\b(?:kaalai\s+vanakkam|kalai\s+vanakkam|iniya\s+kaalai|iniya\s+kalai|suba\s+udasanak|subha\s+udasanak|suba\s+udesanak|subha\s+udesanak|suprabhat|bonjour|buenos\s+d[ií]as|guten\s+morgen|buongiorno|bom\s+dia|selamat\s+pagi|magandang\s+umaga|dobroye\s+utro|dobroe\s+utro|zaoshang\s+hao|zao\s+an)\b/giu,
  ],
  good_afternoon: [
    /மதிய\s*வணக்கம்|இனிய\s*மதிய|குட்\s*ஆப்டர்நூன்|සුභ\s*දහවලක්|දහවලක්|下午好|午安|добрый\s+день|शुभ\s*दोपहर|गुड\s*आफ्टरनून|مساء\s*النور|نهارك\s*سعيد|こんにちは|좋은\s*오후|สวัสดีตอนบ่าย/giu,
    /\b(?:good|gud|gd|goud|g00d|happy|lovely)?\s*(?:afternoon|afternon|afternun|aftrnoon|aftnoon|aftrn|gafternoon|goodafternoon|goodaftrn|gudaftrn|gdaftrn|gudafternoon|gdafternoon|gudaftrnoon|g\.?\s*a\.?|ga)\b/giu,
    /\b(?:mathiya\s+vanakkam|madiya\s+vanakkam|madhiya\s+vanakkam|iniya\s+mathiyam|suba\s+dahawalak|subha\s+dahawalak|shubh\s+dopahar|buenas\s+tardes|bon\s+apr[eè]s[\s-]*midi|guten\s+tag|buon\s+pomeriggio|boa\s+tarde|selamat\s+siang|selamat\s+tengah\s+hari|magandang\s+hapon|dobry\s+den|dobryy\s+den|xiawu\s+hao)\b/giu,
  ],
  good_night: [
    /இரவு\s*வணக்கம்|இனிய\s*இரவு|குட்\s*நைட்|සුභ\s*රාත්‍රියක්|රාත්‍රියක්|晚安|晚上好梦|спокойной\s+ночи|доброй\s+ночи|शुभ\s*रात्रि|गुड\s*नाइट|تصبح\s*على\s*خير|ليلة\s*سعيدة|おやすみ|잘\s*자|굿나잇|ราตรีสวัสดิ์|శుభరాత్రి|ശുభരാత్రి/giu,
    /\b(?:good|gud|gd|goud|g00d|sweet|nighty)?\s*(?:night|nigth|nigt|niht|nght|nite|nyte|nyt|n8|n9|goodnight|gnight|gnite|gnyt|goodnite|goodnigt|goodniht|goodnght|gudnight|gudnite|gudn8|gudn9|gdnight|gdnite|gdn8|gd9|gdn9|g\.?\s*n\.?|gn+|gn8|g9|g9t|dreams)\b/giu,
    /\b(?:iravu\s+vanakkam|iniya\s+iravu|suba\s+rathriyak|subha\s+rathriyak|shubh\s+ratri|bonne\s+nuit|buenas\s+noches|gute\s+nacht|buonanotte|boa\s+noite|selamat\s+malam|magandang\s+gabi|spokoynoy\s+nochi|wan\s+an)\b/giu,
  ],
  birthday: [
    /பிறந்தநாள்\s*வாழ்த்துக்கள்|பிறந்த\s*நாள்\s*வாழ்த்துக்கள்|பிறந்தநாள்|பிறந்த\s*நாள்|සුභ\s*උපන්දිනයක්|උපන්දිනයක්|生日快乐|生日快樂|生快|с\s+дн[её]м\s+рождения|जन्मदिन\s*मुबारक|जन्मदिन|عيد\s*ميلاد\s*سعيد|お誕生日おめでとう|誕生日おめでとう|생일\s*축하|สุขสันต์วันเกิด/giu,
    /\b(?:happy|hapy|happi|hpy|hap)?\s*(?:birthday|brthday|birtday|birthdy|bday|b-day|b\s*day|hbd|hbday|h\.?b\.?d\.?|happybirthday|pirantha\s*naal(?:\s+vazhthukkal)?|piranthanaal|suba\s+upandinayak|feliz\s+cumplea[nñ]os|joyeux\s+anniversaire|bon\s+anniversaire|selamat\s+ulang\s+tahun)\b/giu,
  ],
  christmas: [
    /கிறிஸ்துமஸ்\s*வாழ்த்துக்கள்|கிறிஸ்மஸ்\s*வாழ்த்துக்கள்|கிறிஸ்துமஸ்|கிறிஸ்மஸ்|සුභ\s*නත්තලක්|නත්තලක්|圣诞快乐|聖誕快樂|с\s+рождеством|рождеством|क्रिसमस|メリークリスマス|메리\s*크리스마스/giu,
    /\b(?:merry|mery|marry|mry|happy|hapy)?\s*(?:christmas|chrismas|chirstmas|cristmas|xmas|x-mas|x\s+mas|kiristhumas|suba\s+naththalak|subha\s+naththalak|feliz\s+navidad|joyeux\s+no[eë]l|frohe\s+weihnachten|buon\s+natale|feliz\s+natal|selamat\s+natal)(?:\s+wishes)?\b/giu,
  ],
  new_year: [
    /புத்தாண்டு\s*வாழ்த்துக்கள்|புத்தாண்டு|සුභ\s*අලුත්\s*අවුරුද්දක්|අලුත්\s*අවුරුදු|新年快乐|新年快樂|新年好|с\s+новым\s+годом|новым\s+годом|नव\s*वर्ष|नया\s*साल|あけましておめでとう|새해\s*복/giu,
    /\b(?:happy|hapy|happi|hpy|hap)?\s*(?:new\s+year|new\s+yr|ny|hny|h\.?n\.?y\.?|happynewyear|happinewyear|puthandu(?:\s+vazhthukkal)?|puththaandu|suba\s+aluth\s+avuruddak|aluth\s+avurudu|feliz\s+a[nñ]o\s+nuevo|bonne\s+ann[eé]e|selamat\s+tahun\s+baru)(?:\s+wishes)?\b/giu,
  ],
  festival: [
    /தைப்பொங்கல்\s*வாழ்த்துக்கள்|பொங்கல்\s*வாழ்த்துக்கள்|பொங்கல்|தைப்பொங்கல்|தீபாவளி\s*வாழ்த்துக்கள்|தீபாவளி|दिवाली|दीपावली|දීපාවලි|ஈத்\s*முபாரக்|ரம்ஜான்\s*வாழ்த்துக்கள்|عيد\s*مبارك|වෙසක්|வெசாக்|春节快乐|春節快樂|恭喜发财|होली|ஈஸ்டர்|பாக்ஸு|ஓணம்|ഓണം/giu,
    /\b(?:happy|hapy|happi|suba|subha)?\s*(?:thai\s+pongal|pongal|ponggal|sankranti|makar\s+sankranti|diwali|deepavali|deepawali|eid\s+mubarak|eid|ramadan\s+(?:mubarak|kareem)|ramzan\s+mubarak|vesak|wesak|lunar\s+new\s+year|chinese\s+new\s+year|gong\s+xi\s+fa\s+cai|gong\s+xi|holi(?:\s+hai)?|easter(?:\s+sunday)?|hanukkah|chanukah|onam|navaratri|navratri|dussehra|vijayadashami|ugadi|vishu|baisakhi|vaisakhi|thaipusam|karthigai\s+deepam|thanksgiving)(?:\s+wishes)?\b/giu,
  ],
};

/**
 * Formats a single clean greeting label for the compact sticker card.
 * Keeps extra personal words attached by the sender (e.g., "good night dear" -> "Good Night dear",
 * "good night செல்லம்" -> "Good Night செல்லம்") on one clean label without duplicating the greeting
 * or adding extra subtitle lines.
 */
export function formatCleanOccasionCardLabel(occasion: DetectedOccasion, rawText?: string): string {
  const baseHeadline = occasion.headline;
  if (!rawText) return baseHeadline;

  let remainder = rawText.trim();
  const patterns = OCCASION_STRIP_PATTERNS[occasion.type] || [];
  for (const pat of patterns) {
    remainder = remainder.replace(pat, ' ');
  }

  // Strip standalone emojis and surrounding punctuation so only real attached words remain
  remainder = remainder
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, ' ')
    .replace(/^[\s,.:;!?~–—-]+|[\s,.:;!?~–—-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!remainder) return baseHeadline;

  // Guard against residual typo/duplicate greeting tokens (e.g., "mornig", "gud", "happi")
  const extraWords = remainder
    .split(/\s+/)
    .filter((word) => {
      const latin = stripLatinDiacritics(word).toLowerCase().replace(/[^a-z]/g, '');
      if (!latin) return true; // Keep non-Latin words like Tamil "செல்லம்"
      if (isGoodToken(latin) || isHappyToken(latin) || isMerryToken(latin)) return false;
      if (
        latin === 'to' ||
        latin === 'you' ||
        latin === 'u' ||
        latin === 'wish' ||
        latin === 'wishing' ||
        latin === 'wishes'
      ) {
        return false;
      }
      if (
        boundedEditDistance(latin, 'morning', 2) <= 2 ||
        boundedEditDistance(latin, 'afternoon', 2) <= 2 ||
        boundedEditDistance(latin, 'night', 2) <= 2 ||
        boundedEditDistance(latin, 'birthday', 2) <= 2 ||
        boundedEditDistance(latin, 'christmas', 2) <= 2
      ) {
        return false;
      }
      return true;
    })
    .slice(0, 3);

  const cleanExtra = extraWords.join(' ').trim();
  if (!cleanExtra || cleanExtra.length > 26) {
    return baseHeadline;
  }

  return `${baseHeadline} ${cleanExtra}`;
}

