import { DisasterAlert } from '../types/pkchat';
import { WORLD_LANGUAGES_CATALOG, findWorldLanguage } from '../data/worldLanguages';
import { getSupabaseClient } from './supabaseClient';
import { isAuthenticOfficialBulletin, isSafeOfficialGovHref } from './securityShield';
import { isVipFounderFreeNumber } from './subscriptionBilling';

export const TAMIL_AREAS: readonly string[] = [
  'jaffna',
  'யாழ்ப்பாணம்',
  'vavuniya',
  'வவுனியா',
  'kilinochchi',
  'கிளிநொச்சி',
  'mannar',
  'மன்னார்',
  'mullaitivu',
  'முல்லைத்தீவு',
  'trincomalee',
  'திருகோணமலை',
  'batticaloa',
  'மட்டக்களப்பு',
  'ampara',
  'அம்பாறை',
  'nuwara eliya',
  'நுவரெலியா',
  'badulla',
  'பதுளை',
  'tamil nadu',
  'தமிழ்நாடு',
  'chennai',
  'madurai',
  'coimbatore',
  'trichy',
];

export type DisasterAlertLanguageCode = string;

export interface DisasterAlertLanguageOption {
  code: DisasterAlertLanguageCode;
  label: string;
  name: string;
  nativeName: string;
  region: string;
}

export const DISASTER_ALERT_LANGUAGES: ReadonlyArray<DisasterAlertLanguageOption> =
  WORLD_LANGUAGES_CATALOG.filter((lang) => lang.supported).map((lang) => ({
    code: lang.code,
    name: lang.name,
    nativeName: lang.nativeName,
    region: lang.region || 'Global',
    label:
      lang.nativeName && lang.nativeName.toLowerCase() !== lang.name.toLowerCase()
        ? `${lang.name} (${lang.nativeName})`
        : lang.name,
  }));

export function getDisasterAlertLanguageMeta(
  code?: string | null
): DisasterAlertLanguageOption {
  const raw = (code || 'en').trim().toLowerCase();
  const exact = DISASTER_ALERT_LANGUAGES.find((l) => l.code.toLowerCase() === raw);
  if (exact) return exact;
  const worldMatch = findWorldLanguage(code);
  if (worldMatch && worldMatch.supported) {
    const matched = DISASTER_ALERT_LANGUAGES.find(
      (l) => l.code.toLowerCase() === worldMatch.code.toLowerCase()
    );
    if (matched) return matched;
  }
  return (
    DISASTER_ALERT_LANGUAGES[0] || {
      code: 'en',
      label: 'English',
      name: 'English',
      nativeName: 'English',
      region: 'Global',
    }
  );
}

export const EMERGENCY_CHANNEL_PRIMARY_LANGUAGES: ReadonlyArray<{
  code: 'ta' | 'en' | 'si';
  label: string;
}> = [
  { code: 'ta', label: 'தமிழ்' },
  { code: 'en', label: 'English' },
  { code: 'si', label: 'සිංහල' },
];

export const PK_GLOBAL_ALERT_OFFICIAL_NAME = 'PK Global Alert Official';
export const PK_EMERGENCY_ALERT_OFFICIAL_NAME = PK_GLOBAL_ALERT_OFFICIAL_NAME;
export const EMERGENCY_ALERT_READ_CHANGED_EVENT = 'pkchat-emergency-alert-read-changed';
export const PK_GLOBAL_ALERT_SIGN_OFF =
  'Please take care and stay safe. Follow official government guidelines. — PRASANTH KERANSIYA';

export function isAppFounderGlobalAlertOwner(params?: {
  phoneNumber?: string | null;
  isVipFounder?: boolean;
}): boolean {
  if (!params) return false;
  return Boolean(params.isVipFounder) || isVipFounderFreeNumber(params.phoneNumber);
}

export interface PKFamilyCareLocation {
  city?: string;
  region?: string;
  country?: string;
  language?: DisasterAlertLanguageCode;
}

export interface PKFamilyCareMessage {
  language: DisasterAlertLanguageCode;
  headline: string;
  subtext: string;
  signOff: string;
}

type StaticCareLangCode = 'en' | 'ta' | 'si' | 'hi' | 'ar';

const LOCALIZED_SAFETY_CARE_PACKS: Record<
  StaticCareLangCode,
  Omit<PKFamilyCareMessage, 'language'>
> = {
  en: {
    headline: 'Please take care and stay safe with your loved ones.',
    subtext: 'Follow official local guidance and tap SOS immediately if you need emergency help.',
    signOff: '— PRASANTH KERANSIYA',
  },
  ta: {
    headline: 'தயவுசெய்து உங்கள் அன்புக்குரியவர்களுடன் கவனமாகவும் பாதுகாப்பாகவும் இருங்கள்.',
    subtext: 'அதிகாரப்பூர்வ உள்ளூர் வழிகாட்டுதலைப் பின்பற்றுங்கள்; அவசர உதவிக்கு SOS பொத்தானைப் பயன்படுத்துங்கள்.',
    signOff: '— PRASANTH KERANSIYA',
  },
  si: {
    headline: 'කරුණාකර ඔබේ ආදරණීයයන් සමඟ ප්‍රවේශමෙන් හා ආරක්ෂිතව සිටින්න.',
    subtext: 'නිල දේශීය උපදෙස් පිළිපදින්න; හදිසි උපකාර සඳහා වහාම SOS භාවිතා කරන්න.',
    signOff: '— PRASANTH KERANSIYA',
  },
  hi: {
    headline: 'कृपया अपने प्रियजनों के साथ सावधानी बरतें और सुरक्षित रहें।',
    subtext: 'आधिकारिक स्थानीय निर्देशों का पालन करें और आपातकालीन मदद के लिए तुरंत SOS दबाएं।',
    signOff: '— PRASANTH KERANSIYA',
  },
  ar: {
    headline: 'يرجى توخي الحذر والبقاء بأمان مع أحبائك.',
    subtext: 'اتبع الإرشادات الرسمية المحلية واضغط على SOS فوراً إذا احتجت إلى مساعدة طارئة.',
    signOff: '— PRASANTH KERANSIYA',
  },
};

function resolveStaticCareLang(language?: string | null): StaticCareLangCode {
  const base = (language || 'en').trim().toLowerCase().split(/[-_]/)[0];
  if (base === 'ta' || base === 'si' || base === 'hi' || base === 'ar' || base === 'en') {
    return base;
  }
  return 'en';
}

export function getPKFamilyCareMessage({
  language = 'en',
}: PKFamilyCareLocation = {}): PKFamilyCareMessage {
  const safeLang = resolveStaticCareLang(language);
  const pack = LOCALIZED_SAFETY_CARE_PACKS[safeLang];
  return {
    language: language || 'en',
    headline: pack.headline,
    subtext: pack.subtext,
    signOff: pack.signOff,
  };
}

export type EmergencyAlertCategoryKind =
  | 'virus'
  | 'medical'
  | 'nasa'
  | 'earthquake'
  | 'tsunami'
  | 'weather'
  | 'government';

export interface MessengerDisasterAlertItem {
  id: string;
  title: string;
  description: string;
  country: string;
  countryCode?: string;
  targetCountries?: string[];
  region: string;
  source: string;
  sourceUrl?: string;
  issuedAt?: unknown;
  createdAt?: string | null;
  expiresAt?: string | null;
  category?: string;
  hazardType?: string;
  isMajor?: boolean;
  severity?: string;
  wideScale?: boolean;
  isVerified?: boolean;
  isActive?: boolean;
  isTestDrill?: boolean;
  fromVerifiedAlertsTable?: boolean;
  customHelplines?: OfficialEmergencyHelpline[];
  distanceKm?: number;
  latitude?: number;
  longitude?: number;
  translations?: Partial<
    Record<
      'en' | 'ta' | 'si',
      {
        title?: string;
        description?: string;
      }
    >
  >;
}

