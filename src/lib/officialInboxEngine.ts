import { DisasterAlert } from '../types/pkchat';
import {
  getVerifiedLocationAlerts,
  resolveFestivalGreetings,
  type FestivalGreeting,
  type VerifiedDisasterAlert,
} from './pkMirrorEngine';

export {
  getVerifiedLocationAlerts,
  resolveFestivalGreetings,
  type FestivalGreeting,
  type VerifiedDisasterAlert,
};

export const OFFICIAL_READ_CHANGED_EVENT = 'pkchat-official-read-changed';

export const OFFICIAL_WELCOME_UPDATED_EVENT = 'pkchat-official-welcome-updated';
export const WELCOME_VOICE_TRIGGER_EVENT = 'pkchat-official-welcome-voice-trigger';
export const WELCOME_VOICE_PLAYED_EVENT = 'pkchat-official-welcome-voice-played';
export const WELCOME_GREETING_ID = 'greeting_welcome_official';
export const OFFICIAL_WELCOME_FOUNDERS_SIGNATURE_TA =
  '— With love, Founders: ஈழத்தமிழர் PRASANTH KERANSIYA (PK Chat Official)';
export const OFFICIAL_WELCOME_FOUNDERS_SIGNATURE_EN =
  '— With love, Founders: Eelam Tamil PRASANTH KERANSIYA (PK Chat Official)';
export const OFFICIAL_WELCOME_FOUNDERS_SIGNATURE_SI =
  '— With love, Founders: ඊළාම් දෙමළ PRASANTH KERANSIYA (PK Chat Official)';
export const OFFICIAL_WELCOME_FOUNDERS_SIGNATURE = OFFICIAL_WELCOME_FOUNDERS_SIGNATURE_TA;
export const OFFICIAL_FOUNDERS_SIGNATURE =
  '— With love, Founders: PRASANTH KERANSIYA (PK Chat Official)';

export function getLocalizedWelcomeFoundersSignature(langCode?: string): string {
  const normalized = (langCode || '').trim().toLowerCase();
  if (normalized === 'ta' || normalized.startsWith('ta-') || normalized === 'tanglish') {
    return OFFICIAL_WELCOME_FOUNDERS_SIGNATURE_TA;
  }
  if (normalized === 'si' || normalized.startsWith('si-')) {
    return OFFICIAL_WELCOME_FOUNDERS_SIGNATURE_SI;
  }
  return OFFICIAL_WELCOME_FOUNDERS_SIGNATURE_EN;
}

export type OfficialGreetingReaction = 'like' | 'heart';

export interface OfficialAutoAckEntry {
  id: string;
  greetingId: string;
  reaction: OfficialGreetingReaction;
  text: string;
  createdAtIso: string;
}

export interface WelcomeVoiceSegment {
  id: 'ta' | 'en' | 'si';
  langCode: 'ta' | 'en' | 'si';
  langLabel: string;
  languageName: string;
  speechLocale: string;
  text: string;
  spokenText: string;
  pauseAfterMs: number;
}

export const WELCOME_VOICE_SEGMENTS: readonly WelcomeVoiceSegment[] = [
  {
    id: 'ta',
    langCode: 'ta',
    langLabel: 'தமிழ் · Tamil',
    languageName: 'Tamil',
    speechLocale: 'ta-IN',
    text: 'PK Chat-க்கு அன்புடன் வரவேற்கிறோம்! எங்கள் செயலியைப் பதிவிறக்கி இணைந்ததற்கு மனமார்ந்த நன்றி. பாதுகாப்பான மற்றும் தெளிவான உரையாடல்களுக்கு இந்த நாள் உங்களுக்கு இனிய நாளாக அமையட்டும்! With love, Founders: ஈழத்தமிழர் PRASANTH KERANSIYA, PK Chat Official.',
    spokenText:
      'PK Chat-க்கு அன்புடன் வரவேற்கிறோம்! எங்கள் செயலியைப் பதிவிறக்கி இணைந்ததற்கு மனமார்ந்த நன்றி. பாதுகாப்பான மற்றும் தெளிவான உரையாடல்களுக்கு இந்த நாள் உங்களுக்கு இனிய நாளாக அமையட்டும்! With love, Founders: ஈழத்தமிழர் Prasanth Keransiya, PK Chat Official.',
    pauseAfterMs: 700,
  },
  {
    id: 'en',
    langCode: 'en',
    langLabel: 'English',
    languageName: 'English',
    speechLocale: 'en-US',
    text: 'Welcome to PK Chat! Thank you for downloading and joining our app. Wishing you a safe, clear, and wonderful day ahead! With love, Founders: PRASANTH KERANSIYA, PK Chat Official.',
    spokenText:
      'Welcome to PK Chat! Thank you for downloading and joining our app. Wishing you a safe, clear, and wonderful day ahead! With love, Founders: Prasanth Keransiya, PK Chat Official.',
    pauseAfterMs: 700,
  },
  {
    id: 'si',
    langCode: 'si',
    langLabel: 'සිංහල · Sinhala',
    languageName: 'Sinhala',
    speechLocale: 'si-LK',
    text: 'PK Chat වෙත සාදරයෙන් පිළිගනිමු! අපගේ යෙදුම බාගත කර සම්බන්ධ වූවාට බෙහෙවින් ස්තූතියි. ආරක්ෂිත සහ පැහැදිලි කතාබහ සඳහා අද දිනය ඔබට සුබ දවසක් වේවා! With love, Founders: PRASANTH KERANSIYA, PK Chat Official.',
    spokenText:
      'PK Chat වෙත සාදරයෙන් පිළිගනිමු! අපගේ යෙදුම බාගත කර සම්බන්ධ වූවාට බෙහෙවින් ස්තූතියි. ආරක්ෂිත සහ පැහැදිලි කතාබහ සඳහා අද දිනය ඔබට සුබ දවසක් වේවා! With love, Founders: Prasanth Keransiya, PK Chat Official.',
    pauseAfterMs: 0,
  },
];

export interface OfficialGreetingSections {
  en: string;
  ta: string;
  si: string;
  signature: string;
}

export interface OfficialSystemNotification {
  id: string;
  category: string;
  title: string;
  body: string;
  read: boolean;
  createdAt?: unknown;
}

export interface OfficialGreetingMessage {
  id: string;
  occasion:
    | 'welcome'
    | 'birthday'
    | 'national_festival'
    | 'christmas'
    | 'new_year'
    | 'ramzan'
    | 'founder_peace'
    | 'special_day';
  badge: string;
  emoji: string;
  title: string;
  body: string;
  sections?: OfficialGreetingSections;
  createdAtIso?: string;
  activeToday: boolean;
  founderName?: string;
}

export interface LocalizedRedAlert {
  alertId: string;
  isRedAlert: boolean;
  redAlertBadge: string;
  hazardLabel: string;
  localizedTitle: string;
  localizedAdvice: string;
  areaLabel: string;
  agencyLabel: string;
  issuedAt: string;
  sourceUrl?: string;
  distanceKm?: number;
}

function normalizeLang(langCode?: string): string {
  const clean = (langCode || 'en').trim().toLowerCase();
  const base = clean.split(/[-_]/)[0];
  return base || 'en';
}

const RED_ALERT_LABELS: Record<
  string,
  {
    redBadge: string;
    advisoryBadge: string;
    govSeal: string;
    evacPrefix: string;
    hazards: Record<DisasterAlert['hazardType'], string>;
    advice: Record<DisasterAlert['hazardType'], string>;
  }
