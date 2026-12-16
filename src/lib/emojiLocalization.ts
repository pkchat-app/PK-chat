// PK Chat Composer Globe Language Bar, Greeting Emoji Localization & Viber-Style Stickers
import { isGoodMorningGreeting, isGoodNightGreeting } from './soundmojis';

export interface ComposerEmojiLanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
  flag: string;
  isRegional?: boolean;
}

export interface ViberStickerItem {
  id: string;
  key: GreetingLocalizationKey | 'pk_chat_love' | 'on_the_way' | 'take_care' | 'thanks' | 'congrats';
  title: string;
  emoji: string;
  subtitle: string;
  gradient: string;
  border: string;
  accentText: string;
  isBlueHeart?: boolean;
  messageText: string;
}

export type GreetingLocalizationKey =
  | 'good_morning'
  | 'good_night'
  | 'new_year'
  | 'birthday'
  | 'christmas'
  | 'independence_day'
  | 'on_the_way'
  | 'anniversary'
  | 'wedding'
  | 'spring'
  | 'summer'
  | 'autumn'
  | 'winter'
  | 'seasons_greetings'
  | 'good_afternoon'
  | 'good_evening'
  | 'happy_weekend';

export interface IndependenceDayGreeting {
  id: string;
  countryIso: string; // 'GLOBAL' or ISO-2 code
  countryName: string;
  flag: string;
  dateLabel: string;
  title: string;
  messageText: string;
}

export const INDEPENDENCE_DAY_GREETINGS: readonly IndependenceDayGreeting[] = [
  {
    id: 'ind_global',
    countryIso: 'GLOBAL',
    countryName: 'Global',
    flag: '🌍',
    dateLabel: 'Worldwide',
    title: 'Happy Independence Day',
    messageText: '🌍🎆 Happy Independence Day! Wishing peace, freedom, and unity to your nation.',
  },
  {
    id: 'ind_lk',
    countryIso: 'LK',
    countryName: 'Sri Lanka',
    flag: '🇱🇰',
    dateLabel: 'Feb 4',
    title: 'Sri Lanka Independence Day',
    messageText: '🇱🇰🎆 Happy Independence Day Sri Lanka! Wishing unity, peace, and prosperity.',
  },
  {
    id: 'ind_in',
    countryIso: 'IN',
    countryName: 'India',
    flag: '🇮🇳',
    dateLabel: 'Aug 15',
    title: 'India Independence Day',
    messageText: '🇮🇳🎆 Happy Independence Day India! Wishing pride, freedom, and harmony.',
  },
  {
    id: 'ind_us',
    countryIso: 'US',
    countryName: 'United States',
    flag: '🇺🇸',
    dateLabel: 'Jul 4',
    title: '4th of July Independence Day',
    messageText: '🇺🇸🎆 Happy 4th of July! Wishing you a joyful Independence Day.',
  },
  {
    id: 'ind_my',
    countryIso: 'MY',
    countryName: 'Malaysia',
    flag: '🇲🇾',
    dateLabel: 'Aug 31',
    title: 'Hari Merdeka (Malaysia)',
    messageText: '🇲🇾🎆 Happy Independence Day Malaysia! Selamat Hari Merdeka!',
  },
  {
    id: 'ind_sg',
    countryIso: 'SG',
    countryName: 'Singapore',
    flag: '🇸🇬',
    dateLabel: 'Aug 9',
    title: 'Singapore National Day',
    messageText: '🇸🇬🎆 Happy National & Independence Day Singapore! Onward with unity and joy.',
  },
  {
    id: 'ind_ae',
    countryIso: 'AE',
    countryName: 'UAE',
    flag: '🇦🇪',
    dateLabel: 'Dec 2',
    title: 'UAE Union Day',
    messageText: '🇦🇪🎆 Happy UAE National & Union Day! Wishing peace and prosperity.',
  },
  {
    id: 'ind_gb',
    countryIso: 'GB',
    countryName: 'United Kingdom',
    flag: '🇬🇧',
    dateLabel: 'National',
    title: 'UK & Global Freedom Wishes',
    messageText: '🇬🇧🎆 Warm National & Independence Day wishes! Wishing peace and goodwill.',
  },
  {
    id: 'ind_ca',
    countryIso: 'CA',
    countryName: 'Canada',
    flag: '🇨🇦',
    dateLabel: 'Jul 1',
    title: 'Canada Day',
    messageText: '🇨🇦🎆 Happy Canada Day! Wishing freedom, warmth, and joyful celebrations.',
  },
  {
    id: 'ind_au',
    countryIso: 'AU',
    countryName: 'Australia',
    flag: '🇦🇺',
    dateLabel: 'Jan 26',
    title: 'Australia Day',
    messageText: '🇦🇺🎆 Happy Australia Day! Wishing pride, peace, and sunny celebrations.',
  },
  {
    id: 'ind_fr',
    countryIso: 'FR',
    countryName: 'France',
    flag: '🇫🇷',
    dateLabel: 'Jul 14',
    title: 'Bastille Day (France)',
    messageText: '🇫🇷🎆 Happy Bastille Day! Wishing liberty, joy, and celebration.',
  },
  {
    id: 'ind_de',
    countryIso: 'DE',
    countryName: 'Germany',
    flag: '🇩🇪',
    dateLabel: 'Oct 3',
    title: 'German Unity Day',
    messageText: '🇩🇪🎆 Happy German Unity Day! Wishing peace and togetherness.',
  },
  {
    id: 'ind_ch',
    countryIso: 'CH',
    countryName: 'Switzerland',
    flag: '🇨🇭',
    dateLabel: 'Aug 1',
    title: 'Swiss National Day',
    messageText: '🇨🇭🎆 Happy Swiss National Day! Wishing peace and harmony.',
  },
  {
    id: 'ind_br',
    countryIso: 'BR',
    countryName: 'Brazil',
    flag: '🇧🇷',
    dateLabel: 'Sep 7',
    title: 'Brazil Independence Day',
    messageText: '🇧🇷🎆 Happy Independence Day Brazil! Wishing joy and unity.',
  },
  {
    id: 'ind_mx',
    countryIso: 'MX',
    countryName: 'Mexico',
    flag: '🇲🇽',
    dateLabel: 'Sep 16',
    title: 'Mexico Independence Day',
    messageText: '🇲🇽🎆 Happy Independence Day Mexico! Wishing freedom and joyful celebrations.',
  },
  {
    id: 'ind_jp',
    countryIso: 'JP',
    countryName: 'Japan',
    flag: '🇯🇵',
    dateLabel: 'Feb 11',
    title: 'Japan National Foundation Day',
    messageText: '🇯🇵🎆 Warm National Day greetings to Japan! Wishing peace and harmony.',
  },
  {
    id: 'ind_kr',
    countryIso: 'KR',
    countryName: 'South Korea',
    flag: '🇰🇷',
    dateLabel: 'Aug 15',
    title: 'Korea Liberation Day',
    messageText: '🇰🇷🎆 Happy Liberation & Independence Day South Korea! Wishing peace and pride.',
  },
];