export interface EmergencyAlertBadgeMeta {
  kind: EmergencyAlertCategoryKind;
  emoji: string;
  labels: Record<'en' | 'ta' | 'si' | 'hi' | 'ar', string>;
}

const CATEGORY_BADGE_MAP: Record<EmergencyAlertCategoryKind, EmergencyAlertBadgeMeta> = {
  virus: {
    kind: 'virus',
    emoji: '🦠',
    labels: {
      en: 'Virus / Outbreak Alert',
      ta: 'வைரஸ் / தொற்றுநோய் எச்சரிக்கை',
      si: 'වෛරස් / වසංගත අනතුරු ඇඟවීම',
      hi: 'वायरस / महामारी चेतावनी',
      ar: 'تنبيه فيروس / وباء',
    },
  },
  medical: {
    kind: 'medical',
    emoji: '🏥',
    labels: {
      en: 'Medical / Health Emergency',
      ta: 'மருத்துவ / சுகாதார அவசரம்',
      si: 'වෛද්‍ය / සෞඛ්‍ය හදිසි නිවේදනය',
      hi: 'चिकित्सा / स्वास्थ्य आपातकाल',
      ar: 'طوارئ طبية / صحية',
    },
  },
  nasa: {
    kind: 'nasa',
    emoji: '🛰️',
    labels: {
      en: 'NASA & Space Weather Alert',
      ta: 'NASA / விண்வெளி வானிலை எச்சரிக்கை',
      si: 'NASA / අභ්‍යවකාශ කාලගුණ අනතුරු ඇඟවීම',
      hi: 'NASA / अंतरिक्ष मौसम चेतावनी',
      ar: 'تنبيه ناسا والطقس الفضائي',
    },
  },
  earthquake: {
    kind: 'earthquake',
    emoji: '🌋',
    labels: {
      en: 'Earthquake / Volcano Alert',
      ta: 'நிலநடுக்கம் / எரிமலை எச்சரிக்கை',
      si: 'භූමිකම්පා / ගිනිකඳු අනතුරු ඇඟවීම',
      hi: 'भूकंप / ज्वालामुखी चेतावनी',
      ar: 'تنبيه زلزال / بركان',
    },
  },
  tsunami: {
    kind: 'tsunami',
    emoji: '🌊',
    labels: {
      en: 'Tsunami / Flood Alert',
      ta: 'சுனாமி / வெள்ள எச்சரிக்கை',
      si: 'සුනාමි / ගංවතුර අනතුරු ඇඟවීම',
      hi: 'सुनामी / बाढ़ चेतावनी',
      ar: 'تحذير تسونامي / فيضان',
    },
  },
  weather: {
    kind: 'weather',
    emoji: '🚨',
    labels: {
      en: 'Severe Weather Alert',
      ta: 'கடுமையான வானிலை எச்சரிக்கை',
      si: 'දැඩි කාලගුණ අනතුරු ඇඟවීම',
      hi: 'गंभीर मौसम चेतावनी',
      ar: 'تنبيه طقس شديد',
    },
  },
  government: {
    kind: 'government',
    emoji: '🚨',
    labels: {
      en: 'Government Emergency Alert',
      ta: 'அரசாங்க அவசர எச்சரிக்கை',
      si: 'රජයේ හදිසි අනතුරු ඇඟවීම',
      hi: 'सरकारी आपातकालीन चेतावनी',
      ar: 'طوارئ حكومية رسمية',
    },
  },
};

export function resolveEmergencyAlertCategory(
  alert: Pick<MessengerDisasterAlertItem, 'category' | 'hazardType' | 'source' | 'title' | 'description'>
): EmergencyAlertBadgeMeta {
  const combined = `${alert.category || ''} ${alert.hazardType || ''} ${alert.source || ''} ${alert.title || ''} ${alert.description || ''}`.toLowerCase();

  if (
    /\b(virus|corona|covid|covid-19|pandemic|epidemic|outbreak|ebola|marburg|mpox|dengue|influenza|flu|nipah|zika|measles|cholera|sars|mers|h5n1|avian|pathogen|infection|வைரஸ்|கொரோனா|தொற்று)\b/i.test(
      combined
    )
  ) {
    return CATEGORY_BADGE_MAP.virus;
  }
  if (
    /\b(medical|health|who\b|world health|cdc\b|hospital|clinical|disease|ministry of health|public health|biohazard|quarantine|vaccine|மருத்துவ|சுகாதார)\b/i.test(
      combined
    )
  ) {
    return CATEGORY_BADGE_MAP.medical;
  }
  if (
    /\b(nasa|eonet|donki|swpc|solar\s*flare|solar\s*storm|geomagnetic|coronal\s*mass|cme\b|radio\s*blackout|radiation\s*storm|asteroid|satellite|space\s*weather)\b/i.test(
      combined
    )
  ) {
    return CATEGORY_BADGE_MAP.nasa;
  }
  if (/\b(tsunami|tidal\s*wave|flood|coastal\s*inundation|சுனாமி|வெள்ளம்)\b/i.test(combined)) {
    return CATEGORY_BADGE_MAP.tsunami;
  }
  if (/\b(earthquake|seismic|volcan|tremor|eruption|landslide|நிலநடுக்கம்|எரிமலை)\b/i.test(combined)) {
    return CATEGORY_BADGE_MAP.earthquake;
  }
  if (/\b(cyclone|hurricane|typhoon|storm|weather|tornado|heatwave|wildfire|வானிலை|புயல்)\b/i.test(combined)) {
    return CATEGORY_BADGE_MAP.weather;
  }
  return CATEGORY_BADGE_MAP.government;
}

export function getEmergencyAlertCategoryLabel(
  alert: Pick<MessengerDisasterAlertItem, 'category' | 'hazardType' | 'source' | 'title' | 'description'>,
  lang: DisasterAlertLanguageCode = 'en'
): { emoji: string; label: string; kind: EmergencyAlertCategoryKind } {
  const meta = resolveEmergencyAlertCategory(alert);
  const staticLang = resolveStaticCareLang(lang);
  return {
    emoji: meta.emoji,
    label: meta.labels[staticLang] || meta.labels.en,
    kind: meta.kind,
  };
}

export function toAlertTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof val === 'object') {
    const rec = val as { toDate?: () => Date; toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') return rec.toMillis();
    if (typeof rec.toDate === 'function') return rec.toDate().getTime();
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
  }
  return 0;
}

export function isEmergencyAlertActiveAndUnexpired(
  alert: Pick<MessengerDisasterAlertItem, 'expiresAt' | 'isActive' | 'isVerified'>,
  nowMs = Date.now()
): boolean {
  if (alert.isVerified === false) return false;
  if (alert.isActive === false) return false;
  if (alert.expiresAt) {
    const expMs = toAlertTimestampMs(alert.expiresAt);
    if (expMs > 0 && expMs <= nowMs) return false;
  }
  return true;
}

function resolveEffectiveAlertDate(createdAt?: unknown, issuedAt?: unknown): Date {
  const ms = toAlertTimestampMs(createdAt) || toAlertTimestampMs(issuedAt) || Date.now();
  const dt = new Date(ms);
  return Number.isNaN(dt.getTime()) ? new Date() : dt;
}

export function formatMessengerAlertTimeLabel(issuedAt: unknown, fallbackIssuedAt?: unknown): string {
  const dt = resolveEffectiveAlertDate(issuedAt, fallbackIssuedAt);
  try {
    const now = new Date();
    const sameDay =
      dt.getFullYear() === now.getFullYear() &&
      dt.getMonth() === now.getMonth() &&
      dt.getDate() === now.getDate();
    const timeStr = dt.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    if (sameDay) return timeStr;
    const dateStr = dt.toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
    });
    return `${dateStr}, ${timeStr}`;
  } catch {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}