> = {
  ta: {
    redBadge: '🔴 சிவப்பு எச்சரிக்கை · RED ALERT',
    advisoryBadge: '🟠 அரசு அவசர எச்சரிக்கை · OFFICIAL ALERT',
    govSeal: '100% அரசு அதிகாரப்பூர்வ அறிவிப்பு',
    evacPrefix: 'பாதுகாப்பு அறிவுறுத்தல்',
    hazards: {
      earthquake: 'நிலநடுக்கம்',
      tsunami: 'சுனாமி எச்சரிக்கை',
      flood: 'வெள்ள அபாயம்',
      severe_weather: 'கடுமையான வானிலை',
      cyclone: 'புயல் / சூறாவளி',
      landslide: 'மண்சரிவு',
      wildfire: 'காட்டுத்தீ',
      virus_outbreak: 'வைரஸ் / தொற்றுநோய் எச்சரிக்கை',
      medical_emergency: 'மருத்துவ அவசர எச்சரிக்கை',
      health_alert: 'சுகாதார அவசர அறிவிப்பு',
      nasa_alert: 'NASA விண்வெளி / பூமி எச்சரிக்கை',
      government_emergency: 'அரசாங்க அவசர எச்சரிக்கை',
    },
    advice: {
      earthquake: 'கட்டிடங்களை விட்டு பாதுகாப்பான திறந்தவெளிக்கு செல்லுங்கள். மின் இணைப்பு மற்றும் எரிவாயு குழாய்களை அணைக்கவும்.',
      tsunami: 'உடனடியாக கடற்கரையிலிருந்து விலகி 30 மீட்டர் உயரமான பாதுகாப்பான பகுதிக்கு செல்லுங்கள்.',
      flood: 'தாழ்வான பகுதிகளை விட்டு மேடான பாதுகாப்பான இடத்திற்கு செல்லுங்கள்; வெள்ள நீரில் நடக்க வேண்டாம்.',
      severe_weather: 'பாதுகாப்பான கட்டிடத்திற்குள் இருங்கள்; தேவையற்ற பயணங்களைத் தவிர்க்கவும்.',
      cyclone: 'கதவு மற்றும் ஜன்னல்களை பாதுகாப்பாக மூடி உள்ளேயே இருங்கள்; அரசு அறிவிப்புகளைப் பின்பற்றவும்.',
      landslide: 'மலைச்சரிவு பகுதிகளை விட்டு உடனடியாக வெளியேறி பாதுகாப்பான முகாமிற்கு செல்லுங்கள்.',
      wildfire: 'தீ பரவும் திசைக்கு எதிராக உடனடியாக பாதுகாப்பான இடத்திற்கு வெளியேறுங்கள்.',
      virus_outbreak: 'முகக்கவசம் அணிந்து கைகளை சுத்தமாக கழுவுங்கள்; சுகாதாரத் துறை மற்றும் WHO வழிகாட்டுதல்களைப் பின்பற்றவும்.',
      medical_emergency: 'அவசர அறிகுறிகள் இருந்தால் உடனடியாக அருகிலுள்ள மருத்துவமனையை அணுகவும்; அதிகாரப்பூர்வ மருத்துவ அறிவுறுத்தல்களைப் பின்பற்றவும்.',
      health_alert: 'பாதுகாப்பான குடிநீர் மற்றும் சுகாதார விதிகளை கடைப்பிடிக்கவும்; அரசு சுகாதார அறிவிப்புகளை கவனிக்கவும்.',
      nasa_alert: 'NASA செயற்கைக்கோள் கண்காணிப்பு அறிவிப்பை கவனித்து உள்ளூர் அரசு பாதுகாப்பு வழிகாட்டுதல்களைப் பின்பற்றவும்.',
      government_emergency: 'அரசாங்க அவசர பாதுகாப்பு வழிகாட்டுதல்களை உடனடியாக பின்பற்றி பாதுகாப்பாக இருங்கள்.',
    },
  },
  si: {
    redBadge: '🔴 රතු අනතුරු ඇඟවීම · RED ALERT',
    advisoryBadge: '🟠 නිල රජයේ අනතුරු ඇඟවීම · OFFICIAL ALERT',
    govSeal: '100% රජයේ නිල තහවුරු කළ නිවේදනය',
    evacPrefix: 'ආරක්ෂක උපදෙස්',
    hazards: {
      earthquake: 'භූමිකම්පාව',
      tsunami: 'සුනාමි අනතුරු ඇඟවීම',
      flood: 'ගංවතුර අවදානම',
      severe_weather: 'දැඩි කාලගුණය',
      cyclone: 'සුළි කුණාටුව',
      landslide: 'නායයෑම් අවදානම',
      wildfire: 'ලැව්ගිනි',
      virus_outbreak: 'වෛරස් / වසංගත අනතුරු ඇඟවීම',
      medical_emergency: 'වෛද්‍ය හදිසි අනතුරු ඇඟවීම',
      health_alert: 'සෞඛ්‍ය ආරක්ෂක නිවේදනය',
      nasa_alert: 'NASA අභ්‍යවකාශ / පෘථිවි අනතුරු ඇඟවීම',
      government_emergency: 'රජයේ හදිසි අනතුරු ඇඟවීම',
    },
    advice: {
      earthquake: 'වහාම ආරක්ෂිත විවෘත ස්ථානයකට යන්න. විදුලිය සහ ගෑස් වසා දමන්න.',
      tsunami: 'වහාම වෙරළ තීරයෙන් ඉවත් වී උස් ආරක්ෂිත ස්ථානයකට යන්න.',
      flood: 'පහත් බිම්වලින් ඉවත් වී ආරක්ෂිත උස් ස්ථානවලට යන්න.',
      severe_weather: 'ආරක්ෂිතව ගෘහස්ථව රැඳී සිටින්න; අත්‍යවශ්‍ය නොවන ගමන් වළකින්න.',
      cyclone: 'දොර ජනෙල් තදින් වසා ආරක්ෂිතව සිටින්න; රජයේ උපදෙස් අනුගමනය කරන්න.',
      landslide: 'කඳු බෑවුම් ප්‍රදේශවලින් වහාම ඉවත් වී ආරක්ෂිත ස්ථානයකට යන්න.',
      wildfire: 'ගින්නෙන් ඉවතට වහාම ආරක්ෂිත ප්‍රදේශයකට යන්න.',
      virus_outbreak: 'මුඛ ආවරණ පැළඳ අත් සෝදන්න; සෞඛ්‍ය අමාත්‍යාංශය සහ WHO උපදෙස් අනුගමනය කරන්න.',
      medical_emergency: 'හදිසි රෝග ලක්ෂණ ඇත්නම් වහාම ළඟම ඇති රෝහලට යන්න; නිල වෛද්‍ය උපදෙස් පිළිපදින්න.',
      health_alert: 'පිරිසිදු ජලය සහ සෞඛ්‍ය ආරක්ෂණ පිළිවෙත් අනුගමනය කරන්න.',
      nasa_alert: 'NASA නිරීක්ෂණ නිවේදනය පිළිබඳ අවධානයෙන් සිට දේශීය රජයේ උපදෙස් පිළිපදින්න.',
      government_emergency: 'නිල රජයේ හදිසි උපදෙස් වහාම අනුගමනය කර ආරක්ෂිතව සිටින්න.',
    },
  },
  hi: {
    redBadge: '🔴 रेड अलर्ट · RED ALERT',
    advisoryBadge: '🟠 आधिकारिक सरकारी चेतावनी · OFFICIAL ALERT',
    govSeal: '100% सरकारी प्रमाणित आपातकालीन सूचना',
    evacPrefix: 'सुरक्षा निर्देश',
    hazards: {
      earthquake: 'भूकंप चेतावनी',
      tsunami: 'सुनामी चेतावनी',
      flood: 'बाढ़ चेतावनी',
      severe_weather: 'खराब मौसम चेतावनी',
      cyclone: 'चक्रवात / तूफान',
      landslide: 'भूस्खलन चेतावनी',
      wildfire: 'जंगल की आग',
      virus_outbreak: 'वायरस / महामारी चेतावनी',
      medical_emergency: 'चिकित्सा आपातकालीन चेतावनी',
      health_alert: 'स्वास्थ्य सुरक्षा चेतावनी',
      nasa_alert: 'NASA उपग्रह आपातकालीन सूचना',
      government_emergency: 'सरकारी आपातकालीन चेतावनी',
    },
    advice: {
      earthquake: 'तुरंत सुरक्षित खुले स्थान पर जाएं। बिजली और गैस बंद करें।',
      tsunami: 'तटीय क्षेत्र तुरंत छोड़ें और ऊंचे सुरक्षित स्थान पर जाएं।',
      flood: 'निचले इलाकों से निकलकर ऊंचे सुरक्षित स्थान पर जाएं।',
      severe_weather: 'सुरक्षित भवन के अंदर रहें और अनावश्यक यात्रा से बचें।',
      cyclone: 'दरवाजे व खिड़कियां बंद रखें और सरकारी निर्देशों का पालन करें।',
      landslide: 'पहाड़ी ढलानों से तुरंत सुरक्षित स्थान पर जाएं।',
      wildfire: 'आग की दिशा से दूर सुरक्षित स्थान पर तुरंत निकलें।',
      virus_outbreak: 'मास्क पहनें, हाथ साफ रखें और WHO व स्वास्थ्य मंत्रालय के निर्देशों का पालन करें।',
      medical_emergency: 'लक्षण दिखने पर तुरंत नजदीकी स्वास्थ्य केंद्र या अस्पताल से संपर्क करें।',
      health_alert: 'आधिकारिक स्वास्थ्य दिशानिर्देशों और स्वच्छता नियमों का पालन करें।',
      nasa_alert: 'NASA निगरानी सूचना के अनुसार स्थानीय सरकारी सुरक्षा निर्देशों का पालन करें।',
      government_emergency: 'आधिकारिक सरकारी आपातकालीन निर्देशों का तुरंत पालन करें।',
    },
  },
  ar: {
    redBadge: '🔴 إنذار أحمر · RED ALERT',
    advisoryBadge: '🟠 تنبيه حكومي رسمي · OFFICIAL ALERT',
    govSeal: 'تنبيه حكومي رسمي معتمد 100%',
    evacPrefix: 'إرشادات السلامة',
    hazards: {
      earthquake: 'زلزال',
      tsunami: 'تحذير تسونامي',
      flood: 'خطر فيضانات',
      severe_weather: 'طقس شديد الخطورة',
      cyclone: 'إعصار مداري',
      landslide: 'انهيار أرضي',
      wildfire: 'حريق غابات',
      virus_outbreak: 'تنبيه فيروس / وباء',
      medical_emergency: 'طوارئ طبية',
      health_alert: 'تنبيه صحي رسمي',
      nasa_alert: 'تنبيه ناسا الفضائي / الأرضي',
      government_emergency: 'طوارئ حكومية رسمية',
    },
    advice: {
      earthquake: 'انتقل فوراً إلى منطقة مفتوحة آمنة وأغلق مصادر الكهرباء والغاز.',
      tsunami: 'ابتعد فوراً عن الساحل وتوجه إلى مرتفع آمن يزيد عن 30 متراً.',
      flood: 'غادر المناطق المنخفضة إلى أماكن مرتفعة وآمنة فوراً.',
      severe_weather: 'ابقَ داخل مبنى آمن وتجنب التنقل غير الضروري.',
      cyclone: 'أغلق النوافذ والأبواب بإحكام واتبع تعليمات الجهات الحكومية.',
      landslide: 'أخلِ المناطق الجبلية المنحدرة فوراً إلى مكان آمن.',
      wildfire: 'ابتعد فوراً عن مسار الحريق إلى منطقة إخلاء آمنة.',
      virus_outbreak: 'اتبع إرشادات الوقاية الصحية ومنظمة الصحة العالمية ووزارة الصحة.',
      medical_emergency: 'تواصل فوراً مع أقرب مركز طبي واتبع التعليمات الصحية الرسمية.',
      health_alert: 'التزم بإرشادات الصحة العامة الرسمية والسلامة الوقائية.',
      nasa_alert: 'تابع التحديثات الرسمية لوكالة ناسا والجهات المحلية المختصة.',
      government_emergency: 'اتبع التعليمات الحكومية الرسمية للطوارئ فوراً.',
    },
  },
  en: {
    redBadge: '🔴 RED ALERT · IMMEDIATE ACTION',
    advisoryBadge: '🟠 OFFICIAL GOV ALERT',
    govSeal: '100% Government-Verified Authority',
    evacPrefix: 'Safety Action',
    hazards: {
      earthquake: 'Earthquake',
      tsunami: 'Tsunami Warning',
      flood: 'Flood Hazard',
      severe_weather: 'Severe Weather',
      cyclone: 'Cyclone / Storm',
      landslide: 'Landslide Warning',
      wildfire: 'Wildfire Warning',
      virus_outbreak: 'Virus / Outbreak Alert',
      medical_emergency: 'Medical Emergency',
      health_alert: 'Public Health Alert',
      nasa_alert: 'NASA Earth / Space Alert',
      government_emergency: 'Government Emergency Alert',
    },
    advice: {
      earthquake: 'Drop, Cover, and Hold On; move to an open safe zone away from structures.',
      tsunami: 'Move immediately inland and to high ground above 30m away from beaches.',
      flood: 'Move to higher ground immediately; never cross fast-moving floodwaters.',
      severe_weather: 'Remain indoors in a reinforced room and monitor local government broadcasts.',
      cyclone: 'Secure windows and doors, stay indoors, and follow local civil defense orders.',
      landslide: 'Evacuate steep slopes immediately to designated emergency shelters.',
      wildfire: 'Evacuate away from fire front immediately via official safe routes.',
      virus_outbreak: 'Follow WHO & Ministry of Health hygiene, masking, and prevention guidelines immediately.',
      medical_emergency: 'Seek immediate medical care if symptoms appear and follow official health authorities.',
      health_alert: 'Follow official public health advisories and keep emergency medical contacts handy.',
      nasa_alert: 'Monitor NASA observatory updates and follow local civil defense guidance.',
      government_emergency: 'Follow official government emergency instructions immediately and stay safe.',
    },
  },
};

