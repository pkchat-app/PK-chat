import type { ChatMessage, DirectChat, UserProfile } from '../types/pkchat';

/**
 * TEMPORARY TESTING SETUP (Isolated for 1-step removal when testing is finished)
 * -----------------------------------------------------------------------------
 * Provides:
 * - A persistent "Online" test contact in the Chats list
 * - Automatic incoming left-side text & voice replies in chronological order
 * - Seamless audio & video call auto-connect testing
 */
export const TEMP_TEST_CHAT_ENABLED = false;

export const TEMP_TEST_CONTACT_UID = 'pk_temp_test_contact';
export const TEMP_TEST_CONTACT_NAME = 'PK Test Contact';
export const TEMP_TEST_CONTACT_PHONE = '+1 (555) 010-2026';
export const TEMP_TEST_CHAT_ID_PREFIX = 'direct_pk_temp_test_';

export function getTempTestChatId(myUid: string): string {
  const safeUid = (myUid || 'pkchat_local_user').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${TEMP_TEST_CHAT_ID_PREFIX}${safeUid}`;
}

export function isTempTestChatId(chatId?: string | null): boolean {
  if (!TEMP_TEST_CHAT_ENABLED || !chatId) return false;
  return chatId.startsWith(TEMP_TEST_CHAT_ID_PREFIX);
}

export function isTempTestContactUid(uid?: string | null): boolean {
  if (!TEMP_TEST_CHAT_ENABLED || !uid) return false;
  return uid === TEMP_TEST_CONTACT_UID;
}

export function buildTempTestDirectoryProfile(): UserProfile {
  return {
    uid: TEMP_TEST_CONTACT_UID,
    fullName: TEMP_TEST_CONTACT_NAME,
    about: 'Online testing contact for text, voice, audio & video calls',
    country: 'Global',
    countryCode: 'US',
    preferredLanguage: 'en',
    preferredLanguageName: 'English',
    onlineStatus: 'online',
    lastSeen: new Date().toISOString(),
  };
}

export function buildTempTestDirectChat(myUid: string): DirectChat {
  const safeUid = myUid || 'pkchat_local_user';
  return {
    chatId: getTempTestChatId(safeUid),
    participantIds: [safeUid, TEMP_TEST_CONTACT_UID],
    createdBy: safeUid,
    title: TEMP_TEST_CONTACT_NAME,
    lastMessage: 'Online',
    lastSenderId: TEMP_TEST_CONTACT_UID,
    e2eeEnabled: false,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Generates a real, playable PCM WAV data URL (~3 seconds) so incoming voice replies
 * always play cleanly with accurate finite duration and smooth 0% -> 100% ECG progress,
 * even if the outgoing recording had no reusable audio buffer.
 */
let cachedTestVoiceWavUrl: string | null = null;

export function createSynthesizedTestVoiceWavDataUrl(durationSec = 3): string {
  if (cachedTestVoiceWavUrl) return cachedTestVoiceWavUrl;

  try {
    const sampleRate = 16000;
    const numSamples = Math.max(sampleRate, Math.floor(sampleRate * durationSec));
    const numChannels = 1;
    const bitsPerSample = 16;
    const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
    const blockAlign = (numChannels * bitsPerSample) / 8;
    const dataSize = numSamples * blockAlign;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeStr = (offset: number, value: string) => {
      for (let i = 0; i < value.length; i += 1) {
        view.setUint8(offset + i, value.charCodeAt(i));
      }
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    // Soft, pleasant voice-cadence harmonic melody (distinct from any call ringtone)
    const notes = [392.0, 440.0, 523.25, 493.88, 587.33];
    const segLen = numSamples / notes.length;

    for (let i = 0; i < numSamples; i += 1) {
      const t = i / sampleRate;
      const segIdx = Math.min(notes.length - 1, Math.floor(i / segLen));
      const segPos = (i - segIdx * segLen) / segLen;
      const env = Math.sin(Math.PI * Math.min(1, Math.max(0, segPos))) * 0.85;
      const globalFade =
        i < 400
          ? i / 400
          : i > numSamples - 600
            ? (numSamples - i) / 600
            : 1;
      const freq = notes[segIdx];
      const sample =
        (Math.sin(2 * Math.PI * freq * t) * 0.55 +
          Math.sin(2 * Math.PI * freq * 1.5 * t) * 0.2) *
        env *
        globalFade *
        0.28;
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    if (typeof btoa === 'function') {
      cachedTestVoiceWavUrl = `data:audio/wav;base64,${btoa(binary)}`;
      return cachedTestVoiceWavUrl;
    }
    return '';
  } catch {
    return '';
  }
}

export function buildTempTestAutoReplyMessage(params: {
  chatId: string;
  myUid: string;
  outgoingMsg: ChatMessage;
}): ChatMessage {
  const { chatId, myUid, outgoingMsg } = params;
  const nowIso = new Date().toISOString();
  const replyId = `msg_test_reply_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  if (outgoingMsg.messageType === 'voice') {
    const voiceSrc =
      outgoingMsg.mediaPreviewData &&
      (outgoingMsg.mediaPreviewData.startsWith('data:audio') ||
        outgoingMsg.mediaPreviewData.startsWith('https://') ||
        outgoingMsg.mediaPreviewData.startsWith('blob:'))
        ? outgoingMsg.mediaPreviewData
        : createSynthesizedTestVoiceWavDataUrl(3);

    return {
      messageId: replyId,
      chatId,
      chatType: 'direct',
      participantIds: [myUid, TEMP_TEST_CONTACT_UID],
      senderId: TEMP_TEST_CONTACT_UID,
      senderName: TEMP_TEST_CONTACT_NAME,
      senderLanguage: 'en',
      messageType: 'voice',
      originalText: '',
      e2eeEnabled: false,
      mediaName: outgoingMsg.mediaName || '',
      mediaMimeType: outgoingMsg.mediaMimeType || 'audio/wav',
      mediaPreviewData: voiceSrc,
      deleted: false,
      deliveredTo: [TEMP_TEST_CONTACT_UID, myUid],
      readBy: [TEMP_TEST_CONTACT_UID],
      createdAt: nowIso,
    };
  }

  const trimmed = (outgoingMsg.originalText || '').trim();
  const replyText =
    trimmed ||
    (outgoingMsg.messageType === 'image'
      ? 'Received your photo!'
      : outgoingMsg.messageType === 'video'
        ? 'Received your video!'
        : outgoingMsg.messageType === 'document'
          ? 'Received your document!'
          : 'Hi');

  return {
    messageId: replyId,
    chatId,
    chatType: 'direct',
    participantIds: [myUid, TEMP_TEST_CONTACT_UID],
    senderId: TEMP_TEST_CONTACT_UID,
    senderName: TEMP_TEST_CONTACT_NAME,
    senderLanguage: outgoingMsg.senderLanguage || 'en',
    messageType: 'text',
    originalText: replyText,
    e2eeEnabled: false,
    occasionKey: outgoingMsg.occasionKey,
    deleted: false,
    deliveredTo: [TEMP_TEST_CONTACT_UID, myUid],
    readBy: [TEMP_TEST_CONTACT_UID],
    createdAt: nowIso,
  };
}