export function formatMessengerAlertDateTimeLabel(
  createdAt?: unknown,
  issuedAt?: unknown
): string {
  const dt = resolveEffectiveAlertDate(createdAt, issuedAt);
  try {
    const dateStr = dt.toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const timeStr = dt.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${dateStr} · ${timeStr}`;
  } catch {
    return dt.toLocaleString();
  }
}

export function getMessengerAlertDayKey(createdAt?: unknown, issuedAt?: unknown): string {
  const dt = resolveEffectiveAlertDate(createdAt, issuedAt);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function formatMessengerAlertDateSeparator(
  createdAt?: unknown,
  issuedAt?: unknown
): string {
  const dt = resolveEffectiveAlertDate(createdAt, issuedAt);
  const now = new Date();
  const todayKey = getMessengerAlertDayKey(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = getMessengerAlertDayKey(yesterday);
  const alertKey = getMessengerAlertDayKey(dt);
  if (alertKey === todayKey) return 'Today';
  if (alertKey === yesterdayKey) return 'Yesterday';
  try {
    return dt.toLocaleDateString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return alertKey;
  }
}

export function formatOfficialStatementTimestamp(issuedAt: unknown): string {
  const ms = toAlertTimestampMs(issuedAt);
  if (!ms) return 'Issued Live';
  try {
    return new Date(ms).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Issued Live';
  }
}

export function getOfficialWarningLevelMeta(severity?: string): {
  label: string;
  level: 'extreme' | 'warning' | 'watch' | 'advisory';
} {
  const s = (severity || '').trim().toLowerCase();
  if (s === 'extreme' || s === 'critical' || s === 'red' || s === 'major') {
    return { label: 'RED ALERT · EXTREME WARNING', level: 'extreme' };
  }
  if (s === 'warning' || s === 'severe' || s === 'high' || s === 'amber' || s === 'orange') {
    return { label: 'OFFICIAL WARNING', level: 'warning' };
  }
  if (s === 'watch' || s === 'moderate') {
    return { label: 'OFFICIAL WATCH', level: 'watch' };
  }
  return { label: 'OFFICIAL ADVISORY', level: 'advisory' };
}

export function mapDisasterAlertToMessengerItem(
  alert: DisasterAlert
): MessengerDisasterAlertItem {
  const description =
    alert.evacuationInstructions ||
    alert.shelterAdvice ||
    `${alert.hazardType.replace(/_/g, ' ')} official advisory for ${alert.location || alert.country || 'affected zone'}.`;

  return {
    id: alert.alertId,
    title: alert.title,
    description,
    country: alert.country || '',
    region: alert.location || alert.country || 'Affected Area',
    source: alert.officialSource || '',
    sourceUrl: isSafeOfficialGovHref(alert.sourceUrl) ? alert.sourceUrl : undefined,
    issuedAt: alert.issuedAt,
    expiresAt: alert.expiresAt || null,
    hazardType: alert.hazardType,
    category: alert.hazardType,
    isMajor: alert.severity === 'extreme' || alert.severity === 'warning',
    severity: alert.severity,
    wideScale: alert.severity === 'extreme',
    isVerified: alert.verifiedOfficial === true,
    isActive: alert.status !== 'resolved',
    distanceKm: alert.distanceKm,
    latitude: alert.latitude,
    longitude: alert.longitude,
  };
}

export interface SupabaseDisasterAlertRow {
  id?: string | number;
  alert_id?: string;
  title?: string;
  headline?: string;
  description?: string;
  message?: string;
  body?: string;
  details?: string;
  category?: string;
  hazard_type?: string;
  alert_type?: string;
  country?: string;
  affected_country?: string;
  region?: string;
  affected_region?: string;
  location?: string;
  area?: string;
  source?: string;
  official_source?: string;
  agency?: string;
  source_url?: string;
  severity?: string;
  is_verified?: boolean;
  is_active?: boolean;
  expires_at?: string | null;
  issued_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  title_en?: string | null;
  title_ta?: string | null;
  title_si?: string | null;
  description_en?: string | null;
  description_ta?: string | null;
  description_si?: string | null;
  message_en?: string | null;
  message_ta?: string | null;
  message_si?: string | null;
  body_en?: string | null;
  body_ta?: string | null;
  body_si?: string | null;
}

export interface SupabaseVerifiedAlertRow extends SupabaseDisasterAlertRow {
  is_official_verified?: boolean | null;
  summary?: string | null;
  target_country?: string | null;
  country_code?: string | null;
  target_countries?: string[] | string | null;
  countries?: string[] | string | null;
  target_scope?: string | null;
  scope?: string | null;
  city?: string | null;
  district?: string | null;
  authority?: string | null;
  official_url?: string | null;
  url?: string | null;
  level?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  lat?: number | string | null;
  lng?: number | string | null;
  lon?: number | string | null;
  helpline?: string | null;
  emergency_number?: string | null;
  emergency_helpline?: string | null;
  helplines?: unknown;
}

const VERIFIED_ALERT_BLOCKED_SOCIAL_PATTERN =
  /(?:https?:\/\/)?(?:www\.|m\.)?(?:facebook\.com|fb\.com|fb\.watch|twitter\.com|x\.com|instagram\.com|tiktok\.com|t\.me|telegram\.me|reddit\.com|youtube\.com|youtu\.be|whatsapp\.com|wa\.me|blogspot\.com|wordpress\.com|medium\.com|substack\.com)\b/i;

const VERIFIED_ALERT_DUMMY_PATTERN =
  /\b(dummy\s*alert|placeholder\s*alert|lorem\s+ipsum|sample\s*alert|mock\s*alert|fake\s*alert)\b/i;

function parseOptionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function parseRowTargetCountries(row: SupabaseVerifiedAlertRow): string[] {
  const list: string[] = [];
  const pushClean = (val: unknown) => {
    if (typeof val !== 'string') return;
    val
      .split(/[,;|]/)
      .map((part) => part.trim())
      .filter(Boolean)
      .forEach((part) => {
        if (!list.includes(part)) list.push(part);
      });
  };
  if (Array.isArray(row.target_countries)) {
    row.target_countries.forEach(pushClean);
  } else {
    pushClean(row.target_countries);
  }
  if (Array.isArray(row.countries)) {
    row.countries.forEach(pushClean);
  } else {
    pushClean(row.countries);
  }
  pushClean(row.country);
  pushClean(row.target_country);
  pushClean(row.affected_country);
  pushClean(row.country_code);
  pushClean(row.target_scope);
  pushClean(row.scope);
  return list;
}

function parseRowHelplines(row: SupabaseVerifiedAlertRow): OfficialEmergencyHelpline[] | undefined {
  const result: OfficialEmergencyHelpline[] = [];
  const addEntry = (label: string, num: string) => {
    const cleanNum = num.replace(/[^0-9+]/g, '').trim();
    if (cleanNum.length < 3) return;
    if (result.some((h) => h.number.replace(/[^0-9+]/g, '') === cleanNum)) return;
    result.push({ label: label.trim() || 'Emergency', number: cleanNum });
  };

  if (Array.isArray(row.helplines)) {
    for (const item of row.helplines) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const label = String(rec.label || rec.name || rec.agency || 'Emergency').trim();
        const num = String(rec.number || rec.phone || rec.tel || '').trim();
        if (num) addEntry(label, num);
      } else if (typeof item === 'string') {
        const parts = item.split(':');
        if (parts.length >= 2) {
          addEntry(parts[0], parts.slice(1).join(':'));
        } else {
          addEntry('Emergency', item);
        }
      }
    }
  } else if (typeof row.helplines === 'string' && row.helplines.trim()) {
    const raw = row.helplines.trim();
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parseRowHelplines({ ...row, helplines: parsed });
        }
      } catch {
        // fall through to plain text parsing
      }
    }
    raw.split(/[,;|]/).forEach((chunk) => {
      const trimmed = chunk.trim();
      if (!trimmed) return;
      const parts = trimmed.split(':');
      if (parts.length >= 2) {
        addEntry(parts[0], parts.slice(1).join(':'));
      } else {
        addEntry('Emergency', trimmed);
      }
    });
  }

  const singleNum = row.helpline || row.emergency_number || row.emergency_helpline;
  if (typeof singleNum === 'string' && singleNum.trim()) {
    addEntry('Official Helpline', singleNum.trim());
  }

  return result.length > 0 ? result.slice(0, 3) : undefined;
}

export function getAlertChronologicalMs(alert: Pick<MessengerDisasterAlertItem, 'createdAt' | 'issuedAt'>): number {
  const createdMs = toAlertTimestampMs(alert.createdAt);
  if (createdMs > 0) return createdMs;
  return toAlertTimestampMs(alert.issuedAt);
}

export function isGlobalAllCountriesAlert(
  alert: Pick<MessengerDisasterAlertItem, 'country' | 'countryCode' | 'region' | 'targetCountries'>
): boolean {
  const candidates = [
    alert.country || '',
    alert.countryCode || '',
    alert.region || '',
    ...(alert.targetCountries || []),
  ];
  return candidates.some((raw) => {
    const norm = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
    return (
      norm === 'global' ||
      norm === 'all_countries' ||
      norm === 'all' ||
      norm === 'worldwide' ||
      norm === 'earth' ||
      norm === 'international' ||
      norm === '*'
    );
  });
}

function isAlertEligibleForChannel(alert: MessengerDisasterAlertItem): boolean {
  if (alert.fromVerifiedAlertsTable === true && alert.isVerified === true) {
    if (!alert.title || alert.title.trim().length < 2) return false;
    if (
      VERIFIED_ALERT_DUMMY_PATTERN.test(alert.title) ||
      VERIFIED_ALERT_DUMMY_PATTERN.test(alert.description || '')
    ) {
      return false;
    }
    if (
      VERIFIED_ALERT_BLOCKED_SOCIAL_PATTERN.test(alert.title) ||
      VERIFIED_ALERT_BLOCKED_SOCIAL_PATTERN.test(alert.description || '')
    ) {
      return false;
    }
    return true;
  }

  return isAuthenticOfficialBulletin({
    title: alert.title,
    description: alert.description,
    officialSource: alert.source,
    sourceUrl: alert.sourceUrl,
  }).authentic;
}

export function mapSupabaseVerifiedAlertRow(
  row: SupabaseVerifiedAlertRow
): MessengerDisasterAlertItem | null {
  if (!row || typeof row !== 'object') return null;
  if (row.is_official_verified !== true) return null;
  if (row.is_active === false) return null;

  const expiresAt = typeof row.expires_at === 'string' && row.expires_at.trim() ? row.expires_at : null;
  if (expiresAt) {
    const expMs = Date.parse(expiresAt);
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      return null;
    }
  }

  const rawId = row.id ?? row.alert_id;
  if (rawId === undefined || rawId === null || String(rawId).trim() === '') return null;

  const title = String(row.title || row.headline || row.title_en || 'Official Global Alert').trim();
  const description = String(
    row.message ||
      row.description ||
      row.body ||
      row.summary ||
      row.details ||
      row.message_en ||
      row.description_en ||
      row.body_en ||
      ''
  ).trim();

  if (
    !title ||
    VERIFIED_ALERT_DUMMY_PATTERN.test(title) ||
    VERIFIED_ALERT_DUMMY_PATTERN.test(description) ||
    VERIFIED_ALERT_BLOCKED_SOCIAL_PATTERN.test(title) ||
    VERIFIED_ALERT_BLOCKED_SOCIAL_PATTERN.test(description)
  ) {
    return null;
  }

  const country = String(
    row.country || row.target_country || row.affected_country || row.country_code || row.target_scope || 'GLOBAL'
  ).trim();
  const countryCode = typeof row.country_code === 'string' && row.country_code.trim()
    ? row.country_code.trim()
    : undefined;
  const region = String(
    row.region || row.area || row.affected_region || row.location || row.city || row.district || country || 'GLOBAL'
  ).trim();
  const source = String(
    row.official_source || row.source || row.agency || row.authority || 'Official Government Authority'
  ).trim();
  const category = String(row.category || row.hazard_type || row.alert_type || 'government_emergency').trim();
  const severity = String(row.severity || row.level || 'warning').trim().toLowerCase();

  const translations: MessengerDisasterAlertItem['translations'] = {};
  const enTitle = row.title_en || row.title || row.headline;
  const enDesc = row.description_en || row.message_en || row.body_en || description;
  if (enTitle || enDesc) {
    translations.en = {
      title: enTitle ? String(enTitle).trim() : undefined,
      description: enDesc ? String(enDesc).trim() : undefined,
    };
  }
  const taTitle = row.title_ta;
  const taDesc = row.description_ta || row.message_ta || row.body_ta;
  if (taTitle || taDesc) {
    translations.ta = {
      title: taTitle ? String(taTitle).trim() : undefined,
      description: taDesc ? String(taDesc).trim() : undefined,
    };
  }
  const siTitle = row.title_si;
  const siDesc = row.description_si || row.message_si || row.body_si;
  if (siTitle || siDesc) {
    translations.si = {
      title: siTitle ? String(siTitle).trim() : undefined,
      description: siDesc ? String(siDesc).trim() : undefined,
    };
  }

  const rawSourceUrl = String(row.source_url || row.official_url || row.url || '').trim();
  const createdAt = row.created_at || row.issued_at || row.updated_at || new Date().toISOString();
  const latitude = parseOptionalNumber(row.latitude ?? row.lat);
  const longitude = parseOptionalNumber(row.longitude ?? row.lng ?? row.lon);
  const targetCountries = parseRowTargetCountries(row);
  const customHelplines = parseRowHelplines(row);

  return {
    id: `va_${String(rawId).trim()}`,
    title,
    description:
      description ||
      `Official verified bulletin for ${region || country}. Follow official government instructions immediately.`,
    country,
    countryCode,
    targetCountries: targetCountries.length > 0 ? targetCountries : undefined,
    region,
    source,
    sourceUrl: isSafeOfficialGovHref(rawSourceUrl) ? rawSourceUrl : undefined,
    createdAt,
    issuedAt: row.issued_at || createdAt,
    expiresAt,
    category,
    hazardType: row.hazard_type || row.alert_type || category,
    isMajor: severity === 'extreme' || severity === 'critical' || severity === 'high' || severity === 'warning',
    severity,
    wideScale: severity === 'extreme' || severity === 'critical',
    isVerified: true,
    isActive: true,
    fromVerifiedAlertsTable: true,
    customHelplines,
    latitude,
    longitude,
    translations: Object.keys(translations).length > 0 ? translations : undefined,
  };
}

/**
 * Fetches verified official alerts directly from Supabase `public.verified_alerts`
 * where `is_official_verified = true`, ordered by `created_at` ascending.
 */
export async function fetchSupabaseVerifiedAlerts(): Promise<MessengerDisasterAlertItem[]> {
  try {
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData?.session?.user?.id) return [];

    const { data, error } = await client
      .from('verified_alerts')
      .select('*')
      .eq('is_official_verified', true)
      .order('created_at', { ascending: true })
      .limit(150);

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data
      .map((row) => mapSupabaseVerifiedAlertRow(row as SupabaseVerifiedAlertRow))
      .filter((item): item is MessengerDisasterAlertItem => item !== null)
      .sort((a, b) => getAlertChronologicalMs(a) - getAlertChronologicalMs(b));
  } catch {
    return [];
  }
}

/**
 * Subscribes directly to Supabase Realtime (`public.verified_alerts`) for rows where
 * `is_official_verified = true`, emitting alerts ordered by `created_at` ascending.
 */
export function subscribeSupabaseVerifiedAlerts(
  onUpdate: (alerts: MessengerDisasterAlertItem[]) => void
): () => void {
  let active = true;
  const byId = new Map<string, MessengerDisasterAlertItem>();
  const client = getSupabaseClient();
  let channel: ReturnType<typeof client.channel> | null = null;
  let subscribedUserId: string | null = null;

  const emitSortedAscending = () => {
    if (!active) return;
    const nowMs = Date.now();
    const list: MessengerDisasterAlertItem[] = [];
    byId.forEach((item, key) => {
      if (isEmergencyAlertActiveAndUnexpired(item, nowMs)) {
        list.push(item);
      } else {
        byId.delete(key);
      }
    });
    list.sort((a, b) => getAlertChronologicalMs(a) - getAlertChronologicalMs(b));
    onUpdate(list);
  };

  const detachChannel = () => {
    if (!channel) return;
    const current = channel;
    channel = null;
    subscribedUserId = null;
    try {
      void client.removeChannel(current);
    } catch {
      // ignore cleanup error
    }
  };

  const attachForAuthenticatedUser = (userId: string) => {
    if (!active || !userId) return;

    // Immediately re-fetch verified alerts whenever an authenticated session is ready or restored
    void fetchSupabaseVerifiedAlerts().then((initial) => {
      if (!active) return;
      byId.clear();
      initial.forEach((item) => byId.set(item.id, item));
      emitSortedAscending();
    });

    if (channel && subscribedUserId === userId) return;
    detachChannel();
    subscribedUserId = userId;

    const channelName = `pkchat_verified_alerts_${Math.random().toString(36).slice(2, 8)}`;
    channel = client
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'verified_alerts' },
        (payload) => {
          if (!active) return;
          if (payload.eventType === 'DELETE') {
            const oldRec = (payload.old || {}) as SupabaseVerifiedAlertRow;
            const oldKey = oldRec.id ?? oldRec.alert_id;
            if (oldKey !== undefined && oldKey !== null) {
              byId.delete(`va_${String(oldKey).trim()}`);
              emitSortedAscending();
            }
            return;
          }
          const newRec = (payload.new || {}) as SupabaseVerifiedAlertRow;
          const rawKey = newRec.id ?? newRec.alert_id;
          const mapped = mapSupabaseVerifiedAlertRow(newRec);
          if (mapped) {
            byId.set(mapped.id, mapped);
          } else if (rawKey !== undefined && rawKey !== null) {
            byId.delete(`va_${String(rawKey).trim()}`);
          }
          emitSortedAscending();
        }
      )
      .subscribe();
  };

  // Check current session first (avoids unauthenticated REST/Realtime noise before sign-in)
  void client.auth
    .getSession()
    .then(({ data }) => {
      if (!active) return;
      const uid = data?.session?.user?.id;
      if (uid) {
        attachForAuthenticatedUser(uid);
      } else {
        onUpdate([]);
      }
    })
    .catch(() => {
      // Ignore auth bootstrap error
    });

  // Automatically re-fetch and subscribe right after login via onAuthStateChange
  const { data: authSub } = client.auth.onAuthStateChange((event, session) => {
    if (!active) return;
    const uid = session?.user?.id;
    if (uid && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION')) {
      attachForAuthenticatedUser(uid);
    } else if (event === 'SIGNED_OUT' || !uid) {
      byId.clear();
      detachChannel();
      emitSortedAscending();
    }
  });

  const sweepTimer =
    typeof window !== 'undefined'
      ? window.setInterval(() => {
          emitSortedAscending();
        }, 60_000)
      : null;

  return () => {
    active = false;
    if (sweepTimer !== null) {
      window.clearInterval(sweepTimer);
    }
    try {
      authSub?.subscription?.unsubscribe();
    } catch {
      // ignore cleanup error
    }
    detachChannel();
  };
}

export function mapSupabaseDisasterAlertRow(
  row: SupabaseDisasterAlertRow
): MessengerDisasterAlertItem | null {
  if (!row || typeof row !== 'object') return null;
  if (row.is_verified !== true || row.is_active !== true) return null;

  const expiresAt = typeof row.expires_at === 'string' && row.expires_at.trim() ? row.expires_at : null;
  if (expiresAt) {
    const expMs = Date.parse(expiresAt);
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      return null;
    }
  }

  const rawId = row.alert_id ?? row.id;
  if (rawId === undefined || rawId === null || String(rawId).trim() === '') return null;

  const title = String(row.title || row.headline || row.title_en || 'Official Emergency Alert').trim();
  const description = String(
    row.description ||
      row.message ||
      row.body ||
      row.details ||
      row.description_en ||
      row.message_en ||
      row.body_en ||
      ''
  ).trim();
  const country = String(row.country || row.affected_country || 'Global').trim();
  const region = String(row.region || row.affected_region || row.location || row.area || country || 'Global').trim();
  const source = String(row.official_source || row.source || row.agency || 'Official Emergency Authority').trim();
  const category = String(row.category || row.hazard_type || row.alert_type || 'government_emergency').trim();
  const severity = String(row.severity || 'warning').trim().toLowerCase();

  const translations: MessengerDisasterAlertItem['translations'] = {};
  const enTitle = row.title_en || row.title || row.headline;
  const enDesc = row.description_en || row.message_en || row.body_en || description;
  if (enTitle || enDesc) {
    translations.en = {
      title: enTitle ? String(enTitle).trim() : undefined,
      description: enDesc ? String(enDesc).trim() : undefined,
    };
  }
  const taTitle = row.title_ta;
  const taDesc = row.description_ta || row.message_ta || row.body_ta;
  if (taTitle || taDesc) {
    translations.ta = {
      title: taTitle ? String(taTitle).trim() : undefined,
      description: taDesc ? String(taDesc).trim() : undefined,
    };
  }
  const siTitle = row.title_si;
  const siDesc = row.description_si || row.message_si || row.body_si;
  if (siTitle || siDesc) {
    translations.si = {
      title: siTitle ? String(siTitle).trim() : undefined,
      description: siDesc ? String(siDesc).trim() : undefined,
    };
  }

  const rawSourceUrl = typeof row.source_url === 'string' ? row.source_url.trim() : '';
  const authCheck = isAuthenticOfficialBulletin({
    title,
    description,
    officialSource: source,
    sourceUrl: rawSourceUrl,
  });
  if (!authCheck.authentic) {
    return null;
  }

  return {
    id: `sb_${String(rawId).trim()}`,
    title,
    description:
      description ||
      `Official government bulletin for ${region || country}. Follow local authority instructions immediately.`,
    country,
    region,
    source,
    sourceUrl: isSafeOfficialGovHref(rawSourceUrl) ? rawSourceUrl : undefined,
    createdAt: row.created_at || row.issued_at || row.updated_at || new Date().toISOString(),
    issuedAt: row.issued_at || row.created_at || row.updated_at || new Date().toISOString(),
    expiresAt,
    category,
    hazardType: row.hazard_type || category,
    isMajor: severity === 'extreme' || severity === 'critical' || severity === 'high' || severity === 'warning',
    severity,
    wideScale: severity === 'extreme' || severity === 'critical',
    isVerified: true,
    isActive: true,
    translations: Object.keys(translations).length > 0 ? translations : undefined,
  };
}

/**
 * Fetches verified official alerts from Supabase `public.verified_alerts` (ordered ascending).
 */
export async function fetchSupabaseDisasterAlerts(): Promise<MessengerDisasterAlertItem[]> {
  return fetchSupabaseVerifiedAlerts();
}

/**
 * Subscribes to Supabase Realtime (`public.verified_alerts`) for PK Global Alert Official.
 */
export function subscribeSupabaseDisasterAlerts(
  onUpdate: (alerts: MessengerDisasterAlertItem[]) => void
): () => void {
  return subscribeSupabaseVerifiedAlerts(onUpdate);
}

export function mergeGlobalEmergencyAlerts(
  supabaseAlerts: MessengerDisasterAlertItem[],
  contextAlerts: DisasterAlert[],
  order: 'newest_first' | 'chat_chronological' = 'chat_chronological'
): MessengerDisasterAlertItem[] {
  const nowMs = Date.now();
  const map = new Map<string, MessengerDisasterAlertItem>();

  for (const item of supabaseAlerts) {
    if (!isEmergencyAlertActiveAndUnexpired(item, nowMs)) continue;
    if (!isAlertEligibleForChannel(item)) continue;
    map.set(item.id, item);
  }

  for (const raw of contextAlerts) {
    if (raw.verifiedOfficial !== true || raw.status === 'resolved') continue;
    const mapped = mapDisasterAlertToMessengerItem(raw);
    if (!isEmergencyAlertActiveAndUnexpired(mapped, nowMs)) continue;
    if (!isAlertEligibleForChannel(mapped)) continue;
    if (!map.has(mapped.id) && !map.has(`va_${mapped.id}`) && !map.has(`sb_${mapped.id}`)) {
      map.set(mapped.id, mapped);
    }
  }

  const list = Array.from(map.values());
  list.sort((a, b) => {
    const diff = getAlertChronologicalMs(a) - getAlertChronologicalMs(b);
    return order === 'chat_chronological' ? diff : -diff;
  });
  return list;
}

const CLIENT_COUNTRY_ALIASES: Record<string, string[]> = {
  lk: ['sri lanka', 'lk', 'lka'],
  in: ['india', 'in', 'ind'],
  us: ['united states', 'united states of america', 'usa', 'us'],
  gb: ['united kingdom', 'uk', 'gb', 'great britain', 'england', 'scotland', 'wales'],
  au: ['australia', 'au', 'aus'],
  ca: ['canada', 'ca', 'can'],
  jp: ['japan', 'jp', 'jpn'],
  id: ['indonesia', 'id', 'idn'],
  sg: ['singapore', 'sg', 'sgp'],
  my: ['malaysia', 'my', 'mys'],
  ae: ['united arab emirates', 'uae', 'ae', 'dubai', 'abu dhabi'],
  fr: ['france', 'fr', 'fra'],
  de: ['germany', 'de', 'deu'],
  it: ['italy', 'it', 'ita'],
  es: ['spain', 'es', 'esp'],
  nz: ['new zealand', 'nz', 'nzl'],
  ph: ['philippines', 'ph', 'phl'],
  th: ['thailand', 'th', 'tha'],
  bd: ['bangladesh', 'bd', 'bgd'],
  pk: ['pakistan', 'pk', 'pak'],
  za: ['south africa', 'za', 'zaf'],
};

function haversineClientKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface OfficialEmergencyHelpline {
  label: string;
  number: string;
}

interface CountryHelplineSet {
  emergency: OfficialEmergencyHelpline;
  disaster?: OfficialEmergencyHelpline;
  medical?: OfficialEmergencyHelpline;
  police?: OfficialEmergencyHelpline;
}

const WORLDWIDE_OFFICIAL_HELPLINES: Record<string, CountryHelplineSet> = {
  lk: {
    emergency: { label: 'Disaster Mgmt (DMC)', number: '117' },
    disaster: { label: 'DMC Disaster', number: '117' },
    medical: { label: 'Ambulance (Suwa Seriya)', number: '1990' },
    police: { label: 'Police', number: '119' },
  },
  in: {
    emergency: { label: 'National Emergency', number: '112' },
    disaster: { label: 'NDMA Disaster', number: '1078' },
    medical: { label: 'Ambulance / Health', number: '108' },
    police: { label: 'Police', number: '100' },
  },
  us: {
    emergency: { label: 'Emergency', number: '911' },
    disaster: { label: 'FEMA Helpline', number: '1-800-621-3362' },
    medical: { label: 'Emergency Medical', number: '911' },
  },
  ca: {
    emergency: { label: 'Emergency', number: '911' },
    medical: { label: 'Health Info', number: '811' },
  },
  gb: {
    emergency: { label: 'Emergency', number: '999' },
    medical: { label: 'NHS Medical', number: '111' },
    disaster: { label: 'Emergency', number: '999' },
  },
  au: {
    emergency: { label: 'Emergency', number: '000' },
    disaster: { label: 'SES Flood/Storm', number: '132500' },
    medical: { label: 'Emergency Medical', number: '000' },
  },
  nz: {
    emergency: { label: 'Emergency', number: '111' },
    medical: { label: 'Healthline', number: '0800-611-116' },
  },
  jp: {
    emergency: { label: 'Fire / Ambulance', number: '119' },
    medical: { label: 'Ambulance', number: '119' },
    police: { label: 'Police', number: '110' },
  },
  id: {
    emergency: { label: 'National Emergency', number: '112' },
    disaster: { label: 'BNPB Disaster', number: '117' },
    medical: { label: 'Medical Emergency', number: '119' },
  },
  sg: {
    emergency: { label: 'Ambulance / Fire', number: '995' },
    medical: { label: 'SCDF Ambulance', number: '995' },
    police: { label: 'Police', number: '999' },
  },
  my: {
    emergency: { label: 'MERS Emergency', number: '999' },
    medical: { label: 'Ambulance', number: '999' },
  },
  ae: {
    emergency: { label: 'Police / Emergency', number: '999' },
    medical: { label: 'Ambulance', number: '998' },
    disaster: { label: 'Civil Defence', number: '997' },
  },
  sa: {
    emergency: { label: 'Unified Emergency', number: '911' },
    medical: { label: 'Red Crescent Medical', number: '997' },
    disaster: { label: 'Civil Defense', number: '998' },
  },
  qa: {
    emergency: { label: 'Emergency', number: '999' },
  },
  om: {
    emergency: { label: 'Royal Police / Emergency', number: '9999' },
  },
  kw: {
    emergency: { label: 'Emergency', number: '112' },
  },
  bh: {
    emergency: { label: 'Emergency', number: '999' },
  },
  ph: {
    emergency: { label: 'National Emergency', number: '911' },
    disaster: { label: 'Red Cross / Rescue', number: '143' },
  },
  th: {
    emergency: { label: 'Emergency Police', number: '191' },
    disaster: { label: 'Disaster Prevention', number: '1784' },
    medical: { label: 'Medical Emergency', number: '1669' },
  },
  bd: {
    emergency: { label: 'National Emergency', number: '999' },
    disaster: { label: 'Disaster Info', number: '1090' },
    medical: { label: 'Health Call Center', number: '16263' },
  },
  pk: {
    emergency: { label: 'Rescue Emergency', number: '1122' },
    police: { label: 'Police', number: '15' },
    medical: { label: 'Medical Rescue', number: '1122' },
  },
  np: {
    emergency: { label: 'Police', number: '100' },
    medical: { label: 'Ambulance', number: '102' },
    disaster: { label: 'Disaster Hotline', number: '1155' },
  },
  mv: {
    emergency: { label: 'Police', number: '119' },
    medical: { label: 'Ambulance', number: '102' },
    disaster: { label: 'NDMA Disaster', number: '115' },
  },
  fr: {
    emergency: { label: 'EU Emergency', number: '112' },
    medical: { label: 'SAMU Medical', number: '15' },
    disaster: { label: 'Fire / Rescue', number: '18' },
  },
  de: {
    emergency: { label: 'Fire / Medical', number: '112' },
    police: { label: 'Police', number: '110' },
  },
  it: {
    emergency: { label: 'Unified Emergency', number: '112' },
    medical: { label: 'Medical', number: '118' },
    disaster: { label: 'Fire / Rescue', number: '115' },
  },
  es: {
    emergency: { label: 'Emergency', number: '112' },
  },
  ie: {
    emergency: { label: 'Emergency', number: '112' },
    disaster: { label: 'Emergency (999)', number: '999' },
  },
  nl: { emergency: { label: 'Emergency', number: '112' } },
  ch: {
    emergency: { label: 'Emergency', number: '112' },
    medical: { label: 'Ambulance', number: '144' },
  },
  at: {
    emergency: { label: 'Emergency', number: '112' },
    medical: { label: 'Ambulance', number: '144' },
  },
  be: { emergency: { label: 'Emergency', number: '112' } },
  se: { emergency: { label: 'Emergency', number: '112' } },
  no: {
    emergency: { label: 'Emergency', number: '112' },
    medical: { label: 'Medical', number: '113' },
  },
  fi: { emergency: { label: 'Emergency', number: '112' } },
  pl: { emergency: { label: 'Emergency', number: '112' } },
  gr: { emergency: { label: 'Emergency', number: '112' } },
  pt: { emergency: { label: 'Emergency', number: '112' } },
  kr: {
    emergency: { label: 'Fire / Rescue / Medical', number: '119' },
    police: { label: 'Police', number: '112' },
  },
  cn: {
    emergency: { label: 'Police', number: '110' },
    medical: { label: 'Ambulance', number: '120' },
    disaster: { label: 'Fire / Rescue', number: '119' },
  },
  tw: {
    emergency: { label: 'Fire / Ambulance', number: '119' },
    police: { label: 'Police', number: '110' },
  },
  hk: { emergency: { label: 'Emergency', number: '999' } },
  za: {
    emergency: { label: 'Mobile Emergency', number: '112' },
    medical: { label: 'Ambulance', number: '10177' },
    police: { label: 'Police', number: '10111' },
  },
  br: {
    emergency: { label: 'Civil Defense', number: '199' },
    medical: { label: 'SAMU Medical', number: '192' },
    disaster: { label: 'Fire / Rescue', number: '193' },
  },
  mx: { emergency: { label: 'Emergency', number: '911' } },
  ar: {
    emergency: { label: 'Emergency', number: '911' },
    medical: { label: 'Medical', number: '107' },
    disaster: { label: 'Civil Defense', number: '103' },
  },
  tr: { emergency: { label: 'Unified Emergency', number: '112' } },
  eg: {
    emergency: { label: 'Police', number: '122' },
    medical: { label: 'Ambulance', number: '123' },
    disaster: { label: 'Civil Defense', number: '180' },
  },
  ke: {
    emergency: { label: 'Emergency', number: '999' },
    disaster: { label: 'Mobile Emergency', number: '112' },
  },
  ng: { emergency: { label: 'National Emergency', number: '112' } },
  vn: {
    emergency: { label: 'Police', number: '113' },
    disaster: { label: 'Fire / Rescue', number: '114' },
    medical: { label: 'Medical', number: '115' },
  },
  ru: { emergency: { label: 'Unified Emergency', number: '112' } },
  ua: { emergency: { label: 'Unified Emergency', number: '112' } },
  il: {
    emergency: { label: 'Police', number: '100' },
    medical: { label: 'MDA Medical', number: '101' },
    disaster: { label: 'Fire / Rescue', number: '102' },
  },
};

const EXTENDED_COUNTRY_ALIASES: Record<string, string[]> = {
  ...CLIENT_COUNTRY_ALIASES,
  kr: ['south korea', 'korea', 'kr', 'kor'],
  cn: ['china', 'cn', 'chn'],
  tw: ['taiwan', 'tw', 'twn'],
  hk: ['hong kong', 'hk', 'hkg'],
  br: ['brazil', 'br', 'bra'],
  mx: ['mexico', 'mx', 'mex'],
  ar: ['argentina', 'ar', 'arg'],
  ie: ['ireland', 'ie', 'irl'],
  nl: ['netherlands', 'nl', 'nld', 'holland'],
  ch: ['switzerland', 'ch', 'che'],
  at: ['austria', 'at', 'aut'],
  be: ['belgium', 'be', 'bel'],
  se: ['sweden', 'se', 'swe'],
  no: ['norway', 'no', 'nor'],
  fi: ['finland', 'fi', 'fin'],
  pl: ['poland', 'pl', 'pol'],
  gr: ['greece', 'gr', 'grc'],
  pt: ['portugal', 'pt', 'prt'],
  sa: ['saudi arabia', 'sa', 'sau'],
  qa: ['qatar', 'qa', 'qat'],
  om: ['oman', 'om', 'omn'],
  kw: ['kuwait', 'kw', 'kwt'],
  bh: ['bahrain', 'bh', 'bhr'],
  np: ['nepal', 'np', 'npl'],
  mv: ['maldives', 'mv', 'mdv'],
  tr: ['turkey', 'türkiye', 'tr', 'tur'],
  eg: ['egypt', 'eg', 'egy'],
  ke: ['kenya', 'ke', 'ken'],
  ng: ['nigeria', 'ng', 'nga'],
  vn: ['vietnam', 'viet nam', 'vn', 'vnm'],
  ru: ['russia', 'russian federation', 'ru', 'rus'],
  ua: ['ukraine', 'ua', 'ukr'],
  il: ['israel', 'il', 'isr'],
};

function resolveIsoCodeFromText(countryText?: string, countryCode?: string): string | null {
  const cleanCode = (countryCode || '').trim().toLowerCase();
  if (cleanCode && WORLDWIDE_OFFICIAL_HELPLINES[cleanCode]) {
    return cleanCode;
  }
  const cleanText = (countryText || '').trim().toLowerCase();
  if (!cleanText || cleanText.includes('global') || cleanText.includes('worldwide')) {
    return null;
  }
  for (const [iso, aliases] of Object.entries(EXTENDED_COUNTRY_ALIASES)) {
    if (
      aliases.some((alias) =>
        alias.length <= 2
          ? cleanText === alias
          : new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(cleanText)
      )
    ) {
      return iso;
    }
  }
  return null;
}

/**
 * Returns official government emergency helpline numbers (`tel:`) relevant to the alert's
 * affected country and hazard category (with user's current country fallback & universal 112 fallback).
 * Used strictly inside "PK Global Alert Official" verified government bulletins.
 */
export function getOfficialEmergencyHelplinesForAlert(
  alert: Pick<MessengerDisasterAlertItem, 'country' | 'region' | 'category' | 'hazardType' | 'source' | 'title' | 'description'>,
  fallbackCountry?: string,
  fallbackCountryCode?: string
): OfficialEmergencyHelpline[] {
  const iso =
    resolveIsoCodeFromText(`${alert.country || ''} ${alert.region || ''}`) ||
    resolveIsoCodeFromText(fallbackCountry, fallbackCountryCode);

  const cat = resolveEmergencyAlertCategory(alert).kind;
  const set = iso ? WORLDWIDE_OFFICIAL_HELPLINES[iso] : null;
  if (!set) {
    return [{ label: 'International Emergency', number: '112' }];
  }

  const picked: OfficialEmergencyHelpline[] = [];
  const addUnique = (entry?: OfficialEmergencyHelpline) => {
    if (!entry) return;
    if (picked.some((p) => p.number === entry.number)) return;
    picked.push(entry);
  };

  if (cat === 'virus' || cat === 'medical') {
    addUnique(set.medical);
    addUnique(set.emergency);
  } else if (cat === 'earthquake' || cat === 'tsunami' || cat === 'weather') {
    addUnique(set.disaster);
    addUnique(set.emergency);
    addUnique(set.medical);
  } else {
    addUnique(set.emergency);
    addUnique(set.disaster);
    addUnique(set.medical);
  }
  addUnique(set.police);

  return picked.slice(0, 3);
}

/**
 * Strict location + authenticity filter for "PK Global Alert Official".
 * - Owner / Founder (`options.isFounderGlobal`): receives ALL verified active official alerts globally across ALL countries.
 * - Regular users & travelers: receives verified active official alerts matching their current GPS country/city/region
 *   or within 450 km GPS proximity, plus Earth-wide official space weather / global health advisories.
 * Returns [] when none exist.
 */
export function filterVerifiedBulletinsForUserLocation(
  allAlerts: MessengerDisasterAlertItem[],
  userLoc: {
    country?: string;
    countryCode?: string;
    city?: string;
    region?: string;
    latitude?: number;
    longitude?: number;
  },
  options?: { isFounderGlobal?: boolean; sortOrder?: 'asc' | 'desc' }
): MessengerDisasterAlertItem[] {
  const nowMs = Date.now();
  const isFounderGlobal = Boolean(options?.isFounderGlobal);
  const sortOrder = options?.sortOrder || 'asc';

  const compareAlerts = (a: MessengerDisasterAlertItem, b: MessengerDisasterAlertItem) => {
    const diff = getAlertChronologicalMs(a) - getAlertChronologicalMs(b);
    return sortOrder === 'asc' ? diff : -diff;
  };

  if (isFounderGlobal) {
    const globalList: MessengerDisasterAlertItem[] = [];
    for (const alert of allAlerts) {
      if (!isEmergencyAlertActiveAndUnexpired(alert, nowMs)) continue;
      if (!isAlertEligibleForChannel(alert)) continue;
      globalList.push(alert);
    }
    return globalList.sort(compareAlerts);
  }

  const cleanCountry = (userLoc.country || '').trim().toLowerCase();
  const cleanCode = (userLoc.countryCode || '').trim().toLowerCase();
  const cleanCity = (userLoc.city || '').trim().toLowerCase();
  const cleanRegion = (userLoc.region || '').trim().toLowerCase();
  const hasGps =
    typeof userLoc.latitude === 'number' &&
    typeof userLoc.longitude === 'number' &&
    Number.isFinite(userLoc.latitude) &&
    Number.isFinite(userLoc.longitude);

  const tokens = new Set<string>();
  const shortCodes = new Set<string>();
  if (cleanCountry) tokens.add(cleanCountry);
  if (cleanCode) {
    tokens.add(cleanCode);
    if (cleanCode.length === 2) shortCodes.add(cleanCode);
  }
  for (const [code, aliases] of Object.entries(EXTENDED_COUNTRY_ALIASES)) {
    if (cleanCode === code || (cleanCountry && aliases.includes(cleanCountry))) {
      tokens.add(code);
      shortCodes.add(code);
      aliases.forEach((a) => {
        tokens.add(a);
        if (a.length === 2) shortCodes.add(a);
      });
    }
  }
  const matchTokens = Array.from(tokens).filter((t) => t.length >= 3);

  const matched: MessengerDisasterAlertItem[] = [];
  for (const alert of allAlerts) {
    if (!isEmergencyAlertActiveAndUnexpired(alert, nowMs)) continue;
    if (!isAlertEligibleForChannel(alert)) continue;

    // GLOBAL / ALL_COUNTRIES advisories always route to every user and traveler (even if GPS is off)
    if (isGlobalAllCountriesAlert(alert)) {
      matched.push(alert);
      continue;
    }

    // Earth-wide official space weather / solar storm & global worldwide WHO/ECDC advisories apply globally
    const catKind = resolveEmergencyAlertCategory(alert).kind;
    const alertCountryLower = (alert.country || '').trim().toLowerCase();
    const isEarthWideGlobal =
      (catKind === 'nasa' &&
        (!alertCountryLower || alertCountryLower.includes('global') || alertCountryLower.includes('worldwide'))) ||
      ((catKind === 'virus' || catKind === 'medical') &&
        (alertCountryLower.includes('global') || alertCountryLower.includes('worldwide')));
    if (isEarthWideGlobal) {
      matched.push(alert);
      continue;
    }

    if (matchTokens.length === 0 && shortCodes.size === 0 && !cleanCity && !cleanRegion && !hasGps) {
      continue;
    }

    let distKm = alert.distanceKm;
    if (
      distKm === undefined &&
      hasGps &&
      typeof alert.latitude === 'number' &&
      typeof alert.longitude === 'number'
    ) {
      distKm = haversineClientKm(
        userLoc.latitude as number,
        userLoc.longitude as number,
        alert.latitude,
        alert.longitude
      );
    }

    const withinGpsRadius = typeof distKm === 'number' && distKm <= 450;
    const alertCountryParts = [
      alert.country || '',
      alert.countryCode || '',
      ...(alert.targetCountries || []),
    ]
      .flatMap((part) => part.split(/[,;|]/))
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean);

    const exactCodeMatch =
      shortCodes.size > 0 && alertCountryParts.some((part) => shortCodes.has(part));

    const hay = `${alertCountryParts.join(' ')} ${alert.region || ''} ${alert.title || ''} ${alert.source || ''}`.toLowerCase();
    const areaMatch =
      exactCodeMatch ||
      (cleanCity.length >= 3 && hay.includes(cleanCity)) ||
      (cleanRegion.length >= 3 && hay.includes(cleanRegion)) ||
      matchTokens.some((tok) => new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(hay));

    if (withinGpsRadius || areaMatch) {
      matched.push(distKm !== undefined ? { ...alert, distanceKm: distKm } : alert);
    }
  }

  return matched.sort(compareAlerts);
}

export function filterRelevantMessengerAlerts(
  allAlerts: MessengerDisasterAlertItem[],
  userCountry: string
): MessengerDisasterAlertItem[] {
  const normalizedUserCountry = userCountry.trim().toLowerCase();
  const nowMs = Date.now();

  return [...allAlerts]
    .filter((alert) => {
      if (!isEmergencyAlertActiveAndUnexpired(alert, nowMs)) return false;

      const alertCountry = (alert.country || '').trim().toLowerCase();
      const isSameCountry =
        Boolean(normalizedUserCountry) &&
        Boolean(alertCountry) &&
        (alertCountry === normalizedUserCountry ||
          alertCountry.includes(normalizedUserCountry) ||
          normalizedUserCountry.includes(alertCountry));

      const isMajorWideAlert =
        alert.isMajor === true ||
        alert.severity === 'major' ||
        alert.severity === 'extreme' ||
        alert.severity === 'critical' ||
        alert.severity === 'high' ||
        alert.severity === 'warning' ||
        alert.wideScale === true;

      const catKind = resolveEmergencyAlertCategory(alert).kind;
      const isGlobalHealthOrNasa = catKind === 'virus' || catKind === 'medical' || catKind === 'nasa';

      return isSameCountry || isMajorWideAlert || isGlobalHealthOrNasa;
    })
    .sort((a, b) => toAlertTimestampMs(b.issuedAt) - toAlertTimestampMs(a.issuedAt));
}

function getLocalStorageSafe(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function getReadEmergencyAlertIds(uid?: string): string[] {
  const key = `pk_emergency_alert_read_${uid || 'default'}`;
  const raw = getLocalStorageSafe()?.getItem(key);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function markEmergencyAlertIdsRead(uid: string | undefined, ids: string[]): string[] {
  const cleanIds = ids.filter((id) => typeof id === 'string' && id.trim().length > 0);
  const existing = getReadEmergencyAlertIds(uid);
  const merged = Array.from(new Set([...existing, ...cleanIds])).slice(-400);
  try {
    getLocalStorageSafe()?.setItem(`pk_emergency_alert_read_${uid || 'default'}`, JSON.stringify(merged));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(EMERGENCY_ALERT_READ_CHANGED_EVENT, { detail: merged }));
    }
  } catch {
    // ignore quota errors
  }
  return merged;
}