/**
 * Returns Independence Day greetings ordered so the recipient's country appears first,
 * followed by Global Independence Day, the user's own country, and remaining countries.
 */
export function getTailoredIndependenceGreetings(
  recipientPhone?: string | null,
  recipientCountryIso?: string | null,
  userPhone?: string | null,
  userCountryIso?: string | null
): IndependenceDayGreeting[] {
  const recipientIso = deriveCountryIsoFromPhone(recipientPhone, recipientCountryIso);
  const userIso = deriveCountryIsoFromPhone(userPhone, userCountryIso);

  const priorityOrder = [recipientIso, 'GLOBAL', userIso];
  const seen = new Set<string>();
  const result: IndependenceDayGreeting[] = [];

  for (const iso of priorityOrder) {
    const match = INDEPENDENCE_DAY_GREETINGS.find((g) => g.countryIso === iso);
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      result.push(match);
    }
  }
  for (const g of INDEPENDENCE_DAY_GREETINGS) {
    if (!seen.has(g.id)) {
      seen.add(g.id);
      result.push(g);
    }
  }
  return result;
}

const COUNTRY_TO_REGIONAL_LANGUAGES: Record<string, ComposerEmojiLanguageOption[]> = {
  LK: [
    { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇱🇰', isRegional: true },
    { code: 'si', label: 'Sinhala', nativeLabel: 'සිංහල', flag: '🇱🇰', isRegional: true },
  ],
  IN: [
    { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇮🇳', isRegional: true },
    { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', flag: '🇮🇳', isRegional: true },
  ],
  SG: [
    { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇸🇬', isRegional: true },
    { code: 'zh', label: 'Chinese', nativeLabel: '中文', flag: '🇸🇬', isRegional: true },
    { code: 'ms', label: 'Malay', nativeLabel: 'Bahasa Melayu', flag: '🇸🇬', isRegional: true },
  ],
  MY: [
    { code: 'ms', label: 'Malay', nativeLabel: 'Bahasa Melayu', flag: '🇲🇾', isRegional: true },
    { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇲🇾', isRegional: true },
  ],
  AE: [{ code: 'ar', label: 'Arabic', nativeLabel: 'العربية', flag: '🇦🇪', isRegional: true }],
  SA: [{ code: 'ar', label: 'Arabic', nativeLabel: 'العربية', flag: '🇸🇦', isRegional: true }],
  QA: [{ code: 'ar', label: 'Arabic', nativeLabel: 'العربية', flag: '🇶🇦', isRegional: true }],
  KW: [{ code: 'ar', label: 'Arabic', nativeLabel: 'العربية', flag: '🇰🇼', isRegional: true }],
  OM: [{ code: 'ar', label: 'Arabic', nativeLabel: 'العربية', flag: '🇴🇲', isRegional: true }],
  FR: [{ code: 'fr', label: 'French', nativeLabel: 'Français', flag: '🇫🇷', isRegional: true }],
  CH: [
    { code: 'de', label: 'German', nativeLabel: 'Deutsch', flag: '🇨🇭', isRegional: true },
    { code: 'fr', label: 'French', nativeLabel: 'Français', flag: '🇨🇭', isRegional: true },
    { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇨🇭', isRegional: true },
  ],
  DE: [{ code: 'de', label: 'German', nativeLabel: 'Deutsch', flag: '🇩🇪', isRegional: true }],
  ES: [{ code: 'es', label: 'Spanish', nativeLabel: 'Español', flag: '🇪🇸', isRegional: true }],
  MX: [{ code: 'es', label: 'Spanish', nativeLabel: 'Español', flag: '🇲🇽', isRegional: true }],
  JP: [{ code: 'ja', label: 'Japanese', nativeLabel: '日本語', flag: '🇯🇵', isRegional: true }],
  KR: [{ code: 'ko', label: 'Korean', nativeLabel: '한국어', flag: '🇰🇷', isRegional: true }],
  CN: [{ code: 'zh', label: 'Chinese', nativeLabel: '中文', flag: '🇨🇳', isRegional: true }],
  GB: [{ code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇬🇧', isRegional: true }],
  CA: [
    { code: 'fr', label: 'French', nativeLabel: 'Français', flag: '🇨🇦', isRegional: true },
    { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇨🇦', isRegional: true },
  ],
  US: [
    { code: 'es', label: 'Spanish', nativeLabel: 'Español', flag: '🇺🇸', isRegional: true },
    { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇺🇸', isRegional: true },
  ],
  AU: [{ code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇦🇺', isRegional: true }],
  BR: [{ code: 'pt', label: 'Portuguese', nativeLabel: 'Português', flag: '🇧🇷', isRegional: true }],
  IT: [{ code: 'it', label: 'Italian', nativeLabel: 'Italiano', flag: '🇮🇹', isRegional: true }],
};

const DIAL_CODE_TO_COUNTRY: Array<{ dial: string; iso: string }> = [
  { dial: '+971', iso: 'AE' },
  { dial: '+966', iso: 'SA' },
  { dial: '+974', iso: 'QA' },
  { dial: '+965', iso: 'KW' },
  { dial: '+968', iso: 'OM' },
  { dial: '+94', iso: 'LK' },
  { dial: '+91', iso: 'IN' },
  { dial: '+65', iso: 'SG' },
  { dial: '+60', iso: 'MY' },
  { dial: '+44', iso: 'GB' },
  { dial: '+41', iso: 'CH' },
  { dial: '+49', iso: 'DE' },
  { dial: '+33', iso: 'FR' },
  { dial: '+34', iso: 'ES' },
  { dial: '+39', iso: 'IT' },
  { dial: '+81', iso: 'JP' },
  { dial: '+82', iso: 'KR' },
  { dial: '+86', iso: 'CN' },
  { dial: '+61', iso: 'AU' },
  { dial: '+55', iso: 'BR' },
  { dial: '+52', iso: 'MX' },
  { dial: '+1', iso: 'US' },
];

export function deriveCountryIsoFromPhone(phone?: string | null, fallbackIso?: string | null): string {
  const cleaned = String(phone || '').replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+')) {
    const match = DIAL_CODE_TO_COUNTRY.find((entry) => cleaned.startsWith(entry.dial));
    if (match) return match.iso;
  }
  const iso = String(fallbackIso || '').trim().toUpperCase();
  if (iso && COUNTRY_TO_REGIONAL_LANGUAGES[iso]) return iso;
  return 'US';
}

/**
 * Returns language options for the Globe (🌐) side bar:
 * ALWAYS English first, followed by the user's phone-derived country/regional language(s) directly below it,
 * plus clean quick international options.
 */
export function getGlobeLanguageOptions(phone?: string | null, countryCode?: string | null): ComposerEmojiLanguageOption[] {
  const iso = deriveCountryIsoFromPhone(phone, countryCode);
  const regional = COUNTRY_TO_REGIONAL_LANGUAGES[iso] || [
    { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🌐', isRegional: true },
  ];

  const english: ComposerEmojiLanguageOption = {
    code: 'en',
    label: 'English',
    nativeLabel: 'English (Default)',
    flag: '🇬🇧',
    isRegional: false,
  };

  const extraPool: ComposerEmojiLanguageOption[] = [
    { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', flag: '🇮🇳' },
    { code: 'si', label: 'Sinhala', nativeLabel: 'සිංහල', flag: '🇱🇰' },
    { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', flag: '🇮🇳' },
    { code: 'ms', label: 'Malay', nativeLabel: 'Bahasa Melayu', flag: '🇲🇾' },
    { code: 'ar', label: 'Arabic', nativeLabel: 'العربية', flag: '🇦🇪' },
    { code: 'fr', label: 'French', nativeLabel: 'Français', flag: '🇫🇷' },
    { code: 'es', label: 'Spanish', nativeLabel: 'Español', flag: '🇪🇸' },
    { code: 'de', label: 'German', nativeLabel: 'Deutsch', flag: '🇩🇪' },
    { code: 'ja', label: 'Japanese', nativeLabel: '日本語', flag: '🇯🇵' },
  ];

  const seen = new Set<string>(['en']);
  const ordered: ComposerEmojiLanguageOption[] = [english];

  for (const item of regional) {
    if (!seen.has(item.code)) {
      seen.add(item.code);
      ordered.push(item);
    }
  }
  for (const item of extraPool) {
    if (!seen.has(item.code)) {
      seen.add(item.code);
      ordered.push(item);
    }
  }
  return ordered;
}

const GREETING_TRANSLATIONS: Record<GreetingLocalizationKey, Record<string, string>> = {
  good_morning: {
    en: 'Good Morning! Wishing you a bright and peaceful day.',
    ta: 'காலை வணக்கம்! இனிய மற்றும் அமைதியான நாளாக அமையட்டும்.',
    si: 'සුභ උදෑසනක්! ප්‍රීතිමත් හා සාමකාමී දවසක් වේවා.',
    hi: 'सुप्रभात! आपका दिन उज्ज्वल और शांतिपूर्ण हो।',
    ms: 'Selamat Pagi! Semoga hari anda ceria dan damai.',
    ar: 'صباح الخير! أتمنى لك يوماً مشرقاً وهادئاً.',
    fr: 'Bonjour ! Je vous souhaite une journée lumineuse et paisible.',
    es: '¡Buenos días! Te deseo un día brillante y lleno de paz.',
    de: 'Guten Morgen! Ich wünsche dir einen schönen und friedlichen Tag.',
    ja: 'おはようございます！明るく穏やかな一日になりますように。',
    ko: '좋은 아침이에요! 밝고 평화로운 하루 되세요.',
    zh: '早上好！祝你拥有明亮而平静的一天。',
    pt: 'Bom dia! Desejo a você um dia iluminado e tranquilo.',
    it: 'Buongiorno! Ti auguro una giornata luminosa e serena.',
  },
  good_night: {
    en: 'Good Night! Sweet dreams and peaceful sleep.',
    ta: 'இனிய இரவு வணக்கம்! இனிய கனவுகளும் அமைதியான உறக்கமும்.',
    si: 'සුභ රාත්‍රියක්! සුන්දර සිහින සහ සාමකාමී නින්දක් වේවා.',
    hi: 'शुभ रात्रि! मीठे सपने और शांतिपूर्ण नींद।',
    ms: 'Selamat Malam! Mimpi indah dan tidur yang lena.',
    ar: 'تصبح على خير! أحلاماً سعيدة ونوماً هادئاً.',
    fr: 'Bonne nuit ! Fais de beaux rêves et dors paisiblement.',
    es: '¡Buenas noches! Dulces sueños y un descanso tranquilo.',
    de: 'Gute Nacht! Süße Träume und einen erholsamen Schlaf.',
    ja: 'おやすみなさい！良い夢と安らかな眠りを。',
    ko: '안녕히 주무세요! 달콤한 꿈과 평온한 밤 되세요.',
    zh: '晚安！祝你好梦，睡个安稳觉。',
    pt: 'Boa noite! Bons sonhos e um sono tranquilo.',
    it: 'Buonanotte! Sogni d’oro e un riposo sereno.',
  },
  new_year: {
    en: 'Happy New Year! Wishing you joy, health, and prosperity.',
    ta: 'இனிய புத்தாண்டு நல்வாழ்த்துக்கள்! மகிழ்ச்சியும் வளமும் பெருகட்டும்.',
    si: 'සුභ නව වසරක් වේවා! සතුට, සෞඛ්‍යය හා සමෘද්ධිය පිරේවා.',
    hi: 'नव वर्ष की हार्दिक शुभकामनाएँ! सुख, स्वास्थ्य और समृद्धि की कामना।',
    ms: 'Selamat Tahun Baru! Semoga bahagia, sihat dan berjaya.',
    ar: 'سنة جديدة سعيدة! أتمنى لك الفرح والصحة والازدهار.',
    fr: 'Bonne Année ! Tous mes vœux de joie, santé et réussite.',
    es: '¡Feliz Año Nuevo! Te deseo alegría, salud y prosperidad.',
    de: 'Frohes Neues Jahr! Viel Freude, Gesundheit und Glück.',
    ja: '明けましておめでとうございます！幸せと健康をお祈りします。',
    ko: '새해 복 많이 받으세요! 건강과 행복이 가득하길 바랍니다.',
    zh: '新年快乐！祝您幸福、健康、万事如意。',
    pt: 'Feliz Ano Novo! Desejo alegria, saúde e prosperidade.',
    it: 'Buon Anno Nuovo! Ti auguro gioia, salute e prosperità.',
  },
  birthday: {
    en: 'Happy Birthday! May your year ahead shine brightly.',
    ta: 'இனிய பிறந்தநாள் நல்வாழ்த்துக்கள்! உங்கள் வாழ்வு எப்போதும் ஒளிரட்டும்.',
    si: 'සුභ උපන්දිනයක් වේවා! ඔබේ ඉදිරි වසර දීප්තිමත් වේවා.',
    hi: 'जन्मदिन की हार्दिक शुभकामनाएँ! आपका आने वाला साल खुशियों से भरा हो।',
    ms: 'Selamat Hari Lahir! Semoga tahun mendatang penuh kebahagiaan.',
    ar: 'عيد ميلاد سعيد! أتمنى لك عاماً مليئاً بالسعادة والنجاح.',
    fr: 'Joyeux Anniversaire ! Que ton année soit lumineuse.',
    es: '¡Feliz Cumpleaños! Que tu nuevo año brille con alegría.',
    de: 'Alles Gute zum Geburtstag! Möge dein neues Lebensjahr strahlen.',
    ja: 'お誕生日おめでとうございます！素晴らしい一年になりますように。',
    ko: '생일 축하합니다! 반짝이는 한 해 되세요.',
    zh: '生日快乐！愿你新的一岁光彩照人。',
    pt: 'Feliz Aniversário! Que seu novo ano brilhe intensamente.',
    it: 'Buon Compleanno! Che il tuo anno sia pieno di luce.',
  },
  christmas: {
    en: 'Merry Christmas! Peace, warmth, and joy to your home.',
    ta: 'இனிய கிறிஸ்துமஸ் நல்வாழ்த்துக்கள்! உங்கள் இல்லத்தில் அமைதியும் மகிழ்ச்சியும் நிலைக்கட்டும்.',
    si: 'සුභ නත්තලක් වේවා! ඔබේ නිවසට සාමය හා සතුට උදා වේවා.',
    hi: 'मेरी क्रिसमस! आपके घर में शांति और खुशियाँ बनी रहें।',
    ms: 'Selamat Hari Krismas! Semoga kedamaian dan kegembiraan menyertai anda.',
    ar: 'عيد ميلاد مجيد! السلام والدفء والفرح لبيتك.',
    fr: 'Joyeux Noël ! Paix, chaleur et joie dans votre foyer.',
    es: '¡Feliz Navidad! Paz, calidez y alegría para tu hogar.',
    de: 'Frohe Weihnachten! Frieden, Wärme und Freude für dein Zuhause.',
    ja: 'メリークリスマス！ご家庭に平和と喜びが訪れますように。',
    ko: '메리 크리스마스! 가정에 평화와 기쁨이 가득하길 바랍니다.',
    zh: '圣诞快乐！愿平安、温暖与喜悦常伴您家。',
    pt: 'Feliz Natal! Paz, carinho e alegria para o seu lar.',
    it: 'Buon Natale! Pace, calore e gioia nella tua casa.',
  },
  independence_day: {
    en: 'Happy Independence Day! Wishing peace, freedom, and unity.',
    ta: 'இனிய சுதந்திர தின நல்வாழ்த்துக்கள்! அமைதியும் ஒற்றுமையும் நிலைக்கட்டும்.',
    si: 'සුභ නිදහස් දිනයක් වේවා! සාමය, නිදහස හා එකමුතුකම පතමි.',
    hi: 'स्वतंत्रता दिवस की हार्दिक शुभकामनाएँ! शांति, स्वतंत्रता और एकता की कामना।',
    ms: 'Selamat Hari Kemerdekaan! Semoga aman, merdeka dan bersatu.',
    ar: 'عيد استقلال سعيد! أتمنى لكم السلام والحرية والوحدة.',
    fr: 'Joyeuse Fête de l’Indépendance ! Paix, liberté et unité.',
    es: '¡Feliz Día de la Independencia! Paz, libertad y unidad.',
    de: 'Frohen Unabhängigkeitstag! Frieden, Freiheit und Einheit.',
    ja: '独立記念日おめでとうございます！平和と自由をお祈りします。',
  },
  on_the_way: {
    en: 'On the way',
    ta: 'வந்து கொண்டிருக்கிறேன்',
    si: 'මම එන ගමන්',
    hi: 'मैं रास्ते में हूँ',
    ms: 'Dalam perjalanan',
    ar: 'في الطريق',
    fr: 'En route',
    es: 'En camino',
    de: 'Unterwegs',
    ja: '向かっています',
  },
  anniversary: {
    en: 'Happy Anniversary! Celebrating your love and togetherness.',
    ta: 'இனிய திருமண நாள் நல்வாழ்த்துக்கள்! உங்கள் அன்பு என்றும் நீடிக்கட்டும்.',
    si: 'සුභ සංවත්සරයක් වේවා! ඔබේ ආදරය සදාකල් බැබළේවා.',
    hi: 'सालगिरह की हार्दिक शुभकामनाएँ! आपका साथ सदा खुशहाल रहे।',
    ms: 'Selamat Ulang Tahun! Semoga kasih sayang anda berkekalan.',
    ar: 'ذكرى سنوية سعيدة! أتمنى لكما دوام المحبة والسعادة.',
    fr: 'Joyeux Anniversaire de mariage ! Plein de bonheur ensemble.',
    es: '¡Feliz Aniversario! Celebrando su amor y unión.',
    de: 'Alles Gute zum Jahrestag! Auf eure Liebe und gemeinsame Zeit.',
    ja: '記念日おめでとうございます！お二人の末永い幸せをお祈りします。',
  },
  wedding: {
    en: 'Happy Wedding Wishes! Wishing you a lifetime of joy.',
    ta: 'இனிய திருமண நல்வாழ்த்துக்கள்! வாழ்நாள் முழுவதும் மகிழ்ச்சியுடன் வாழுங்கள்.',
    si: 'සුභ මංගල්‍යයක් වේවා! සදාකාලික සතුට පතමි.',
    hi: 'शादी की ढेर सारी शुभकामनाएँ! आपका जीवन खुशियों से भरा रहे।',
    ms: 'Selamat Pengantin Baru! Semoga bahagia hingga ke akhirnya.',
    ar: 'ألف مبروك الزواج! أتمنى لكما حياة مليئة بالفرح.',
    fr: 'Félicitations pour votre mariage ! Tous nos vœux de bonheur.',
    es: '¡Felicidades por su boda! Les deseo toda una vida de alegría.',
    de: 'Herzlichen Glückwunsch zur Hochzeit! Ein Leben voller Glück.',
    ja: 'ご結婚おめでとうございます！末永くお幸せに。',
  },
  spring: {
    en: 'Happy Spring! Fresh blooms and bright new beginnings.',
    ta: 'இனிய வசந்த காலம்! புதிய மலர்ச்சியும் மகிழ்ச்சியும் நிறையட்டும்.',
    si: 'සුභ වසන්ත කාලයක්! නව ඇරඹුමක් සහ සතුට පිරේවා.',
    hi: 'वसंत की शुभकामनाएँ! नई शुरुआत और खुशियाँ मिलें।',
    ms: 'Selamat Musim Bunga! Permulaan baharu yang ceria.',
    ar: 'ربيع سعيد! بدايات جديدة مزهرة ومشرقة.',
    fr: 'Joyeux Printemps ! De beaux renouveaux fleuris.',
    es: '¡Feliz Primavera! Nuevos comienzos llenos de luz.',
    de: 'Frohen Frühling! Frische Blüten und schöne Neuanfänge.',
    ja: '素敵な春を！花咲く新しい始まりになりますように。',
  },
  summer: {
    en: 'Happy Summer! Warm sunshine and wonderful memories.',
    ta: 'இனிய கோடை காலம்! இனிமையான நினைவுகளும் மகிழ்ச்சியும்.',
    si: 'සුභ ගිම්හානයක්! සුන්දර මතකයන් පිරේවා.',
    hi: 'शुभ ग्रीष्मकाल! धूप और सुंदर यादों से भरा समय।',
    ms: 'Selamat Musim Panas! Penuh keceriaan dan kenangan indah.',
    ar: 'صيف سعيد! شمس دافئة وذكريات جميلة.',
    fr: 'Bel Été ! Soleil radieux et souvenirs merveilleux.',
    es: '¡Feliz Verano! Sol cálido y recuerdos inolvidables.',
    de: 'Schönen Sommer! Warmer Sonnenschein und tolle Erinnerungen.',
    ja: '楽しい夏を！暖かい日差しと素敵な思い出を。',
  },
  autumn: {
    en: 'Happy Autumn! Cozy days and golden blessings.',
    ta: 'இனிய இலையுதிர் காலம்! அமைதியும் நலமும் பெருகட்டும்.',
    si: 'සුභ සරත් කාලයක්! සැනසිලිදායක දවස් වේවා.',
    hi: 'शुभ शरद ऋतु! सुखद दिन और सुनहरी खुशियाँ।',
    ms: 'Selamat Musim Luruh! Hari yang tenang dan penuh berkat.',
    ar: 'خريف سعيد! أيام دافئة وبركات جميلة.',
    fr: 'Bel Automne ! Douces journées et belles couleurs dorées.',
    es: '¡Feliz Otoño! Días acogedores y bendiciones doradas.',
    de: 'Schönen Herbst! Gemütliche Tage und goldene Momente.',
    ja: '素敵な秋を！穏やかで心地よい日々になりますように。',
  },
  winter: {
    en: 'Happy Winter! Stay warm, cozy, and blessed.',
    ta: 'இனிய குளிர்காலம்! அன்பும் அரவணைப்பும் நிறையட்டும்.',
    si: 'සුභ ශීත කාලයක්! උණුසුම සහ ආශිර්වාදය පිරේවා.',
    hi: 'शुभ शीतकाल! गर्मजोशी और खुशियों के साथ सुरक्षित रहें।',
    ms: 'Selamat Musim Sejuk! Semoga sentiasa hangat dan sejahtera.',
    ar: 'شتاء سعيد! أتمنى لك الدفء والسكينة والبركة.',
    fr: 'Bel Hiver ! Restez bien au chaud et entouré de douceur.',
    es: '¡Feliz Invierno! Abrígate y disfruta momentos acogedores.',
    de: 'Schönen Winter! Bleib warm, gemütlich und wohlbehütet.',
    ja: '素敵な冬を！暖かく穏やかにお過ごしください。',
  },
  seasons_greetings: {
    en: "Season's Greetings! Wishing peace and joy throughout the year.",
    ta: 'இனிய பருவகால நல்வாழ்த்துக்கள்! ஆண்டு முழுவதும் அமைதியும் மகிழ்ச்சியும்.',
    si: 'සෘතුමය සුභ පැතුම්! වසර පුරා සාමය හා සතුට පතමි.',
    hi: 'मौसमी शुभकामनाएँ! पूरे वर्ष शांति और आनंद बना रहे।',
    ms: 'Salam Sejahtera Musim Perayaan! Semoga damai sepanjang tahun.',
    ar: 'أطيب التهاني الموسمية! أتمنى لك السلام والفرح طوال العام.',
    fr: 'Meilleurs Vœux ! Paix et joie tout au long de l’année.',
    es: '¡Felices Fiestas! Paz y alegría durante todo el año.',
    de: 'Herzliche Festtagsgrüße! Frieden und Freude das ganze Jahr.',
    ja: '季節のご挨拶！一年を通して平和と喜びがありますように。',
  },
  good_afternoon: {
    en: 'Good Afternoon! Hope your day is going smoothly.',
    ta: 'மதிய வணக்கம்! உங்கள் நாள் சிறப்பாக அமையட்டும்.',
    si: 'සුභ දහවලක්! ඔබේ දවස සාර්ථක වේවා.',
    hi: 'शुभ दोपहर! आशा है आपका दिन अच्छा चल रहा है।',
    ms: 'Selamat Tengah Hari! Semoga hari anda berjalan lancar.',
    ar: 'مساء الخير! أتمنى أن يكون يومك رائعاً.',
    fr: 'Bon après-midi ! J’espère que ta journée se passe bien.',
    es: '¡Buenas tardes! Espero que tu día vaya de maravilla.',
    de: 'Guten Tag! Ich hoffe, dein Tag läuft wunderbar.',
    ja: 'こんにちは！素敵な午後をお過ごしください。',
  },
  good_evening: {
    en: 'Good Evening! Wishing you a relaxing and peaceful evening.',
    ta: 'மாலை வணக்கம்! அமைதியான மற்றும் இனிமையான மாலை நேரம் அமையட்டும்.',
    si: 'සුභ සැන්දෑවක්! සාමකාමී සැන්දෑවක් වේවා.',
    hi: 'शुभ संध्या! आपकी शाम सुकून और शांति भरी हो।',
    ms: 'Selamat Petang! Semoga petang anda tenang dan damai.',
    ar: 'مساء الخير! أتمنى لك أمسية هادئة ومريحة.',
    fr: 'Bonsoir ! Passe une soirée douce et reposante.',
    es: '¡Buenas tardes! Te deseo una velada tranquila y agradable.',
    de: 'Guten Abend! Ich wünsche dir einen entspannten Abend.',
    ja: 'こんばんは！穏やかでリラックスした夜をお過ごしください。',
  },
  happy_weekend: {
    en: 'Happy Weekend! Enjoy rest, smiles, and good times.',
    ta: 'இனிய வார இறுதி நல்வாழ்த்துக்கள்! மகிழ்ச்சியாக ஓய்வெடுங்கள்.',
    si: 'සුභ සති අන්තයක්! සතුටින් විවේක ගන්න.',
    hi: 'शुभ सप्ताहांत! आराम और खुशियों का आनंद लें।',
    ms: 'Selamat Hujung Minggu! Nikmati masa rehat yang indah.',
    ar: 'عطلة نهاية أسبوع سعيدة! استمتع بالراحة والابتسامة.',
    fr: 'Bon Week-end ! Profite bien de ces moments de repos.',
    es: '¡Feliz Fin de Semana! Disfruta descanso y buenos momentos.',
    de: 'Schönes Wochenende! Genieße Ruhe und schöne Momente.',
    ja: '素敵な週末を！ゆっくり楽しくお過ごしください。',
  },
};

export function getLocalizedGreeting(key: GreetingLocalizationKey, langCode: string): string {
  const normalized = (langCode || 'en').toLowerCase().split('-')[0];
  const table = GREETING_TRANSLATIONS[key];
  return table[normalized] || table.en;
}

/**
 * Localizes any text-bearing greeting/seasonal/year-time emoji message into the user's chosen Globe language.
 * Keeps "Take Care" strictly in English as requested.
 */
export function localizeGreetingEmojiMessage(rawText: string, langCode: string): string {
  const normalized = (langCode || 'en').toLowerCase().split('-')[0];
  const lower = rawText.toLowerCase();

  // Keep Take Care strictly English
  if (lower.includes('take care') || lower.includes('பாதுகாப்பாக')) {
    return '🫂💙 Take Care! Stay safe and well.';
  }

  if (isGoodMorningGreeting(rawText)) {
    return `🌅 ${getLocalizedGreeting('good_morning', normalized)}`;
  }
  if (isGoodNightGreeting(rawText)) {
    return `🌙✨ ${getLocalizedGreeting('good_night', normalized)}`;
  }
  if (lower.includes('new year') || rawText.includes('🎆')) {
    return `🎆✨ ${getLocalizedGreeting('new_year', normalized)}`;
  }
  if (lower.includes('birthday') || rawText.includes('🎂')) {
    return `🎂🎉 ${getLocalizedGreeting('birthday', normalized)}`;
  }
  if (lower.includes('christmas') || rawText.includes('🎄') || rawText.includes('🎅')) {
    return `🎄✨ ${getLocalizedGreeting('christmas', normalized)}`;
  }
  if (lower.includes('anniversary')) {
    return `💐🩵 ${getLocalizedGreeting('anniversary', normalized)}`;
  }
  if (lower.includes('wedding') || rawText.includes('💍')) {
    return `💍💐 ${getLocalizedGreeting('wedding', normalized)}`;
  }
  if (lower.includes('good afternoon')) {
    return `☀️ ${getLocalizedGreeting('good_afternoon', normalized)}`;
  }
  if (lower.includes('good evening')) {
    return `🌇 ${getLocalizedGreeting('good_evening', normalized)}`;
  }
  if (lower.includes('weekend')) {
    return `🌤️ ${getLocalizedGreeting('happy_weekend', normalized)}`;
  }
  if (lower.includes('spring') || rawText.includes('🌸')) {
    return `🌸 ${getLocalizedGreeting('spring', normalized)}`;
  }
  if (lower.includes('summer') || rawText.includes('🏖️')) {
    return `☀️🏖️ ${getLocalizedGreeting('summer', normalized)}`;
  }
  if (lower.includes('autumn') || lower.includes('fall') || rawText.includes('🍂')) {
    return `🍂 ${getLocalizedGreeting('autumn', normalized)}`;
  }
  if (lower.includes('winter') || rawText.includes('❄️')) {
    return `❄️ ${getLocalizedGreeting('winter', normalized)}`;
  }
  if (lower.includes('on the way') || rawText.includes('வந்து கொண்டிருக்கிறேன்')) {
    return `🚗 ${getLocalizedGreeting('on_the_way', normalized)}`;
  }
  if (lower.includes('independence day') || lower.includes('merdeka') || lower.includes('bastille day')) {
    if (normalized === 'en') return rawText;
    return `🎆 ${getLocalizedGreeting('independence_day', normalized)}`;
  }
  if (lower.includes('season')) {
    return `✨ ${getLocalizedGreeting('seasons_greetings', normalized)}`;
  }
  return rawText;
}

export const YEAR_TIME_GREETING_EMOJIS: Array<{
  id: string;
  emoji: string;
  key: GreetingLocalizationKey;
  shortLabel: string;
}> = [
  { id: 'yt_gm', emoji: '🌅', key: 'good_morning', shortLabel: 'Good Morning' },
  { id: 'yt_gn', emoji: '🌙', key: 'good_night', shortLabel: 'Good Night' },
  { id: 'yt_ny', emoji: '🎆', key: 'new_year', shortLabel: 'New Year' },
  { id: 'yt_bday', emoji: '🎂', key: 'birthday', shortLabel: 'Birthday' },
  { id: 'yt_xmas', emoji: '🎄', key: 'christmas', shortLabel: 'Christmas' },
  { id: 'yt_aft', emoji: '☀️', key: 'good_afternoon', shortLabel: 'Afternoon' },
  { id: 'yt_eve', emoji: '🌇', key: 'good_evening', shortLabel: 'Evening' },
  { id: 'yt_wknd', emoji: '🌤️', key: 'happy_weekend', shortLabel: 'Weekend' },
  { id: 'yt_spr', emoji: '🌸', key: 'spring', shortLabel: 'Spring' },
  { id: 'yt_sum', emoji: '🏖️', key: 'summer', shortLabel: 'Summer' },
  { id: 'yt_aut', emoji: '🍂', key: 'autumn', shortLabel: 'Autumn' },
  { id: 'yt_win', emoji: '❄️', key: 'winter', shortLabel: 'Winter' },
  { id: 'yt_seas', emoji: '✨', key: 'seasons_greetings', shortLabel: 'Seasonal' },
  { id: 'yt_anniv', emoji: '💐', key: 'anniversary', shortLabel: 'Anniversary' },
];

export const VIBER_STYLE_STICKERS: ViberStickerItem[] = [
  {
    id: 'viber_pk_love',
    key: 'pk_chat_love',
    title: 'PK I love you',
    emoji: '🩵',
    subtitle: 'Blue Glass Heart',
    gradient: 'from-cyan-50 via-sky-100 to-blue-100',
    border: 'border-cyan-300/80',
    accentText: 'text-[#0369a1]',
    isBlueHeart: true,
    messageText: '🩵 PK I love you',
  },
  {
    id: 'viber_plane_flight',
    key: 'on_the_way',
    title: 'Plane Flight',
    emoji: '✈️',
    subtitle: '3D Flight & Landing',
    gradient: 'from-sky-50 via-cyan-100 to-blue-100',
    border: 'border-sky-300/80',
    accentText: 'text-[#0369a1]',
    messageText: '✈️',
  },
  {
    id: 'viber_good_morning',
    key: 'good_morning',
    title: 'Good Morning',
    emoji: '🌅',
    subtitle: '3D Sunrise Effect',
    gradient: 'from-amber-50 via-orange-100/90 to-sky-100',
    border: 'border-amber-300/80',
    accentText: 'text-amber-900',
    messageText: '🌅 Good Morning! Wishing you a bright and peaceful day.',
  },
  {
    id: 'viber_good_night',
    key: 'good_night',
    title: 'Good Night',
    emoji: '🌙',
    subtitle: '3D Moon & Stars',
    gradient: 'from-slate-900 via-blue-950 to-indigo-950',
    border: 'border-sky-400/50',
    accentText: 'text-sky-100',
    messageText: '🌙 Good Night! Sweet dreams and peaceful sleep.',
  },
  {
    id: 'viber_rain',
    key: 'seasons_greetings',
    title: 'Rain Shower',
    emoji: '🌧️',
    subtitle: '3D Water Glass',
    gradient: 'from-sky-100 via-cyan-100 to-slate-200',
    border: 'border-sky-300/80',
    accentText: 'text-sky-900',
    messageText: '🌧️ Rainy vibes — stay cozy!',
  },
  {
    id: 'viber_new_year',
    key: 'new_year',
    title: 'Happy New Year',
    emoji: '🎆',
    subtitle: 'New Year Wish',
    gradient: 'from-sky-100 via-indigo-100 to-cyan-100',
    border: 'border-indigo-300/80',
    accentText: 'text-indigo-900',
    messageText: '🎆 Happy New Year! Wishing you joy, health, and prosperity.',
  },
  {
    id: 'viber_birthday',
    key: 'birthday',
    title: 'Happy Birthday',
    emoji: '🎂',
    subtitle: 'Birthday Wish',
    gradient: 'from-sky-50 via-blue-100 to-cyan-100',
    border: 'border-sky-300/80',
    accentText: 'text-sky-900',
    messageText: '🎂🎉 Happy Birthday! May your year ahead shine brightly.',
  },
  {
    id: 'viber_christmas',
    key: 'christmas',
    title: 'Merry Christmas',
    emoji: '🎄',
    subtitle: 'Christmas Wish',
    gradient: 'from-cyan-50 via-sky-100 to-blue-100',
    border: 'border-sky-300/80',
    accentText: 'text-sky-900',
    messageText: '🎄 Merry Christmas! Peace, warmth, and joy to your home.',
  },
  {
    id: 'viber_on_the_way',
    key: 'on_the_way',
    title: 'On the way',
    emoji: '🚗',
    subtitle: 'Arriving soon',
    gradient: 'from-sky-50 via-blue-50 to-cyan-100',
    border: 'border-sky-300/80',
    accentText: 'text-[#0369a1]',
    messageText: '🚗 On the way',
  },
  {
    id: 'viber_take_care',
    key: 'take_care',
    title: 'Take Care',
    emoji: '🫂',
    subtitle: 'Warm wish',
    gradient: 'from-sky-50 via-cyan-50 to-blue-100',
    border: 'border-sky-300/80',
    accentText: 'text-[#0369a1]',
    messageText: '🫂💙 Take Care! Stay safe and well.',
  },
  {
    id: 'viber_thanks',
    key: 'thanks',
    title: 'Thank You',
    emoji: '🙏',
    subtitle: 'Warm Thanks',
    gradient: 'from-sky-50 via-blue-100 to-cyan-50',
    border: 'border-sky-300/80',
    accentText: 'text-[#0369a1]',
    messageText: '🙏 Thank you so much!',
  },
];