export function localizeRedAlert(
  alert: DisasterAlert,
  langCode?: string,
  countryName?: string
): LocalizedRedAlert {
  const baseLang = normalizeLang(langCode);
  const pack = RED_ALERT_LABELS[baseLang] || RED_ALERT_LABELS.en;
  const isRed = alert.severity === 'extreme' || alert.severity === 'warning';
  const hazardLabel = pack.hazards[alert.hazardType] || RED_ALERT_LABELS.en.hazards[alert.hazardType];
  const baseAdvice =
    alert.evacuationInstructions ||
    alert.shelterAdvice ||
    pack.advice[alert.hazardType] ||
    RED_ALERT_LABELS.en.advice[alert.hazardType];
  const translatedPrefix =
    baseLang === 'en' ? '' : `[${hazardLabel}] `;

  return {
    alertId: alert.alertId,
    isRedAlert: isRed,
    redAlertBadge: isRed ? pack.redBadge : pack.advisoryBadge,
    hazardLabel,
    localizedTitle: `${translatedPrefix}${alert.title}`,
    localizedAdvice: `${pack.evacPrefix}: ${baseAdvice}`,
    areaLabel: alert.location || countryName || 'Local Region',
    agencyLabel: `${alert.officialSource} · ${pack.govSeal}`,
    issuedAt: alert.issuedAt,
    sourceUrl: alert.sourceUrl,
    distanceKm: alert.distanceKm,
  };
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function getReadOfficialIds(uid?: string): string[] {
  const key = `pk_official_read_${uid || 'default'}`;
  const raw = getStorage()?.getItem(key);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function markOfficialIdsRead(uid: string | undefined, ids: string[]): string[] {
  const cleanIds = ids.filter((id) => typeof id === 'string' && id.trim().length > 0);
  const existing = getReadOfficialIds(uid);
  const merged = Array.from(new Set([...existing, ...cleanIds])).slice(-400);
  try {
    getStorage()?.setItem(`pk_official_read_${uid || 'default'}`, JSON.stringify(merged));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(OFFICIAL_READ_CHANGED_EVENT, { detail: merged }));
    }
  } catch {
    // ignore quota errors
  }
  return merged;
}