/**
 * TEMPORARY PRE-RELEASE GLOBAL ALERT VERIFICATION HELPERS
 * Strictly gated behind `TEMP_TEST_CHAT_ENABLED === true` — zero Supabase writes,
 * client-only preview presets & clearly labeled [TEST DRILL] cards.
 */
export interface TempAlertCountryPreset {
  code: 'LK' | 'IN' | 'US' | 'GB' | 'AE';
  label: string;
  country: string;
  city: string;
  region: string;
  latitude: number;
  longitude: number;
  suggestedLanguage: string;
}

export const TEMP_ALERT_TEST_COUNTRIES: readonly TempAlertCountryPreset[] = [
  {
    code: 'LK',
    label: 'LK · Sri Lanka',
    country: 'Sri Lanka',
    city: 'Colombo',
    region: 'Western Province',
    latitude: 6.9271,
    longitude: 79.8612,
    suggestedLanguage: 'ta',
  },
  {
    code: 'IN',
    label: 'IN · India',
    country: 'India',
    city: 'Chennai',
    region: 'Tamil Nadu',
    latitude: 13.0827,
    longitude: 80.2707,
    suggestedLanguage: 'hi',
  },
  {
    code: 'US',
    label: 'US · United States',
    country: 'United States',
    city: 'Miami',
    region: 'Florida',
    latitude: 25.7617,
    longitude: -80.1918,
    suggestedLanguage: 'en',
  },
  {
    code: 'GB',
    label: 'GB · UK',
    country: 'United Kingdom',
    city: 'London',
    region: 'Greater London',
    latitude: 51.5072,
    longitude: -0.1276,
    suggestedLanguage: 'en',
  },
  {
    code: 'AE',
    label: 'AE · UAE',
    country: 'United Arab Emirates',
    city: 'Dubai',
    region: 'Dubai',
    latitude: 25.2048,
    longitude: 55.2708,
    suggestedLanguage: 'ar',
  },
];