export const OFFICIAL_OWNER_NAME = 'PRASANTH KERANSIYA';
export const OFFICIAL_OWNER_SIGN_OFF = OFFICIAL_FOUNDERS_SIGNATURE;

export function getStoredOfficialWelcome(
  uid?: string
): { sent: boolean; createdAtIso: string } | null {
  const cleanUid = (uid || 'default').trim() || 'default';
  const raw = getStorage()?.getItem(`pk_official_welcome_${cleanUid}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { sent?: boolean; createdAtIso?: string };
    if (parsed && parsed.sent) {
      return {
        sent: true,
        createdAtIso:
          typeof parsed.createdAtIso === 'string' && parsed.createdAtIso
            ? parsed.createdAtIso
            : new Date().toISOString(),
      };
    }
  } catch {
    // ignore malformed cache
  }
  return null;
}

export function recordOfficialWelcomeSent(
  uid?: string,
  createdAtIso?: string
): { sent: boolean; createdAtIso: string } {
  const cleanUid = (uid || 'default').trim() || 'default';
  const existing = getStoredOfficialWelcome(cleanUid);
  if (existing?.sent) {
    return existing;
  }
  const entry = {
    sent: true,
    createdAtIso: createdAtIso || new Date().toISOString(),
  };
  try {
    getStorage()?.setItem(`pk_official_welcome_${cleanUid}`, JSON.stringify(entry));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(OFFICIAL_WELCOME_UPDATED_EVENT, { detail: { uid: cleanUid, ...entry } }));
      window.dispatchEvent(new CustomEvent(OFFICIAL_READ_CHANGED_EVENT));
    }
  } catch {
    // ignore quota errors
  }
  return entry;
}

export function getStoredOfficialReactions(
  uid?: string
): Record<string, OfficialGreetingReaction> {
  const cleanUid = (uid || 'default').trim() || 'default';
  const storage = getStorage();
  const result: Record<string, OfficialGreetingReaction> = {};
  try {
    const legacyRaw = storage?.getItem('pkchat_official_wish_likes_v1');
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Record<string, boolean>;
      Object.entries(legacy).forEach(([k, v]) => {
        if (v) result[k] = 'like';
      });
    }
  } catch {
    // ignore legacy parse errors
  }
  try {
    const raw =
      storage?.getItem(`pkchat_official_wish_reactions_v1_${cleanUid}`) ||
      storage?.getItem('pkchat_official_wish_reactions_v1');
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      Object.entries(parsed).forEach(([k, v]) => {
        if (v === 'like' || v === 'heart') {
          result[k] = v;
        } else if (v === null) {
          delete result[k];
        }
      });
    }
  } catch {
    // ignore parse errors
  }
  return result;
}

export function saveStoredOfficialReactions(
  uid: string | undefined,
  reactions: Record<string, OfficialGreetingReaction>
): void {
  const cleanUid = (uid || 'default').trim() || 'default';
  try {
    getStorage()?.setItem(
      `pkchat_official_wish_reactions_v1_${cleanUid}`,
      JSON.stringify(reactions)
    );
  } catch {
    // ignore quota errors
  }
}

export function formatTrilingualGreetingBody(sections: OfficialGreetingSections): string {
  return [
    sections.ta.trim(),
    sections.en.trim(),
    sections.si.trim(),
    sections.signature.trim(),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function getStoredWelcomeVoicePlayed(
  uid?: string
): { played: boolean; playedAtIso: string } | null {
  const cleanUid = (uid || 'default').trim() || 'default';
  const raw = getStorage()?.getItem(`pk_official_welcome_voice_${cleanUid}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { played?: boolean; playedAtIso?: string };
    if (parsed && parsed.played) {
      return {
        played: true,
        playedAtIso:
          typeof parsed.playedAtIso === 'string' && parsed.playedAtIso
            ? parsed.playedAtIso
            : new Date().toISOString(),
      };
    }
  } catch {
    // ignore malformed cache
  }
  return null;
}

export function recordWelcomeVoicePlayed(
  uid?: string,
  playedAtIso?: string
): { played: boolean; playedAtIso: string } {
  const cleanUid = (uid || 'default').trim() || 'default';
  const existing = getStoredWelcomeVoicePlayed(cleanUid);
  if (existing?.played) {
    return existing;
  }
  const entry = {
    played: true,
    playedAtIso: playedAtIso || new Date().toISOString(),
  };
  try {
    getStorage()?.setItem(`pk_official_welcome_voice_${cleanUid}`, JSON.stringify(entry));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(WELCOME_VOICE_PLAYED_EVENT, { detail: { uid: cleanUid, ...entry } }));
    }
  } catch {
    // ignore quota errors
  }
  return entry;
}

export function triggerOfficialWelcomeVoiceCall(detail: {
  uid: string;
  fullName?: string;
  force?: boolean;
}): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(WELCOME_VOICE_TRIGGER_EVENT, { detail }));
}

export function hasOfficialDoveFlown(uid?: string): boolean {
  const cleanUid = (uid || 'default').trim() || 'default';
  return getStorage()?.getItem(`pk_official_dove_flown_${cleanUid}`) === '1';
}

export function markOfficialDoveFlown(uid?: string): void {
  const cleanUid = (uid || 'default').trim() || 'default';
  try {
    getStorage()?.setItem(`pk_official_dove_flown_${cleanUid}`, '1');
  } catch {
    // ignore quota errors
  }
}

export function getStoredOfficialAutoAcks(uid?: string): Record<string, OfficialAutoAckEntry> {
  const cleanUid = (uid || 'default').trim() || 'default';
  const raw = getStorage()?.getItem(`pk_official_auto_acks_${cleanUid}`);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, OfficialAutoAckEntry>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStoredOfficialAutoAcks(
  uid: string | undefined,
  acks: Record<string, OfficialAutoAckEntry>
): void {
  const cleanUid = (uid || 'default').trim() || 'default';
  try {
    getStorage()?.setItem(`pk_official_auto_acks_${cleanUid}`, JSON.stringify(acks));
  } catch {
    // ignore quota errors
  }
}

export function buildTrilingualWelcomeGreeting(createdAtIso?: string): OfficialGreetingMessage {
  const sections: OfficialGreetingSections = {
    ta: 'PK Chat-க்கு அன்புடன் வரவேற்கிறோம்! 🕊️💙\nஎங்கள் செயலியைப் பதிவிறக்கி இணைந்ததற்கு மனமார்ந்த நன்றி. பாதுகாப்பான மற்றும் தெளிவான உரையாடல்களுக்கு இந்த நாள் உங்களுக்கு இனிய நாளாக அமையட்டும்!',
    en: 'Welcome to PK Chat! 🕊️💙\nThank you for downloading and joining our app. Wishing you a safe, clear, and wonderful day ahead!',
    si: 'PK Chat වෙත සාදරයෙන් පිළිගනිමු! 🕊️💙\nඅපගේ යෙදුම බාගත කර සම්බන්ධ වූවාට බෙහෙවින් ස්තූතියි. ආරක්ෂිත සහ පැහැදිලි කතාබහ සඳහා අද දිනය ඔබට සුබ දවසක් වේවා!',
    signature: OFFICIAL_WELCOME_FOUNDERS_SIGNATURE,
  };
  return {
    id: WELCOME_GREETING_ID,
    occasion: 'welcome',
    badge: '🕊️💙 Welcome to PK Chat',
    emoji: '🕊️💙',
    title: 'Welcome to PK Chat! 🕊️💙',
    body: formatTrilingualGreetingBody(sections),
    sections,
    createdAtIso,
    activeToday: true,
    founderName: OFFICIAL_OWNER_NAME,
  };
}

interface CountryIndependenceEntry {
  countryCode: string;
  countryName: string;
  month: number;
  day: number;
  timeZone: string;
  occasionName?: string;
}

export const COUNTRY_INDEPENDENCE_DAYS: readonly CountryIndependenceEntry[] = [
  { countryCode: 'LK', countryName: 'Sri Lanka', month: 2, day: 4, timeZone: 'Asia/Colombo' },
  { countryCode: 'IN', countryName: 'India', month: 8, day: 15, timeZone: 'Asia/Kolkata' },
  { countryCode: 'US', countryName: 'United States', month: 7, day: 4, timeZone: 'America/New_York' },
  { countryCode: 'CA', countryName: 'Canada', month: 7, day: 1, timeZone: 'America/Toronto', occasionName: 'Canada Day' },
  { countryCode: 'AU', countryName: 'Australia', month: 1, day: 26, timeZone: 'Australia/Sydney', occasionName: 'Australia Day' },
  { countryCode: 'NZ', countryName: 'New Zealand', month: 2, day: 6, timeZone: 'Pacific/Auckland', occasionName: 'Waitangi Day' },
  { countryCode: 'SG', countryName: 'Singapore', month: 8, day: 9, timeZone: 'Asia/Singapore', occasionName: 'National Day' },
  { countryCode: 'MY', countryName: 'Malaysia', month: 8, day: 31, timeZone: 'Asia/Kuala_Lumpur' },
  { countryCode: 'AE', countryName: 'United Arab Emirates', month: 12, day: 2, timeZone: 'Asia/Dubai', occasionName: 'National Day' },
  { countryCode: 'SA', countryName: 'Saudi Arabia', month: 9, day: 23, timeZone: 'Asia/Riyadh', occasionName: 'National Day' },
  { countryCode: 'QA', countryName: 'Qatar', month: 12, day: 18, timeZone: 'Asia/Qatar', occasionName: 'National Day' },
  { countryCode: 'KW', countryName: 'Kuwait', month: 2, day: 25, timeZone: 'Asia/Kuwait', occasionName: 'National Day' },
  { countryCode: 'OM', countryName: 'Oman', month: 11, day: 18, timeZone: 'Asia/Muscat', occasionName: 'National Day' },
  { countryCode: 'BH', countryName: 'Bahrain', month: 12, day: 16, timeZone: 'Asia/Bahrain', occasionName: 'National Day' },
  { countryCode: 'PK', countryName: 'Pakistan', month: 8, day: 14, timeZone: 'Asia/Karachi' },
  { countryCode: 'BD', countryName: 'Bangladesh', month: 3, day: 26, timeZone: 'Asia/Dhaka' },
  { countryCode: 'MV', countryName: 'Maldives', month: 7, day: 26, timeZone: 'Indian/Maldives' },
  { countryCode: 'NP', countryName: 'Nepal', month: 9, day: 20, timeZone: 'Asia/Kathmandu', occasionName: 'Constitution & National Day' },
  { countryCode: 'PH', countryName: 'Philippines', month: 6, day: 12, timeZone: 'Asia/Manila' },
  { countryCode: 'ID', countryName: 'Indonesia', month: 8, day: 17, timeZone: 'Asia/Jakarta' },
  { countryCode: 'VN', countryName: 'Vietnam', month: 9, day: 2, timeZone: 'Asia/Ho_Chi_Minh' },
  { countryCode: 'KR', countryName: 'South Korea', month: 8, day: 15, timeZone: 'Asia/Seoul', occasionName: 'Liberation Day' },
  { countryCode: 'JP', countryName: 'Japan', month: 2, day: 11, timeZone: 'Asia/Tokyo', occasionName: 'National Foundation Day' },
  { countryCode: 'CN', countryName: 'China', month: 10, day: 1, timeZone: 'Asia/Shanghai', occasionName: 'National Day' },
  { countryCode: 'FR', countryName: 'France', month: 7, day: 14, timeZone: 'Europe/Paris', occasionName: 'Bastille Day' },
  { countryCode: 'DE', countryName: 'Germany', month: 10, day: 3, timeZone: 'Europe/Berlin', occasionName: 'German Unity Day' },
  { countryCode: 'IT', countryName: 'Italy', month: 6, day: 2, timeZone: 'Europe/Rome', occasionName: 'Republic Day' },
  { countryCode: 'ES', countryName: 'Spain', month: 10, day: 12, timeZone: 'Europe/Madrid', occasionName: 'National Day' },
  { countryCode: 'CH', countryName: 'Switzerland', month: 8, day: 1, timeZone: 'Europe/Zurich', occasionName: 'Swiss National Day' },
  { countryCode: 'NO', countryName: 'Norway', month: 5, day: 17, timeZone: 'Europe/Oslo', occasionName: 'Constitution Day' },
  { countryCode: 'SE', countryName: 'Sweden', month: 6, day: 6, timeZone: 'Europe/Stockholm', occasionName: 'National Day' },
  { countryCode: 'IE', countryName: 'Ireland', month: 3, day: 17, timeZone: 'Europe/Dublin', occasionName: 'National Day' },
  { countryCode: 'PL', countryName: 'Poland', month: 11, day: 11, timeZone: 'Europe/Warsaw' },
  { countryCode: 'UA', countryName: 'Ukraine', month: 8, day: 24, timeZone: 'Europe/Kyiv' },
  { countryCode: 'GR', countryName: 'Greece', month: 3, day: 25, timeZone: 'Europe/Athens' },
  { countryCode: 'TR', countryName: 'Turkey', month: 10, day: 29, timeZone: 'Europe/Istanbul', occasionName: 'Republic Day' },
  { countryCode: 'EG', countryName: 'Egypt', month: 7, day: 23, timeZone: 'Africa/Cairo', occasionName: 'National Day' },
  { countryCode: 'ZA', countryName: 'South Africa', month: 4, day: 27, timeZone: 'Africa/Johannesburg', occasionName: 'Freedom Day' },
  { countryCode: 'NG', countryName: 'Nigeria', month: 10, day: 1, timeZone: 'Africa/Lagos' },
  { countryCode: 'KE', countryName: 'Kenya', month: 12, day: 12, timeZone: 'Africa/Nairobi', occasionName: 'Jamhuri Independence Day' },
  { countryCode: 'GH', countryName: 'Ghana', month: 3, day: 6, timeZone: 'Africa/Accra' },
  { countryCode: 'BR', countryName: 'Brazil', month: 9, day: 7, timeZone: 'America/Sao_Paulo' },
  { countryCode: 'MX', countryName: 'Mexico', month: 9, day: 16, timeZone: 'America/Mexico_City' },
  { countryCode: 'AR', countryName: 'Argentina', month: 7, day: 9, timeZone: 'America/Argentina/Buenos_Aires' },
  { countryCode: 'CO', countryName: 'Colombia', month: 7, day: 20, timeZone: 'America/Bogota' },
  { countryCode: 'PE', countryName: 'Peru', month: 7, day: 28, timeZone: 'America/Lima' },
  { countryCode: 'CL', countryName: 'Chile', month: 9, day: 18, timeZone: 'America/Santiago' },
  { countryCode: 'JM', countryName: 'Jamaica', month: 8, day: 6, timeZone: 'America/Jamaica' },
  { countryCode: 'TT', countryName: 'Trinidad and Tobago', month: 8, day: 31, timeZone: 'America/Port_of_Spain' },
  { countryCode: 'FJ', countryName: 'Fiji', month: 10, day: 10, timeZone: 'Pacific/Fiji' },
  { countryCode: 'MM', countryName: 'Myanmar', month: 1, day: 4, timeZone: 'Asia/Yangon' },
  { countryCode: 'TH', countryName: 'Thailand', month: 12, day: 5, timeZone: 'Asia/Bangkok', occasionName: 'National Day' },
  { countryCode: 'KH', countryName: 'Cambodia', month: 11, day: 9, timeZone: 'Asia/Phnom_Penh' },
  { countryCode: 'JO', countryName: 'Jordan', month: 5, day: 25, timeZone: 'Asia/Amman' },
  { countryCode: 'LB', countryName: 'Lebanon', month: 11, day: 22, timeZone: 'Asia/Beirut' },
  { countryCode: 'MA', countryName: 'Morocco', month: 11, day: 18, timeZone: 'Africa/Casablanca' },
  { countryCode: 'DZ', countryName: 'Algeria', month: 7, day: 5, timeZone: 'Africa/Algiers' },
  { countryCode: 'TN', countryName: 'Tunisia', month: 3, day: 20, timeZone: 'Africa/Tunis' },
  { countryCode: 'ET', countryName: 'Ethiopia', month: 5, day: 28, timeZone: 'Africa/Addis_Ababa', occasionName: 'National Day' },
  { countryCode: 'TZ', countryName: 'Tanzania', month: 12, day: 9, timeZone: 'Africa/Dar_es_Salaam' },
  { countryCode: 'UG', countryName: 'Uganda', month: 10, day: 9, timeZone: 'Africa/Kampala' },
  { countryCode: 'ZM', countryName: 'Zambia', month: 10, day: 24, timeZone: 'Africa/Lusaka' },
  { countryCode: 'ZW', countryName: 'Zimbabwe', month: 4, day: 18, timeZone: 'Africa/Harare' },
  { countryCode: 'RW', countryName: 'Rwanda', month: 7, day: 1, timeZone: 'Africa/Kigali' },
  { countryCode: 'SN', countryName: 'Senegal', month: 4, day: 4, timeZone: 'Africa/Dakar' },
  { countryCode: 'FI', countryName: 'Finland', month: 12, day: 6, timeZone: 'Europe/Helsinki' },
  { countryCode: 'AT', countryName: 'Austria', month: 10, day: 26, timeZone: 'Europe/Vienna', occasionName: 'National Day' },
  { countryCode: 'BE', countryName: 'Belgium', month: 7, day: 21, timeZone: 'Europe/Brussels', occasionName: 'National Day' },
  { countryCode: 'PT', countryName: 'Portugal', month: 6, day: 10, timeZone: 'Europe/Lisbon', occasionName: 'Portugal Day' },
  { countryCode: 'RO', countryName: 'Romania', month: 12, day: 1, timeZone: 'Europe/Bucharest', occasionName: 'National Day' },
  { countryCode: 'CZ', countryName: 'Czech Republic', month: 10, day: 28, timeZone: 'Europe/Prague' },
  { countryCode: 'HR', countryName: 'Croatia', month: 5, day: 30, timeZone: 'Europe/Zagreb', occasionName: 'Statehood Day' },
  { countryCode: 'IS', countryName: 'Iceland', month: 6, day: 17, timeZone: 'Atlantic/Reykjavik', occasionName: 'National Day' },
  { countryCode: 'MT', countryName: 'Malta', month: 9, day: 21, timeZone: 'Europe/Malta' },
  { countryCode: 'CY', countryName: 'Cyprus', month: 10, day: 1, timeZone: 'Asia/Nicosia' },
  { countryCode: 'IL', countryName: 'Israel', month: 5, day: 14, timeZone: 'Asia/Jerusalem' },
  { countryCode: 'AZ', countryName: 'Azerbaijan', month: 5, day: 28, timeZone: 'Asia/Baku' },
  { countryCode: 'KZ', countryName: 'Kazakhstan', month: 12, day: 16, timeZone: 'Asia/Almaty' },
  { countryCode: 'UZ', countryName: 'Uzbekistan', month: 9, day: 1, timeZone: 'Asia/Tashkent' },
  { countryCode: 'GE', countryName: 'Georgia', month: 5, day: 26, timeZone: 'Asia/Tbilisi' },
];

export function resolveLocalDatePartsForTimeZone(
  now: Date,
  timeZone?: string
): { year: number; month: number; day: number; mmdd: string; localDateObj: Date } {
  if (timeZone) {
    try {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const parts = formatter.formatToParts(now);
      const getNum = (type: string) => Number(parts.find((p) => p.type === type)?.value || '0');
      const year = getNum('year');
      const month = getNum('month');
      const day = getNum('day');
      const hour = getNum('hour');
      const minute = getNum('minute');
      if (year > 2000 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return {
          year,
          month,
          day,
          mmdd: `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
          localDateObj: new Date(year, month - 1, day, hour, minute),
        };
      }
    } catch {
      // Fallback to device local clock below
    }
  }
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  return {
    year,
    month,
    day,
    mmdd: `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    localDateObj: now,
  };
}

function findCountryIndependenceEntry(params: {
  countryCode?: string | null;
  countryName?: string | null;
}): CountryIndependenceEntry | null {
  const code = (params.countryCode || '').trim().toUpperCase();
  const name = (params.countryName || '').trim().toLowerCase();
  if (code) {
    const byCode = COUNTRY_INDEPENDENCE_DAYS.find((c) => c.countryCode === code);
    if (byCode) return byCode;
  }
  if (name) {
    const byName = COUNTRY_INDEPENDENCE_DAYS.find(
      (c) =>
        c.countryName.toLowerCase() === name ||
        name.includes(c.countryName.toLowerCase()) ||
        c.countryName.toLowerCase().includes(name)
    );
    if (byName) return byName;
  }
  return null;
}

const FESTIVAL_TRILINGUAL_PACK: Record<string, { ta: string; si: string }> = {
  'new-year': {
    ta: 'இனிய புத்தாண்டு நல்வாழ்த்துக்கள்!\nஇந்தப் புதிய ஆண்டு உங்களுக்கும் உங்கள் குடும்பத்தினருக்கும் நல்ல ஆரோக்கியம், அமைதி, வளர்ச்சி மற்றும் மகிழ்ச்சியைக் கொண்டு வரட்டும்.',
    si: 'සුබ නව වසරක් වේවා!\nමෙම නව වසර ඔබට සහ ඔබේ පවුලේ සැමට නිරෝගීභාවය, සාමය, සෞභාග්‍යය සහ සතුට පිරුණු වසරක් වේවා.',
  },
  christmas: {
    ta: 'இனிய கிறிஸ்துமஸ் நல்வாழ்த்துக்கள்!\nஉங்கள் இல்லத்திலும் குடும்பத்திலும் அன்பு, அமைதி, மகிழ்ச்சி மற்றும் நலன்கள் எப்போதும் நிறைந்திருக்க மனமார்ந்த வாழ்த்துக்கள்.',
    si: 'සුබ නත්තලක් වේවා!\nඔබේ නිවසට සහ පවුලේ සැමට ආදරය, සාමය, සතුට සහ සියලු ආශිර්වාද පිරුණු ප්‍රීතිමත් නත්තලක් වේවා.',
  },
  'thai-pongal': {
    ta: 'இனிய தைப்பொங்கல் நல்வாழ்த்துக்கள்!\nஉங்கள் இல்லத்தில் வளம், நன்றியுணர்வு, நல்ல ஆரோக்கியம் மற்றும் மகிழ்ச்சியான தருணங்கள் பெருகட்டும்.',
    si: 'සුබ තෛපොංගල් දිනයක් වේවා!\nඔබේ නිවසට සෞභාග්‍යය, නිරෝගීභාවය සහ සතුට පිරුණු අස්වනු මංගල්‍යයක් වේවා.',
  },
  'tamil-sinhala-new-year': {
    ta: 'இனிய தமிழ் மற்றும் சிங்களப் புத்தாண்டு நல்வாழ்த்துக்கள்!\nஉங்கள் குடும்பத்தில் ஒற்றுமை, நல்ல ஆரோக்கியம் மற்றும் செழிப்பு எப்போதும் நிறைந்திருக்கட்டும்.',
    si: 'සුබ අලුත් අවුරුද්දක් වේවා!\nඔබේ පවුලේ සැමට සමගිය, නිරෝගීභාවය සහ සෞභාග්‍යය පිරුණු සුබ නව වසරක් වේවා.',
  },
  vesak: {
    ta: 'இனிய வெசாக் நல்வாழ்த்துக்கள்!\nவெசாக்கின் அமைதியான ஒளி உங்கள் இல்லத்திற்கு கருணை, நிம்மதி மற்றும் நீடித்த அமைதியைக் கொண்டு வரட்டும்.',
    si: 'සුබ වෙසක් මංගල්‍යයක් වේවා!\nවෙසක් ආලෝකය ඔබේ නිවසට කරුණාව, සැනසීම සහ සදාකාලික සාමය ගෙන එත්වා.',
  },
  deepavali: {
    ta: 'இனிய தீபாவளி நல்வாழ்த்துக்கள்!\nதீபங்களின் ஒளி உங்கள் வீட்டை அன்பு, ஆரோக்கியம் மற்றும் அமைதியான மகிழ்ச்சியால் நிரப்பட்டும்.',
    si: 'සුබ දීපවාලි දිනයක් වේවා!\nදීපවාලි ආලෝකය ඔබේ නිවසට ආදරය, නිරෝගීභාවය සහ සාමය ගෙන එත්වා.',
  },
  'eid-al-fitr': {
    ta: 'இனிய ரமலான் (ஈத் முபாரக்) நல்வாழ்த்துக்கள்!\nஅமைதி, மகிழ்ச்சி மற்றும் வளமான ஆசீர்வாதங்கள் உங்கள் இல்லத்தை எப்போதும் சூழ்ந்திருக்கட்டும்.',
    si: 'සුබ ඊද් මුබාරක්!\nසාමය, සතුට සහ සියලු ආශිර්වාද ඔබේ නිවසට සැමදා ලැබේවා.',
  },
  'eid-al-adha': {
    ta: 'இனிய ஈத் அல்-அதா (பக்ரீத்) நல்வாழ்த்துக்கள்!\nதியாகம், ஒற்றுமை மற்றும் மன அமைதி உங்கள் இல்லத்தில் எப்போதும் நிலைத்திருக்கட்டும்.',
    si: 'සුබ හජ් උත්සවයක් වේවා!\nසමගිය, පරිත්‍යාගය සහ සාමය ඔබේ පවුලේ සැමට සැමදා ලැබේවා.',
  },
  easter: {
    ta: 'இனிய ஈஸ்டர் நல்வாழ்த்துக்கள்!\nஇந்தப் புனித ஈஸ்டர் திருநாளில் உங்கள் இல்லத்திற்கு நம்பிக்கை, அன்பு மற்றும் அமைதி பெருகட்டும்.',
    si: 'සුබ පාස්කු ඉරිදාවක් වේවා!\nමෙම ආශිර්වාදිත පාස්කු දිනය ඔබේ නිවසට බලාපොරොත්තුව, ආදරය සහ සාමය ගෙන එත්වා.',
  },
  'ramadan-mubarak': {
    ta: 'இனிய ரமலான் முபாரக் நல்வாழ்த்துக்கள்!\nஇந்தப் புனித நோன்பு காலம் உங்கள் இல்லத்தில் அமைதி, கருணை, நல்வாழ்வு மற்றும் ஒற்றுமையைக் கொண்டு வரட்டும்.',
    si: 'සුබ රමසාන් මුබාරක්!\nමෙම ශුද්ධ වූ උපවාස සමය ඔබේ නිවසට සාමය, කරුණාව, සෞභාග්‍යය සහ සමගිය ගෙන එත්වා.',
  },
  'mothers-day': {
    ta: 'இனிய அன்னையர் தின நல்வாழ்த்துக்கள்!\nஒவ்வொரு தாயின் எல்லையற்ற அன்பு, அக்கறை மற்றும் தியாகத்தை இன்று மனமார்ந்த நன்றியுடன் வணங்குகிறோம்.',
    si: 'සුබ මව්වරුන්ගේ දිනයක් වේවා!\nසෑම මවකගේම අසීමිත ආදරය, රැකවරණය සහ කැපවීම අද දින හදවතින්ම ගෞරවයෙන් සිහිපත් කරමු.',
  },
  'fathers-day': {
    ta: 'இனிய தந்தையர் தின நல்வாழ்த்துக்கள்!\nஒவ்வொரு தந்தைக்கும் நல்ல ஆரோக்கியம், மனவலிமை மற்றும் குடும்பத்தினருடன் கூடிய மகிழ்ச்சி எப்போதும் நிறைந்திருக்கட்டும்.',
    si: 'සුබ පියවරුන්ගේ දිනයක් වේවා!\nසෑම පියෙකුටම නිරෝගීභාවය, ශක්තිය සහ ආදරණීයයන් සමඟ පිරිපුන් සතුට සැමදා ලැබේවා.',
  },
  'peace-day': {
    ta: 'சர்வதேச அமைதி தின வாழ்த்துக்கள்!\nகருணை, மரியாதை மற்றும் ஒற்றுமை உலகின் அனைத்து குடும்பங்களையும் எப்போதும் இணைக்கட்டும்.',
    si: 'ජාත්‍යන්තර සාම දිනයට සුබ පැතුම්!\nකරුණාව, ගෞරවය සහ සමගිය සෑම පවුලක්ම සැමදා එක්සත් කරත්වා.',
  },
};

export function buildOfficialInboxGreetings(params: {
  uid?: string;
  fullName?: string;
  dob?: string;
  gpsCountryCode?: string | null;
  gpsCountryName?: string | null;
  profileCountryCode?: string | null;
  profileCountryName?: string | null;
  includeWelcome?: boolean;
  welcomeCreatedAtIso?: string;
  now?: Date;
}): OfficialGreetingMessage[] {
  const now = params.now || new Date();
  const rawUserName = (params.fullName || '').trim();
  const cleanUserName =
    !rawUserName ||
    /^friend$/i.test(rawUserName) ||
    /^jeradkaran\d*$/i.test(rawUserName) ||
    /^jeradprasanth\d*$/i.test(rawUserName) ||
    /^pk\s*(?:chat\s*)?(user|member)$/i.test(rawUserName) ||
    rawUserName.includes('@') ||
    /^\+?[\d\s().-]{6,}$/.test(rawUserName)
      ? ''
      : rawUserName;
  const familyGreeting = cleanUserName ? `Dear ${cleanUserName} and family` : 'Dear friend and family';

  // Prefer GPS-detected country when location permission is granted; safely fall back to profile region
  const gpsCountryEntry = findCountryIndependenceEntry({
    countryCode: params.gpsCountryCode,
    countryName: params.gpsCountryName,
  });
  const profileCountryEntry = findCountryIndependenceEntry({
    countryCode: params.profileCountryCode,
    countryName: params.profileCountryName,
  });
  const activeCountryEntry = gpsCountryEntry || profileCountryEntry;
  const localParts = resolveLocalDatePartsForTimeZone(now, activeCountryEntry?.timeZone);

  const yearStamp = `${localParts.year}`;
  const mmdd = localParts.mmdd;
  const normalizedDob = (params.dob || '').trim();
  const isBirthday = Boolean(
    /^\d{4}-\d{2}-\d{2}$/.test(normalizedDob) && normalizedDob.slice(5, 10) === mmdd
  );

  const items: OfficialGreetingMessage[] = [];

  // 0) One-Time Welcome Message from PK Chat Official (rendered inside the existing PK Chat Official thread)
  const storedWelcome = params.includeWelcome
    ? { sent: true, createdAtIso: params.welcomeCreatedAtIso }
    : getStoredOfficialWelcome(params.uid);
  if (storedWelcome?.sent) {
    items.push(
      buildTrilingualWelcomeGreeting(params.welcomeCreatedAtIso || storedWelcome.createdAtIso)
    );
  }

  // 1) Exact Date of Birth Birthday Wish (trilingual EN / TA / SI + English Founders signature)
  if (isBirthday) {
    const bdaySections: OfficialGreetingSections = {
      en: `${cleanUserName ? `Happy Birthday, ${cleanUserName}!` : 'Happy Birthday!'} 🕊️💙\n${familyGreeting}, wishing you a truly joyful birthday! May the year ahead fill your home with good health, laughter, comfort, and every heartfelt blessing.`,
      ta: 'இனிய பிறந்தநாள் நல்வாழ்த்துக்கள்!\nவரும் ஆண்டு உங்களுக்கு நல்ல ஆரோக்கியம், மன அமைதி, மகிழ்ச்சி மற்றும் அனைத்து நன்மைகளும் நிறைந்த அழகான ஆண்டாக அமையட்டும்.',
      si: 'සුබ උපන්දිනයක් වේවා!\nඉදිරි වසර ඔබට නිරෝගීභාවය, සතුට, සාමය සහ සියලු යහපත් ප්‍රාර්ථනාවන් ඉටුවන සුබ වසරක් වේවා.',
      signature: OFFICIAL_FOUNDERS_SIGNATURE,
    };
    items.push({
      id: `greeting_birthday_${yearStamp}_${mmdd}`,
      occasion: 'birthday',
      badge: '🕊️💙 Happy Birthday',
      emoji: '🕊️💙',
      title: cleanUserName ? `Happy Birthday, ${cleanUserName}!` : 'Happy Birthday!',
      body: formatTrilingualGreetingBody(bdaySections),
      sections: bdaySections,
      activeToday: true,
      founderName: OFFICIAL_OWNER_NAME,
    });
  }

  // 2) GPS Country & Local-Time Independence Day Wish (sent ONLY on that country's Independence Day in that country's local time)
  if (
    activeCountryEntry &&
    localParts.month === activeCountryEntry.month &&
    localParts.day === activeCountryEntry.day
  ) {
    const occasionTitle = activeCountryEntry.occasionName
      ? `Happy ${activeCountryEntry.countryName} ${activeCountryEntry.occasionName}!`
      : `Happy ${activeCountryEntry.countryName} Independence Day!`;
    const nationalSections: OfficialGreetingSections = {
      en: `${occasionTitle} 🕊️💙\n${familyGreeting}, sending warm wishes on ${activeCountryEntry.countryName}'s special day! May peace, unity, and lasting prosperity always bless your home and your nation.`,
      ta: `${activeCountryEntry.countryName} தேசிய தின நல்வாழ்த்துக்கள்!\nஉங்கள் இல்லத்திலும் நாட்டிலும் அமைதி, ஒற்றுமை மற்றும் வளர்ச்சி எப்போதும் நிறைந்திருக்க மனமார்ந்த வாழ்த்துக்கள்.`,
      si: `${activeCountryEntry.countryName} ජාතික දිනයට සුබ පැතුම්!\nඔබේ නිවසට සහ රටට සාමය, සමගිය සහ සදාකාලික සෞභාග්‍යය ලැබේවා.`,
      signature: OFFICIAL_FOUNDERS_SIGNATURE,
    };
    items.push({
      id: `greeting_independence_${activeCountryEntry.countryCode}_${yearStamp}_${mmdd}`,
      occasion: 'national_festival',
      badge: `🕊️💙 ${activeCountryEntry.countryName}`,
      emoji: '🕊️💙',
      title: occasionTitle,
      body: formatTrilingualGreetingBody(nationalSections),
      sections: nationalSections,
      activeToday: true,
      founderName: OFFICIAL_OWNER_NAME,
    });
  }

  // 3) All Major Religious Festivals & Community Special Occasions on their exact dates (strictly excluding Valentine's Day / lovers' days)
  const activeFestivals = resolveFestivalGreetings(localParts.localDateObj, cleanUserName).filter(
    (g) => !/valentine|lover/i.test(`${g.id} ${g.occasion}`)
  );

  for (const fest of activeFestivals) {
    const occasionKind: OfficialGreetingMessage['occasion'] =
      fest.id === 'christmas'
        ? 'christmas'
        : fest.id === 'new-year'
          ? 'new_year'
          : fest.id.includes('eid') || fest.id.includes('ramadan')
            ? 'ramzan'
            : 'special_day';
    const cleanEnglishMsg = fest.message
      .replace(
        /\s*—\s*(?:With love,\s*Founders:\s*)?(?:ஈழத்தமிழர்\s+)?(?:பிரசாத்\s+கெரன்சியா\s*\()?(?:Prashan?th|Prasanth|PRASANTH)\s+(?:Keransiya|keransiya|KERANSIYA)\)?(?:\s+Family)?(?:\s*\(PK Chat Official\))?\s*$/i,
        ''
      )
      .trim();
    const trilingualPack = FESTIVAL_TRILINGUAL_PACK[fest.id];
    const festSections: OfficialGreetingSections = {
      en: `${fest.occasion}! 🕊️💙\n${cleanEnglishMsg}`,
      ta:
        trilingualPack?.ta ||
        `${fest.occasion} நல்வாழ்த்துக்கள்!\nஉங்களுக்கும் உங்கள் குடும்பத்தினருக்கும் அமைதி, அன்பு மற்றும் மகிழ்ச்சி எப்போதும் நிறைந்திருக்கட்டும்.`,
      si:
        trilingualPack?.si ||
        `${fest.occasion} වෙනුවෙන් සුබ පැතුම්!\nඔබට සහ ඔබේ පවුලේ සැමට සාමය, ආදරය සහ සතුට සැමදා ලැබේවා.`,
      signature: OFFICIAL_FOUNDERS_SIGNATURE,
    };
    items.push({
      id: `greeting_${fest.id}_${yearStamp}`,
      occasion: occasionKind,
      badge: `🕊️💙 ${fest.occasion}`,
      emoji: '🕊️💙',
      title: `${fest.occasion}!`,
      body: formatTrilingualGreetingBody(festSections),
      sections: festSections,
      activeToday: true,
      founderName: OFFICIAL_OWNER_NAME,
    });
  }

  // 4) Warm Family Welcome & Everyday Peace Broadcast (trilingual EN / TA / SI + English Founders signature)
  const peaceSections: OfficialGreetingSections = {
    en: `Warm Wishes to You & Your Family 🕊️💙\n${familyGreeting}, we hope you and everyone at home are keeping safe, healthy, and peaceful today. Wishing your household warmth, unity, and happiness always.`,
    ta: 'உங்களுக்கும் உங்கள் குடும்பத்தினருக்கும் அன்பான வாழ்த்துக்கள்!\nஇன்று நீங்களும் உங்கள் இல்லத்தில் உள்ள அனைவரும் பாதுகாப்பாகவும் நலமாகவும் அமைதியாகவும் இருக்கட்டும். உங்கள் வீட்டில் அன்பு, ஒற்றுமை மற்றும் மகிழ்ச்சி எப்போதும் நிலைத்திருக்கட்டும்.',
    si: 'ඔබට සහ ඔබේ පවුලේ සැමට උණුසුම් සුබ පැතුම්!\nඅද දින ඔබ සහ ඔබේ නිවසේ සැම ආරක්ෂිතව, නිරෝගීව සහ සාමයෙන් සිටිනු ඇතැයි අපි ප්‍රාර්ථනා කරමු. ඔබේ නිවසට සතුට සහ සමගිය සැමදා ලැබේවා.',
    signature: OFFICIAL_FOUNDERS_SIGNATURE,
  };
  items.push({
    id: `greeting_founder_peace_${yearStamp}`,
    occasion: 'founder_peace',
    badge: '🕊️💙 Warm Family Wishes',
    emoji: '🕊️💙',
    title: 'Warm Wishes to You & Your Family',
    body: formatTrilingualGreetingBody(peaceSections),
    sections: peaceSections,
    activeToday: true,
    founderName: OFFICIAL_OWNER_NAME,
  });

  return items;
}

export function computeUnreadOfficialInboxCount(params: {
  uid?: string;
  notifications: OfficialSystemNotification[];
  disasterAlerts: DisasterAlert[];
  greetings: OfficialGreetingMessage[];
}): number {
  const readSet = new Set(getReadOfficialIds(params.uid));
  const unreadNotifs = params.notifications.filter((n) => !n.read && !readSet.has(n.id)).length;
  const unreadDisasters = params.disasterAlerts.filter((a) => !readSet.has(`disaster_${a.alertId}`)).length;
  const unreadActiveGreetings = params.greetings.filter((g) => g.activeToday && !readSet.has(g.id)).length;
  return unreadNotifs + unreadDisasters + unreadActiveGreetings;
}