export interface TempAlertDrillPayload {
  id: string;
  title: string;
  description: string;
  country: string;
  countryCode: string;
  region: string;
  source: string;
  sourceUrl: string;
  issuedAt: string;
  createdAt: string;
  expiresAt: string;
  category: string;
  hazardType: string;
  severity: 'extreme' | 'warning' | 'watch' | 'advisory';
  isMajor: boolean;
  wideScale: boolean;
  isVerified: boolean;
  isActive: boolean;
  isTestDrill: boolean;
  latitude?: number;
  longitude?: number;
  translations?: Partial<Record<'en' | 'ta' | 'si', { title?: string; description?: string }>>;
}

export function buildTempAlertTestDrillItems(): TempAlertDrillPayload[] {
  if (!TEMP_TEST_CHAT_ENABLED) return [];
  const now = Date.now();
  const expiresAt = new Date(now + 4 * 60 * 60 * 1000).toISOString();

  return [
    {
      id: `drill_lk_flood_${now}`,
      title: '[TEST DRILL] Heavy Rain & Flash Flood Warning — Colombo & Kelani Basin',
      description:
        '[TEST DRILL] Local-only verification alert. Move away from low-lying riverbanks and follow Sri Lanka DMC and Department of Meteorology safety guidance.',
      country: 'Sri Lanka',
      countryCode: 'LK',
      region: 'Colombo, Gampaha, Kalutara — Sri Lanka',
      source: 'Disaster Management Centre (Sri Lanka)',
      sourceUrl: 'https://www.dmc.gov.lk/',
      issuedAt: new Date(now - 5 * 60 * 1000).toISOString(),
      createdAt: new Date(now - 5 * 60 * 1000).toISOString(),
      expiresAt,
      category: 'flood',
      hazardType: 'flood',
      severity: 'extreme',
      isMajor: true,
      wideScale: true,
      isVerified: true,
      isActive: true,
      isTestDrill: true,
      latitude: 6.9271,
      longitude: 79.8612,
      translations: {
        en: {
          title: '[TEST DRILL] Heavy Rain & Flash Flood Warning — Colombo & Kelani Basin',
          description:
            '[TEST DRILL] Local-only verification alert. Move away from low-lying riverbanks and follow Sri Lanka DMC and Department of Meteorology safety guidance.',
        },
        ta: {
          title: '[சோதனை ஒத்திகை] கனமழை மற்றும் திடீர் வெள்ள எச்சரிக்கை — கொழும்பு',
          description:
            '[சோதனை ஒத்திகை] உள்ளூர் சரிபார்ப்பு எச்சரிக்கை. தாழ்வான நதிக்கரைப் பகுதிகளில் இருந்து பாதுகாப்பான இடத்திற்குச் சென்று இலங்கை அனர்த்த முகாமைத்துவ நிலையத்தின் வழிகாட்டுதலைப் பின்பற்றுங்கள்.',
        },
        si: {
          title: '[පෙරහුරු පරීක්ෂණය] තද වැසි සහ ක්ෂණික ගංවතුර අනතුරු ඇඟවීම — කොළඹ',
          description:
            '[පෙරහුරු පරීක්ෂණය] දේශීය සත්‍යාපන පණිවිඩයකි. පහත් ගංගා ආශ්‍රිත ප්‍රදේශවලින් ඉවත් වී ශ්‍රී ලංකා ආපදා කළමනාකරණ මධ්‍යස්ථානයේ උපදෙස් පිළිපදින්න.',
        },
      },
    },
    {
      id: `drill_in_cyclone_${now}`,
      title: '[TEST DRILL] Coastal Cyclone & Strong Wind Warning — Chennai & Coastal Tamil Nadu',
      description:
        '[TEST DRILL] Local-only verification alert. Fishermen are advised not to venture into the sea. Follow NDMA SACHET and India Meteorological Department instructions.',
      country: 'India',
      countryCode: 'IN',
      region: 'Chennai, Coastal Tamil Nadu — India',
      source: 'National Disaster Management Authority (NDMA SACHET — IMD)',
      sourceUrl: 'https://sachet.ndma.gov.in/',
      issuedAt: new Date(now - 4 * 60 * 1000).toISOString(),
      createdAt: new Date(now - 4 * 60 * 1000).toISOString(),
      expiresAt,
      category: 'cyclone',
      hazardType: 'cyclone',
      severity: 'warning',
      isMajor: true,
      wideScale: false,
      isVerified: true,
      isActive: true,
      isTestDrill: true,
      latitude: 13.0827,
      longitude: 80.2707,
    },
    {
      id: `drill_us_storm_${now}`,
      title: '[TEST DRILL] Severe Thunderstorm & Coastal Flood Warning — South Florida',
      description:
        '[TEST DRILL] Local-only verification alert. Seek sturdy indoor shelter away from windows and avoid flooded roadways per NOAA National Weather Service guidance.',
      country: 'United States',
      countryCode: 'US',
      region: 'Miami-Dade, Florida — United States',
      source: 'NOAA National Weather Service',
      sourceUrl: 'https://www.weather.gov/',
      issuedAt: new Date(now - 3 * 60 * 1000).toISOString(),
      createdAt: new Date(now - 3 * 60 * 1000).toISOString(),
      expiresAt,
      category: 'severe_weather',
      hazardType: 'severe_weather',
      severity: 'warning',
      isMajor: true,
      wideScale: false,
      isVerified: true,
      isActive: true,
      isTestDrill: true,
      latitude: 25.7617,
      longitude: -80.1918,
    },
    {
      id: `drill_gb_flood_${now}`,
      title: '[TEST DRILL] Amber Heavy Rain & Surface Flooding Warning — Greater London',
      description:
        '[TEST DRILL] Local-only verification alert. Expect travel disruption and localized flooding. Follow UK Met Office and local emergency authority advisories.',
      country: 'United Kingdom',
      countryCode: 'GB',
      region: 'Greater London — United Kingdom',
      source: 'UK Met Office',
      sourceUrl: 'https://www.metoffice.gov.uk/',
      issuedAt: new Date(now - 2 * 60 * 1000).toISOString(),
      createdAt: new Date(now - 2 * 60 * 1000).toISOString(),
      expiresAt,
      category: 'flood',
      hazardType: 'flood',
      severity: 'warning',
      isMajor: true,
      wideScale: false,
      isVerified: true,
      isActive: true,
      isTestDrill: true,
      latitude: 51.5072,
      longitude: -0.1276,
    },
    {
      id: `drill_ae_weather_${now}`,
      title: '[TEST DRILL] Dust Storm & Low Visibility Advisory — Dubai & Northern Emirates',
      description:
        '[TEST DRILL] Local-only verification alert. Reduce driving speed during low visibility and follow National Center of Meteorology (UAE) guidance.',
      country: 'United Arab Emirates',
      countryCode: 'AE',
      region: 'Dubai — United Arab Emirates',
      source: 'National Center of Meteorology (UAE)',
      sourceUrl: 'https://www.ncm.ae/',
      issuedAt: new Date(now - 60 * 1000).toISOString(),
      createdAt: new Date(now - 60 * 1000).toISOString(),
      expiresAt,
      category: 'severe_weather',
      hazardType: 'severe_weather',
      severity: 'warning',
      isMajor: true,
      wideScale: false,
      isVerified: true,
      isActive: true,
      isTestDrill: true,
      latitude: 25.2048,
      longitude: 55.2708,
    },
  ];
}
