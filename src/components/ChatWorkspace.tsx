import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  AudioLines,
  Ban,
  BarChart3,
  BellOff,
  BellPlus,
  CalendarClock,
  CalendarDays,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Delete,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Film,
  Flag,
  Flame,
  Forward,
  Globe,
  Image as ImageIcon,
  Languages,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  MoreVertical,
  Navigation,
  Palette,
  Paperclip,
  Pause,
  Phone,
  PhoneCall,
  Pin,
  Play,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Reply,
  Search,
  Send,
  Share2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Smile,
  Star,
  Store,
  Trash2,
  Unlock,
  User,
  UserPlus,
  Users,
  Video,
  Volume2,
  X,
  Zap,
  ZoomIn,
} from 'lucide-react';
import {
  BUILT_IN_WALLPAPERS,
  COUNTRIES,
  LANGUAGES,
  STICKERS,
} from '../data/constants';
import { usePkChat } from '../context/PkChatContext';
import {
  extractNormalizedPhoneDigits,
  findMatchingSavedContact,
  getContactPhoneE164,
  getDialpadContactsStorageKey,
} from '../lib/pkLocalProfile';
import { normalizePhoneToE164 } from '../lib/phoneAuth';
import { findWorldLanguage, isRtlLanguage } from '../data/worldLanguages';
import {
  ChatMessage,
  ContactRecord,
  DirectChat,
  PhoneDirectoryEntry,
  TranslatedMessage,
  UserProfile,
} from '../types/pkchat';
import {
  fetchOfficialDisasters,
  generateCelebrationGreeting,
  synthesizeTranslatedSpeech,
  transcribeAndTranslateAudio,
} from '../lib/api';
import {
  ensureFeaturePermissions,
  formatMediaPermissionError,
  isNativeAndroidBridgeAvailable,
  openAndroidAppSettings,
} from '../lib/androidPermissions';
import {
  audioExtensionForMime,
  fetchProfileFromSupabase,
  getDirectVoiceAudioUrl,
  normalizeAudioMimeType,
  resolveFreshVoicePlaybackUrl,
  uploadVoiceMessageToSupabase,
} from '../lib/supabaseRealtime';
import {
  CHAT_ANIMATION_META,
  ChatAnimationType,
  FESTIVAL_3D_CARDS,
  getUniversalBroadcastPresets,
} from '../data/festivals';
import {
  buildStandardGoogleMapsUrl,
  getCurrentLocationSafe,
} from '../lib/locationSafe';
import {
  TEMP_ALERT_TEST_COUNTRIES,
  TEMP_TEST_CHAT_ENABLED,
  TempAlertCountryPreset,
  buildTempAlertTestDrillItems,
  isTempTestChatId,
} from '../lib/tempTestChat';
import { SafeRenderBoundary } from './ErrorBoundary';
import { FestivalCanvasOverlay } from './FestivalCanvasOverlay';
import { TajMahalTributeModal } from './TajMahalTributeModal';
import { PkLiveLocationModal } from './PkLiveLocationModal';
import { PkOsmMap, buildGoogleMapsUrl } from './PkOsmMap';
import {
  PKCHAT_REALTIME_RECONNECT_EVENT,
  SupabaseLiveLocationRecord,
  fetchActiveLiveLocationsFromSupabase,
  stopLiveLocationInSupabase,
  subscribeLiveLocationsFromSupabase,
  upsertLiveLocationToSupabase,
} from '../lib/supabaseRealtime';
import { formatCountdownMs, isExpiresAtExpired } from '../hooks/useCompassAndSos';
import { MessengerDisasterAlerts } from './MessengerDisasterAlerts';
import { AlertLanguageDropdown } from './AlertLanguageDropdown';
import {
  PkChatOfficialAvatar,
  PkGlobalAlertOfficialAvatar,
} from './OfficialChannelAvatars';
import {
  DisasterAlertLanguageCode,
  EMERGENCY_ALERT_READ_CHANGED_EVENT,
  MessengerDisasterAlertItem,
  PK_GLOBAL_ALERT_OFFICIAL_NAME,
  filterVerifiedBulletinsForUserLocation,
  formatMessengerAlertTimeLabel,
  getEmergencyAlertCategoryLabel,
  getReadEmergencyAlertIds,
  markEmergencyAlertIdsRead,
  mergeGlobalEmergencyAlerts,
  subscribeSupabaseVerifiedAlerts,
} from '../lib/messengerDisasterAlerts';
import { QrCodeModal, QrModalInitialTab } from './QrCodeModal';
import { PkMediaModal, PkMediaModalItem } from './PkMediaModal';
import {
  CleanMediaItem,
  CleanMediaType,
  createCleanMediaSnapshot,
  mediaSrcToBlob,
  setCleanMedia,
  shareMediaToContacts,
  shareMediaToStatus,
} from '../lib/cleanMediaShare';
import {
  compressChatPhoto,
  formatFileSize,
  getDocExtensionBadge,
  inspectVideoFileMetadata,
  prepareDocumentAttachment,
  triggerMediaDownload,
} from '../lib/chatMediaUtils';
import {
  PK_EXCLUSIVE_MOMENTS,
  PkExclusiveMomentEmoji,
  WHATSAPP_EMOJI_CATEGORIES,
  WhatsAppEmojiCategoryId,
  loadRecentEmojis,
  recordRecentEmoji,
  searchWhatsAppEmojis,
} from '../lib/whatsappEmojis';
import {
  MediaUploadProgressDetail,
  groupStatusesByAuthor,
  uploadChatMediaFile,
} from '../lib/statusMedia';
import {
  RTDB_MAX_DATA_URL_CHARS,
  RtdbChatEffectEvent,
  RtdbChatSettings,
  RtdbMessageMeta,
  RtdbSharedChatTheme,
  deleteMessageForEveryoneInRtdb,
  editMessageInRtdb,
  saveScheduledItemToRtdb,
  setChatDisappearingTimerInRtdb,
  setChatPinnedMessageInRtdb,
  setSharedChatThemeInRtdb,
  subscribeChatEffectsFromRtdb,
  subscribeChatMessageMetaFromRtdb,
  subscribeChatSettingsFromRtdb,
  subscribeChatTypingFromRtdb,
  subscribeSharedChatThemeFromRtdb,
  subscribeUserPresenceFromRtdb,
  toggleMessageReactionInRtdb,
  triggerChatEffectInRtdb,
  votePollInRtdb,
} from '../lib/realtimeDb';
import {
  EMOJI_SKIN_TONE_MODIFIERS,
  FULL_SCREEN_EFFECT_CONFIG,
  FullScreenEffectType,
  QUICK_REACTION_EMOJIS,
  SOUNDMOJIS,
  THREE_D_LIVE_EMOJIS,
  applySkinToneToEmoji,
  detectFullScreenEmojiEffect,
  detectReceiverAmbientEffect,
  getTonightMidnightDate,
  isLarge3DEmojiMessage,
  isPlaneFlightMessage,
  isSkinToneEligibleEmoji,
  loadSavedEmojiSkinTones,
  playSoundmojiAudio,
  saveEmojiSkinTone,
  stripSkinToneModifier,
  toLocalDateTimeInputValue,
} from '../lib/soundmojis';
import {
  CHAT_THEME_PRESETS,
  ChatThemeConfig,
  compressChatThemePhoto,
  loadLocalChatThemes,
  loadLockedChatIds,
  loadMutedChatIds,
  loadStarredMessageIds,
  saveLocalChatTheme,
  toggleLockedChatId,
  toggleMutedChatId,
  toggleStarredMessageId,
} from '../lib/chatThemes';
import {
  ENCRYPTED_FALLBACK_PLACEHOLDER,
  decryptE2eePayload,
  getDecryptErrorReason,
  isEncryptedEnvelopeText,
  isMessageDecryptUnrecoverable,
  markMessageDecryptUnrecoverable,
  sanitizeVisibleChatText,
  secureShredMediaObjectUrl,
} from '../lib/crypto';
import {
  decryptE2eeMessageEnvelope,
  fetchPeerPublicKeyFromSupabase,
  isUserKeysRemoteAvailable,
} from '../lib/e2eeKeyStore';
import { useAppI18n } from '../lib/i18n';
import { getSubscriptionEntitlement } from '../lib/subscriptionBilling';
import {
  inspectFileWithDeepGuard,
  isSafeMediaUrl,
  sanitizeChatPayload,
} from '../lib/securityShield';
import { beginVoiceNotePlayback, endVoiceNotePlayback } from '../lib/audioTones';
import { UserAvatar, sanitizeUserAvatarUrl } from './UserAvatar';
import { ChatAttachmentSheetModal, ChatAttachModalMode } from './ChatAttachmentSheetModal';
import { SafetyNumberModal } from './SafetyNumberModal';
import { PkEcgWaveform } from './PkEcgWaveform';
import {
  BRAND_THEME_EVENT,
  LightBrandTheme,
  WALLPAPER_FIT_EVENT,
  WallpaperFitMode,
  getLightBrandTheme,
  getWallpaperFitMode,
} from '../lib/appearanceTheme';
import {
  OFFICIAL_FOUNDERS_SIGNATURE,
  OFFICIAL_READ_CHANGED_EVENT,
  OFFICIAL_WELCOME_UPDATED_EVENT,
  WELCOME_GREETING_ID,
  getLocalizedWelcomeFoundersSignature,
  buildOfficialInboxGreetings,
  computeUnreadOfficialInboxCount,
  getReadOfficialIds,
  getStoredOfficialAutoAcks,
  getStoredOfficialReactions,
  getStoredOfficialWelcome,
  hasOfficialDoveFlown,
  markOfficialDoveFlown,
  markOfficialIdsRead,
  saveStoredOfficialAutoAcks,
  saveStoredOfficialReactions,
  type OfficialAutoAckEntry,
  type OfficialGreetingReaction,
} from '../lib/officialInboxEngine';
import { getSupabaseClient } from '../lib/supabaseClient';
import {
  SOS_URGENT_PROTECTION_MESSAGE,
  formatSosTimestamp,
  parseSosAcknowledgementChatMessage,
  parseSosEmergencyChatMessage,
} from '../lib/sosEmergencyEngine';
import {
  HeartShowerParticle,
  PkChatBlueGlassHeart,
  PkChatHeartShowerOverlay,
  createBlueGlassHeartShower,
} from './PkChatBlueGlassHeart';
import {
  DetectedOccasion,
  detectKeyOccasion,
  extractSmallEmojiMessage,
  hasPlayedMessageFx,
  markMessageFxPlayed,
  resolveOccasionFromKey,
} from '../lib/occasionStickersEngine';
import {
  PkMiniEmojiShowerOverlay,
  PkOccasionAnimationOverlay,
  PkOccasionStickerCard,
  PkSettledEmojiBubble,
} from './PkOccasionAnimationsAndStickers';

function resolveChatMessagePlainText(msg: ChatMessage, cachedDecrypted?: string): string {
  const safeCached = sanitizeVisibleChatText(cachedDecrypted);
  if (safeCached.trim().length > 0) {
    return safeCached;
  }
  const candidates = [
    msg.decryptedText,
    msg.content,
    msg.text,
    msg.body,
    msg.message,
    msg.originalText,
  ];
  for (const candidate of candidates) {
    const clean = sanitizeVisibleChatText(candidate);
    if (clean.trim().length > 0) {
      return clean;
    }
  }
  return '';
}

function resolveGreetingOccasionFromEffect(effectRaw?: unknown): DetectedOccasion | null {
  if (typeof effectRaw !== 'string') return null;
  const key = effectRaw.trim().toLowerCase();
  if (!key) return null;
  if (key === 'good_morning' || key === 'sunrise' || key === 'sun' || key === 'morning' || key === 'gm') {
    return resolveOccasionFromKey('good_morning');
  }
  if (key === 'good_night' || key === 'night' || key === 'moon' || key === 'gn') {
    return resolveOccasionFromKey('good_night');
  }
  return resolveOccasionFromKey(key);
}
import {
  VIBER_STYLE_STICKERS,
  YEAR_TIME_GREETING_EMOJIS,
  getGlobeLanguageOptions,
  getLocalizedGreeting,
  getTailoredIndependenceGreetings,
  localizeGreetingEmojiMessage,
} from '../lib/emojiLocalization';

const TANGLISH_GREETING_CARDS = [
  {
    id: 'vanakkam',
    emoji: '👋✨',
    tanglish: 'Nalama irukkingala? Vanakkam!',
    meaning: 'How are you doing? Warm greetings',
    gradient: 'from-[#0284c7] to-sky-500',
  },
  {
    id: 'saptirgala',
    emoji: '🍲😊',
    tanglish: 'Neengal saptirgala? Nalla irukkeengala?',
    meaning: 'Have you eaten? Doing okay?',
    gradient: 'from-blue-700 to-cyan-600',
  },
  {
    id: 'nandri',
    emoji: '🙏💖',
    tanglish: 'Romba nandri nanbaa! Epodhum magizhchi.',
    meaning: 'Thanks a lot, friend! Always grateful',
    gradient: 'from-blue-800 to-indigo-600',
  },
  {
    id: 'kaalai',
    emoji: '☀️🌸',
    tanglish: 'Iniya Kaalai Vanakkam! Indha naal nalladhaga amaiyattum.',
    meaning: 'Happy Good Morning! Wishing you a great day',
    gradient: 'from-[#0369a1] to-cyan-500',
  },
  {
    id: 'birthday',
    emoji: '🎂🎉',
    tanglish: 'Iniya Pirandha Naal Vaazhthukkal! Epodhum sandhoshama irunga.',
    meaning: 'Happy Birthday wishes!',
    gradient: 'from-[#0284c7] to-blue-700',
  },
  {
    id: 'safe',
    emoji: '🛡️💙',
    tanglish: 'Naan nallamaga paadhugaappaga irukken. Kavalai padadheenga!',
    meaning: 'I am safe and well. Do not worry!',
    gradient: 'from-sky-600 to-blue-700',
  },
  {
    id: 'takecare',
    emoji: '🫂💙',
    tanglish: 'Take Care! Stay safe, healthy, and well.',
    meaning: 'Take Care! Warm English greeting',
    gradient: 'from-[#0284c7] to-sky-600',
  },
  {
    id: 'wedding',
    emoji: '💒💐',
    tanglish: 'Iniya Thirumana Vaazhthukkal! Happy Wedding Day!',
    meaning: 'Warm Wedding wishes for a lifetime of joy!',
    gradient: 'from-blue-600 to-indigo-700',
  },
];

type FontStyleOption = 'normal' | 'bold' | 'italic' | 'fancy' | 'mono' | 'caps';

const THREE_D_EMOJI_CARDS = [
  {
    id: '3d_birthday',
    emoji: '🎂🎈✨',
    label: 'Birthday Card 3D',
    badge: '3D Celebration',
    animation: 'birthday' as const,
    text: '🎂🎈✨ Happy Birthday! Wishing you endless joy, health & success! 🥳🎉',
    gradient: 'from-amber-500 via-orange-500 to-rose-600',
  },
  {
    id: '3d_wedding',
    emoji: '💒💐✨',
    label: 'Wedding Wishes 3D',
    badge: '3D Milestone',
    animation: 'wedding' as const,
    text: '💒💐✨ Wishing you a lifetime of love, joy, and togetherness! Happy Wedding Day!',
    gradient: 'from-sky-600 via-blue-600 to-indigo-700',
  },
  {
    id: '3d_take_care',
    emoji: '🫂💙',
    label: 'Take Care',
    badge: 'English Wish',
    animation: null,
    text: '🫂💙 Take Care! Stay safe, healthy, and well.',
    gradient: 'from-[#0284c7] via-sky-500 to-blue-700',
  },
  {
    id: '3d_love',
    emoji: '🏛️❤️✨',
    label: 'Taj Mahal & Love 3D',
    badge: '3D Eternal Love',
    animation: 'love' as const,
    text: '🏛️❤️✨ அன்பின் நித்திய சின்னமான தாஜ்மஹால் நினைவுச் செய்தி! Eternal Love & Warm Wishes! 💐❤️',
    gradient: 'from-pink-600 via-rose-500 to-red-600',
  },
];

function applyStylishFont(text: string, style: FontStyleOption): string {
  if (!text || style === 'normal') return text;
  if (style === 'caps') return `${text.toUpperCase()} ✨`;
  const ranges: Record<Exclude<FontStyleOption, 'normal' | 'caps'>, [number, number]> = {
    bold: [0x1d5d4 - 65, 0x1d5ee - 97],
    italic: [0x1d608 - 65, 0x1d622 - 97],
    fancy: [0x1d4d0 - 65, 0x1d4ea - 97],
    mono: [0x1d670 - 65, 0x1d68a - 97],
  };
  const [upperOffset, lowerOffset] = ranges[style];
  return Array.from(text)
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code >= 65 && code <= 90) {
        return String.fromCodePoint(code + upperOffset);
      }
      if (code >= 97 && code <= 122) {
        return String.fromCodePoint(code + lowerOffset);
      }
      return ch;
    })
    .join('');
}


function parseAnyTimestampDate(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts === 'number' && Number.isFinite(ts)) return new Date(ts);
  if (typeof ts === 'string') {
    const ms = Date.parse(ts);
    return Number.isNaN(ms) ? null : new Date(ms);
  }
  if (typeof ts === 'object' && ts !== null && typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (ts as { toDate: () => Date }).toDate();
    } catch {
      return null;
    }
  }
  return null;
}

function formatMsgTime(ts: unknown): string {
  const date = parseAnyTimestampDate(ts);
  if (date) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return 'Now';
}

function getMsgDateKey(ts: unknown): string {
  const date = parseAnyTimestampDate(ts);
  if (!date) return 'today';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatMsgDateLabel(ts: unknown): string {
  const date = parseAnyTimestampDate(ts);
  if (!date) return 'Today';
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const msgStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((todayStart - msgStart) / (24 * 60 * 60 * 1000));
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString('en-US', sameYear
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatLastSeenLabel(ts: unknown): string {
  const date = parseAnyTimestampDate(ts);
  if (date) {
    const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const isToday = date.toDateString() === new Date().toDateString();
    return isToday
      ? `Last seen today at ${timeStr}`
      : `Last seen ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${timeStr}`;
  }
  return 'Last seen recently';
}

interface ParsedPkLocation {
  lat: number;
  lng: number;
  accuracy?: number;
  mapsUrl?: string;
  mode: 'current' | 'live_8h';
  label: string;
  expiresAtMs?: number;
}

function parsePkLocationPayload(text: string, msg?: Partial<ChatMessage>): ParsedPkLocation | null {
  const match = text.match(/\[PK_LOC\|(-?\d+(?:\.\d+)?)\|(-?\d+(?:\.\d+)?)\|(current|live_8h)\|([^|\]]+)(?:\|(\d+))?\]/);
  if (match) {
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      const parsedExpiry = match[5] ? Number(match[5]) : undefined;
      const accuracy =
        typeof msg?.accuracy === 'number' && Number.isFinite(msg.accuracy)
          ? Math.round(msg.accuracy)
          : msg?.metadata && typeof msg.metadata.accuracy === 'number' && Number.isFinite(msg.metadata.accuracy)
            ? Math.round(msg.metadata.accuracy)
            : undefined;
      return {
        lat,
        lng,
        ...(accuracy !== undefined ? { accuracy } : {}),
        mapsUrl: msg?.mapsUrl || buildStandardGoogleMapsUrl(lat, lng),
        mode: match[3] === 'live_8h' ? 'live_8h' : 'current',
        label: match[4],
        expiresAtMs: typeof parsedExpiry === 'number' && Number.isFinite(parsedExpiry) ? parsedExpiry : undefined,
      };
    }
  }

  const meta = msg?.metadata && typeof msg.metadata === 'object' ? msg.metadata : undefined;
  const toFiniteCoord = (val: unknown): number | undefined => {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim().length > 0) {
      const n = Number(val.trim());
      if (Number.isFinite(n)) return n;
    }
    return undefined;
  };
  const metaLat =
    toFiniteCoord(msg?.lat) ?? toFiniteCoord(meta?.lat) ?? toFiniteCoord(meta?.latitude);
  const metaLng =
    toFiniteCoord(msg?.lng) ?? toFiniteCoord(meta?.lng) ?? toFiniteCoord(meta?.longitude);
  if (metaLat !== undefined && metaLng !== undefined) {
    const rawAcc = toFiniteCoord(msg?.accuracy) ?? toFiniteCoord(meta?.accuracy);
    const metaAcc = rawAcc !== undefined ? Math.round(rawAcc) : undefined;
    const isLive =
      meta?.mode === 'live_8h' || (typeof msg?.expiresAtMs === 'number' && msg.expiresAtMs > 0);
    return {
      lat: metaLat,
      lng: metaLng,
      ...(metaAcc !== undefined ? { accuracy: metaAcc } : {}),
      mapsUrl:
        (typeof msg?.mapsUrl === 'string' && msg.mapsUrl) ||
        (meta && typeof meta.mapsUrl === 'string' && meta.mapsUrl) ||
        (meta && typeof meta.maps_url === 'string' && meta.maps_url) ||
        buildStandardGoogleMapsUrl(metaLat, metaLng),
      mode: isLive ? 'live_8h' : 'current',
      label:
        (meta && typeof meta.label === 'string' && meta.label.trim()) ||
        (isLive ? 'Live Location' : 'Current Location'),
      expiresAtMs: msg?.expiresAtMs,
    };
  }

  const mapsLinkMatch = text.match(
    /https?:\/\/(?:maps\.google\.com|www\.google\.com\/maps)\/\?q=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i
  );
  if (mapsLinkMatch) {
    const lat = Number(mapsLinkMatch[1]);
    const lng = Number(mapsLinkMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return {
        lat,
        lng,
        mapsUrl: buildStandardGoogleMapsUrl(lat, lng),
        mode: 'current',
        label: 'Shared Location',
      };
    }
  }

  return null;
}

const CONSENT_BLUR_PREFIX = '[PK_BLUR_CONSENT]';

function parseConsentProtectedMedia(text: string): { isProtected: boolean; cleanText: string } {
  if (!text.startsWith(CONSENT_BLUR_PREFIX)) {
    return { isProtected: false, cleanText: text };
  }
  return {
    isProtected: true,
    cleanText: text.slice(CONSENT_BLUR_PREFIX.length).trim(),
  };
}

const THEME_NOTICE_PREFIX = '[PK_THEME_NOTICE]';
const POLL_MESSAGE_PREFIX = '[PK_POLL]';

interface ParsedPkPoll {
  question: string;
  options: string[];
}

function parseThemeNoticeMessage(text: string): { actorName: string; themeLabel?: string } | null {
  if (!text.startsWith(THEME_NOTICE_PREFIX)) return null;
  const payload = text.slice(THEME_NOTICE_PREFIX.length).trim();
  const [actorName, themeLabel] = payload.split('|');
  return {
    actorName: (actorName || 'Someone').trim(),
    themeLabel: themeLabel?.trim(),
  };
}

function parsePkPollMessage(text: string): ParsedPkPoll | null {
  if (!text.startsWith(POLL_MESSAGE_PREFIX)) return null;
  try {
    const parsed = JSON.parse(text.slice(POLL_MESSAGE_PREFIX.length)) as Partial<ParsedPkPoll>;
    if (!parsed.question || !Array.isArray(parsed.options) || parsed.options.length < 2) return null;
    return {
      question: String(parsed.question),
      options: parsed.options.map((o) => String(o)).filter(Boolean).slice(0, 6),
    };
  } catch {
    return null;
  }
}

function formatVoiceSeconds(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const EXTENDED_REACTION_EMOJIS = [
  '🔥', '🎉', '🥰', '👏', '😍', '💯',
  '✨', '🙌', '🤝', '💐', '🥳', '🥹',
  '😎', '🫶', '👌', '💪', '🌟', '🤩',
];

const VOICE_DURATION_CACHE = new Map<string, number>();
const VOICE_EXCLUSIVE_PLAY_EVENT = 'pkchat-voice-note-exclusive-play';

async function resolveExactVoiceDurationSec(src: string): Promise<number | null> {
  if (!src) return null;
  const cached = VOICE_DURATION_CACHE.get(src);
  if (typeof cached === 'number' && Number.isFinite(cached) && cached > 0) {
    return cached;
  }
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  let ctx: AudioContext | null = null;
  try {
    let buf: ArrayBuffer;
    if (src.startsWith('data:')) {
      const commaIdx = src.indexOf(',');
      if (commaIdx < 0) return null;
      const b64 = src.slice(commaIdx + 1);
      const bin = window.atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      buf = bytes.buffer;
    } else {
      const resp = await fetch(src);
      if (!resp.ok) return null;
      buf = await resp.arrayBuffer();
    }
    if (!buf || buf.byteLength === 0) return null;
    ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(buf.slice(0));
    const exact = decoded?.duration;
    if (typeof exact === 'number' && Number.isFinite(exact) && exact > 0) {
      VOICE_DURATION_CACHE.set(src, exact);
      return exact;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }
}

function readAudioElementFiniteDuration(el: HTMLAudioElement | null): number {
  if (!el) return 0;
  if (Number.isFinite(el.duration) && el.duration > 0) {
    return el.duration;
  }
  try {
    if (el.seekable && el.seekable.length > 0) {
      const end = el.seekable.end(el.seekable.length - 1);
      if (Number.isFinite(end) && end > 0 && end < 86400) {
        return end;
      }
    }
  } catch {
    // ignore seekable read error
  }
  return 0;
}

function WhatsAppVoiceNoteBubble({
  messageId,
  src,
  audioUrl,
  storagePath,
  storageBucket,
  mimeType: propMimeType,
  isMine,
  originalText,
  targetLanguage = 'en',
  targetLanguageName = 'English',
  autoTranslateIncoming = false,
  cachedTranslation,
  showOriginalPref = false,
  translatingExternal = false,
  translationErrorExternal = null,
  onRequestTranslate,
  onToggleShowOriginal,
  onPlayTranslatedTts,
  isPlayingTts = false,
  fallbackCaption,
  timestampLabel,
  metaTrailing,
}: {
  messageId?: string;
  src: string;
  audioUrl?: string;
  storagePath?: string;
  storageBucket?: string;
  mimeType?: string;
  isMine: boolean;
  originalText?: string;
  targetLanguage?: string;
  targetLanguageName?: string;
  autoTranslateIncoming?: boolean;
  cachedTranslation?: TranslatedMessage;
  showOriginalPref?: boolean;
  translatingExternal?: boolean;
  translationErrorExternal?: string | null;
  onRequestTranslate?: (force?: boolean) => Promise<void>;
  onToggleShowOriginal?: () => void;
  onPlayTranslatedTts?: (text: string, messageId?: string) => void;
  isPlayingTts?: boolean;
  fallbackCaption?: string;
  timestampLabel?: string;
  metaTrailing?: React.ReactNode;
}) {
  const initialSrc = getDirectVoiceAudioUrl({
    audioUrl,
    rawUrl: src,
    storagePath,
    storageBucket,
  });
  const [activeSrc, setActiveSrc] = useState<string>(initialSrc);
  const [audioLoadError, setAudioLoadError] = useState<string | null>(null);
  const [refreshingAudioUrl, setRefreshingAudioUrl] = useState(false);
  const safeSrc = activeSrc;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const instanceIdRef = useRef<string>(
    `vn_${Math.random().toString(36).slice(2, 9)}_${Date.now().toString(36)}`
  );
  const autoRequestedKeyRef = useRef<string | null>(null);
  const voiceMountedRef = useRef(true);
  const durationRef = useRef<number>((initialSrc && VOICE_DURATION_CACHE.get(initialSrc)) || 0);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(() => (initialSrc && VOICE_DURATION_CACHE.get(initialSrc)) || 0);
  const [rate, setRate] = useState<1 | 1.5 | 2>(1);
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptText, setTranscriptText] = useState<string | null>(null);
  const [localShowOrig, setLocalShowOrig] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(false);

  useEffect(() => {
    if (initialSrc && initialSrc !== activeSrc) {
      setActiveSrc(initialSrc);
      setAudioLoadError(null);
    }
  }, [initialSrc, activeSrc]);

  const effectiveTranslating = Boolean(translatingExternal || transcribing);
  const isUploadedAudioSrc = Boolean(safeSrc) && !safeSrc.startsWith('blob:');
  const effectiveShowOriginal = onToggleShowOriginal ? showOriginalPref : localShowOrig;
  const resolvedTargetLang = cachedTranslation?.targetLanguage || targetLanguage || 'en';
  const resolvedTargetLangName = cachedTranslation?.targetLanguageName || targetLanguageName || 'English';
  const cleanOriginalFallback = (() => {
    const candidate = (originalText || fallbackCaption || '').trim();
    if (!candidate) return '';
    const lower = candidate.toLowerCase();
    if (lower === 'voice message' || lower === '[voice message]' || lower.startsWith('voice note')) {
      return '';
    }
    return candidate;
  })();

  const updateResolvedDuration = useCallback(
    (candidate: number) => {
      if (!Number.isFinite(candidate) || candidate <= 0) return;
      if (candidate > durationRef.current || durationRef.current <= 0) {
        durationRef.current = candidate;
        if (safeSrc) {
          VOICE_DURATION_CACHE.set(safeSrc, candidate);
        }
        setDuration(candidate);
      }
    },
    [safeSrc]
  );

  // Resolve cached finite duration only (never reset playing audio or abort playback on source updates)
  useEffect(() => {
    const cached = (safeSrc && VOICE_DURATION_CACHE.get(safeSrc)) || 0;
    if (cached > 0 && durationRef.current <= 0) {
      durationRef.current = cached;
      setDuration(cached);
    }
  }, [safeSrc]);

  // Pause this voice note cleanly if another voice note starts playing
  useEffect(() => {
    const myId = instanceIdRef.current;
    const onExclusivePlay = (ev: Event) => {
      const activeId = (ev as CustomEvent<{ id?: string }>).detail?.id;
      if (activeId && activeId !== myId && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    };
    window.addEventListener(VOICE_EXCLUSIVE_PLAY_EVENT, onExclusivePlay);
    return () => {
      window.removeEventListener(VOICE_EXCLUSIVE_PLAY_EVENT, onExclusivePlay);
    };
  }, []);

  // Track mounted state only — never abort or reset audio during React cleanup
  useEffect(() => {
    voiceMountedRef.current = true;
    return () => {
      voiceMountedRef.current = false;
    };
  }, []);

  const refreshAndReplayVoiceUrl = async (forcePlay = true) => {
    if (refreshingAudioUrl) return;
    setRefreshingAudioUrl(true);
    setAudioLoadError(null);
    try {
      const directUrl = getDirectVoiceAudioUrl({
        audioUrl,
        rawUrl: activeSrc || src,
        storagePath,
        storageBucket,
      });
      const freshUrl =
        directUrl && directUrl !== activeSrc
          ? directUrl
          : await resolveFreshVoicePlaybackUrl({
              rawUrl: directUrl || activeSrc || src,
              storagePath,
              storageBucket,
            });
      if (!voiceMountedRef.current) return;
      if (!freshUrl) {
        setAudioLoadError('Voice note link unavailable. Tap Retry.');
        return;
      }
      setActiveSrc(freshUrl);
      const el = audioRef.current;
      if (el && forcePlay) {
        el.src = freshUrl;
        el.playbackRate = rate;
        await el.play();
      }
    } catch {
      if (voiceMountedRef.current) {
        setAudioLoadError('Unable to play voice note right now. Tap Retry.');
        setPlaying(false);
      }
    } finally {
      if (voiceMountedRef.current) {
        setRefreshingAudioUrl(false);
      }
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;

    if (playing && !el.paused) {
      el.pause();
      return;
    }

    const directPlayUrl = getDirectVoiceAudioUrl({
      audioUrl,
      rawUrl: safeSrc || src,
      storagePath,
      storageBucket,
    });
    if (!directPlayUrl) {
      setAudioLoadError('Voice note link unavailable. Tap Retry.');
      return;
    }

    if (el.getAttribute('src') !== directPlayUrl) {
      el.src = directPlayUrl;
      setActiveSrc(directPlayUrl);
    }

    // Silence any non-call ringtone/notification audio before starting voice playback
    beginVoiceNotePlayback(instanceIdRef.current);
    try {
      window.dispatchEvent(
        new CustomEvent(VOICE_EXCLUSIVE_PLAY_EVENT, { detail: { id: instanceIdRef.current } })
      );
    } catch {
      // ignore CustomEvent errors in restricted webviews
    }

    setAudioLoadError(null);
    el.playbackRate = rate;
    void el.play().catch(() => {
      endVoiceNotePlayback(instanceIdRef.current);
      setPlaying(false);
      setAudioLoadError('Audio could not play. Tap Retry.');
    });
  };

  const cycleRate = () => {
    const next: 1 | 1.5 | 2 = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  const handleTranscribeVoiceNote = useCallback(
    async (force = false) => {
      if (effectiveTranslating || !isUploadedAudioSrc) return;
      setPanelCollapsed(false);
      if (onRequestTranslate) {
        try {
          await onRequestTranslate(force);
        } catch {
          // Non-blocking: hide transcription failures silently on short voice notes
        }
        return;
      }
      setTranscribing(true);
      try {
        let audioBase64 = '';
        let mimeType = normalizeAudioMimeType(propMimeType, safeSrc);
        if (safeSrc.startsWith('data:')) {
          const commaIdx = safeSrc.indexOf(',');
          if (commaIdx <= 0) return;
          const header = safeSrc.slice(5, commaIdx);
          const headerMime = header.split(';')[0]?.trim();
          if (headerMime && headerMime !== 'application/octet-stream') {
            mimeType = normalizeAudioMimeType(headerMime, safeSrc);
          }
          audioBase64 = safeSrc.slice(commaIdx + 1);
        } else {
          const resp = await fetch(safeSrc);
          if (!resp.ok) {
            return;
          }
          const blob = await resp.blob();
          if (blob.type && blob.type !== 'application/octet-stream') {
            mimeType = normalizeAudioMimeType(blob.type, safeSrc);
          }
          audioBase64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const raw = typeof reader.result === 'string' ? reader.result : '';
              resolve(raw.includes(',') ? raw.split(',')[1] : raw);
            };
            reader.onerror = () => reject(new Error('Audio read failed'));
            reader.readAsDataURL(blob);
          });
        }

        if (!audioBase64 || audioBase64.length < 8) {
          return;
        }

        const res = await transcribeAndTranslateAudio({
          audioBase64,
          mimeType,
          targetLanguage,
          targetLanguageName,
        });

        if (!voiceMountedRef.current) return;
        const spoken = (res?.transcript || '').trim();
        const translated = (res?.translatedText || '').trim();
        if (spoken && translated && spoken.toLowerCase() !== translated.toLowerCase()) {
          setTranscriptText(`${spoken}\n↳ ${translated}`);
        } else if (spoken || translated) {
          setTranscriptText(spoken || translated);
        } else if (cleanOriginalFallback) {
          setTranscriptText(cleanOriginalFallback);
        }
      } catch (err) {
        console.warn('[PKCHAT Voice] Transcription skipped:', err);
        if (!voiceMountedRef.current) return;
        if (cleanOriginalFallback) {
          setTranscriptText(cleanOriginalFallback);
        }
      } finally {
        if (voiceMountedRef.current) {
          setTranscribing(false);
        }
      }
    },
    [
      cleanOriginalFallback,
      effectiveTranslating,
      isUploadedAudioSrc,
      onRequestTranslate,
      propMimeType,
      safeSrc,
      targetLanguage,
      targetLanguageName,
    ]
  );

  // Automatically transcribe & translate incoming voice notes into recipient's selected language after upload completes
  useEffect(() => {
    if (isMine || !autoTranslateIncoming || !isUploadedAudioSrc || !messageId || !onRequestTranslate) {
      return;
    }
    if (cachedTranslation || translatingExternal || translationErrorExternal) {
      return;
    }
    const reqKey = `${messageId}::${(targetLanguage || 'en').toLowerCase()}`;
    if (autoRequestedKeyRef.current === reqKey) return;
    autoRequestedKeyRef.current = reqKey;
    setPanelCollapsed(false);
    void Promise.resolve(onRequestTranslate(false)).catch(() => {
      // Non-blocking: never surface transcription failure banners on short voice notes
    });
  }, [
    autoTranslateIncoming,
    cachedTranslation,
    isMine,
    isUploadedAudioSrc,
    messageId,
    onRequestTranslate,
    targetLanguage,
    translatingExternal,
    translationErrorExternal,
  ]);

  // Strictly driven by real audio play, timeupdate, pause, and ended events
  const progressRatio =
    duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  return (
    <div className="w-full min-w-[184px] max-w-[252px] select-none">
      <div className="flex items-center gap-2 sm:gap-2.5">
        <audio
          ref={audioRef}
          src={safeSrc || undefined}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = readAudioElementFiniteDuration(e.currentTarget);
            if (d > 0) updateResolvedDuration(d);
          }}
          onDurationChange={(e) => {
            const d = readAudioElementFiniteDuration(e.currentTarget);
            if (d > 0) updateResolvedDuration(d);
          }}
          onCanPlay={(e) => {
            const d = readAudioElementFiniteDuration(e.currentTarget);
            if (d > 0) updateResolvedDuration(d);
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            const d = readAudioElementFiniteDuration(el);
            if (d > 0) updateResolvedDuration(d);
            setCurrentTime(el.currentTime);
          }}
          onPlay={() => {
            beginVoiceNotePlayback(instanceIdRef.current);
            setPlaying(true);
          }}
          onPause={(e) => {
            if (!e.currentTarget.ended) {
              endVoiceNotePlayback(instanceIdRef.current);
              setPlaying(false);
            }
          }}
          onEnded={(e) => {
            const el = e.currentTarget;
            const finalDur =
              readAudioElementFiniteDuration(el) ||
              Math.max(durationRef.current, Number.isFinite(el.currentTime) ? el.currentTime : 0);
            if (finalDur > 0) {
              durationRef.current = finalDur;
              if (safeSrc) {
                VOICE_DURATION_CACHE.set(safeSrc, finalDur);
              }
              setDuration(finalDur);
            }
            setPlaying(false);
            setCurrentTime(0);
            endVoiceNotePlayback(instanceIdRef.current);
          }}
          onError={() => {
            endVoiceNotePlayback(instanceIdRef.current);
            setPlaying(false);
            setAudioLoadError('Audio could not load. Tap Retry to refresh.');
          }}
          className="hidden"
        />

        {/* Compact Play / Pause Control */}
        <button
          type="button"
          onClick={(ev) => {
            ev.stopPropagation();
            togglePlay();
          }}
          aria-label={playing ? 'Pause voice note' : 'Play voice note'}
          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] ${
            isMine
              ? 'bg-[#0284C7] hover:bg-[#0369A1] text-white shadow-[0_2px_8px_rgba(2,132,199,0.28)]'
              : 'bg-[#0284C7]/15 hover:bg-[#0284C7]/25 dark:bg-[#38BDF8]/20 dark:hover:bg-[#38BDF8]/30 text-[#0284C7] dark:text-[#7DD3FC]'
          }`}
        >
          {playing ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        {/* Sleek ECG Heartbeat Waveform / Progress Scrubber + Compact Duration & Timestamp Row */}
        <div className="flex-1 min-w-0">
          <div className="relative h-7 flex items-center">
            <PkEcgWaveform
              variant="playback"
              progressRatio={progressRatio}
              active={playing}
              seed={src}
              isMine={isMine}
            />
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 1}
              step={0.01}
              value={Math.min(currentTime, duration > 0 ? duration : 1)}
              onClick={(ev) => ev.stopPropagation()}
              onChange={(e) => {
                const t = Number(e.target.value);
                setCurrentTime(t);
                if (audioRef.current && duration > 0) {
                  try {
                    audioRef.current.currentTime = t;
                  } catch {
                    // ignore seek error
                  }
                }
              }}
              aria-label="Seek voice message"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>

          <div className="mt-1 flex items-center justify-between gap-2 text-[10.5px] leading-none text-[#334155] dark:text-sky-200/85 tabular-nums">
            <div className="flex items-center gap-1.5 shrink-0">
              <AudioLines
                className={`w-3.5 h-3.5 shrink-0 ${
                  playing
                    ? 'text-[#0284C7] dark:text-[#38BDF8] animate-pulse'
                    : 'text-[#0284C7]/85 dark:text-[#7DD3FC]'
                }`}
                aria-hidden="true"
              />
              <span className="font-semibold text-[#000000]/85 dark:text-sky-100">
                {playing || currentTime > 0 ? formatVoiceSeconds(currentTime) : formatVoiceSeconds(duration)}
              </span>
              <button
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation();
                  cycleRate();
                }}
                className="px-1 py-0.5 rounded bg-[#0284C7]/12 dark:bg-white/12 text-[9.5px] font-bold text-[#0369A1] dark:text-[#7DD3FC] hover:bg-[#0284C7]/20 transition-colors"
                title="Playback speed"
                aria-label={`Playback speed ${rate}x`}
              >
                {rate}x
              </button>
              <button
                type="button"
                disabled={effectiveTranslating}
                onClick={(ev) => {
                  ev.stopPropagation();
                  if (cachedTranslation || transcriptText) {
                    setPanelCollapsed((prev) => !prev);
                  } else {
                    void handleTranscribeVoiceNote(true);
                  }
                }}
                className="p-0.5 rounded text-[#0369A1]/80 dark:text-[#7DD3FC]/85 hover:text-[#0284C7] dark:hover:text-white transition-colors disabled:opacity-50"
                title={
                  cachedTranslation || transcriptText
                    ? panelCollapsed
                      ? 'Show translation & transcript'
                      : 'Hide translation & transcript'
                    : `Translate voice note to ${resolvedTargetLangName}`
                }
                aria-label={
                  cachedTranslation || transcriptText
                    ? panelCollapsed
                      ? 'Show translation & transcript'
                      : 'Hide translation & transcript'
                    : `Translate voice note to ${resolvedTargetLangName}`
                }
              >
                {effectiveTranslating ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Languages className="w-3 h-3" />
                )}
              </button>
            </div>
            {(timestampLabel || metaTrailing) && (
              <div className="flex items-center gap-1 shrink-0 text-[10.5px] text-[#475569] dark:text-sky-200/80">
                {timestampLabel && <span>{timestampLabel}</span>}
                {metaTrailing}
              </div>
            )}
          </div>
        </div>
      </div>

      {audioLoadError && (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-rose-600 dark:text-rose-300">
          <span className="truncate">{audioLoadError}</span>
          <button
            type="button"
            disabled={refreshingAudioUrl}
            onClick={(ev) => {
              ev.stopPropagation();
              void refreshAndReplayVoiceUrl(true);
            }}
            className="px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-700 text-white font-semibold shrink-0 disabled:opacity-60"
          >
            {refreshingAudioUrl ? 'Loading...' : 'Retry'}
          </button>
        </div>
      )}

      {/* Voice Note Transcription & 130-Language Translation Panel (Original audio + originalText fallback preserved) */}
      {!panelCollapsed &&
        (effectiveTranslating || cachedTranslation || transcriptText) && (
          <div className="mt-1.5 pt-1.5 border-t border-sky-900/10 dark:border-white/10 text-[11.5px] leading-snug text-[#000000] dark:text-sky-100 space-y-1 select-text">
            {effectiveTranslating && !cachedTranslation && (
              <p className="inline-flex items-center gap-1.5 text-[11px] text-[#0369A1] dark:text-sky-200">
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                <span>Translating voice note to {resolvedTargetLangName}...</span>
              </p>
            )}

            {cachedTranslation && (() => {
              const originalLine = (
                cachedTranslation.transcript ||
                cleanOriginalFallback ||
                ''
              ).trim();
              const translatedLine = (
                cachedTranslation.translatedText ||
                cleanOriginalFallback ||
                ''
              ).trim();
              const displayLine = effectiveShowOriginal
                ? originalLine || translatedLine
                : translatedLine || originalLine;
              const isDisplayRtl = !effectiveShowOriginal && isRtlLanguage(resolvedTargetLang);
              const sourceLabel =
                cachedTranslation.detectedLanguageName ||
                cachedTranslation.sourceLanguage ||
                'Detected';
              const targetLabel = resolvedTargetLangName;

              return (
                <div className="space-y-1">
                  <p
                    dir={isDisplayRtl ? 'rtl' : 'auto'}
                    className="whitespace-pre-wrap break-words text-[12px] leading-relaxed"
                  >
                    {displayLine}
                  </p>
                  {cachedTranslation.clarificationNeeded && cachedTranslation.clarificationPrompt && (
                    <p className="text-[10.5px] text-amber-700 dark:text-amber-300">
                      {cachedTranslation.clarificationPrompt}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10.5px] text-[#475569] dark:text-sky-200/80">
                    <span className="truncate font-medium">
                      {cachedTranslation.supported === false
                        ? 'Original transcript'
                        : `${sourceLabel} → ${targetLabel}`}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          if (onToggleShowOriginal) {
                            onToggleShowOriginal();
                          } else {
                            setLocalShowOrig((v) => !v);
                          }
                        }}
                        className="underline font-semibold text-[#0369A1] dark:text-[#7DD3FC] hover:opacity-85"
                      >
                        {effectiveShowOriginal ? 'Show Translated' : 'Show Original'}
                      </button>
                      {onPlayTranslatedTts && !effectiveShowOriginal && translatedLine && (
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onPlayTranslatedTts(translatedLine, messageId);
                          }}
                          className="inline-flex items-center gap-0.5 font-semibold text-[#0369A1] dark:text-[#7DD3FC] hover:underline"
                          title="Read translated text aloud"
                        >
                          <Volume2 className="w-3 h-3" />
                          <span>{isPlayingTts ? 'Playing...' : 'Listen'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {!cachedTranslation && transcriptText && (
              <p dir="auto" className="whitespace-pre-wrap break-words">
                {transcriptText}
              </p>
            )}
          </div>
        )}
    </div>
  );
}

function PkReadReceiptTick({ isDelivered = false, isSeen }: { isDelivered?: boolean; isSeen: boolean }) {
  if (isSeen) {
    return (
      <span
        title="Read"
        aria-label="Read by recipient"
        className="inline-flex items-center shrink-0 text-[#0284C7] dark:text-[#38BDF8]"
      >
        <CheckCheck className="w-[15px] h-[15px] stroke-[2.3]" />
      </span>
    );
  }
  if (isDelivered) {
    return (
      <span
        title="Delivered"
        aria-label="Delivered to recipient"
        className="inline-flex items-center shrink-0 text-[#667781] dark:text-[#8696A0]"
      >
        <CheckCheck className="w-[15px] h-[15px] stroke-[2.1]" />
      </span>
    );
  }
  return (
    <span
      title="Sent"
      aria-label="Sent to server"
      className="inline-flex items-center shrink-0 text-[#667781] dark:text-[#8696A0]"
    >
      <Check className="w-[14px] h-[14px] stroke-[2.2]" />
    </span>
  );
}

interface ChatListStatusRingInfo {
  authorUid: string;
  totalCount: number;
  unseenCount: number;
  hasUnseen: boolean;
}

function ChatListAvatarWithStatusRing({
  src,
  name,
  blocked = false,
  isOnline = false,
  statusInfo,
  size = 'md',
  onOpenStatus,
}: {
  src?: string;
  name: string;
  blocked?: boolean;
  isOnline?: boolean;
  statusInfo?: ChatListStatusRingInfo | null;
  size?: 'sm' | 'md';
  onOpenStatus?: () => void;
}) {
  const hasActiveStatus = Boolean(!blocked && statusInfo && statusInfo.totalCount > 0);
  const count = hasActiveStatus ? Math.min(statusInfo!.totalCount, 12) : 0;
  const unseenCount = hasActiveStatus ? Math.min(statusInfo!.unseenCount, count) : 0;

  // Fixed outer slot guarantees zero horizontal/vertical shift between ringed and unringed rows
  const boxSize = size === 'sm' ? 40 : 52;
  const center = boxSize / 2;
  const radius = size === 'sm' ? 18.75 : 24.5;
  const strokeWidth = size === 'sm' ? 2.1 : 2.5;
  const circumference = 2 * Math.PI * radius;
  const gap = count > 1 ? (size === 'sm' ? 3.5 : 4.5) : 0;
  const segLen = count > 0 ? Math.max(5, (circumference - gap * count) / count) : circumference;

  const avatarEl = (
    <UserAvatar
      src={src}
      name={name}
      blocked={blocked}
      size={size}
      className={
        size === 'sm'
          ? hasActiveStatus
            ? '!w-[32px] !h-[32px] ring-[1.5px] ring-white dark:ring-[#111B21]'
            : '!w-[36px] !h-[36px]'
          : hasActiveStatus
            ? '!w-[42px] !h-[42px] ring-[2px] ring-white dark:ring-[#111B21]'
            : '!w-[48px] !h-[48px]'
      }
    />
  );

  const onlineDot = !blocked ? (
    <span
      aria-label={isOnline ? 'Online' : 'Offline'}
      title={isOnline ? 'Online' : 'Offline'}
      className={`pointer-events-none absolute ${
        size === 'sm' ? 'bottom-0 right-0 w-2.5 h-2.5' : 'bottom-0.5 right-0.5 w-3 h-3'
      } rounded-full border-2 border-white dark:border-[#111B21] shadow-xs ${
        isOnline ? 'bg-[#38BDF8]' : 'bg-slate-400'
      }`}
    />
  ) : null;

  if (!hasActiveStatus) {
    return (
      <div
        className={`relative flex items-center justify-center shrink-0 ${
          size === 'sm' ? 'w-[40px] h-[40px]' : 'w-[52px] h-[52px]'
        }`}
      >
        {avatarEl}
        {onlineDot}
      </div>
    );
  }

  const gradId = `pk-chat-frost-ring-${size}`;

  return (
    <button
      type="button"
      data-status-ring={statusInfo?.hasUnseen ? 'unseen' : 'viewed'}
      onClick={(ev) => {
        ev.stopPropagation();
        onOpenStatus?.();
      }}
      onKeyDown={(ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.stopPropagation();
        }
      }}
      aria-label={`View ${name}'s active status`}
      title={`View ${name}'s active status`}
      className={`relative rounded-full flex items-center justify-center shrink-0 bg-sky-100/40 dark:bg-sky-900/25 backdrop-blur-md transition-transform hover:scale-[1.04] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8] ${
        size === 'sm' ? 'w-[40px] h-[40px]' : 'w-[52px] h-[52px]'
      }`}
    >
      <svg
        className={`pointer-events-none absolute inset-0 -rotate-90 ${
          statusInfo?.hasUnseen ? 'drop-shadow-[0_0_5px_rgba(56,189,248,0.55)]' : ''
        }`}
        width={boxSize}
        height={boxSize}
        viewBox={`0 0 ${boxSize} ${boxSize}`}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#BAE6FD" />
            <stop offset="50%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#0284C7" />
          </linearGradient>
        </defs>
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="rgba(224, 242, 254, 0.55)"
          strokeWidth={strokeWidth + 1.2}
        />
        {Array.from({ length: count }).map((_, idx) => {
          const isUnseen = idx >= count - unseenCount;
          const offset = -(idx * (segLen + gap));
          return (
            <circle
              key={idx}
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke={isUnseen ? `url(#${gradId})` : 'rgba(125, 211, 252, 0.48)'}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={`${segLen} ${circumference}`}
              strokeDashoffset={offset}
            />
          );
        })}
      </svg>
      {avatarEl}
      {onlineDot}
    </button>
  );
}

export function ChatWorkspace() {
  const {
    activeScreen,
    setActiveScreen,
    supabaseUser,
    isAdminUser,
    userAccount,
    userProfile,
    profileMedia,
    profileMediaCache,
    linkPhoneForDiscovery,
    blockUserByUid,
    unblockUserByUid,
    directoryProfiles,
    contacts,
    directChats,
    groupChats,
    messages,
    translations,
    voiceTranslationPendingKeys,
    voiceTranslationErrors,
    translateVoiceMessage,
    worldLanguages,
    activeChatId,
    setActiveChat,
    addContact,
    saveOrUpdateContact,
    toggleBlockContact,
    reportContact,
    incomingContactRequests,
    outgoingContactRequests,
    lookupUserByPhone,
    sendContactRequest,
    respondToContactRequest,
    selectedCountry,
    startDirectChat,
    createGroupChat,
    sendMessage,
    retryFailedMessage,
    editMessage,
    deleteMessage,
    deleteMessageForMe,
    deletedForMeIds,
    markMessageRead,
    setTypingStatus,
    setChatActivity,
    onlineUserIds,
    lastSeenByUid,
    chatActivities,
    offlineOutboxCount,
    flushOfflineOutbox,
    userSettings,
    wallpapers,
    languagePref,
    disasterAlerts,
    disasterFeedErrors,
    disasterAlertsLastCheckedAt,
    disasterAlertsRefreshing,
    disasterApiUnreachable,
    detectedNetworkCountry,
    alertCountrySelection,
    setAlertCountrySelection,
    activeAlertScope,
    refreshDisasterAlerts,
    consentedLocation,
    sosAlerts,
    emergencyContacts,
    subscription,
    notifications,
    markNotificationRead,
    scheduledPosts,
    schedulePKPost,
    cancelScheduledPost,
    statuses,
    createStatusUpdate,
    sharePhotoToManyContacts,
    intentionalDataOff,
    appLanguage,
    userDob: contextUserDob,
    acknowledgeSosEmergencyMessage,
  } = usePkChat();

  const [lightBrandTheme, setLightBrandThemeState] = useState<LightBrandTheme>(() =>
    getLightBrandTheme()
  );
  const [, setWallpaperFitState] = useState<WallpaperFitMode>(() =>
    getWallpaperFitMode()
  );
  const [showChatHeaderMenu, setShowChatHeaderMenu] = useState(false);
  const chatHeaderMenuRef = useRef<HTMLDivElement | null>(null);
  const [rtdbPartnerTyping, setRtdbPartnerTyping] = useState(false);
  const [rtdbPartnerPresence, setRtdbPartnerPresence] = useState<{
    online: boolean;
    lastSeenMs: number | null;
  } | null>(null);
  const [micDragOffsetX, setMicDragOffsetX] = useState(0);
  const [micDragOffsetY, setMicDragOffsetY] = useState(0);
  const micPointerStartXRef = useRef<number | null>(null);
  const micPointerStartYRef = useRef<number | null>(null);
  const micPointerDownAtRef = useRef<number>(0);
  const micHoldActiveRef = useRef<boolean>(false);

  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [qrModalTab, setQrModalTab] = useState<QrModalInitialTab | null>(null);
  const [schedPostType, setSchedPostType] = useState<'chat_wish' | 'status'>('chat_wish');
  const [schedMessage, setSchedMessage] = useState('');
  const [schedEmoji, setSchedEmoji] = useState('🎉');
  const [schedWishDate, setSchedWishDate] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [schedError, setSchedError] = useState<string | null>(null);
  const [schedAiBusy, setSchedAiBusy] = useState(false);
  const [schedSelectedFestival, setSchedSelectedFestival] = useState('fest_global_newyear');

  const broadcastPresets = useMemo(
    () => getUniversalBroadcastPresets(),
    []
  );

  const statusGroups = useMemo(
    () => groupStatusesByAuthor(statuses || [], userProfile?.uid || ''),
    [statuses, userProfile?.uid]
  );

  const activeStatusByUid = useMemo(() => {
    const map = new Map<string, ChatListStatusRingInfo>();
    const myUid = userProfile?.uid || '';
    if (myUid && statusGroups.myStatuses.length > 0) {
      map.set(myUid, {
        authorUid: myUid,
        totalCount: statusGroups.myStatuses.length,
        unseenCount: statusGroups.myStatuses.length,
        hasUnseen: true,
      });
    }
    for (const grp of statusGroups.recentGroups) {
      map.set(grp.userId, {
        authorUid: grp.userId,
        totalCount: grp.statuses.length,
        unseenCount: grp.unseenCount,
        hasUnseen: grp.hasUnseen,
      });
    }
    for (const grp of statusGroups.viewedGroups) {
      if (!map.has(grp.userId)) {
        map.set(grp.userId, {
          authorUid: grp.userId,
          totalCount: grp.statuses.length,
          unseenCount: 0,
          hasUnseen: false,
        });
      }
    }
    return map;
  }, [statusGroups, userProfile?.uid]);

  const openAuthorStatusViewer = useCallback(
    (authorUid: string, returnScreen: 'chat_list' | 'individual_chat' | 'group_chat' = 'chat_list') => {
      if (!authorUid) return;
      try {
        window.sessionStorage.setItem('pkchat_pending_status_author_uid', authorUid);
        window.sessionStorage.setItem('pkchat_status_return_screen', returnScreen);
      } catch {
        // Non-fatal storage restriction
      }
      window.dispatchEvent(
        new CustomEvent('pkchat-open-status-author', {
          detail: { authorUid, returnScreen },
        })
      );
      setActiveScreen('status_updates');
    },
    [setActiveScreen]
  );

  const [chatFilter, setChatFilter] = useState<'all' | 'unread' | 'direct' | 'groups'>('all');
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [messageInput, setMessageInput] = useState('');
  useAppI18n();
  const [showOriginalMap, setShowOriginalMap] = useState<Record<string, boolean>>({});
  const [globalShowOriginal, setGlobalShowOriginal] = useState(
    languagePref?.defaultViewMode === 'original'
  );
  const [showStickers, setShowStickers] = useState(false);
  const [emojiPickerTab, setEmojiPickerTab] = useState<
    'emojis' | '3d' | 'soundmojis' | 'stickers' | 'occasions' | 'fonts'
  >('emojis');
  const [pkMomentSendMode, setPkMomentSendMode] = useState<'normal' | 'animated'>('animated');
  const [sendAsStickerEmojiMode, setSendAsStickerEmojiMode] = useState(false);
  // Independent 2-second 3D water pouring / sliding layer inside the chat box (never canceled by subsequent messages)
  const [chatBoxWaterEffect, setChatBoxWaterEffect] = useState<{ id: string } | null>(null);
  const waterEffectTimerRef = useRef<number | null>(null);
  // Lifelike 3D Plane flight & landing state inside chat box
  const [planeFlightOverlay, setPlaneFlightOverlay] = useState<{
    id: string;
    mode: 'sender_takeoff' | 'recipient_landing';
    messageId?: string;
  } | null>(null);
  const planeOverlayTimerRef = useRef<number | null>(null);
  const [landedPlaneIds, setLandedPlaneIds] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.sessionStorage.getItem('pkchat_landed_planes_v1');
      if (raw) return JSON.parse(raw) as Record<string, boolean>;
    } catch {
      // Ignore storage errors
    }
    return {};
  });
  const markPlaneMessageLanded = useCallback((messageId: string) => {
    setLandedPlaneIds((prev) => {
      if (prev[messageId]) return prev;
      const next = { ...prev, [messageId]: true };
      try {
        window.sessionStorage.setItem('pkchat_landed_planes_v1', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);
  const [composerEmojiLang, setComposerEmojiLang] = useState<string>(() => {
    try {
      return window.localStorage.getItem('pkchat_composer_emoji_lang_v1') || 'en';
    } catch {
      return 'en';
    }
  });
  const [globeLangSidebarOpen, setGlobeLangSidebarOpen] = useState(false);
  const globeHoldTimerRef = useRef<number | null>(null);
  const globeHoldTriggeredRef = useRef<boolean>(false);
  const globeLanguageOptions = useMemo(
    () =>
      getGlobeLanguageOptions(
        userAccount?.phoneNumber || userAccount?.countryDialCode,
        userProfile?.countryCode || selectedCountry?.code
      ),
    [
      selectedCountry?.code,
      userAccount?.countryDialCode,
      userAccount?.phoneNumber,
      userProfile?.countryCode,
    ]
  );
  const handleSelectComposerEmojiLang = useCallback((code: string) => {
    setComposerEmojiLang(code);
    setGlobeLangSidebarOpen(false);
    try {
      window.localStorage.setItem('pkchat_composer_emoji_lang_v1', code);
    } catch {
      // Ignore storage restrictions
    }
  }, []);
  const playedReceiverAmbientIdsRef = useRef<Set<string>>(
    (() => {
      try {
        const raw = window.sessionStorage.getItem('pkchat_played_ambient_v1');
        if (raw) return new Set(JSON.parse(raw) as string[]);
      } catch {
        // Ignore storage errors
      }
      return new Set<string>();
    })()
  );
  const [activeEmojiCategory, setActiveEmojiCategory] = useState<WhatsAppEmojiCategoryId>('smileys');
  const [emojiSearchQuery, setEmojiSearchQuery] = useState('');
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());
  const [savedEmojiSkinTones, setSavedEmojiSkinTones] = useState<Record<string, string>>(() =>
    loadSavedEmojiSkinTones()
  );
  const [skinTonePickerTarget, setSkinTonePickerTarget] = useState<{
    baseEmoji: string;
    mode: 'insert' | 'send';
  } | null>(null);
  const emojiHoldTimerRef = useRef<number | null>(null);
  const emojiHoldTriggeredRef = useRef<boolean>(false);
  const handleBackspaceMessageInput = useCallback(() => {
    setMessageInput((prev) => {
      if (!prev) return '';
      if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
        try {
          const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
          const parts = Array.from(seg.segment(prev), (s) => s.segment);
          parts.pop();
          return parts.join('');
        } catch {
          // fallback below
        }
      }
      const chars = Array.from(prev);
      chars.pop();
      return chars.join('');
    });
  }, []);
  const [sharedChatTheme, setSharedChatTheme] = useState<RtdbSharedChatTheme | null>(null);
  const [localChatThemes, setLocalChatThemes] = useState<Record<string, ChatThemeConfig>>(() =>
    loadLocalChatThemes()
  );
  const [messageMetaMap, setMessageMetaMap] = useState<Record<string, RtdbMessageMeta>>({});
  const [chatSettings, setChatSettings] = useState<RtdbChatSettings>({});
  const [mutedChatIds, setMutedChatIds] = useState<string[]>(() => loadMutedChatIds());
  const [lockedChatIds, setLockedChatIds] = useState<string[]>(() => loadLockedChatIds());
  const [showLockedChatsFolder, setShowLockedChatsFolder] = useState(false);
  const [starredMessageIds, setStarredMessageIds] = useState<string[]>(() => loadStarredMessageIds());
  const [activeEffectOverlay, setActiveEffectOverlay] = useState<{
    id: string;
    type: FullScreenEffectType;
    emoji: string;
  } | null>(null);
  const effectOverlayTimerRef = useRef<number | null>(null);
  const [showChatThemeModal, setShowChatThemeModal] = useState(false);
  const [chatThemeScope, setChatThemeScope] = useState<'self' | 'everyone'>('everyone');
  const [chatThemeBusy, setChatThemeBusy] = useState(false);
  const themePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [showContactInfoModal, setShowContactInfoModal] = useState(false);
  const [contactProfileTarget, setContactProfileTarget] = useState<{
    uid?: string;
    name: string;
    phone?: string;
    avatar?: string;
    about?: string;
    country?: string;
    isOnline?: boolean;
    isGroup?: boolean;
    memberCount?: number;
    fromChatHeader?: boolean;
  } | null>(null);
  const [contactProfileLoading, setContactProfileLoading] = useState(false);

  const openContactInfoProfile = (target: {
    uid?: string;
    name: string;
    phone?: string;
    avatar?: string;
    about?: string;
    country?: string;
    isOnline?: boolean;
    isGroup?: boolean;
    memberCount?: number;
    fromChatHeader?: boolean;
  }) => {
    const matchedSaved = target.uid
      ? contacts.find((c) => c.contactUid === target.uid)
      : undefined;
    const matchedDir = target.uid
      ? directoryProfiles.find((p) => p.uid === target.uid)
      : undefined;
    const initialPhone = target.phone || matchedSaved?.phoneMasked || '';
    const initialAvatar =
      target.avatar ||
      (target.uid ? profileMediaCache[target.uid]?.avatarDataUrl : '') ||
      matchedDir?.avatarUrl ||
      '';
    const initialAbout =
      target.about ||
      (target.uid ? profileMediaCache[target.uid]?.about : '') ||
      matchedDir?.about ||
      '';
    const initialCountry = target.country || matchedSaved?.country || matchedDir?.country || '';

    setContactProfileTarget({
      ...target,
      phone: initialPhone || undefined,
      avatar: initialAvatar || undefined,
      about: initialAbout || undefined,
      country: initialCountry || undefined,
    });
    setShowContactInfoModal(true);

    if (!target.isGroup && (target.uid || initialPhone)) {
      setContactProfileLoading(true);
      void fetchProfileFromSupabase({
        uid: target.uid,
        phoneNumber: initialPhone || undefined,
      })
        .then((remote) => {
          if (!remote) return;
          setContactProfileTarget((prev) => {
            if (!prev) return prev;
            if (target.uid && prev.uid && prev.uid !== target.uid) return prev;
            return {
              ...prev,
              name: remote.displayName || prev.name,
              phone: remote.phoneNumber || prev.phone,
              avatar: remote.avatarUrl || prev.avatar,
              about: remote.about || remote.statusMessage || prev.about,
              country: remote.country || prev.country,
            };
          });
        })
        .finally(() => {
          setContactProfileLoading(false);
        });
    } else {
      setContactProfileLoading(false);
    }
  };
  const [showMediaDocsModal, setShowMediaDocsModal] = useState(false);
  const [mediaDocsTab, setMediaDocsTab] = useState<'media' | 'links' | 'docs'>('media');
  const [showInChatSearch, setShowInChatSearch] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState('');
  const [showDisappearingModal, setShowDisappearingModal] = useState(false);
  const [showPollModal, setShowPollModal] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [swipeState, setSwipeState] = useState<{ msgId: string; offsetX: number } | null>(null);
  const swipeStartXRef = useRef<{
    msgId: string;
    x: number;
    y: number;
    lockedAxis: 'x' | 'y' | null;
    thresholdNotified: boolean;
  } | null>(null);
  const [highlightedReplyMsgId, setHighlightedReplyMsgId] = useState<string | null>(null);
  const highlightReplyTimerRef = useRef<number | null>(null);
  const [activeOccasionOverlay, setActiveOccasionOverlay] = useState<{
    id: string;
    occasion: DetectedOccasion;
  } | null>(null);
  const occasionOverlayTimerRef = useRef<number | null>(null);
  const lastOccasionFxRef = useRef<{ key: string; ts: number } | null>(null);
  const [miniEmojiShower, setMiniEmojiShower] = useState<{
    id: string;
    emojis: string[];
    mode: 'sender_top_down' | 'recipient_rise_then_fall';
  } | null>(null);
  const miniEmojiTimerRef = useRef<number | null>(null);
  const [deleteDialogMsg, setDeleteDialogMsg] = useState<ChatMessage | null>(null);
  const [showTanglishCards, setShowTanglishCards] = useState(false);
  const [showTajTributeModal, setShowTajTributeModal] = useState(false);
  const [fontStyle, setFontStyle] = useState<FontStyleOption>('normal');
  const [chatAnimation, setChatAnimation] = useState<ChatAnimationType>(null);
  const [animatedGreetingText, setAnimatedGreetingText] = useState<string | null>(null);
  const animationTimerRef = useRef<number | null>(null);
  const lastAnimatedMsgIdRef = useRef<string | null>(null);
  const autoOpenedChatRef = useRef<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [forwardMsg, setForwardMsg] = useState<ChatMessage | null>(null);
  const [decryptedCache, setDecryptedCache] = useState<Record<string, string>>({});
  useEffect(() => {
    setDecryptedCache({});
  }, [userProfile?.uid]);
  const [chatActionError, setChatActionError] = useState<string | null>(null);
  const [chatSecurityToast, setChatSecurityToast] = useState<string | null>(null);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);

  // Home / Chat List In-App Phone Link widget (localStorage + Supabase)
  const [homePhoneInput, setHomePhoneInput] = useState('');
  const [homePhoneDial, setHomePhoneDial] = useState(selectedCountry.dialCode || '+94');
  const [homePhoneBusy, setHomePhoneBusy] = useState(false);
  const [homePhoneStatus, setHomePhoneStatus] = useState<string | null>(null);
  const [editingChatListPhone, setEditingChatListPhone] = useState(false);

  // Voice note recording state (hands-free lock + pause/resume + pre-send audio preview)
  const [recording, setRecording] = useState(false);
  const [recordLocked, setRecordLocked] = useState(false);
  const [recordingPaused, setRecordingPaused] = useState(false);
  const [recordElapsedSec, setRecordElapsedSec] = useState(0);
  const [pendingVoiceNote, setPendingVoiceNote] = useState<{
    blob: Blob;
    url: string;
    durationSec: number;
  } | null>(null);
  const recordElapsedRef = useRef(0);
  const recordCancelledRef = useRef(false);
  const recordAutoSendRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const voicePreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [voicePlaybackSpeed, setVoicePlaybackSpeed] = useState<1 | 1.5 | 2>(1);
  const [voicePreviewPlaying, setVoicePreviewPlaying] = useState(false);
  const [voicePreviewProgress, setVoicePreviewProgress] = useState(0);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [longPressMsgId, setLongPressMsgId] = useState<string | null>(null);
  const [expandedReactionPickerMsgId, setExpandedReactionPickerMsgId] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef<boolean>(false);
  const micStreamRef = useRef<MediaStream | null>(null);
  const isMountedRef = useRef(true);
  const voiceStartTokenRef = useRef(0);
  const [burnAfterSeconds, setBurnAfterSeconds] = useState<0 | 30 | 300 | 3600>(0);

  useEffect(() => {
    if (!recording) {
      setRecordElapsedSec(0);
      setRecordingPaused(false);
      recordElapsedRef.current = 0;
      return;
    }
    if (recordingPaused) return;
    const id = window.setInterval(() => {
      recordElapsedRef.current += 1;
      setRecordElapsedSec(recordElapsedRef.current);
    }, 1000);
    return () => window.clearInterval(id);
  }, [recording, recordingPaused]);

  useEffect(() => {
    if (voicePreviewAudioRef.current) {
      voicePreviewAudioRef.current.playbackRate = voicePlaybackSpeed;
    }
  }, [voicePlaybackSpeed, pendingVoiceNote]);

  useEffect(() => {
    setVoicePreviewPlaying(false);
    setVoicePreviewProgress(0);
    endVoiceNotePlayback('pk_voice_preview');
  }, [pendingVoiceNote]);

  // Smooth 60fps ECG progress for pre-send voice note preview (handles WebM Infinity duration cleanly)
  useEffect(() => {
    if (!voicePreviewPlaying) return;
    let rafId: number | null = null;
    const tick = () => {
      const el = voicePreviewAudioRef.current;
      if (el && !el.paused && !el.ended) {
        const elDur = readAudioElementFiniteDuration(el);
        const totalDur = elDur > 0 ? elDur : Math.max(0.5, pendingVoiceNote?.durationSec || 0);
        if (totalDur > 0) {
          setVoicePreviewProgress(Math.max(0, Math.min(1, el.currentTime / totalDur)));
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [voicePreviewPlaying, pendingVoiceNote?.durationSec]);

  useEffect(() => {
    return () => {
      endVoiceNotePlayback('pk_voice_preview');
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        recordCancelledRef.current = true;
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore cleanup stop errors
        }
      }
      micStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      micStreamRef.current = null;
      secureShredMediaObjectUrl(pendingVoiceNote?.url);
    };
  }, [pendingVoiceNote]);

  // Add/Edit Contact, Phone Discovery & Create Group modals
  const [showAddContact, setShowAddContact] = useState(false);
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [editingContactUid, setEditingContactUid] = useState<string | null>(null);
  const [newContactName, setNewContactName] = useState('');
  const [newContactDialCode, setNewContactDialCode] = useState(selectedCountry.dialCode || '+94');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [newContactCountry, setNewContactCountry] = useState(selectedCountry.name || COUNTRIES[0].name);
  const [newContactLang, setNewContactLang] = useState('ta');
  const [contactFormError, setContactFormError] = useState<string | null>(null);
  const [contactSaveBusy, setContactSaveBusy] = useState(false);
  const [lookupDialCode, setLookupDialCode] = useState(selectedCountry.dialCode || '+94');
  const [lookupPhoneInput, setLookupPhoneInput] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupMatch, setLookupMatch] = useState<PhoneDirectoryEntry | null>(null);
  const [lookupSearched, setLookupSearched] = useState(false);
  const [requestStatusMsg, setRequestStatusMsg] = useState<string | null>(null);
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [selectedGroupMembers, setSelectedGroupMembers] = useState<string[]>([]);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const chatSearchInputRef = useRef<HTMLInputElement | null>(null);
  const messageInputRef = useRef<HTMLInputElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [scrolledUpNewCount, setScrolledUpNewCount] = useState(0);
  const prevActiveMsgCountRef = useRef(0);
  const [unreadDividerInfo, setUnreadDividerInfo] = useState<{
    chatId: string;
    firstUnreadMsgId: string;
    count: number;
  } | null>(null);
  const unreadDividerCapturedChatRef = useRef<string | null>(null);
  const markedReadIdsRef = useRef<Set<string>>(new Set());

  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showSafetyNumberModal, setShowSafetyNumberModal] = useState(false);
  const [attachModalMode, setAttachModalMode] = useState<ChatAttachModalMode | null>(null);
  const [attachingBusy, setAttachingBusy] = useState(false);
  const [mediaUploadProgress, setMediaUploadProgress] = useState<{
    phase: 'scanning' | 'metadata' | 'uploading';
    fileName: string;
    pct: number;
    loadedBytes: number;
    totalBytes: number;
  } | null>(null);
  const uploadAbortControllerRef = useRef<AbortController | null>(null);
  const sendingComposerRef = useRef(false);
  const [pendingAttachment, setPendingAttachment] = useState<{
    messageType: 'image' | 'document' | 'video';
    mediaName: string;
    mediaMimeType: string;
    mediaPreviewData?: string;
    sizeLabel: string;
    durationLabel?: string;
    requireConsentBlur?: boolean;
  } | null>(null);
  const [revealedConsentMediaIds, setRevealedConsentMediaIds] = useState<string[]>([]);
  const [consentPromptMsg, setConsentPromptMsg] = useState<ChatMessage | null>(null);
  const [officialInboxOpen, setOfficialInboxOpen] = useState(false);
  const [officialGreetingReactions, setOfficialGreetingReactions] = useState<
    Record<string, OfficialGreetingReaction>
  >(() => getStoredOfficialReactions(userProfile?.uid));
  const [officialWelcomeTick, setOfficialWelcomeTick] = useState<number>(0);

  // Hydrate persisted Like 👍 / Heart ❤️ reactions from localStorage & Supabase when user changes or opens chat
  useEffect(() => {
    const uid = userProfile?.uid;
    setOfficialGreetingReactions(getStoredOfficialReactions(uid));
    if (!uid || uid === 'pkchat_local_user') return;
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await getSupabaseClient()
          .from('official_greeting_reactions')
          .select('greeting_id,reaction')
          .eq('user_id', uid);
        if (cancelled || error || !Array.isArray(data)) return;
        setOfficialGreetingReactions((prev) => {
          const merged: Record<string, OfficialGreetingReaction> = { ...prev };
          data.forEach((row) => {
            const gid = String((row as { greeting_id?: string }).greeting_id || '').trim();
            const rx = (row as { reaction?: string }).reaction;
            if (gid && (rx === 'like' || rx === 'heart')) {
              merged[gid] = rx;
            }
          });
          saveStoredOfficialReactions(uid, merged);
          return merged;
        });
      } catch {
        // Gracefully keep localStorage reactions if table migration has not been run yet
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [officialInboxOpen, userProfile?.uid]);

  const [officialOwnerReplies, setOfficialOwnerReplies] = useState<
    Array<{ id: string; wishId: string; wishTitle: string; replyText: string; sentAt: string }>
  >(() => {
    try {
      const raw = window.localStorage.getItem('pkchat_official_owner_replies_v1');
      return raw
        ? (JSON.parse(raw) as Array<{
            id: string;
            wishId: string;
            wishTitle: string;
            replyText: string;
            sentAt: string;
          }>)
        : [];
    } catch {
      return [];
    }
  });
  const [officialWishHeartShower, setOfficialWishHeartShower] = useState<HeartShowerParticle[]>([]);
  const officialWishShowerTimerRef = useRef<number | null>(null);
  const [officialAutoAcks, setOfficialAutoAcks] = useState<Record<string, OfficialAutoAckEntry>>(() =>
    getStoredOfficialAutoAcks(userProfile?.uid)
  );
  const [officialDoveFlightActive, setOfficialDoveFlightActive] = useState(false);
  const officialDoveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setOfficialAutoAcks(getStoredOfficialAutoAcks(userProfile?.uid));
  }, [userProfile?.uid]);

  useEffect(() => {
    if (!officialInboxOpen) return;
    const uid = userProfile?.uid;
    if (hasOfficialDoveFlown(uid)) return;
    markOfficialDoveFlown(uid);
    setOfficialDoveFlightActive(true);
    if (officialDoveTimerRef.current !== null) {
      window.clearTimeout(officialDoveTimerRef.current);
    }
    officialDoveTimerRef.current = window.setTimeout(() => {
      setOfficialDoveFlightActive(false);
      officialDoveTimerRef.current = null;
    }, 2700);
    return () => {
      if (officialDoveTimerRef.current !== null) {
        window.clearTimeout(officialDoveTimerRef.current);
        officialDoveTimerRef.current = null;
      }
    };
  }, [officialInboxOpen, userProfile?.uid]);

  const handleToggleOfficialReaction = useCallback(
    (wishId: string, kind: OfficialGreetingReaction) => {
      const uid = userProfile?.uid;
      const current = officialGreetingReactions[wishId] || null;
      const nextSelection: OfficialGreetingReaction | null = current === kind ? null : kind;

      setOfficialGreetingReactions((prev) => {
        const updated = { ...prev };
        if (nextSelection) {
          updated[wishId] = nextSelection;
        } else {
          delete updated[wishId];
        }
        saveStoredOfficialReactions(uid, updated);
        return updated;
      });
      if (nextSelection) {
        const ackText =
          nextSelection === 'heart'
            ? 'Thank you for your heart! Wishing you peace, love & happiness. 🕊️💙'
            : 'Thank you for your thumbs up! Wishing you a wonderful day ahead. 🕊️💙';
        setOfficialAutoAcks((prev) => {
          const next = {
            ...prev,
            [wishId]: {
              id: `ack_${wishId}_${Date.now()}`,
              greetingId: wishId,
              reaction: nextSelection,
              text: ackText,
              createdAtIso: new Date().toISOString(),
            },
          };
          saveStoredOfficialAutoAcks(uid, next);
          return next;
        });
      }
      if (kind === 'heart' && nextSelection === 'heart') {
        if (officialWishShowerTimerRef.current) {
          window.clearTimeout(officialWishShowerTimerRef.current);
        }
        setOfficialWishHeartShower(createBlueGlassHeartShower(16, `wish_${wishId}`));
        officialWishShowerTimerRef.current = window.setTimeout(() => {
          setOfficialWishHeartShower([]);
          officialWishShowerTimerRef.current = null;
        }, 2150);
      }
      if (uid && uid !== 'pkchat_local_user') {
        void (async () => {
          try {
            if (nextSelection) {
              const { error } = await getSupabaseClient()
                .from('official_greeting_reactions')
                .upsert(
                  {
                    user_id: uid,
                    greeting_id: wishId,
                    reaction: nextSelection,
                    updated_at: new Date().toISOString(),
                  },
                  { onConflict: 'user_id,greeting_id' }
                );
              if (error) {
                console.debug('[PKCHAT Official] reaction upsert skipped:', error.message);
              }
            } else {
              await getSupabaseClient()
                .from('official_greeting_reactions')
                .delete()
                .eq('user_id', uid)
                .eq('greeting_id', wishId);
            }
          } catch {
            // Non-fatal: localStorage persistence already saved reaction
          }
        })();
      }
    },
    [officialGreetingReactions, userProfile?.uid]
  );
  const handleSendOfficialQuickReply = useCallback(
    (wishId: string, wishTitle: string, replyText: 'Same to you' | 'Thanks' | 'Welcome') => {
      const entry = {
        id: `off_reply_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        wishId,
        wishTitle,
        replyText,
        sentAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setOfficialOwnerReplies((prev) => {
        const next = [...prev.slice(-24), entry];
        try {
          window.localStorage.setItem('pkchat_official_owner_replies_v1', JSON.stringify(next));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
    },
    []
  );
  const [emergencyAlertInboxOpen, setEmergencyAlertInboxOpen] = useState(false);
  // Auto-sync alert language with user's "My Language" (unless manually overridden via AlertLanguageDropdown)
  const preferredAlertLangCode: DisasterAlertLanguageCode =
    (appLanguage || userProfile?.preferredLanguage || 'en').trim() || 'en';
  const [emergencyAlertLang, setEmergencyAlertLang] = useState<DisasterAlertLanguageCode>(
    preferredAlertLangCode
  );
  const manualAlertLangOverrideRef = useRef(false);
  useEffect(() => {
    if (!manualAlertLangOverrideRef.current) {
      setEmergencyAlertLang(preferredAlertLangCode);
    }
  }, [preferredAlertLangCode]);

  const handleEmergencyAlertLangChange = useCallback((nextLang: DisasterAlertLanguageCode) => {
    manualAlertLangOverrideRef.current = true;
    setEmergencyAlertLang(nextLang);
  }, []);

  // Temporary pre-release alert preview state (strictly gated behind TEMP_TEST_CHAT_ENABLED)
  const [tempAlertCountryPreset, setTempAlertCountryPreset] =
    useState<TempAlertCountryPreset | null>(null);
  const [tempCountryLiveAlerts, setTempCountryLiveAlerts] = useState<MessengerDisasterAlertItem[]>([]);
  const [tempPreviewLoading, setTempPreviewLoading] = useState(false);
  const [tempPreviewError, setTempPreviewError] = useState<string | null>(null);
  const [tempDrillAlerts, setTempDrillAlerts] = useState<MessengerDisasterAlertItem[]>([]);

  const loadTempCountryPreviewAlerts = useCallback(
    async (preset: TempAlertCountryPreset | null, forceRefresh = false) => {
      if (!TEMP_TEST_CHAT_ENABLED) return;
      if (!preset) {
        setTempCountryLiveAlerts([]);
        setTempPreviewError(null);
        return;
      }
      setTempPreviewLoading(true);
      setTempPreviewError(null);
      try {
        const res = await fetchOfficialDisasters({
          lat: preset.latitude,
          lng: preset.longitude,
          country: preset.country,
          countryCode: preset.code,
          district: preset.city,
          refresh: forceRefresh,
          global: false,
        });
        const mapped = mergeGlobalEmergencyAlerts([], res.alerts || [], 'chat_chronological');
        setTempCountryLiveAlerts(mapped);
      } catch (err) {
        setTempCountryLiveAlerts([]);
        setTempPreviewError(
          err instanceof Error ? err.message : 'Official alert server unreachable for test preview'
        );
      } finally {
        setTempPreviewLoading(false);
      }
    },
    []
  );

  const handleSelectTempAlertCountry = useCallback(
    (preset: TempAlertCountryPreset | null) => {
      if (!TEMP_TEST_CHAT_ENABLED) return;
      setTempAlertCountryPreset(preset);
      void loadTempCountryPreviewAlerts(preset, false);
    },
    [loadTempCountryPreviewAlerts]
  );

  const handleToggleTempDrillAlerts = useCallback(() => {
    if (!TEMP_TEST_CHAT_ENABLED) return;
    setTempDrillAlerts((prev) => {
      if (prev.length > 0) return [];
      return buildTempAlertTestDrillItems();
    });
  }, []);

  const [supabaseDisasterAlerts, setSupabaseDisasterAlerts] = useState<MessengerDisasterAlertItem[]>([]);
  const [emergencyReadVersion, setEmergencyReadVersion] = useState<number>(0);
  const pendingConsentPresetRef = useRef(false);
  const [blockConfirmTarget, setBlockConfirmTarget] = useState<{
    uid: string;
    name: string;
    currentlyBlocked: boolean;
  } | null>(null);
  const [blockBusy, setBlockBusy] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<PkMediaModalItem | null>(null);
  const [sharePhotoTarget, setSharePhotoTarget] = useState<{
    src: string;
    name?: string;
    type?: CleanMediaType;
    caption?: string;
  } | null>(null);
  const [shareSelectedUids, setShareSelectedUids] = useState<string[]>([]);
  const [shareContactFilter, setShareContactFilter] = useState('');
  const [sharePhotoBusy, setSharePhotoBusy] = useState(false);
  const [shareStatusBusy, setShareStatusBusy] = useState(false);
  const [sharePhotoResult, setSharePhotoResult] = useState<string | null>(null);

  const allShareableContacts = useMemo(() => {
    const map = new Map<string, { uid: string; name: string; subtitle: string; avatar?: string }>();
    const myUid = userProfile?.uid;
    (Array.isArray(contacts) ? contacts : []).forEach((c) => {
      if (c && c.contactUid && c.contactUid !== myUid && !c.blocked) {
        map.set(c.contactUid, {
          uid: c.contactUid,
          name: c.displayName || 'PK Chat Contact',
          subtitle: c.country || 'PK Chat Contact',
        });
      }
    });
    (Array.isArray(directoryProfiles) ? directoryProfiles : []).forEach((p) => {
      if (p && p.uid && p.uid !== myUid) {
        const existing = map.get(p.uid);
        map.set(p.uid, {
          uid: p.uid,
          name: existing?.name || p.fullName || 'PK Chat Contact',
          subtitle: `${p.country || 'Global'} · ${p.onlineStatus === 'online' ? 'Online' : 'Offline'}`,
          avatar: p.avatarUrl,
        });
      }
    });
    (Array.isArray(directChats) ? directChats : []).forEach((chat) => {
      const otherUid = (Array.isArray(chat?.participantIds) ? chat.participantIds : []).find(
        (id) => id !== myUid
      );
      if (otherUid && !map.has(otherUid)) {
        map.set(otherUid, {
          uid: otherUid,
          name: chat?.title || 'Direct Contact',
          subtitle: 'Recent Chat',
        });
      }
    });
    return Array.from(map.values());
  }, [contacts, directoryProfiles, directChats, userProfile?.uid]);
  const [openedGreetingIds, setOpenedGreetingIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('pk_opened_greeting_ids');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [liveLocationModalState, setLiveLocationModalState] = useState<{
    open: boolean;
    initialLat?: number;
    initialLng?: number;
    initialLabel?: string;
    initialMode?: 'current' | 'live_8h' | 'sos';
  }>({ open: false });

  // Active Supabase `live_locations` for current chat (auto-hides immediately when `expires_at` passes)
  const [activeChatLiveLocations, setActiveChatLiveLocations] = useState<SupabaseLiveLocationRecord[]>([]);
  const [liveLocNowMs, setLiveLocNowMs] = useState<number>(() => Date.now());

  const [userDob, setUserDob] = useState<string>(() => {
    if (contextUserDob && /^\d{4}-\d{2}-\d{2}$/.test(contextUserDob)) return contextUserDob;
    try {
      return window.localStorage.getItem('pk_user_dob') || '';
    } catch {
      return '';
    }
  });
  const [officialReadVersion, setOfficialReadVersion] = useState<number>(0);
  const [officialClockTick, setOfficialClockTick] = useState<number>(() => Date.now());

  useEffect(() => {
    if (contextUserDob && /^\d{4}-\d{2}-\d{2}$/.test(contextUserDob)) {
      setUserDob(contextUserDob);
    }
  }, [contextUserDob]);

  useEffect(() => {
    const bump = () => setOfficialReadVersion((v) => v + 1);
    const bumpWelcome = () => {
      setOfficialWelcomeTick((v) => v + 1);
      setOfficialReadVersion((v) => v + 1);
    };
    window.addEventListener(OFFICIAL_READ_CHANGED_EVENT, bump);
    window.addEventListener(OFFICIAL_WELCOME_UPDATED_EVENT, bumpWelcome);
    const clockInterval = window.setInterval(() => {
      setOfficialClockTick(Date.now());
    }, 60_000);
    return () => {
      window.removeEventListener(OFFICIAL_READ_CHANGED_EVENT, bump);
      window.removeEventListener(OFFICIAL_WELCOME_UPDATED_EVENT, bumpWelcome);
      window.clearInterval(clockInterval);
    };
  }, []);

  const officialGreetings = useMemo(() => {
    void officialWelcomeTick;
    const storedWelcome = getStoredOfficialWelcome(userProfile?.uid);
    const includeWelcome = Boolean(
      storedWelcome?.sent || userProfile?.welcomeSent || userProfile?.welcome_sent
    );
    return buildOfficialInboxGreetings({
      uid: userProfile?.uid,
      fullName: userProfile?.fullName,
      dob: userDob,
      gpsCountryCode: consentedLocation?.countryCode,
      gpsCountryName: consentedLocation?.country,
      profileCountryCode: userProfile?.countryCode,
      profileCountryName: userProfile?.country,
      includeWelcome,
      welcomeCreatedAtIso: storedWelcome?.createdAtIso,
      now: new Date(officialClockTick),
    });
  }, [
    consentedLocation?.country,
    consentedLocation?.countryCode,
    officialClockTick,
    officialWelcomeTick,
    userDob,
    userProfile?.country,
    userProfile?.countryCode,
    userProfile?.fullName,
    userProfile?.uid,
    userProfile?.welcomeSent,
    userProfile?.welcome_sent,
  ]);

  const activeCountryName = consentedLocation?.country || userProfile?.country || 'Global';

  // Strict Channel Routing for "PK Chat Official" (com.pkset.app):
  // Only app greetings, birthday wishes, Christmas & New Year festival wishes, app news, and Prashanth keransiya updates.
  // Never mix emergency, disaster, health, or weather alerts (those belong strictly to "PK Global Alert Official").
  const officialChannelNotifications = useMemo(
    () =>
      notifications.filter((n) => {
        const cat = String(n.category || '').toLowerCase();
        const textBlob = `${n.title || ''} ${n.body || ''}`.toLowerCase();
        const isDisasterOrEmergency =
          /\b(disaster|emergency|red\s*alert|weather|tsunami|earthquake|cyclone|flood|landslide|wildfire|virus|outbreak|pandemic|medical|health\s*alert|nasa|space\s*weather|global\s*alert|sos)\b/i.test(
            `${cat} ${textBlob}`
          );
        return !isDisasterOrEmergency;
      }),
    [notifications]
  );

  const unreadOfficialCount = useMemo(() => {
    void officialReadVersion;
    return computeUnreadOfficialInboxCount({
      uid: userProfile?.uid,
      notifications: officialChannelNotifications,
      disasterAlerts: [],
      greetings: officialGreetings,
    });
  }, [officialChannelNotifications, officialGreetings, officialReadVersion, userProfile?.uid]);

  const openOfficialInboxAndMarkRead = useCallback(() => {
    setEmergencyAlertInboxOpen(false);
    setOfficialInboxOpen(true);
    const idsToMark = [
      ...officialChannelNotifications.map((n) => n.id),
      ...officialGreetings.map((g) => g.id),
    ];
    if (idsToMark.length > 0) {
      markOfficialIdsRead(userProfile?.uid, idsToMark);
      setOfficialReadVersion((v) => v + 1);
    }
    officialChannelNotifications.forEach((n) => {
      if (!n.read) {
        void markNotificationRead(n.id);
      }
    });
  }, [markNotificationRead, officialChannelNotifications, officialGreetings, userProfile?.uid]);

  useEffect(() => {
    if (!officialInboxOpen) return;
    const idsToMark = [
      ...officialChannelNotifications.map((n) => n.id),
      ...officialGreetings.map((g) => g.id),
    ];
    if (idsToMark.length > 0) {
      markOfficialIdsRead(userProfile?.uid, idsToMark);
      setOfficialReadVersion((v) => v + 1);
    }
    officialChannelNotifications.forEach((n) => {
      if (!n.read) {
        void markNotificationRead(n.id);
      }
    });
  }, [markNotificationRead, officialChannelNotifications, officialGreetings, officialInboxOpen, userProfile?.uid]);

  // Separate Realtime subscription & unread state for "PK Global Alert Official" (`public.verified_alerts`)
  useEffect(() => {
    const unsub = subscribeSupabaseVerifiedAlerts((items) => {
      setSupabaseDisasterAlerts(items);
    });
    const bumpRead = () => setEmergencyReadVersion((v) => v + 1);
    window.addEventListener(EMERGENCY_ALERT_READ_CHANGED_EVENT, bumpRead);
    return () => {
      unsub();
      window.removeEventListener(EMERGENCY_ALERT_READ_CHANGED_EVENT, bumpRead);
    };
  }, []);

  const isGlobalAlertModeActive =
    !(TEMP_TEST_CHAT_ENABLED && tempAlertCountryPreset) && activeAlertScope.isGlobalMode;

  const activeAlertMonitoringContext = useMemo(() => {
    if (TEMP_TEST_CHAT_ENABLED && tempAlertCountryPreset) {
      return {
        country: tempAlertCountryPreset.country,
        countryCode: tempAlertCountryPreset.code,
        city: tempAlertCountryPreset.city,
        region: tempAlertCountryPreset.region,
        latitude: tempAlertCountryPreset.latitude,
        longitude: tempAlertCountryPreset.longitude,
        sourceLabel: 'Test Preview',
      };
    }
    if (activeAlertScope.isGlobalMode) {
      return {
        country: 'Worldwide (All Countries)',
        countryCode: 'GLOBAL',
        city: '',
        region: '',
        latitude: undefined,
        longitude: undefined,
        sourceLabel: 'All Countries',
      };
    }
    const isAutoMode = alertCountrySelection === 'AUTO';
    return {
      country: activeAlertScope.countryName || selectedCountry.name,
      countryCode: activeAlertScope.countryCode || selectedCountry.code,
      city: isAutoMode ? consentedLocation?.city || consentedLocation?.district || '' : '',
      region: isAutoMode ? consentedLocation?.province || consentedLocation?.district || '' : '',
      latitude: isAutoMode ? consentedLocation?.latitude : undefined,
      longitude: isAutoMode ? consentedLocation?.longitude : undefined,
      sourceLabel: activeAlertScope.sourceLabel,
    };
  }, [
    activeAlertScope.countryCode,
    activeAlertScope.countryName,
    activeAlertScope.isGlobalMode,
    activeAlertScope.sourceLabel,
    alertCountrySelection,
    consentedLocation?.city,
    consentedLocation?.district,
    consentedLocation?.latitude,
    consentedLocation?.longitude,
    consentedLocation?.province,
    selectedCountry.code,
    selectedCountry.name,
    tempAlertCountryPreset,
  ]);

  const effectiveAlertsOverride = useMemo<MessengerDisasterAlertItem[] | undefined>(() => {
    if (!TEMP_TEST_CHAT_ENABLED) return undefined;
    const usingPreviewCountry = Boolean(tempAlertCountryPreset);
    const hasDrills = tempDrillAlerts.length > 0;
    if (!usingPreviewCountry && !hasDrills) return undefined;
    const base = usingPreviewCountry
      ? tempCountryLiveAlerts
      : mergeGlobalEmergencyAlerts(supabaseDisasterAlerts, disasterAlerts, 'chat_chronological');
    return hasDrills ? [...base, ...tempDrillAlerts] : base;
  }, [
    disasterAlerts,
    supabaseDisasterAlerts,
    tempAlertCountryPreset,
    tempCountryLiveAlerts,
    tempDrillAlerts,
  ]);

  const globalEmergencyAlerts = useMemo(() => {
    const merged =
      effectiveAlertsOverride ??
      mergeGlobalEmergencyAlerts(supabaseDisasterAlerts, disasterAlerts, 'chat_chronological');
    return filterVerifiedBulletinsForUserLocation(
      merged,
      {
        country: activeAlertMonitoringContext.country,
        countryCode: activeAlertMonitoringContext.countryCode,
        city: activeAlertMonitoringContext.city,
        region: activeAlertMonitoringContext.region,
        latitude: activeAlertMonitoringContext.latitude,
        longitude: activeAlertMonitoringContext.longitude,
      },
      {
        isFounderGlobal: isGlobalAlertModeActive,
        sortOrder: 'asc',
      }
    );
  }, [
    activeAlertMonitoringContext.city,
    activeAlertMonitoringContext.country,
    activeAlertMonitoringContext.countryCode,
    activeAlertMonitoringContext.latitude,
    activeAlertMonitoringContext.longitude,
    activeAlertMonitoringContext.region,
    disasterAlerts,
    effectiveAlertsOverride,
    isGlobalAlertModeActive,
    supabaseDisasterAlerts,
  ]);

  const disasterLastCheckedLabel = useMemo(() => {
    if (!disasterAlertsLastCheckedAt) return '';
    const ms = Date.parse(disasterAlertsLastCheckedAt);
    if (!Number.isFinite(ms)) return '';
    try {
      return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }, [disasterAlertsLastCheckedAt]);

  const handleManualRefreshGlobalAlerts = useCallback(() => {
    if (TEMP_TEST_CHAT_ENABLED && tempAlertCountryPreset) {
      void loadTempCountryPreviewAlerts(tempAlertCountryPreset, true);
    }
    if (alertCountrySelection === 'GLOBAL') {
      void refreshDisasterAlerts(true, { global: true });
    } else if (alertCountrySelection === 'AUTO') {
      void refreshDisasterAlerts(true, null);
    } else {
      const picked = COUNTRIES.find((c) => c.code === alertCountrySelection.toUpperCase());
      void refreshDisasterAlerts(true, {
        country: picked?.name || activeAlertMonitoringContext.country,
        countryCode: picked?.code || alertCountrySelection.toUpperCase(),
        global: false,
      });
    }
  }, [
    activeAlertMonitoringContext.country,
    alertCountrySelection,
    loadTempCountryPreviewAlerts,
    refreshDisasterAlerts,
    tempAlertCountryPreset,
  ]);

  const handleChatAlertCountryChange = useCallback(
    (nextSelection: string) => {
      setAlertCountrySelection(nextSelection);
      if (nextSelection === 'GLOBAL') {
        void refreshDisasterAlerts(false, { global: true });
      } else if (nextSelection === 'AUTO') {
        void refreshDisasterAlerts(false, null);
      } else {
        const picked = COUNTRIES.find((c) => c.code === nextSelection.toUpperCase());
        void refreshDisasterAlerts(false, {
          country: picked?.name || nextSelection,
          countryCode: picked?.code || nextSelection.toUpperCase(),
          global: false,
        });
      }
    },
    [refreshDisasterAlerts, setAlertCountrySelection]
  );

  const unreadEmergencyAlertCount = useMemo(() => {
    void emergencyReadVersion;
    const readSet = new Set(getReadEmergencyAlertIds(userProfile?.uid));
    return globalEmergencyAlerts.filter((a) => !readSet.has(a.id)).length;
  }, [emergencyReadVersion, globalEmergencyAlerts, userProfile?.uid]);

  const openEmergencyAlertInboxAndMarkRead = useCallback(() => {
    setOfficialInboxOpen(false);
    setEmergencyAlertInboxOpen(true);
    const ids = globalEmergencyAlerts.map((a) => a.id);
    if (ids.length > 0) {
      markEmergencyAlertIdsRead(userProfile?.uid, ids);
      setEmergencyReadVersion((v) => v + 1);
    }
  }, [globalEmergencyAlerts, userProfile?.uid]);

  useEffect(() => {
    if (!emergencyAlertInboxOpen || globalEmergencyAlerts.length === 0) return;
    markEmergencyAlertIdsRead(
      userProfile?.uid,
      globalEmergencyAlerts.map((a) => a.id)
    );
    setEmergencyReadVersion((v) => v + 1);
  }, [emergencyAlertInboxOpen, globalEmergencyAlerts, userProfile?.uid]);

  useEffect(() => {
    if (activeScreen !== 'chat_list') {
      setOfficialInboxOpen(false);
      setEmergencyAlertInboxOpen(false);
    }
  }, [activeScreen]);

  // Viber-Style Floating Emojis & WhatsApp Business Custom Auto-Reply
  const [floatingEmojis, setFloatingEmojis] = useState<
    Array<{ id: string; emoji: string; leftPct: number }>
  >([]);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('pk_autoreply_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [autoReplyMsg, setAutoReplyMsg] = useState<string>(() => {
    try {
      return (
        window.localStorage.getItem('pk_autoreply_msg') ||
        'வணக்கம்! நான் தற்போது வேலையாக உள்ளேன். விரைவில் பதில் தருகிறேன். நன்றி! 🙏'
      );
    } catch {
      return '';
    }
  });

  const spawnViberEmoji = useCallback((emoji: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const leftPct = 15 + Math.floor(Math.random() * 70);
    setFloatingEmojis((prev) => [...prev.slice(-14), { id, emoji, leftPct }]);
    window.setTimeout(() => {
      setFloatingEmojis((prev) => prev.filter((item) => item.id !== id));
    }, 2150);
  }, []);

  useEffect(() => {
    const onOpenLiveLocationMap = () =>
      setLiveLocationModalState({ open: true, initialMode: 'live_8h' });
    const onOpenSchedule = () => {
      setSchedError(null);
      setShowScheduleModal(true);
    };
    const onFocusSearch = () => {
      chatSearchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      chatSearchInputRef.current?.focus();
    };
    const onDobUpdated = () => {
      try {
        setUserDob(window.localStorage.getItem('pk_user_dob') || '');
      } catch {
        // ignore storage errors
      }
    };
    const onAutoReplyUpdated = () => {
      try {
        setAutoReplyEnabled(window.localStorage.getItem('pk_autoreply_enabled') === 'true');
        setAutoReplyMsg(window.localStorage.getItem('pk_autoreply_msg') || '');
      } catch {
        // ignore storage errors
      }
    };
    const onChatFilter = (ev: Event) => {
      const nextFilter = (ev as CustomEvent<'all' | 'unread' | 'direct' | 'groups'>).detail;
      if (nextFilter === 'all' || nextFilter === 'unread' || nextFilter === 'direct' || nextFilter === 'groups') {
        setChatFilter(nextFilter);
      }
    };
    const onBrandTheme = (ev: Event) => {
      const detail = (ev as CustomEvent<LightBrandTheme>).detail;
      setLightBrandThemeState(
        detail === 'sky_glass' || detail === 'ocean_blue' ? detail : getLightBrandTheme()
      );
    };
    void lightBrandTheme;
    const onWallpaperFit = (ev: Event) => {
      const detail = (ev as CustomEvent<WallpaperFitMode>).detail;
      setWallpaperFitState(detail === 'cover' || detail === 'contain' ? detail : getWallpaperFitMode());
    };
    const onQuickCamera = () => {
      pendingConsentPresetRef.current = false;
      cameraInputRef.current?.click();
    };
    window.addEventListener('pkchat-open-live-location', onOpenLiveLocationMap);
    window.addEventListener('pkchat-open-schedule', onOpenSchedule);
    window.addEventListener('pkchat-focus-search', onFocusSearch);
    window.addEventListener('pkchat-dob-updated', onDobUpdated);
    window.addEventListener('pkchat-autoreply-updated', onAutoReplyUpdated);
    window.addEventListener('pkchat-chat-filter', onChatFilter);
    window.addEventListener('pkchat-set-chat-filter', onChatFilter);
    window.addEventListener('pkchat-quick-camera', onQuickCamera);
    window.addEventListener(BRAND_THEME_EVENT, onBrandTheme);
    window.addEventListener(WALLPAPER_FIT_EVENT, onWallpaperFit);
    return () => {
      window.removeEventListener('pkchat-open-live-location', onOpenLiveLocationMap);
      window.removeEventListener('pkchat-open-schedule', onOpenSchedule);
      window.removeEventListener('pkchat-focus-search', onFocusSearch);
      window.removeEventListener('pkchat-dob-updated', onDobUpdated);
      window.removeEventListener('pkchat-autoreply-updated', onAutoReplyUpdated);
      window.removeEventListener('pkchat-chat-filter', onChatFilter);
      window.removeEventListener('pkchat-set-chat-filter', onChatFilter);
      window.removeEventListener('pkchat-quick-camera', onQuickCamera);
      window.removeEventListener(BRAND_THEME_EVENT, onBrandTheme);
      window.removeEventListener(WALLPAPER_FIT_EVENT, onWallpaperFit);
    };
  }, []);

  useEffect(() => {
    if (!showChatHeaderMenu) return;
    const onOutside = (ev: MouseEvent) => {
      if (chatHeaderMenuRef.current && !chatHeaderMenuRef.current.contains(ev.target as Node)) {
        setShowChatHeaderMenu(false);
      }
    };
    const onEscape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setShowChatHeaderMenu(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, [showChatHeaderMenu]);

  useEffect(() => {
    if (!chatSecurityToast) return;
    const timer = window.setTimeout(() => setChatSecurityToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [chatSecurityToast]);

  const markGreetingOpened = useCallback((messageId: string) => {
    setOpenedGreetingIds((prev) => {
      if (prev.includes(messageId)) return prev;
      const next = [...prev, messageId].slice(-120);
      try {
        localStorage.setItem('pk_opened_greeting_ids', JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  }, []);

  const activeDirectChat = useMemo(
    () => directChats.find((c) => c.chatId === activeChatId) || directChats[0] || null,
    [directChats, activeChatId]
  );

  const activeGroupChat = useMemo(
    () => groupChats.find((g) => g.groupId === activeChatId) || groupChats[0] || null,
    [groupChats, activeChatId]
  );

  const currentChatId =
    activeScreen === 'group_chat'
      ? activeGroupChat?.groupId || null
      : activeDirectChat?.chatId || null;

  useEffect(() => {
    if (!currentChatId) {
      setActiveChatLiveLocations([]);
      return;
    }
    let cancelled = false;
    const loadActive = async () => {
      const list = await fetchActiveLiveLocationsFromSupabase(currentChatId);
      if (!cancelled) {
        setActiveChatLiveLocations(list.filter((item) => !isExpiresAtExpired(item.expiresAtMs)));
      }
    };
    void loadActive();

    const unsubLive = subscribeLiveLocationsFromSupabase(currentChatId, {
      onUpsert: (rec) => {
        if (cancelled || isExpiresAtExpired(rec.expiresAtMs)) return;
        setActiveChatLiveLocations((prev) => {
          const rest = prev.filter((item) => item.id !== rec.id);
          return [rec, ...rest];
        });
      },
      onStop: (stoppedId) => {
        if (cancelled) return;
        setActiveChatLiveLocations((prev) => prev.filter((item) => item.id !== stoppedId));
      },
    });

    const handleResync = () => {
      if (document.visibilityState === 'hidden') return;
      void loadActive();
    };
    window.addEventListener('online', handleResync);
    window.addEventListener(PKCHAT_REALTIME_RECONNECT_EVENT, handleResync);
    document.addEventListener('visibilitychange', handleResync);

    const poll = window.setInterval(() => {
      void loadActive();
    }, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.removeEventListener('online', handleResync);
      window.removeEventListener(PKCHAT_REALTIME_RECONNECT_EVENT, handleResync);
      document.removeEventListener('visibilitychange', handleResync);
      try {
        unsubLive();
      } catch {
        // ignore cleanup error
      }
    };
  }, [currentChatId]);

  useEffect(() => {
    if (activeChatLiveLocations.length === 0) return;
    const tick = window.setInterval(() => {
      const now = Date.now();
      setLiveLocNowMs(now);
      setActiveChatLiveLocations((prev) => {
        const next = prev.filter((item) => !isExpiresAtExpired(item.expiresAtMs, now));
        return next.length === prev.length ? prev : next;
      });
    }, 1000);
    return () => window.clearInterval(tick);
  }, [activeChatLiveLocations.length]);

  const activeMessages = useMemo(() => {
    if (!currentChatId) return [];
    const myUid = supabaseUser?.id || userProfile?.uid || '';
    return messages
      .filter(
        (m) =>
          m.chatId === currentChatId &&
          !deletedForMeIds.includes(m.messageId) &&
          !(myUid && m.deletedForUserIds?.includes(myUid))
      )
      .sort((a, b) => {
        const ta = typeof a.createdAt === 'string' ? Date.parse(a.createdAt) || 0 : 0;
        const tb = typeof b.createdAt === 'string' ? Date.parse(b.createdAt) || 0 : 0;
        return ta - tb;
      });
  }, [messages, currentChatId, deletedForMeIds, supabaseUser?.id, userProfile?.uid]);

  const activeWallpaper = useMemo(() => {
    const wpId =
      (activeScreen === 'group_chat' ? activeGroupChat?.wallpaperId : activeDirectChat?.wallpaperId) ||
      userSettings?.wallpaperId ||
      'wp_world_peace';
    return (
      wallpapers.find((w) => w.wallpaperId === wpId) ||
      BUILT_IN_WALLPAPERS[0]
    );
  }, [activeScreen, activeGroupChat, activeDirectChat, userSettings?.wallpaperId, wallpapers]);

  const resolveDirectChatPartner = (chat: DirectChat | null) => {
    if (!chat) {
      return {
        uid: '',
        name: 'Direct Chat',
        avatar: '',
        blocked: false,
        isOnline: false,
        presenceLabel: undefined as string | undefined,
      };
    }
    const participants = Array.isArray(chat.participantIds) ? chat.participantIds : [];
    const partnerUid =
      participants.find((id) => id && id !== userProfile?.uid) || userProfile?.uid || '';
    const prof = (Array.isArray(directoryProfiles) ? directoryProfiles : []).find(
      (p) => p && p.uid === partnerUid
    );
    const blockedIds = Array.isArray(profileMedia?.blockedUserIds)
      ? profileMedia.blockedUserIds
      : Array.isArray(userProfile?.blockedUserIds)
        ? userProfile.blockedUserIds
        : [];
    const blocked = blockedIds.includes(partnerUid);
    const cachedMedia = partnerUid ? profileMediaCache[partnerUid] : null;
    const rawAvatar =
      partnerUid === userProfile?.uid
        ? profileMedia?.avatarDataUrl || userProfile?.avatarUrl
        : cachedMedia?.avatarDataUrl || prof?.avatarUrl;

    const showLastSeen = userSettings?.lastSeenVisible !== false;
    const isSelf = partnerUid === userProfile?.uid;
    const livePresenceOnline = Boolean(
      partnerUid && Array.isArray(onlineUserIds) && onlineUserIds.includes(partnerUid)
    );
    const isOnline =
      !blocked &&
      showLastSeen &&
      (isSelf || livePresenceOnline || prof?.onlineStatus === 'online');
    const liveLastSeenMs =
      partnerUid && lastSeenByUid && typeof lastSeenByUid === 'object'
        ? lastSeenByUid[partnerUid]
        : undefined;
    let presenceLabel: string | undefined;
    if (!blocked && showLastSeen) {
      if (isOnline) {
        presenceLabel = 'online';
      } else if (liveLastSeenMs) {
        presenceLabel = formatLastSeenLabel(liveLastSeenMs).toLowerCase();
      } else if (prof?.lastSeen) {
        presenceLabel = formatLastSeenLabel(prof.lastSeen).toLowerCase();
      } else if (chat.updatedAt) {
        presenceLabel = formatLastSeenLabel(chat.updatedAt).toLowerCase();
      }
    }

    const savedContact = findMatchingSavedContact(contacts, {
      uid: partnerUid,
      phone: chat.title,
    });
    const rawName = savedContact?.displayName || prof?.fullName || chat.title || 'Direct Conversation';
    const cleanName = rawName.includes('@') ? 'PK Chat Contact' : rawName;
    let resolvedPhone: string | undefined = getContactPhoneE164(savedContact) || undefined;
    if (!resolvedPhone) {
      try {
        const dialStorageKey = getDialpadContactsStorageKey(userProfile?.uid);
        const savedRaw = dialStorageKey ? localStorage.getItem(dialStorageKey) : null;
        if (savedRaw) {
          const savedList = JSON.parse(savedRaw) as Array<{ name?: string; phone?: string }>;
          const matchedSaved = Array.isArray(savedList)
            ? savedList.find(
                (item) =>
                  item?.name &&
                  cleanName &&
                  item.name.trim().toLowerCase() === cleanName.trim().toLowerCase() &&
                  item.phone
              )
            : undefined;
          if (matchedSaved?.phone) resolvedPhone = matchedSaved.phone;
        }
      } catch {
        // Ignore storage read failure
      }
    }

    return {
      uid: partnerUid,
      name: cleanName,
      avatar: blocked ? '' : sanitizeUserAvatarUrl(rawAvatar),
      phone: resolvedPhone,
      blocked,
      isOnline,
      presenceLabel,
    };
  };

  // Live RTDB typing indicator & partner online/last-seen presence
  useEffect(() => {
    if (!currentChatId || !userProfile?.uid) {
      setRtdbPartnerTyping(false);
      return;
    }
    let cancelled = false;
    const unsub = subscribeChatTypingFromRtdb(currentChatId, userProfile.uid, (isTyping) => {
      if (!cancelled) setRtdbPartnerTyping(Boolean(isTyping));
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [currentChatId, userProfile?.uid]);

  useEffect(() => {
    if (activeScreen !== 'individual_chat' || !activeDirectChat || !userProfile?.uid) {
      setRtdbPartnerPresence(null);
      return;
    }
    const partnerUid = (
      Array.isArray(activeDirectChat?.participantIds) ? activeDirectChat.participantIds : []
    ).find((id) => id !== userProfile.uid);
    if (!partnerUid) {
      setRtdbPartnerPresence(null);
      return;
    }
    let cancelled = false;
    const unsub = subscribeUserPresenceFromRtdb(partnerUid, (state) => {
      if (!cancelled) setRtdbPartnerPresence(state);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [activeScreen, activeDirectChat, userProfile?.uid]);

  const triggerChatBoxWaterEffect = useCallback(() => {
    // Independent 2-second 3D water pouring & sliding inside the chat box:
    // never interrupted or aborted if another message is sent during its 2-second window.
    setChatBoxWaterEffect((prev) =>
      prev ? prev : { id: `water_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }
    );
    if (waterEffectTimerRef.current === null) {
      waterEffectTimerRef.current = window.setTimeout(() => {
        setChatBoxWaterEffect(null);
        waterEffectTimerRef.current = null;
      }, 2050);
    }
  }, []);

  const triggerPlaneFlightEffect = useCallback(
    (mode: 'sender_takeoff' | 'recipient_landing', messageId?: string) => {
      // Strict animation isolation: clear unrelated festival/ambient overlays
      setChatAnimation(null);
      setAnimatedGreetingText(null);
      setActiveEffectOverlay(null);
      setPlaneFlightOverlay({
        id: `plane_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        mode,
        messageId,
      });
      if (planeOverlayTimerRef.current !== null) {
        window.clearTimeout(planeOverlayTimerRef.current);
      }
      planeOverlayTimerRef.current = window.setTimeout(() => {
        if (mode === 'recipient_landing' && messageId) {
          markPlaneMessageLanded(messageId);
        }
        setPlaneFlightOverlay(null);
        planeOverlayTimerRef.current = null;
      }, 2250);
    },
    [markPlaneMessageLanded]
  );

  const launchFullScreenEffectOverlay = useCallback(
    (
      type: FullScreenEffectType,
      emoji: string,
      soundmojiId?: string,
      planeMode: 'sender_takeoff' | 'recipient_landing' = 'sender_takeoff',
      planeMessageId?: string
    ) => {
      if (soundmojiId) {
        playSoundmojiAudio(soundmojiId);
      }
      // Strict animation isolation: never let an unrelated FestivalCanvasOverlay intrude mid-way
      setChatAnimation(null);
      setAnimatedGreetingText(null);
      if (animationTimerRef.current !== null) {
        window.clearTimeout(animationTimerRef.current);
        animationTimerRef.current = null;
      }

      if (type === 'rain') {
        triggerChatBoxWaterEffect();
        return;
      }
      if (type === 'plane') {
        triggerPlaneFlightEffect(planeMode, planeMessageId);
        return;
      }

      setActiveEffectOverlay({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type,
        emoji,
      });
      if (effectOverlayTimerRef.current !== null) {
        window.clearTimeout(effectOverlayTimerRef.current);
      }
      const durationMs = FULL_SCREEN_EFFECT_CONFIG[type]?.durationMs ?? 2200;
      effectOverlayTimerRef.current = window.setTimeout(() => {
        setActiveEffectOverlay(null);
        effectOverlayTimerRef.current = null;
      }, durationMs);
    },
    [triggerChatBoxWaterEffect, triggerPlaneFlightEffect]
  );

  const launchOccasionOverlay = useCallback((occasion: DetectedOccasion) => {
    setChatAnimation(null);
    setAnimatedGreetingText(null);
    setActiveEffectOverlay(null);
    setMiniEmojiShower(null);
    lastOccasionFxRef.current = { key: occasion.occasionKey, ts: Date.now() };
    const id = `occ_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setActiveOccasionOverlay({ id, occasion });
    if (occasionOverlayTimerRef.current !== null) {
      window.clearTimeout(occasionOverlayTimerRef.current);
    }
    const durationMs = occasion.type === 'good_morning' ? 2900 : 2750;
    occasionOverlayTimerRef.current = window.setTimeout(() => {
      setActiveOccasionOverlay(null);
      occasionOverlayTimerRef.current = null;
    }, durationMs);
  }, []);

  const launchMiniEmojiShower = useCallback(
    (emojis: string[], mode: 'sender_top_down' | 'recipient_rise_then_fall') => {
      const id = `mesh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setMiniEmojiShower({ id, emojis, mode });
      if (miniEmojiTimerRef.current !== null) {
        window.clearTimeout(miniEmojiTimerRef.current);
      }
      const durationMs = mode === 'recipient_rise_then_fall' ? 2250 : 1750;
      miniEmojiTimerRef.current = window.setTimeout(() => {
        setMiniEmojiShower(null);
        miniEmojiTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  const jumpToRepliedMessage = useCallback((targetMessageId?: string) => {
    if (!targetMessageId) return;
    const container = messagesScrollRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(`[data-pk-message-id="${CSS.escape(targetMessageId)}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedReplyMsgId(targetMessageId);
    if (highlightReplyTimerRef.current !== null) {
      window.clearTimeout(highlightReplyTimerRef.current);
    }
    highlightReplyTimerRef.current = window.setTimeout(() => {
      setHighlightedReplyMsgId(null);
      highlightReplyTimerRef.current = null;
    }, 1500);
  }, []);

  // Live RTDB subscriptions for Shared Chat Theme, Reactions/Edits/Polls, Pin/Disappearing, and Full-Screen Emoji Effects
  useEffect(() => {
    if (!currentChatId) {
      setSharedChatTheme(null);
      setMessageMetaMap({});
      setChatSettings({});
      return;
    }
    const unsubTheme = subscribeSharedChatThemeFromRtdb(currentChatId, setSharedChatTheme);
    const unsubMeta = subscribeChatMessageMetaFromRtdb(currentChatId, setMessageMetaMap);
    const unsubSettings = subscribeChatSettingsFromRtdb(currentChatId, setChatSettings);
    const unsubEffects = subscribeChatEffectsFromRtdb(currentChatId, (ev: RtdbChatEffectEvent) => {
      if (ev.senderUid && ev.senderUid === userProfile?.uid) return;
      launchFullScreenEffectOverlay(
        ev.effectType,
        ev.emoji,
        ev.soundmojiId,
        ev.effectType === 'plane' ? 'recipient_landing' : 'sender_takeoff'
      );
    });
    return () => {
      unsubTheme();
      unsubMeta();
      unsubSettings();
      unsubEffects();
    };
  }, [currentChatId, launchFullScreenEffectOverlay, userProfile?.uid]);

  useEffect(() => {
    setShowInChatSearch(false);
    setInChatSearchQuery('');
    unreadDividerCapturedChatRef.current = null;
    setUnreadDividerInfo(null);
    setScrolledUpNewCount(0);
    prevActiveMsgCountRef.current = 0;
  }, [currentChatId]);

  // Broadcast live "recording audio..." activity over Supabase Realtime while recording an ECG voice note
  useEffect(() => {
    if (!currentChatId) return;
    const isGroupThread = activeScreen === 'group_chat';
    const participants = isGroupThread
      ? activeGroupChat?.memberIds || []
      : activeDirectChat?.participantIds || [];
    if (!recording || recordingPaused) {
      void setChatActivity(currentChatId, 'idle', participants);
      return;
    }
    void setChatActivity(currentChatId, 'recording', participants);
    const keepAlive = window.setInterval(() => {
      void setChatActivity(currentChatId, 'recording', participants);
    }, 3000);
    return () => {
      window.clearInterval(keepAlive);
      void setChatActivity(currentChatId, 'idle', participants);
    };
  }, [activeDirectChat?.participantIds, activeGroupChat?.memberIds, activeScreen, currentChatId, recording, recordingPaused, setChatActivity]);

  // Track newly arrived messages while scrolled up so the scroll-to-bottom button shows an unread count badge
  useEffect(() => {
    const prevCount = prevActiveMsgCountRef.current;
    prevActiveMsgCountRef.current = activeMessages.length;
    if (prevCount > 0 && activeMessages.length > prevCount && showScrollToBottom) {
      const delta = activeMessages.length - prevCount;
      setScrolledUpNewCount((c) => c + delta);
    }
  }, [activeMessages.length, showScrollToBottom]);

  useEffect(() => {
    if (
      (activeScreen !== 'individual_chat' && activeScreen !== 'group_chat') ||
      !currentChatId ||
      !userProfile?.uid
    ) {
      return;
    }
    const myUid = supabaseUser?.id || userProfile.uid;
    const isOwnSender = (sid?: string) =>
      Boolean(
        sid &&
          (sid === myUid ||
            sid === userProfile.uid ||
            (userAccount?.uid && sid === userAccount.uid) ||
            sid === 'pkchat_local_user')
      );
    const unreadIncoming = activeMessages.filter(
      (msg) => !msg.deleted && !isOwnSender(msg.senderId) && !msg.readBy?.includes(myUid)
    );
    if (
      unreadDividerCapturedChatRef.current !== currentChatId &&
      activeMessages.length > 0
    ) {
      unreadDividerCapturedChatRef.current = currentChatId;
      if (unreadIncoming.length > 0) {
        setUnreadDividerInfo({
          chatId: currentChatId,
          firstUnreadMsgId: unreadIncoming[0].messageId,
          count: unreadIncoming.length,
        });
      }
    }
    activeMessages.forEach((msg) => {
      if (
        !isOwnSender(msg.senderId) &&
        !msg.readBy?.includes(myUid) &&
        !markedReadIdsRef.current.has(msg.messageId)
      ) {
        markedReadIdsRef.current.add(msg.messageId);
        markMessageRead(msg);
      }
    });
  }, [activeMessages, activeScreen, currentChatId, markMessageRead, supabaseUser?.id, userAccount?.uid, userProfile?.uid]);

  // Trigger sun/moon greeting animations directly from Supabase Realtime INSERT payload
  // (effect / metadata.effect / occasionKey / greeting text) on BOTH sender and receiver screens.
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      (activeScreen !== 'individual_chat' && activeScreen !== 'group_chat') ||
      !currentChatId
    ) {
      return;
    }
    const onRealtimeInsert = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        messageId?: string;
        chatId?: string;
        senderId?: string;
        effect?: string | null;
        metadata?: Record<string, unknown> | null;
        occasionKey?: string | null;
        text?: string;
      }>).detail;
      if (!detail || detail.chatId !== currentChatId) return;
      const msgId = (detail.messageId || '').trim();
      if (!msgId || hasPlayedMessageFx(msgId) || playedReceiverAmbientIdsRef.current.has(msgId)) {
        return;
      }
      const effectFromMeta =
        detail.metadata && typeof detail.metadata === 'object' ? detail.metadata.effect : undefined;
      const occasionFromEffect =
        resolveGreetingOccasionFromEffect(detail.effect) ||
        resolveGreetingOccasionFromEffect(effectFromMeta) ||
        resolveGreetingOccasionFromEffect(detail.occasionKey);
      const textCandidate = typeof detail.text === 'string' ? detail.text.trim() : '';
      const detectedOccasion =
        occasionFromEffect ||
        (textCandidate ? detectKeyOccasion(textCandidate, detail.occasionKey || undefined) : null);
      if (!detectedOccasion) return;

      markMessageFxPlayed(msgId);
      playedReceiverAmbientIdsRef.current.add(msgId);

      // Avoid double-replaying if the sender just played this exact occasion locally on send click
      const isOwnInsert = Boolean(
        detail.senderId &&
          (detail.senderId === userProfile?.uid || detail.senderId === supabaseUser?.id)
      );
      const recentlyPlayedSame =
        isOwnInsert &&
        lastOccasionFxRef.current?.key === detectedOccasion.occasionKey &&
        Date.now() - lastOccasionFxRef.current.ts < 2000;
      if (recentlyPlayedSame) return;

      launchOccasionOverlay(detectedOccasion);
    };
    window.addEventListener('pkchat-realtime-message-insert', onRealtimeInsert);
    return () => {
      window.removeEventListener('pkchat-realtime-message-insert', onRealtimeInsert);
    };
  }, [activeScreen, currentChatId, launchOccasionOverlay, supabaseUser?.id, userProfile?.uid]);

  // Auto-play occasion reveals, directional mini emoji showers (bottom-to-top -> top-to-bottom),
  // and special ambient effects once when received live via Supabase Realtime or when opening a chat later.
  useEffect(() => {
    if (
      (activeScreen !== 'individual_chat' && activeScreen !== 'group_chat') ||
      !currentChatId ||
      !userProfile?.uid ||
      activeMessages.length === 0
    ) {
      return;
    }
    const myUid = userProfile.uid;

    const recentFxMsg = [...activeMessages]
      .slice(-10)
      .reverse()
      .find((msg) => {
        if (!msg) return false;
        if (msg.deleted || messageMetaMap[msg.messageId]?.deletedForEveryone) return false;
        if (hasPlayedMessageFx(msg.messageId) || playedReceiverAmbientIdsRef.current.has(msg.messageId)) {
          return false;
        }
        const metaEffect =
          msg.metadata && typeof msg.metadata === 'object' ? msg.metadata.effect : undefined;
        const occasionFromEffect =
          resolveGreetingOccasionFromEffect(msg.effect) ||
          resolveGreetingOccasionFromEffect(metaEffect) ||
          resolveGreetingOccasionFromEffect(msg.occasionKey);
        if (occasionFromEffect) return true;
        if (msg.senderId === myUid) return false;
        const candidateText = resolveChatMessagePlainText(msg, decryptedCache[msg.messageId]).trim();
        if (!candidateText) return false;
        return Boolean(
          extractSmallEmojiMessage(candidateText) ||
            detectKeyOccasion(candidateText, msg.occasionKey) ||
            detectReceiverAmbientEffect(candidateText)
        );
      });

    if (!recentFxMsg) return;
    const candidateText = resolveChatMessagePlainText(recentFxMsg, decryptedCache[recentFxMsg.messageId]).trim();
    const metaEffect =
      recentFxMsg.metadata && typeof recentFxMsg.metadata === 'object'
        ? recentFxMsg.metadata.effect
        : undefined;
    const occasionFromEffect =
      resolveGreetingOccasionFromEffect(recentFxMsg.effect) ||
      resolveGreetingOccasionFromEffect(metaEffect) ||
      resolveGreetingOccasionFromEffect(recentFxMsg.occasionKey);

    // 1) Small standalone emoji -> Recipient directional shower (bottom-to-top, then top-to-bottom), NO occasion animation
    const smallEmojiInfo =
      recentFxMsg.senderId !== myUid && candidateText ? extractSmallEmojiMessage(candidateText) : null;
    if (smallEmojiInfo) {
      markMessageFxPlayed(recentFxMsg.messageId);
      playedReceiverAmbientIdsRef.current.add(recentFxMsg.messageId);
      launchMiniEmojiShower(smallEmojiInfo.emojis, 'recipient_rise_then_fall');
      return;
    }

    // 2) Key occasion ONLY (Morning, Afternoon, Night, Birthday, Christmas, New Year, Festivals)
    const detectedOccasion =
      occasionFromEffect ||
      (candidateText ? detectKeyOccasion(candidateText, recentFxMsg.occasionKey) : null);
    if (detectedOccasion) {
      markMessageFxPlayed(recentFxMsg.messageId);
      playedReceiverAmbientIdsRef.current.add(recentFxMsg.messageId);
      const isOwn = recentFxMsg.senderId === myUid;
      const recentlyPlayedSame =
        isOwn &&
        lastOccasionFxRef.current?.key === detectedOccasion.occasionKey &&
        Date.now() - lastOccasionFxRef.current.ts < 2000;
      if (!recentlyPlayedSame) {
        launchOccasionOverlay(detectedOccasion);
      }
      return;
    }

    if (recentFxMsg.senderId === myUid) return;

    // 3) Preserved non-occasion special ambient effects (rain / plane)
    const effect = detectReceiverAmbientEffect(candidateText);
    if (!effect || effect === 'sunrise' || effect === 'night') return;
    markMessageFxPlayed(recentFxMsg.messageId);
    playedReceiverAmbientIdsRef.current.add(recentFxMsg.messageId);
    try {
      window.sessionStorage.setItem(
        'pkchat_played_ambient_v1',
        JSON.stringify(Array.from(playedReceiverAmbientIdsRef.current).slice(-120))
      );
    } catch {
      // Ignore storage errors
    }
    launchFullScreenEffectOverlay(
      effect,
      candidateText.slice(0, 4),
      undefined,
      effect === 'plane' ? 'recipient_landing' : 'sender_takeoff',
      recentFxMsg.messageId
    );
  }, [
    activeMessages,
    activeScreen,
    currentChatId,
    decryptedCache,
    launchFullScreenEffectOverlay,
    launchMiniEmojiShower,
    launchOccasionOverlay,
    messageMetaMap,
    userProfile?.uid,
  ]);

  useEffect(() => {
    if (activeScreen === 'individual_chat' || activeScreen === 'group_chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [activeMessages.length, currentChatId, activeScreen]);

  useEffect(() => {
    return () => {
      if (animationTimerRef.current !== null) {
        window.clearTimeout(animationTimerRef.current);
      }
      if (officialWishShowerTimerRef.current !== null) {
        window.clearTimeout(officialWishShowerTimerRef.current);
      }
      if (globeHoldTimerRef.current !== null) {
        window.clearTimeout(globeHoldTimerRef.current);
      }
      if (waterEffectTimerRef.current !== null) {
        window.clearTimeout(waterEffectTimerRef.current);
      }
      if (planeOverlayTimerRef.current !== null) {
        window.clearTimeout(planeOverlayTimerRef.current);
      }
      if (occasionOverlayTimerRef.current !== null) {
        window.clearTimeout(occasionOverlayTimerRef.current);
      }
      if (miniEmojiTimerRef.current !== null) {
        window.clearTimeout(miniEmojiTimerRef.current);
      }
      if (highlightReplyTimerRef.current !== null) {
        window.clearTimeout(highlightReplyTimerRef.current);
      }
    };
  }, []);

  const triggerAnimationEffect = useCallback(
    (_text: string, _forced?: Exclude<ChatAnimationType, null>, _manual = false) => {
      // Handled exclusively by PkOccasionAnimationOverlay for key occasions ONLY
      return;
    },
    []
  );

  useEffect(() => {
    lastAnimatedMsgIdRef.current = null;
    autoOpenedChatRef.current = null;
    setChatAnimation(null);
    setAnimatedGreetingText(null);
    setActiveOccasionOverlay(null);
    setMiniEmojiShower(null);
    setSwipeState(null);
    swipeStartXRef.current = null;
  }, [currentChatId]);

  const publishCleanMediaToStatus = useCallback(
    async (snapshot: CleanMediaItem): Promise<void> => {
      const frozen = createCleanMediaSnapshot(snapshot.type, snapshot.src);
      if (!frozen) {
        throw new Error('Selected media is unavailable.');
      }
      setCleanMedia(frozen.type, frozen.src);
      const res = await shareMediaToStatus(
        async (statusPayload) => {
          let blob: Blob | undefined;
          let mimeType = statusPayload.type === 'video' ? 'video/mp4' : 'image/jpeg';
          try {
            const converted = await mediaSrcToBlob(statusPayload.mediaUrl, statusPayload.type);
            blob = converted.blob;
            mimeType = converted.mimeType;
          } catch {
            if (!/^https?:\/\//i.test(statusPayload.mediaUrl)) {
              throw new Error('Unable to read selected media for Status.');
            }
          }
          await createStatusUpdate({
            mediaType: statusPayload.type === 'video' ? 'video' : 'image',
            fileOrBlob: blob,
            directMediaUrl: statusPayload.mediaUrl,
            mimeTypeOverride: mimeType,
            caption: '',
          });
        },
        { clearAfterPost: false, mediaOverride: frozen }
      );
      if (!res.ok) {
        throw new Error('Selected media is unavailable for Status.');
      }
    },
    [createStatusUpdate]
  );

  const handleSendText = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (sendingComposerRef.current) return;
    if ((!messageInput.trim() && !pendingAttachment) || !currentChatId) return;
    setChatActionError(null);
    const participantIds =
      activeScreen === 'group_chat'
        ? activeGroupChat?.memberIds || [userProfile?.uid || '']
        : activeDirectChat?.participantIds || [userProfile?.uid || ''];

    const scanResult = sanitizeChatPayload(messageInput);
    if (!scanResult.safe) {
      setMessageInput('');
      setChatActionError(
        scanResult.blockedReason ||
          '🛡️ Cyber Shield Alert: Malicious payload detected and neutralized automatically!'
      );
      return;
    }

    const rawText =
      !pendingAttachment && composerEmojiLang !== 'en'
        ? localizeGreetingEmojiMessage(scanResult.sanitizedText, composerEmojiLang)
        : scanResult.sanitizedText;
    // Preserve an immutable snapshot of the selected attachment until send completes cleanly
    const attachmentToSend = pendingAttachment ? { ...pendingAttachment } : null;
    const isCleanPhotoOrVideo =
      attachmentToSend?.messageType === 'image' || attachmentToSend?.messageType === 'video';
    const cleanMediaSnapshot =
      isCleanPhotoOrVideo && attachmentToSend?.mediaPreviewData
        ? createCleanMediaSnapshot(
            attachmentToSend.messageType === 'video' ? 'video' : 'photo',
            attachmentToSend.mediaPreviewData
          )
        : null;
    const styledText = !attachmentToSend ? applyStylishFont(rawText, fontStyle) : rawText;

    sendingComposerRef.current = true;
    setMessageInput('');
    setShowAttachMenu(false);
    setShowStickers(false);
    setGlobeLangSidebarOpen(false);
    setSkinTonePickerTarget(null);
    setEmojiSearchQuery('');
    if (rawText && isLarge3DEmojiMessage(rawText)) {
      setRecentEmojis(recordRecentEmoji(rawText.trim()));
    }

    if (activeScreen === 'individual_chat') {
      setTypingStatus(currentChatId, false);
    }

    const smallEmojiInfo = !attachmentToSend && rawText ? extractSmallEmojiMessage(rawText) : null;
    const detectedOccasion =
      !attachmentToSend && rawText && !smallEmojiInfo ? detectKeyOccasion(rawText) : null;

    if (smallEmojiInfo) {
      // Small emojis NEVER trigger full occasion animations; play sender top-to-bottom mini shower
      launchMiniEmojiShower(smallEmojiInfo.emojis, 'sender_top_down');
    } else if (detectedOccasion) {
      // Key occasions ONLY (Morning, Afternoon, Night, Birthday, Christmas, New Year, Festivals)
      launchOccasionOverlay(detectedOccasion);
    } else if (rawText) {
      const detectedEffect = detectFullScreenEmojiEffect(rawText);
      if (
        detectedEffect &&
        (detectedEffect === 'rain' || detectedEffect === 'plane' || detectedEffect === 'arrive') &&
        userProfile?.uid
      ) {
        launchFullScreenEffectOverlay(detectedEffect, rawText.slice(0, 4), undefined, 'sender_takeoff');
        void triggerChatEffectInRtdb(currentChatId, {
          effectType: detectedEffect,
          emoji: rawText.slice(0, 4),
          senderUid: userProfile.uid,
        });
      }
    }

    try {
      const msgType = attachmentToSend ? attachmentToSend.messageType : 'text';
      const baseAttachmentText = isCleanPhotoOrVideo
        ? rawText
        : attachmentToSend?.messageType === 'document'
          ? rawText || `${attachmentToSend.mediaName} (${attachmentToSend.sizeLabel})`
          : styledText;
      const fallbackText =
        attachmentToSend && attachmentToSend.requireConsentBlur && isCleanPhotoOrVideo
          ? baseAttachmentText
            ? `${CONSENT_BLUR_PREFIX} ${baseAttachmentText}`
            : CONSENT_BLUR_PREFIX
          : baseAttachmentText;

      const disappearingSeconds =
        burnAfterSeconds > 0
          ? burnAfterSeconds
          : chatSettings.disappearingTimer === '24h'
            ? 86400
            : chatSettings.disappearingTimer === '7d'
              ? 604800
              : chatSettings.disappearingTimer === '90d'
                ? 7776000
                : undefined;

      const replyToSenderName = replyTarget
        ? replyTarget.senderName ||
          (replyTarget.senderId === userProfile?.uid ? userProfile?.fullName : '') ||
          'Message'
        : undefined;
      const replyPreviewText = replyTarget
        ? replyTarget.messageType === 'voice'
          ? `🎙️ ${formatVoiceSeconds(VOICE_DURATION_CACHE.get(replyTarget.mediaPreviewData || '') || 0)}`
          : replyTarget.originalText ||
            (replyTarget.messageType === 'image'
              ? 'Photo'
              : replyTarget.messageType === 'video'
                ? 'Video'
                : 'Media message')
        : undefined;

      await sendMessage({
        chatId: currentChatId,
        chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
        participantIds,
        text: fallbackText,
        messageType: msgType,
        mediaName: isCleanPhotoOrVideo ? '' : attachmentToSend?.mediaName,
        mediaMimeType: attachmentToSend?.mediaMimeType,
        mediaPreviewData: cleanMediaSnapshot ? cleanMediaSnapshot.src : attachmentToSend?.mediaPreviewData,
        e2eeEnabled:
          !attachmentToSend && activeScreen === 'individual_chat'
            ? Boolean(activeDirectChat?.e2eeEnabled)
            : false,
        replyToId: replyTarget?.messageId,
        replyToText: replyPreviewText,
        replyToSender: replyToSenderName,
        occasionKey: detectedOccasion?.occasionKey,
        ...(detectedOccasion?.type === 'good_morning' || detectedOccasion?.type === 'good_night'
          ? {
              effect: detectedOccasion.type,
              metadata: { effect: detectedOccasion.type },
            }
          : {}),
        burnAfterSeconds: disappearingSeconds,
      });

      // Clear pending attachment & snapshot ONLY after sendMessage succeeds cleanly
      if (attachmentToSend) {
        setPendingAttachment((prev) =>
          prev?.mediaPreviewData === attachmentToSend.mediaPreviewData ? null : prev
        );
      }
      if (isCleanPhotoOrVideo) {
        setCleanMedia('photo', null);
      }
      setReplyTarget(null);
    } catch (err) {
      setMessageInput(rawText);
      if (attachmentToSend) setPendingAttachment(attachmentToSend);
      setChatActionError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      sendingComposerRef.current = false;
    }
  };

  const handleSendSticker = async (
    sticker: string,
    soundmojiId?: string,
    explicitEffect?: FullScreenEffectType
  ) => {
    if (!currentChatId) return;
    setChatActionError(null);
    const participantIds =
      activeScreen === 'group_chat'
        ? activeGroupChat?.memberIds || [userProfile?.uid || '']
        : activeDirectChat?.participantIds || [userProfile?.uid || ''];
    setShowStickers(false);
    setSkinTonePickerTarget(null);
    setEmojiSearchQuery('');
    setMessageInput((prev) => (prev.trim() === sticker.trim() ? '' : prev));
    if (isLarge3DEmojiMessage(sticker)) {
      setRecentEmojis(recordRecentEmoji(sticker.trim()));
    }

    if (soundmojiId) {
      playSoundmojiAudio(soundmojiId);
    }

    const smallEmojiInfo = extractSmallEmojiMessage(sticker);
    const detectedOccasion = !smallEmojiInfo ? detectKeyOccasion(sticker) : null;

    if (smallEmojiInfo) {
      launchMiniEmojiShower(smallEmojiInfo.emojis, 'sender_top_down');
    } else if (detectedOccasion) {
      launchOccasionOverlay(detectedOccasion);
    } else {
      const detectedEffect = explicitEffect || detectFullScreenEmojiEffect(sticker);
      if (
        detectedEffect &&
        (detectedEffect === 'rain' || detectedEffect === 'plane' || detectedEffect === 'arrive' || detectedEffect === 'hearts') &&
        userProfile?.uid
      ) {
        launchFullScreenEffectOverlay(detectedEffect, sticker, soundmojiId);
        void triggerChatEffectInRtdb(currentChatId, {
          effectType: detectedEffect,
          emoji: sticker,
          soundmojiId,
          senderUid: userProfile.uid,
        });
      }
    }

    try {
      await sendMessage({
        chatId: currentChatId,
        chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
        participantIds,
        text: sticker,
        messageType: 'sticker',
        occasionKey: detectedOccasion?.occasionKey,
        ...(detectedOccasion?.type === 'good_morning' || detectedOccasion?.type === 'good_night'
          ? {
              effect: detectedOccasion.type,
              metadata: { effect: detectedOccasion.type },
            }
          : {}),
        e2eeEnabled: false,
      });
    } catch (err) {
      setChatActionError(err instanceof Error ? err.message : 'Unable to send sticker.');
    }
  };

  const handleSelectPkExclusiveMoment = async (moment: PkExclusiveMomentEmoji) => {
    const baseText =
      pkMomentSendMode === 'normal' ? moment.normalText : moment.animatedText;
    const localizedText =
      moment.id === 'take_care_pk' || moment.id === 'pk_chat_i_love_you' || moment.id === 'plane_flight'
        ? baseText
        : composerEmojiLang !== 'en'
          ? localizeGreetingEmojiMessage(baseText, composerEmojiLang)
          : baseText;

    if (pkMomentSendMode === 'normal') {
      setMessageInput((prev) =>
        prev.trim().length > 0 ? `${prev.trimEnd()} ${localizedText}` : localizedText
      );
      setShowStickers(false);
      return;
    }

    if (!currentChatId) return;
    setChatActionError(null);
    const participantIds =
      activeScreen === 'group_chat'
        ? activeGroupChat?.memberIds || [userProfile?.uid || '']
        : activeDirectChat?.participantIds || [userProfile?.uid || ''];
    setShowStickers(false);
    setSkinTonePickerTarget(null);
    setEmojiSearchQuery('');

    const effectToTrigger = moment.effect || detectFullScreenEmojiEffect(localizedText);
    if (effectToTrigger && userProfile?.uid) {
      launchFullScreenEffectOverlay(effectToTrigger, moment.glyph, undefined, 'sender_takeoff');
      void triggerChatEffectInRtdb(currentChatId, {
        effectType: effectToTrigger,
        emoji: moment.glyph,
        senderUid: userProfile.uid,
      });
    }
    try {
      await sendMessage({
        chatId: currentChatId,
        chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
        participantIds,
        text: localizedText,
        messageType: effectToTrigger ? 'animation' : 'text',
        msgType: effectToTrigger ? 'animation' : 'text',
        e2eeEnabled:
          activeScreen === 'individual_chat' ? Boolean(activeDirectChat?.e2eeEnabled) : false,
      });
    } catch (err) {
      setChatActionError(err instanceof Error ? err.message : 'Unable to send moment.');
    }
  };

  const handleApplyChatTheme = async (themeInput: {
    id: string;
    label: string;
    kind: 'preset' | 'photo';
    backgroundCss: string;
    photoDataUrl?: string;
  }) => {
    if (!currentChatId || !userProfile?.uid) return;
    setChatThemeBusy(true);
    setChatActionError(null);
    try {
      const actorName = userProfile.fullName || 'You';
      if (chatThemeScope === 'everyone') {
        await setSharedChatThemeInRtdb(currentChatId, {
          ...themeInput,
          setByUid: userProfile.uid,
          setByName: actorName,
        });
        setLocalChatThemes(saveLocalChatTheme(currentChatId, null));
        const participantIds =
          activeScreen === 'group_chat'
            ? activeGroupChat?.memberIds || [userProfile.uid]
            : activeDirectChat?.participantIds || [userProfile.uid];
        await sendMessage({
          chatId: currentChatId,
          chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
          participantIds,
          text: `${THEME_NOTICE_PREFIX}${actorName}|${themeInput.label}`,
          messageType: 'text',
          e2eeEnabled: false,
        });
        setChatSecurityToast(`✨ Chat theme "${themeInput.label}" applied for everyone.`);
      } else {
        const nextLocal = saveLocalChatTheme(currentChatId, {
          ...themeInput,
          scope: 'self',
          setByUid: userProfile.uid,
          setByName: actorName,
          updatedAtMs: Date.now(),
        });
        setLocalChatThemes(nextLocal);
        setChatSecurityToast(`✨ Chat theme "${themeInput.label}" applied for you.`);
      }
      setShowChatThemeModal(false);
    } catch (err) {
      setChatActionError(err instanceof Error ? err.message : 'Could not update chat theme.');
    } finally {
      setChatThemeBusy(false);
    }
  };

  const handleChatThemePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setChatThemeBusy(true);
    setChatActionError(null);
    try {
      const compressedDataUrl = await compressChatThemePhoto(file);
      await handleApplyChatTheme({
        id: `photo_${Date.now()}`,
        label: 'Custom Photo Theme',
        kind: 'photo',
        backgroundCss: '',
        photoDataUrl: compressedDataUrl,
      });
    } catch (err) {
      setChatActionError(err instanceof Error ? err.message : 'Could not compress wallpaper under 250 KB.');
      setChatThemeBusy(false);
    }
  };

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentChatId) return;
    const cleanQ = pollQuestion.trim();
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!cleanQ || cleanOpts.length < 2) {
      setChatActionError('Enter a poll question and at least 2 options.');
      return;
    }
    const participantIds =
      activeScreen === 'group_chat'
        ? activeGroupChat?.memberIds || [userProfile?.uid || '']
        : activeDirectChat?.participantIds || [userProfile?.uid || ''];
    try {
      await sendMessage({
        chatId: currentChatId,
        chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
        participantIds,
        text: `${POLL_MESSAGE_PREFIX}${JSON.stringify({ question: cleanQ, options: cleanOpts })}`,
        messageType: 'text',
        e2eeEnabled: false,
      });
      setPollQuestion('');
      setPollOptions(['', '']);
      setShowPollModal(false);
    } catch (err) {
      setChatActionError(err instanceof Error ? err.message : 'Unable to send poll.');
    }
  };

  const handleSendAttachmentText = async (text: string) => {
    if (!currentChatId || !text.trim()) return;
    const participantIds =
      activeScreen === 'group_chat'
        ? activeGroupChat?.memberIds || [userProfile?.uid || '']
        : activeDirectChat?.participantIds || [userProfile?.uid || ''];
    await sendMessage({
      chatId: currentChatId,
      chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
      participantIds,
      text: text.trim(),
      messageType: 'text',
      e2eeEnabled: false,
    });
  };

  const handleToggleReaction = async (messageId: string, emoji: string) => {
    if (!currentChatId || !userProfile?.uid) return;
    const safeUidKey = userProfile.uid.replace(/[.#$/[\]\s]/g, '_');
    const existing = messageMetaMap[messageId]?.reactions?.[safeUidKey];
    const nextEmoji = existing === emoji ? null : emoji;
    if (nextEmoji) {
      spawnViberEmoji(nextEmoji);
    }
    // Optimistically apply reaction right away so UI updates instantaneously
    setMessageMetaMap((prev) => {
      const cur = prev[messageId] || {};
      const nextReactions = { ...(cur.reactions || {}) };
      if (!nextEmoji) {
        delete nextReactions[safeUidKey];
      } else {
        nextReactions[safeUidKey] = nextEmoji;
      }
      return {
        ...prev,
        [messageId]: { ...cur, reactions: nextReactions },
      };
    });
    setLongPressMsgId(null);
    setExpandedReactionPickerMsgId(null);
    await toggleMessageReactionInRtdb(currentChatId, messageId, userProfile.uid, nextEmoji);
  };

  const handleSaveEditedMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentChatId || !editingMsg || !editingMsgText.trim()) return;
    const cleanText = editingMsgText.trim();
    const ok = await editMessage(editingMsg.messageId, cleanText);
    if (!ok) {
      await editMessageInRtdb(currentChatId, editingMsg.messageId, cleanText);
    }
    setChatSecurityToast('✏️ Message edited.');
    setEditingMsg(null);
    setEditingMsgText('');
  };

  const acquireCurrentGpsCoords = async (): Promise<{
    lat: number;
    lng: number;
    accuracy?: number;
    mapsUrl: string;
    notice?: string;
  }> => {
    const safeLoc = await getCurrentLocationSafe();
    if (safeLoc.ok && typeof safeLoc.lat === 'number' && typeof safeLoc.lng === 'number') {
      return {
        lat: safeLoc.lat,
        lng: safeLoc.lng,
        accuracy: safeLoc.accuracy,
        mapsUrl: safeLoc.mapsUrl || buildStandardGoogleMapsUrl(safeLoc.lat, safeLoc.lng),
        notice: safeLoc.errorMessage,
      };
    }
    throw new Error(
      safeLoc.errorMessage ||
        'Enable device GPS permission before sharing your location.'
    );
  };

  const sendLocationToChat = async (
    mode: 'current' | 'live_8h',
    override?: { lat: number; lng: number; accuracy?: number; label?: string; expiresAtMs?: number }
  ) => {
    const targetChatId = currentChatId || directChats[0]?.chatId || groupChats[0]?.groupId || null;
    if (!targetChatId) {
      setChatActionError('Start or select a chat first before sharing your location pin.');
      return;
    }
    setChatActionError(null);
    setShowAttachMenu(false);
    setAttachingBusy(true);
    try {
      const coords = override
        ? {
            lat: Number(override.lat.toFixed(6)),
            lng: Number(override.lng.toFixed(6)),
            accuracy: override.accuracy,
            mapsUrl: buildStandardGoogleMapsUrl(override.lat, override.lng),
          }
        : await acquireCurrentGpsCoords();
      if ('notice' in coords && coords.notice) {
        setChatActionError(coords.notice);
      }
      const cleanLabel = (
        override?.label ||
        (mode === 'live_8h'
          ? `Live Location · Route Tracking`
          : `Current Location · GPS Pin`)
      ).replace(/\|/g, '-');
      const liveExpiresAtMs =
        mode === 'live_8h'
          ? override?.expiresAtMs || Date.now() + 8 * 60 * 60 * 1000
          : undefined;
      const payload = liveExpiresAtMs
        ? `[PK_LOC|${coords.lat.toFixed(6)}|${coords.lng.toFixed(6)}|${mode}|${cleanLabel}|${liveExpiresAtMs}]\n${coords.mapsUrl}`
        : `[PK_LOC|${coords.lat.toFixed(6)}|${coords.lng.toFixed(6)}|${mode}|${cleanLabel}]\n${coords.mapsUrl}`;
      const targetDirect = directChats.find((c) => c.chatId === targetChatId);
      const targetGroup = groupChats.find((g) => g.groupId === targetChatId);
      const participantIds = targetGroup
        ? targetGroup.memberIds
        : targetDirect?.participantIds || [userProfile?.uid || ''];

      if (mode === 'live_8h' && liveExpiresAtMs) {
        const sharedWithUids = participantIds.filter(
          (pid) => pid && pid !== (userProfile?.uid || '')
        );
        void upsertLiveLocationToSupabase({
          userId: userProfile?.uid || 'pkchat_user',
          userName: userProfile?.fullName || userAccount?.phoneNumber || 'Friend',
          chatId: targetChatId,
          sharedWith: sharedWithUids,
          latitude: coords.lat,
          longitude: coords.lng,
          accuracyMeters: coords.accuracy,
          label: cleanLabel,
          expiresAtMs: liveExpiresAtMs,
        });
      }

      await sendMessage({
        chatId: targetChatId,
        chatType: targetGroup ? 'group' : 'direct',
        participantIds,
        text: payload,
        messageType: 'location',
        lat: coords.lat,
        lng: coords.lng,
        ...(typeof coords.accuracy === 'number' ? { accuracy: Math.round(coords.accuracy) } : {}),
        mapsUrl: coords.mapsUrl,
        metadata: {
          lat: coords.lat,
          lng: coords.lng,
          ...(typeof coords.accuracy === 'number' ? { accuracy: Math.round(coords.accuracy) } : {}),
          mapsUrl: coords.mapsUrl,
          mode,
          label: cleanLabel,
          ...(liveExpiresAtMs ? { expiresAtMs: liveExpiresAtMs } : {}),
        },
        e2eeEnabled: false,
        ...(mode === 'live_8h' && liveExpiresAtMs
          ? { burnAfterSeconds: Math.max(60, Math.round((liveExpiresAtMs - Date.now()) / 1000)) }
          : {}),
      });

      if (mode === 'live_8h' && !override) {
        setLiveLocationModalState({
          open: true,
          initialLat: coords.lat,
          initialLng: coords.lng,
          initialLabel: cleanLabel,
          initialMode: 'live_8h',
        });
      }
    } catch (err) {
      setChatActionError(err instanceof Error ? err.message : 'Unable to share location.');
    } finally {
      setAttachingBusy(false);
    }
  };

  const handleCancelMediaUpload = () => {
    uploadAbortControllerRef.current?.abort();
    uploadAbortControllerRef.current = null;
    setMediaUploadProgress(null);
    setAttachingBusy(false);
    setChatActionError('Media upload cancelled safely.');
  };

  const handlePhotoSelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !currentChatId) return;
    setChatActionError(null);
    setShowAttachMenu(false);
    const avScan = await inspectFileWithDeepGuard(file, {
      fileName: file.name,
      mimeType: file.type,
      mediaCategory: 'image',
    });
    if (!avScan.safe) {
      setChatActionError(avScan.blockedReason || 'Blocked by Cyber Shield Anti-Malware scan.');
      return;
    }
    pendingConsentPresetRef.current = false;
    setAttachingBusy(true);
    try {
      let mediaPreviewData = '';
      let mediaMimeType = file.type || 'image/jpeg';
      let sizeLabel = formatFileSize(file.size);

      // Prefer cross-server Supabase Storage for crisp, error-free delivery across devices/APKs
      if (userProfile?.uid) {
        try {
          const uploaded = await uploadChatMediaFile({
            uid: userProfile.uid,
            kind: 'img',
            blobOrFile: file,
            fileName: file.name || `photo_${Date.now()}.jpg`,
            mimeType: mediaMimeType,
          });
          if (uploaded?.url) {
            mediaPreviewData = uploaded.url;
            mediaMimeType = uploaded.mimeType || mediaMimeType;
          }
        } catch {
          // Seamlessly fall back to compressed inline delivery below
        }
      }

      if (!mediaPreviewData) {
        const compressed = await compressChatPhoto(file);
        mediaPreviewData = compressed.dataUrl;
        mediaMimeType = compressed.mimeType;
        sizeLabel = compressed.sizeLabel;
      }

      setCleanMedia('photo', mediaPreviewData);
      setPendingAttachment({
        messageType: 'image',
        mediaName: '',
        mediaMimeType,
        mediaPreviewData,
        sizeLabel: `${sizeLabel} · ${avScan.badge}`,
        requireConsentBlur: false,
      });
    } catch (err) {
      setChatActionError(err instanceof Error ? err.message : 'Could not prepare selected photo.');
    } finally {
      setAttachingBusy(false);
    }
  };

  const handleDocumentSelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !currentChatId) return;
    setChatActionError(null);
    setShowAttachMenu(false);
    const avScan = await inspectFileWithDeepGuard(file, {
      fileName: file.name,
      mimeType: file.type,
      mediaCategory: 'document',
    });
    if (!avScan.safe) {
      setChatActionError(avScan.blockedReason || 'Blocked by Cyber Shield Anti-Malware scan.');
      return;
    }
    setAttachingBusy(true);
    try {
      if (file.size <= 240 * 1024 || !userProfile?.uid) {
        const prepared = await prepareDocumentAttachment(file);
        setPendingAttachment({
          messageType: 'document',
          mediaName: file.name,
          mediaMimeType: prepared.mimeType,
          mediaPreviewData: prepared.dataUrl,
          sizeLabel: `${prepared.sizeLabel} · ${avScan.badge}`,
        });
      } else {
        const controller = new AbortController();
        uploadAbortControllerRef.current = controller;
        setMediaUploadProgress({
          phase: 'uploading',
          fileName: file.name,
          pct: 0,
          loadedBytes: 0,
          totalBytes: file.size,
        });
        const uploaded = await uploadChatMediaFile({
          uid: userProfile.uid,
          kind: 'doc',
          blobOrFile: file,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          signal: controller.signal,
          onProgressDetail: (detail: MediaUploadProgressDetail) => {
            setMediaUploadProgress({
              phase: 'uploading',
              fileName: file.name,
              pct: detail.pct,
              loadedBytes: detail.loadedBytes,
              totalBytes: detail.totalBytes,
            });
          },
        });
        setPendingAttachment({
          messageType: 'document',
          mediaName: file.name,
          mediaMimeType: uploaded.mimeType,
          mediaPreviewData: uploaded.url,
          sizeLabel: `${formatFileSize(file.size)} · ${avScan.badge}`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not attach document.';
      if (!/cancel/i.test(msg)) {
        setChatActionError(msg);
      }
    } finally {
      uploadAbortControllerRef.current = null;
      setMediaUploadProgress(null);
      setAttachingBusy(false);
    }
  };

  const handleVideoSelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !currentChatId || !userProfile?.uid) return;
    setChatActionError(null);
    setShowAttachMenu(false);
    setAttachingBusy(true);

    const controller = new AbortController();
    uploadAbortControllerRef.current = controller;
    pendingConsentPresetRef.current = false;

    try {
      setMediaUploadProgress({
        phase: 'scanning',
        fileName: file.name,
        pct: 0,
        loadedBytes: 0,
        totalBytes: file.size,
      });

      const avScan = await inspectFileWithDeepGuard(file, {
        fileName: file.name,
        mimeType: file.type,
        mediaCategory: 'video',
      });
      if (!avScan.safe) {
        setChatActionError(avScan.blockedReason || 'Blocked by Cyber Shield Anti-Malware scan.');
        return;
      }

      setMediaUploadProgress({
        phase: 'metadata',
        fileName: file.name,
        pct: 0,
        loadedBytes: 0,
        totalBytes: file.size,
      });
      let videoDurationLabel = 'Video';
      try {
        const videoMeta = await inspectVideoFileMetadata(file);
        videoDurationLabel = videoMeta.durationLabel;
      } catch (metaErr) {
        const metaMsg = metaErr instanceof Error ? metaErr.message : '';
        // Only hard-block if the file explicitly exceeds 4h or 2GB limits; allow mobile codecs whose metadata couldn't pre-decode
        if (/4 hours|2 GB|empty/i.test(metaMsg)) {
          throw metaErr;
        }
      }

      setMediaUploadProgress({
        phase: 'uploading',
        fileName: file.name,
        pct: 1,
        loadedBytes: 0,
        totalBytes: file.size,
      });
      const uploaded = await uploadChatMediaFile({
        uid: userProfile.uid,
        kind: 'vid',
        blobOrFile: file,
        fileName: file.name,
        mimeType: file.type || 'video/mp4',
        signal: controller.signal,
        onProgressDetail: (detail: MediaUploadProgressDetail) => {
          setMediaUploadProgress({
            phase: 'uploading',
            fileName: file.name,
            pct: detail.pct,
            loadedBytes: detail.loadedBytes,
            totalBytes: detail.totalBytes,
          });
        },
      });

      setCleanMedia('video', uploaded.url);
      setPendingAttachment({
        messageType: 'video',
        mediaName: '',
        mediaMimeType: uploaded.mimeType,
        mediaPreviewData: uploaded.url,
        durationLabel: videoDurationLabel,
        sizeLabel: `${formatFileSize(file.size)} · ${videoDurationLabel} · ${avScan.badge}`,
        requireConsentBlur: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to attach video clip.';
      if (!/cancel/i.test(msg)) {
        setChatActionError(msg);
      }
    } finally {
      uploadAbortControllerRef.current = null;
      setMediaUploadProgress(null);
      setAttachingBusy(false);
    }
  };

  const handleDiscardPendingVoiceNote = () => {
    if (voicePreviewAudioRef.current) {
      voicePreviewAudioRef.current.pause();
    }
    setVoicePreviewPlaying(false);
    if (pendingVoiceNote?.url) {
      URL.revokeObjectURL(pendingVoiceNote.url);
    }
    setPendingVoiceNote(null);
  };

  const handleCycleVoicePlaybackSpeed = () => {
    setVoicePlaybackSpeed((prev) => (prev === 1 ? 1.5 : prev === 1.5 ? 2 : 1));
  };

  const handleToggleVoicePreviewPlay = async () => {
    const el = voicePreviewAudioRef.current;
    if (!el) return;
    if (el.paused) {
      beginVoiceNotePlayback('pk_voice_preview');
      window.dispatchEvent(
        new CustomEvent(VOICE_EXCLUSIVE_PLAY_EVENT, { detail: { id: 'pk_voice_preview' } })
      );
      el.playbackRate = voicePlaybackSpeed;
      try {
        await el.play();
        setVoicePreviewPlaying(true);
      } catch {
        endVoiceNotePlayback('pk_voice_preview');
        setVoicePreviewPlaying(false);
      }
    } else {
      el.pause();
      endVoiceNotePlayback('pk_voice_preview');
      setVoicePreviewPlaying(false);
    }
  };

  const handleDownloadPendingVoiceNote = () => {
    if (!pendingVoiceNote?.url) return;
    const link = document.createElement('a');
    link.href = pendingVoiceNote.url;
    link.download = `pkchat-voice-${Date.now()}.webm`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const launchOutgoingCall = (params: {
    targetUid?: string;
    participantIds?: string[];
    callType: 'audio' | 'video';
    targetName?: string;
    targetPhone?: string;
  }) => {
    setChatActionError(null);
    const rawName = (params.targetName || '').trim();
    const safeTargetName = !rawName || rawName.includes('@') ? 'PK Chat Contact' : rawName;
    const rawPhone = (params.targetPhone || '').trim();
    const matchedSavedContact = params.targetUid
      ? findMatchingSavedContact(contacts, { uid: params.targetUid })
      : undefined;
    const matchedContactPhone =
      !rawPhone && matchedSavedContact
        ? getContactPhoneE164(matchedSavedContact) || matchedSavedContact.phoneMasked?.trim() || ''
        : '';
    const candidatePhone = rawPhone || matchedContactPhone;
    const safeTargetPhone =
      candidatePhone && !candidatePhone.includes('@') ? candidatePhone : undefined;

    const payload = {
      ...params,
      targetName: safeTargetName,
      targetPhone: safeTargetPhone,
      startedAtMs: Date.now(),
    };
    (window as unknown as { __pkPendingOutgoingCall?: typeof payload }).__pkPendingOutgoingCall = payload;
    setActiveScreen(params.callType === 'video' ? 'video_call' : 'audio_call');
    window.dispatchEvent(new CustomEvent('pkchat-start-outgoing-call', { detail: payload }));
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('pkchat-start-outgoing-call', { detail: payload }));
    }, 50);
  };

  const sendRecordedVoiceBlob = async (blob: Blob, previewUrlToRevoke?: string) => {
    if (!currentChatId) return;
    setChatActionError(null);
    setVoiceBusy(true);
    try {
      if (!blob || blob.size <= 0) {
        setChatActionError('Voice recording is empty. Please hold a bit longer and try again.');
        return;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          if (result.includes(',')) resolve(result);
          else reject(new Error('Failed to encode audio recording.'));
        };
        reader.onerror = () => reject(new Error('Unable to read recorded audio.'));
        reader.readAsDataURL(blob);
      });
      const realVoiceMime = normalizeAudioMimeType(blob.type);
      const realVoiceExt = audioExtensionForMime(realVoiceMime);
      let audioPreviewUrl: string | undefined;
      let uploadedStoragePath: string | undefined;
      let uploadedStorageBucket: string | undefined;
      if (userProfile?.uid && !isTempTestChatId(currentChatId)) {
        try {
          const uploaded = await uploadChatMediaFile({
            uid: userProfile.uid,
            kind: 'aud',
            blobOrFile: blob,
            fileName: `voice_${Date.now()}.${realVoiceExt}`,
            mimeType: realVoiceMime,
          });
          audioPreviewUrl = uploaded.url;
          uploadedStoragePath = uploaded.storagePath;
          uploadedStorageBucket = uploaded.storageBucket;
        } catch {
          audioPreviewUrl = undefined;
        }
        if (!audioPreviewUrl) {
          try {
            const directVoice = await uploadVoiceMessageToSupabase({
              uid: userProfile.uid,
              chatId: currentChatId,
              blob,
              mimeType: realVoiceMime,
            });
            if (directVoice?.publicUrl) {
              audioPreviewUrl = directVoice.publicUrl;
              uploadedStoragePath = directVoice.storagePath;
              uploadedStorageBucket = directVoice.storageBucket;
            }
          } catch {
            // Fall through to compact inline audio fallback
          }
        }
      }

      if (!audioPreviewUrl && dataUrl.length <= Math.max(RTDB_MAX_DATA_URL_CHARS, 260_000)) {
        audioPreviewUrl = dataUrl;
      }

      if (!audioPreviewUrl) {
        setChatActionError(
          'Unable to upload voice note right now. Check your internet connection or keep offline notes under ~55 seconds.'
        );
        return;
      }

      const participantIds =
        activeScreen === 'group_chat'
          ? activeGroupChat?.memberIds || [userProfile?.uid || '']
          : activeDirectChat?.participantIds || [userProfile?.uid || ''];
      await sendMessage({
        chatId: currentChatId,
        chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
        participantIds,
        text: '',
        messageType: 'voice',
        mediaName: '',
        mediaMimeType: realVoiceMime,
        mediaPreviewData: audioPreviewUrl,
        ...(uploadedStoragePath ? { storagePath: uploadedStoragePath } : {}),
        ...(uploadedStorageBucket ? { storageBucket: uploadedStorageBucket } : {}),
        burnAfterSeconds: burnAfterSeconds > 0 ? burnAfterSeconds : undefined,
      });
      if (previewUrlToRevoke) {
        secureShredMediaObjectUrl(previewUrlToRevoke);
      }
      setPendingVoiceNote(null);
      setVoicePreviewProgress(0);
      endVoiceNotePlayback('pk_voice_preview');
    } catch (err) {
      setChatActionError(
        err instanceof Error ? err.message : 'Unable to send voice message.'
      );
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleSendPendingVoiceNote = async () => {
    if (!pendingVoiceNote || !currentChatId) return;
    await sendRecordedVoiceBlob(pendingVoiceNote.blob, pendingVoiceNote.url);
  };

  const handleCancelActiveRecording = () => {
    voiceStartTokenRef.current += 1;
    const rec = mediaRecorderRef.current;
    if (!recording || !rec) return;
    recordCancelledRef.current = true;
    recordAutoSendRef.current = false;
    micHoldActiveRef.current = false;
    micPointerStartXRef.current = null;
    micPointerStartYRef.current = null;
    setMicDragOffsetX(0);
    setMicDragOffsetY(0);
    setRecordLocked(false);
    setRecordingPaused(false);
    setRecording(false);
    try {
      if (rec.state !== 'inactive') {
        rec.stop();
      } else {
        micStreamRef.current?.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
    } catch {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
  };

  const handleSendActiveRecordingNow = () => {
    const rec = mediaRecorderRef.current;
    if (!recording || !rec) return;
    recordCancelledRef.current = false;
    recordAutoSendRef.current = true;
    micHoldActiveRef.current = false;
    micPointerStartXRef.current = null;
    micPointerStartYRef.current = null;
    setMicDragOffsetX(0);
    setMicDragOffsetY(0);
    setRecordLocked(false);
    setRecordingPaused(false);
    setRecording(false);
    try {
      if (rec.state !== 'inactive') {
        if (typeof rec.requestData === 'function' && rec.state === 'recording') {
          try {
            rec.requestData();
          } catch {
            // ignore if recorder does not support requestData right before stop
          }
        }
        rec.stop();
      }
    } catch {
      // ignore if already stopped
    }
  };

  const handleTogglePauseRecording = () => {
    const rec = mediaRecorderRef.current;
    if (!recording || !rec) return;
    try {
      if (rec.state === 'recording' && typeof rec.pause === 'function') {
        rec.pause();
        setRecordingPaused(true);
      } else if (rec.state === 'paused' && typeof rec.resume === 'function') {
        rec.resume();
        setRecordingPaused(false);
      } else {
        setRecordingPaused((prev) => !prev);
      }
    } catch {
      setRecordingPaused((prev) => !prev);
    }
  };

  const startVoiceRecordingSession = async () => {
    if (!currentChatId || recording) return;
    const startToken = ++voiceStartTokenRef.current;
    setChatActionError(null);
    if (pendingVoiceNote?.url) {
      URL.revokeObjectURL(pendingVoiceNote.url);
      setPendingVoiceNote(null);
    }
    try {
      const permCheck = await ensureFeaturePermissions('microphone');
      if (!isMountedRef.current || voiceStartTokenRef.current !== startToken) {
        return;
      }
      if (permCheck.nativeAndroid && !permCheck.granted) {
        setChatActionError(
          permCheck.deniedMessage ||
            'Microphone permission is required to record voice messages.'
        );
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!isMountedRef.current || voiceStartTokenRef.current !== startToken) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      micStreamRef.current = stream;
      // Cross-platform compact audio MIME selection (Android Chrome WebM/Opus + iOS Safari MP4/AAC)
      const audioCandidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/aac',
      ];
      const preferredMime =
        typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
          ? audioCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || ''
          : '';
      let recorder: MediaRecorder;
      try {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 24000 })
          : new MediaRecorder(stream, { audioBitsPerSecond: 24000 });
      } catch {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
      }
      audioChunksRef.current = [];
      recordCancelledRef.current = false;
      recordAutoSendRef.current = false;
      recordElapsedRef.current = 0;
      setRecordElapsedSec(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
        const shouldAutoSend = recordAutoSendRef.current;
        recordAutoSendRef.current = false;
        if (recordCancelledRef.current) {
          audioChunksRef.current = [];
          return;
        }
        const resolvedMime = normalizeAudioMimeType(recorder.mimeType || preferredMime || 'audio/webm');
        const blob = new Blob(audioChunksRef.current, { type: resolvedMime });
        if (blob.size <= 0) {
          setChatActionError('Recording was empty. Please hold the mic slightly longer and try again.');
          return;
        }
        if (shouldAutoSend) {
          void sendRecordedVoiceBlob(blob);
          return;
        }
        const previewUrl = URL.createObjectURL(blob);
        setPendingVoiceNote({
          blob,
          url: previewUrl,
          durationSec: Math.max(1, recordElapsedRef.current),
        });
      };
      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
    } catch (err) {
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
      setChatActionError(formatMediaPermissionError(err, 'microphone'));
    }
  };

  // Release any active mic stream or pending voice preview blob URL cleanly on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      voiceStartTokenRef.current += 1;
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          recordCancelledRef.current = true;
          mediaRecorderRef.current.stop();
        }
      } catch {
        // ignore stop errors during unmount
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const url = pendingVoiceNote?.url;
    return () => {
      if (url && url.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore revoke error
        }
      }
    };
  }, [pendingVoiceNote?.url]);

  const handleToggleVoiceRecord = async () => {
    if (!currentChatId) return;
    if (recording && mediaRecorderRef.current) {
      handleSendActiveRecordingNow();
      return;
    }
    await startVoiceRecordingSession();
  };

  const handleMicPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (voiceBusy || !currentChatId) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    micPointerStartXRef.current = e.clientX;
    micPointerStartYRef.current = e.clientY;
    micPointerDownAtRef.current = Date.now();
    micHoldActiveRef.current = true;
    setMicDragOffsetX(0);
    setMicDragOffsetY(0);
    setRecordingPaused(false);
    if (!recording) {
      void startVoiceRecordingSession();
    }
  };

  const handleMicPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!micHoldActiveRef.current || micPointerStartXRef.current === null || !recording) return;
    const dx = Math.min(0, e.clientX - micPointerStartXRef.current);
    const dy =
      micPointerStartYRef.current !== null
        ? Math.min(0, e.clientY - micPointerStartYRef.current)
        : 0;
    setMicDragOffsetX(dx);
    setMicDragOffsetY(dy);
    if (dx <= -80) {
      // WhatsApp slide-left-to-cancel gesture triggered
      handleCancelActiveRecording();
      return;
    }
    if (dy <= -55 && !recordLocked) {
      // WhatsApp slide-up-to-lock hands-free recording gesture triggered
      micHoldActiveRef.current = false;
      micPointerStartXRef.current = null;
      micPointerStartYRef.current = null;
      setMicDragOffsetX(0);
      setMicDragOffsetY(0);
      setRecordLocked(true);
    }
  };

  const handleMicPointerUp = () => {
    if (!micHoldActiveRef.current) return;
    const heldMs = Date.now() - micPointerDownAtRef.current;
    micHoldActiveRef.current = false;
    micPointerStartXRef.current = null;
    micPointerStartYRef.current = null;
    setMicDragOffsetX(0);
    setMicDragOffsetY(0);
    if (heldMs >= 320 && recording && !recordLocked) {
      // Released after hold -> immediately compress & send voice note
      handleSendActiveRecordingNow();
    } else {
      // Short tap (or released while mic permission/stream initializes) -> lock hands-free so user can Pause, Delete, or Send cleanly
      setRecordLocked(true);
    }
  };

  const handlePlayTranslatedTts = async (text: string, messageId?: string) => {
    if (messageId) setPlayingMsgId(messageId);
    try {
      const tts = await synthesizeTranslatedSpeech({
        text,
        voiceName: languagePref?.ttsVoice || 'Kore',
        languageName: userProfile?.preferredLanguageName || 'English',
      });
      const audio = new Audio(`data:audio/wav;base64,${tts.audioBase64}`);
      audio.onended = () => setPlayingMsgId(null);
      audio.onerror = () => setPlayingMsgId(null);
      await audio.play();
    } catch {
      if ('speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(text);
        u.onend = () => setPlayingMsgId(null);
        u.onerror = () => setPlayingMsgId(null);
        window.speechSynthesis.speak(u);
      } else {
        setPlayingMsgId(null);
      }
    }
  };

  const handleDecryptMessage = async (msg: ChatMessage) => {
    if (msg.messageType === 'location' || msg.msgType === 'location' || parsePkLocationPayload(msg.originalText || '', msg)) {
      return;
    }
    const cipherPayload =
      msg.encryptedPayload ||
      (isEncryptedEnvelopeText(msg.originalText) ? msg.originalText : '') ||
      (isEncryptedEnvelopeText(msg.content) ? msg.content : '') ||
      '';
    if (!cipherPayload) return;
    if (isMessageDecryptUnrecoverable(msg.chatId, msg.messageId)) {
      const fallbackPlain = resolveChatMessagePlainText(msg) || ENCRYPTED_FALLBACK_PLACEHOLDER;
      setDecryptedCache((prev) =>
        prev[msg.messageId] ? prev : { ...prev, [msg.messageId]: fallbackPlain }
      );
      return;
    }
    const myUid = supabaseUser?.id || userProfile?.uid || '';
    const chatDoc = directChats.find((c) => c.chatId === msg.chatId);
    const peerUid = chatDoc?.participantIds.find((id) => id !== myUid);
    const dirPubKey = peerUid
      ? directoryProfiles.find((p) => p.uid === peerUid)?.e2eePublicKey
      : undefined;
    const attemptDecrypt = async (forceRefreshPeerKey: boolean) => {
      const remoteKey = peerUid
        ? await fetchPeerPublicKeyFromSupabase(peerUid, forceRefreshPeerKey)
        : null;
      return decryptE2eeMessageEnvelope({
        encryptedPayload: cipherPayload,
        iv: msg.iv,
        chatId: msg.chatId,
        peerPublicKeyBase64: remoteKey?.publicKeyBase64 || dirPubKey,
      });
    };
    try {
      let decrypted;
      try {
        decrypted = await attemptDecrypt(false);
      } catch (firstErr) {
        const firstReason = getDecryptErrorReason(firstErr);
        if (
          peerUid &&
          isUserKeysRemoteAvailable() &&
          (firstReason === 'auth_mismatch' || firstReason === 'key_missing')
        ) {
          decrypted = await attemptDecrypt(true);
        } else {
          throw firstErr;
        }
      }
      const safeDecrypted = sanitizeVisibleChatText(decrypted.text);
      const fallbackPlain = resolveChatMessagePlainText(msg);
      const nextText = safeDecrypted.trim().length > 0 ? safeDecrypted : fallbackPlain;
      if (nextText) {
        setDecryptedCache((prev) => ({ ...prev, [msg.messageId]: nextText }));
      }
    } catch (decErr) {
      const reason = getDecryptErrorReason(decErr);
      if (reason === 'auth_mismatch' || reason === 'malformed_payload' || reason === 'iv_missing') {
        markMessageDecryptUnrecoverable(msg.chatId, msg.messageId, reason);
      }
      // Never fall back to or cache raw ciphertext on decrypt failure
      const fallbackPlain = resolveChatMessagePlainText(msg) || ENCRYPTED_FALLBACK_PLACEHOLDER;
      setDecryptedCache((prev) => ({ ...prev, [msg.messageId]: fallbackPlain }));
    }
  };

  const openSaveContactSheet = useCallback(
    (preset?: {
      id?: string | null;
      contactUid?: string | null;
      displayName?: string;
      phoneNumber?: string;
      country?: string;
      preferredLanguage?: string;
    }) => {
      const existingByQuery = preset
        ? (preset.id ? contacts.find((c) => c.id === preset.id) : undefined) ||
          findMatchingSavedContact(contacts, {
            uid: preset.contactUid,
            phone: preset.phoneNumber,
          })
        : undefined;
      const targetCountryName =
        preset?.country || existingByQuery?.country || selectedCountry.name || COUNTRIES[0].name;
      const matchedCountryObj =
        COUNTRIES.find((c) => c.name.toLowerCase() === targetCountryName.toLowerCase()) ||
        selectedCountry;
      const initialPhone =
        (preset?.phoneNumber && preset.phoneNumber.trim()) ||
        getContactPhoneE164(existingByQuery) ||
        '';
      setEditingContactId(existingByQuery?.id || preset?.id || null);
      setEditingContactUid(existingByQuery?.contactUid || preset?.contactUid || null);
      setNewContactName((preset?.displayName ?? existingByQuery?.displayName ?? '').trim());
      setNewContactCountry(matchedCountryObj.name);
      setNewContactDialCode(matchedCountryObj.dialCode || '+94');
      setNewContactPhone(initialPhone);
      setNewContactLang(
        preset?.preferredLanguage || existingByQuery?.preferredLanguage || 'en'
      );
      setContactFormError(null);
      setShowAddContact(true);
    },
    [contacts, selectedCountry]
  );

  const openDirectChatForContact = useCallback(
    (c: ContactRecord) => {
      const phoneE164 = getContactPhoneE164(c);
      const matchedDir =
        directoryProfiles.find((p) => p.uid === c.contactUid) || undefined;
      const targetCountryObj =
        COUNTRIES.find((cn) => cn.name.toLowerCase() === (c.country || '').toLowerCase()) ||
        selectedCountry;
      const targetProfile: UserProfile = {
        uid: matchedDir?.uid || c.contactUid,
        fullName: c.displayName || matchedDir?.fullName || phoneE164 || 'PK Chat Contact',
        about: matchedDir?.about || 'Hey there! I am using PK Chat.',
        avatarUrl:
          profileMediaCache[c.contactUid]?.avatarDataUrl || matchedDir?.avatarUrl || '',
        country: c.country || matchedDir?.country || targetCountryObj.name,
        countryCode: matchedDir?.countryCode || targetCountryObj.code || 'LK',
        preferredLanguage: c.preferredLanguage || matchedDir?.preferredLanguage || 'en',
        preferredLanguageName:
          c.preferredLanguageName || matchedDir?.preferredLanguageName || 'English',
        e2eePublicKey: matchedDir?.e2eePublicKey || '',
        onlineStatus: matchedDir?.onlineStatus || 'offline',
      };
      void startDirectChat(targetProfile);
    },
    [directoryProfiles, profileMediaCache, selectedCountry, startDirectChat]
  );

  const liveE164Preview = useMemo(() => {
    const trimmed = newContactPhone.trim();
    if (!trimmed) return '';
    return normalizePhoneToE164(trimmed, newContactDialCode);
  }, [newContactDialCode, newContactPhone]);

  const saveContactModalNode = showAddContact ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={editingContactId ? 'Edit contact' : 'Add contact'}
      onClick={() => {
        if (!contactSaveBusy) setShowAddContact(false);
      }}
      className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-md w-full rounded-t-3xl sm:rounded-3xl bg-[#eef8ff]/95 dark:bg-slate-900/95 backdrop-blur-2xl border border-[#7dd3fc] dark:border-slate-800 p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-[#0C2D48] dark:text-white">
              {editingContactId ? 'Edit Contact' : 'New Contact'}
            </h3>
            <p className="text-[11px] text-[#0369A1]/80 dark:text-slate-400">
              Saved with E.164 format and synced across Contacts, Chats &amp; Calls
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddContact(false)}
            aria-label="Close contact sheet"
            className="p-2 rounded-full hover:bg-sky-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Name
            </label>
            <input
              type="text"
              value={newContactName}
              onChange={(e) => {
                setNewContactName(e.target.value);
                setContactFormError(null);
              }}
              placeholder="Contact full name"
              className="w-full px-4 py-2.5 rounded-xl bg-white/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Country &amp; Dial Code
            </label>
            <select
              value={newContactCountry}
              onChange={(e) => {
                const chosen = COUNTRIES.find((c) => c.name === e.target.value);
                setNewContactCountry(e.target.value);
                if (chosen?.dialCode) setNewContactDialCode(chosen.dialCode);
              }}
              className="w-full px-4 py-2.5 rounded-xl bg-white/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm text-slate-900 dark:text-white"
            >
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.name}>
                  {c.flag} {c.name} ({c.dialCode})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Phone number (E.164)
            </label>
            <div className="flex items-center gap-2">
              <span className="px-3 py-2.5 rounded-xl bg-sky-100/80 dark:bg-slate-800 border border-[#7dd3fc]/75 dark:border-slate-700 text-xs font-mono font-bold text-[#0369a1] dark:text-[#38bdf8] shrink-0">
                {newContactDialCode}
              </span>
              <input
                type="tel"
                inputMode="tel"
                value={newContactPhone}
                onChange={(e) => {
                  setNewContactPhone(e.target.value);
                  setContactFormError(null);
                }}
                placeholder="071 786 0693 or +94717860693"
                className="flex-1 min-w-0 px-4 py-2.5 rounded-xl bg-white/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-white"
              />
            </div>
            {liveE164Preview && (
              <p className="mt-1 text-[11px] font-mono text-[#0284c7] dark:text-[#38bdf8]">
                E.164: {liveE164Preview}
              </p>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Preferred language
            </label>
            <select
              value={newContactLang}
              onChange={(e) => setNewContactLang(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-white/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm text-slate-900 dark:text-white"
            >
              {LANGUAGES.filter((l) => l.supported).map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </div>
        </div>

        {contactFormError && (
          <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
            {contactFormError}
          </p>
        )}

        <button
          type="button"
          disabled={contactSaveBusy}
          onClick={async () => {
            if (!newContactName.trim()) {
              setContactFormError('Enter a contact name.');
              return;
            }
            if (!newContactPhone.trim() && !editingContactUid) {
              setContactFormError('Enter a phone number.');
              return;
            }
            setContactFormError(null);
            setContactSaveBusy(true);
            try {
              const lang = LANGUAGES.find((l) => l.code === newContactLang) || LANGUAGES[0];
              const saved = await saveOrUpdateContact({
                id: editingContactId || undefined,
                contactUid: editingContactUid || undefined,
                displayName: newContactName.trim(),
                phoneNumber: newContactPhone.trim(),
                dialCode: newContactDialCode,
                country: newContactCountry,
                preferredLanguage: lang.code,
                preferredLanguageName: lang.name,
              });
              setContactProfileTarget((prev) =>
                prev &&
                ((editingContactUid && prev.uid === editingContactUid) ||
                  prev.uid === saved.contactUid)
                  ? {
                      ...prev,
                      name: saved.displayName,
                      phone: getContactPhoneE164(saved) || prev.phone,
                      country: saved.country || prev.country,
                    }
                  : prev
              );
              setNewContactName('');
              setNewContactPhone('');
              setEditingContactId(null);
              setEditingContactUid(null);
              setShowAddContact(false);
            } catch (err) {
              setContactFormError(
                err instanceof Error ? err.message : 'Unable to save contact.'
              );
            } finally {
              setContactSaveBusy(false);
            }
          }}
          className="w-full py-3 rounded-xl pk-sky-glass-btn disabled:opacity-60 text-sm font-semibold"
        >
          {contactSaveBusy ? 'Saving...' : editingContactId ? 'Update Contact' : 'Save Contact'}
        </button>
      </div>
    </div>
  ) : null;

  const newGroupModalNode = showNewGroup ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create Multi-Language Group"
      onClick={() => setShowNewGroup(false)}
      className="fixed inset-0 z-[78] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-md w-full rounded-3xl bg-[#e3f3ff]/92 dark:bg-slate-900/95 backdrop-blur-2xl border border-[#7dd3fc] dark:border-slate-800 p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">Create Multi-Language Group</h3>
          <button type="button" onClick={() => setShowNewGroup(false)} className="p-2">
            <X className="w-5 h-5" />
          </button>
        </div>
        <input
          type="text"
          value={newGroupName}
          onChange={(e) => setNewGroupName(e.target.value)}
          placeholder="Group name (e.g. London & Colombo Team)"
          className="w-full px-4 py-2.5 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm"
        />
        <input
          type="text"
          value={newGroupDesc}
          onChange={(e) => setNewGroupDesc(e.target.value)}
          placeholder="Group description (optional)"
          className="w-full px-4 py-2.5 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm"
        />
        <div className="max-h-40 overflow-y-auto space-y-1.5 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5">
          {directoryProfiles.map((m) => (
            <label key={m.uid} className="flex items-center gap-2 text-xs cursor-pointer py-1">
              <input
                type="checkbox"
                checked={selectedGroupMembers.includes(m.uid)}
                onChange={(e) =>
                  setSelectedGroupMembers((prev) =>
                    e.target.checked ? [...prev, m.uid] : prev.filter((id) => id !== m.uid)
                  )
                }
              />
              <span>
                {m.fullName} ({m.preferredLanguageName})
              </span>
            </label>
          ))}
        </div>
        <button
          type="button"
          onClick={async () => {
            if (!newGroupName.trim()) return;
            await createGroupChat({
              name: newGroupName.trim(),
              description: newGroupDesc,
              memberIds: selectedGroupMembers,
            });
            setNewGroupName('');
            setNewGroupDesc('');
            setShowNewGroup(false);
          }}
          className="w-full py-3 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-semibold"
        >
          Create Group Chat
        </button>
      </div>
    </div>
  ) : null;

  const scheduleModalNode = showScheduleModal ? (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-lg w-full max-h-[90vh] overflow-y-auto rounded-3xl bg-[#e3f3ff]/92 dark:bg-slate-900/95 backdrop-blur-2xl border border-[#7dd3fc] dark:border-slate-800 p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold">⏰ Scheduled Wishes &amp; Greetings</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Schedule family, birthday, anniversary, and midnight New Year wishes
            </p>
          </div>
          <button type="button" onClick={() => setShowScheduleModal(false)} aria-label="Close schedule modal">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {(['chat_wish', 'status'] as const).map((pt) => (
            <button
              key={pt}
              type="button"
              onClick={() => setSchedPostType(pt)}
              className={`py-2 rounded-xl text-xs font-semibold border ${
                schedPostType === pt
                  ? 'border-[#0284c7] bg-sky-50 dark:bg-sky-950/40 text-[#0284c7] dark:text-[#38bdf8]'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              {pt === 'chat_wish' ? 'Chat Wish' : 'Scheduled Status'}
            </button>
          ))}
        </div>

        {/* Celebration Greeting Broadcast Preset & One-Tap Tonight 12:00 AM Birthday Preset */}
        <div className="p-3.5 rounded-2xl bg-[#dff1ff]/82 dark:bg-slate-950 backdrop-blur-xl border border-[#7dd3fc]/75 dark:border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-bold text-[#0284c7] dark:text-[#38bdf8]">
              Celebration &amp; Birthday Timer Presets
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const tonightMidnight = getTonightMidnightDate();
                  setSchedWishDate(toLocalDateTimeInputValue(tonightMidnight));
                  setSchedEmoji('🎂');
                  if (!schedMessage.trim()) {
                    setSchedMessage(
                      '🎂🎉🥳 Happy Birthday! இனிய பிறந்தநாள் நல்வாழ்த்துக்கள்! Wishing you endless joy & blessings at 12:00 AM!'
                    );
                  }
                }}
                className="px-2.5 py-1 rounded-lg pk-sky-glass-btn text-[11px] font-bold"
              >
                ⏰ Tonight 12:00 AM
              </button>
              <button
                type="button"
                onClick={() => {
                  const tonightMidnight = getTonightMidnightDate();
                  setSchedWishDate(toLocalDateTimeInputValue(tonightMidnight));
                  setSchedSelectedFestival('fest_global_newyear');
                  setSchedEmoji('🎆');
                  setSchedMessage(
                    '🎆🥂✨ இனிய ஆங்கிலப் புத்தாண்டு நல்வாழ்த்துகள்! Happy Global New Year!'
                  );
                }}
                className="px-2.5 py-1 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-semibold"
              >
                🎆 Midnight New Year
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={schedSelectedFestival}
              onChange={(e) => {
                const preset = broadcastPresets.find((p) => p.id === e.target.value);
                setSchedSelectedFestival(e.target.value);
                if (preset) {
                  setSchedEmoji(preset.emoji);
                  setSchedMessage(preset.message);
                }
              }}
              className="flex-1 px-3 py-2 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-900 border border-[#7dd3fc]/75 dark:border-slate-800 text-xs"
            >
              {broadcastPresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={schedAiBusy}
              onClick={async () => {
                setSchedAiBusy(true);
                setSchedError(null);
                try {
                  const chosen =
                    broadcastPresets.find((p) => p.id === schedSelectedFestival) || broadcastPresets[0];
                  const targetDirect = activeDirectChat || directChats[0] || null;
                  const res = await generateCelebrationGreeting({
                    festivalTitle: chosen?.label || 'Global New Year 🎆',
                    languageCode: userProfile?.preferredLanguage || 'ta',
                    languageName: userProfile?.preferredLanguageName || 'Tamil',
                    recipientName:
                      activeScreen === 'individual_chat' ? activeDirectChat?.title || '' : targetDirect?.title || '',
                    isMidnightNewYear: chosen?.id === 'fest_global_newyear',
                  });
                  setSchedEmoji(chosen?.emoji || '✨');
                  setSchedMessage(res.greetingText);
                } catch (err) {
                  setSchedError(err instanceof Error ? err.message : 'Unable to generate celebration greeting.');
                } finally {
                  setSchedAiBusy(false);
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>{schedAiBusy ? 'Generating...' : 'Compose Wish'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {['🎉', '🎆', '🎂', '💍', '💒', '🫂', '🌾', '🪔', '🌙', '🎄', '🏛️', '✨'].map((em) => (
            <button
              key={em}
              type="button"
              onClick={() => setSchedEmoji(em)}
              className={`px-2.5 py-1 rounded-xl border text-base ${
                schedEmoji === em
                  ? 'border-[#0EA5E9] bg-sky-50 dark:bg-sky-950/40'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              {em}
            </button>
          ))}
        </div>

        <textarea
          rows={3}
          value={schedMessage}
          onChange={(e) => setSchedMessage(e.target.value)}
          placeholder="Write your scheduled birthday, festival, or midnight 12:00 AM wish..."
          className="w-full px-3.5 py-2.5 rounded-xl bg-[#eef8ff]/88 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm"
        />

        <div>
          <label className="block text-xs font-medium text-slate-500 mb-1">
            Future Delivery Date &amp; Time (Hidden until scheduled time · Auto-delivers offline)
          </label>
          <input
            type="datetime-local"
            value={schedWishDate}
            onChange={(e) => setSchedWishDate(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#eef8ff]/88 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-xs font-mono"
          />
        </div>

        {schedError && <p className="text-xs text-rose-600">{schedError}</p>}

        <button
          type="button"
          onClick={async () => {
            setSchedError(null);
            try {
              const targetDirect = activeDirectChat || directChats[0] || null;
              const targetChatId = currentChatId || targetDirect?.chatId || groupChats[0]?.groupId || '';
              const otherId =
                (activeScreen === 'group_chat'
                  ? activeGroupChat?.groupId
                  : targetDirect?.participantIds.find((p) => p !== userProfile?.uid)) ||
                userProfile?.uid ||
                '';
              const scheduledDateObj = new Date(schedWishDate);
              await schedulePKPost({
                postType: schedPostType,
                receiverId: schedPostType === 'chat_wish' ? otherId : '',
                chatId: schedPostType === 'chat_wish' ? targetChatId : '',
                message: schedMessage,
                emojiKey: schedEmoji,
                mediaUrl: '',
                wishTime: scheduledDateObj,
              });
              if (userProfile?.uid) {
                void saveScheduledItemToRtdb({
                  uid: userProfile.uid,
                  itemId: `sched_${Date.now()}`,
                  postType: schedPostType,
                  chatId: schedPostType === 'chat_wish' ? targetChatId : '',
                  message: schedMessage,
                  emojiKey: schedEmoji,
                  scheduledAtMs: scheduledDateObj.getTime(),
                });
              }
              setSchedMessage('');
              setShowScheduleModal(false);
              setChatSecurityToast('⏰ Scheduled wish saved! Hidden until scheduled time and auto-delivers at 12:00 AM.');
            } catch (err) {
              setSchedError(err instanceof Error ? err.message : 'Unable to schedule post');
            }
          }}
          className="w-full py-3 rounded-xl pk-sky-glass-btn text-sm font-bold"
        >
          Schedule Wish (Auto-Deliver Offline)
        </button>

        {scheduledPosts.length > 0 && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 max-h-32 overflow-y-auto">
            <p className="text-xs font-semibold text-slate-500">Scheduled Queue ({scheduledPosts.length})</p>
            {scheduledPosts.map((sp) => (
              <div key={sp.id} className="flex items-center justify-between text-xs p-2 rounded-lg bg-[#eef8ff]/85 dark:bg-slate-950 border border-[#bae6fd]/60 dark:border-slate-800">
                <span className="truncate pr-2">
                  {sp.emojiKey} {sp.message} ({sp.status})
                </span>
                {sp.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => cancelScheduledPost(sp.id)}
                    className="text-rose-600 font-semibold shrink-0"
                  >
                    Cancel
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  ) : null;

  const tajTributeModalNode = (() => {
    const inActiveConversation =
      (activeScreen === 'individual_chat' || activeScreen === 'group_chat') && Boolean(currentChatId);
    const fallbackDirect = !inActiveConversation ? directChats[0] || null : null;
    const fallbackGroup = !inActiveConversation && !fallbackDirect ? groupChats[0] || null : null;
    const targetIsGroup = inActiveConversation
      ? activeScreen === 'group_chat'
      : Boolean(fallbackGroup);
    const targetDirect = inActiveConversation
      ? activeScreen === 'individual_chat'
        ? activeDirectChat
        : null
      : fallbackDirect;
    const targetGroup = inActiveConversation
      ? activeScreen === 'group_chat'
        ? activeGroupChat
        : null
      : fallbackGroup;
    const targetId = inActiveConversation
      ? currentChatId
      : targetDirect?.chatId || targetGroup?.groupId || null;
    const targetLabel = targetIsGroup
      ? targetGroup?.name
      : targetDirect
        ? resolveDirectChatPartner(targetDirect)?.name || targetDirect.title
        : undefined;

    return (
      <TajMahalTributeModal
        open={showTajTributeModal}
        recipientLabel={targetLabel}
        onClose={() => setShowTajTributeModal(false)}
        onSendLove={async (rawMessage) => {
          const scanResult = sanitizeChatPayload(rawMessage);
          if (!scanResult.safe) {
            throw new Error(
              scanResult.blockedReason ||
                '🛡️ Cyber Shield Alert: Unsafe payload blocked before sending.'
            );
          }
          if (!targetId) {
            throw new Error('Create or select a chat conversation before sending the Taj Mahal tribute.');
          }
          const participantIds = targetIsGroup
            ? targetGroup?.memberIds || [userProfile?.uid || '']
            : targetDirect?.participantIds || [userProfile?.uid || ''];

          await sendMessage({
            chatId: targetId,
            chatType: targetIsGroup ? 'group' : 'direct',
            participantIds,
            text: scanResult.sanitizedText,
            messageType: 'text',
            e2eeEnabled: !targetIsGroup ? Boolean(targetDirect?.e2eeEnabled) : true,
          });

          setShowTajTributeModal(false);
          if (!inActiveConversation) {
            setActiveChat(targetId, targetIsGroup ? 'group' : 'direct');
            setActiveScreen(targetIsGroup ? 'group_chat' : 'individual_chat');
          } else {
            triggerAnimationEffect(scanResult.sanitizedText, 'taj');
          }
        }}
      />
    );
  })();

  // Screen 8: Home Screen
  if (activeScreen === 'home') {
    const activeSos = sosAlerts.filter((a) => a.status === 'active');
    const myAvatar = sanitizeUserAvatarUrl(profileMedia?.avatarDataUrl || userProfile?.avatarUrl);
    const myStatus =
      profileMedia?.statusMessage ||
      userProfile?.statusMessage ||
      profileMedia?.about ||
      userProfile?.about ||
      'Hey there! I am using PK CHAT.';
    return (
      <div className="p-4 lg:p-8 space-y-6">
        {/* All Blue Glassmorphic PK CHAT Profile & Global Chat Banner */}
        <section className="rounded-[20px] bg-gradient-to-br from-[#0284c7] via-[#0369a1] to-[#0072ff] dark:bg-none dark:bg-white/[0.035] dark:backdrop-blur-2xl text-white p-5 lg:p-6 border border-[#38bdf8]/40 dark:border-[#00c6ff]/30 shadow-[0_8px_32px_rgba(0,0,0,0.37)] flex flex-col md:flex-row md:items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setActiveScreen('profile')}
            className="flex items-center gap-4 text-left group"
          >
            <div className="rounded-full ring-2 ring-white/50 dark:ring-[#00c6ff]/70 dark:shadow-[0_0_15px_rgba(0,198,255,0.45)] shrink-0 group-hover:scale-105 transition-transform">
              <UserAvatar src={myAvatar} name={userProfile?.fullName} size="lg" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#e0f2fe] dark:text-[#38bdf8]">
                PK CHAT · Active • Zero-Trust Secured
              </p>
              <h1 className="text-xl lg:text-2xl font-bold truncate">
                {userProfile?.fullName || userAccount?.phoneNumber || 'Friend'}
              </h1>
              {userAccount?.phoneNumber && (
                <p className="text-xs font-mono font-semibold text-[#bae6fd] dark:text-[#38bdf8] flex items-center gap-1.5 mt-0.5">
                  <Phone className="w-3.5 h-3.5 shrink-0" />
                  <span>Active Number: {userAccount.phoneNumber}</span>
                </p>
              )}
              <p className="text-xs text-[#e0f2fe] dark:text-slate-300 truncate max-w-md">{myStatus}</p>
              <p className="mt-0.5 text-[11px] text-[#bae6fd] dark:text-[#38bdf8]/90">
                {userProfile?.country} · Receiving chats in{' '}
                <span className="font-semibold text-white">
                  {userProfile?.preferredLanguageName || 'English'}
                </span>{' '}
                · Tap to customize profile
              </p>
            </div>
          </button>

          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveScreen('contacts')}
              className="px-4 py-2.5 rounded-xl bg-gradient-to-br from-[#00c6ff] to-[#0072ff] hover:brightness-110 text-white text-xs font-bold flex items-center gap-2 whitespace-nowrap shadow-[0_0_15px_rgba(0,198,255,0.4)] transition-all"
            >
              <MessageSquarePlus className="w-4 h-4" />
              <span>+ Start Global Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveScreen('translation_settings')}
              className="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 dark:border-[#00c6ff]/30 text-white text-xs font-semibold whitespace-nowrap transition-colors"
            >
              Switch Language
            </button>
          </div>
        </section>

        {/* In-App Mobile Number Registration Card */}
        {userAccount && !userAccount.phoneNumber && (
          <section className="p-4 lg:p-5 rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Phone className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                  <span>Save Your Mobile Phone Number</span>
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  Enter your mobile phone number to save it securely in your PK Chat profile (no SMS OTP required). Each phone number is uniquely bound to one account.
                </p>
              </div>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setHomePhoneBusy(true);
                setHomePhoneStatus(null);
                try {
                  await linkPhoneForDiscovery(homePhoneInput, true, homePhoneDial);
                  setHomePhoneStatus('Mobile phone number saved securely to your PK Chat profile.');
                  setHomePhoneInput('');
                } catch (err) {
                  setHomePhoneStatus(
                    err instanceof Error ? err.message : 'Unable to save mobile phone number.'
                  );
                } finally {
                  setHomePhoneBusy(false);
                }
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <select
                value={homePhoneDial}
                onChange={(e) => setHomePhoneDial(e.target.value)}
                className="px-3 py-2 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-900 border border-[#7dd3fc]/75 dark:border-slate-800 text-xs font-mono"
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.dialCode}>
                    {c.flag} {c.dialCode}
                  </option>
                ))}
              </select>
              <input
                type="tel"
                inputMode="tel"
                value={homePhoneInput}
                onChange={(e) => setHomePhoneInput(e.target.value)}
                placeholder="Enter mobile number (e.g. 071 786 0693)"
                className="flex-1 px-3.5 py-2 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-900 border border-[#7dd3fc]/75 dark:border-slate-800 text-xs font-mono"
              />
              <button
                type="submit"
                disabled={homePhoneBusy || !homePhoneInput.trim()}
                className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
              >
                {homePhoneBusy ? 'Saving...' : 'Save Phone Number'}
              </button>
            </form>
            {homePhoneStatus && (
              <p className="text-xs font-medium text-blue-800 dark:text-blue-200">
                {homePhoneStatus}
              </p>
            )}
          </section>
        )}

        {/* Key Overview Row */}
        <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            onClick={() => setActiveScreen('chat_list')}
            className="p-5 rounded-2xl bg-[#e3f3ff]/78 dark:bg-slate-900 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 text-left hover:border-[#0284c7] shadow-[0_6px_22px_rgba(2,132,199,0.1)] transition-colors"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">Active Conversations</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {directChats.length + groupChats.length}
            </p>
            <p className="mt-1 text-xs text-[#0284c7] dark:text-[#38bdf8]">
              {directChats.length} direct · {groupChats.length} groups
            </p>
          </button>

          <button
            onClick={() => setActiveScreen('contacts')}
            className="p-5 rounded-2xl bg-[#e3f3ff]/78 dark:bg-slate-900 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 text-left hover:border-blue-500 shadow-[0_6px_22px_rgba(2,132,199,0.1)] transition-colors"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">Global Directory</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {directoryProfiles.length}
            </p>
            <p className="mt-1 text-xs text-blue-700 dark:text-blue-400">
              {contacts.length} saved contacts
            </p>
          </button>

          <button
            onClick={() => setActiveScreen('disaster_alerts')}
            className="p-5 rounded-2xl bg-[#e3f3ff]/78 dark:bg-slate-900 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 text-left hover:border-amber-500 shadow-[0_6px_22px_rgba(2,132,199,0.1)] transition-colors"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">Official Disaster Feed</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {disasterAlerts.length}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              USGS &amp; NOAA verified alerts
            </p>
          </button>

          <button
            onClick={() => setActiveScreen('subscription')}
            className="p-5 rounded-2xl bg-[#e3f3ff]/78 dark:bg-slate-900 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 text-left hover:border-[#0284c7] shadow-[0_6px_22px_rgba(2,132,199,0.1)] transition-colors"
          >
            {(() => {
              const entitlement = getSubscriptionEntitlement({
                phoneNumber: userAccount?.phoneNumber,
                subscription,
              });
              return (
                <>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Subscription Plan</p>
                  <p className="mt-2 text-lg font-bold text-slate-900 dark:text-white capitalize">
                    {subscription?.status === 'active'
                      ? 'Active · $5/yr'
                      : '1-Year Free Usage'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {entitlement.badgeLabel}
                  </p>
                </>
              );
            })()}
          </button>
        </section>

        {/* Active SOS Notice if triggered */}
        {activeSos.length > 0 && (
          <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-rose-800 dark:text-rose-200">
                User SOS Alert Active ({activeSos.length})
              </p>
              <p className="text-xs text-rose-700 dark:text-rose-300">
                User-generated alert shared with trusted emergency contacts. Official emergency services are not auto-dispatched.
              </p>
            </div>
            <button
              onClick={() => setActiveScreen('sos_emergency')}
              className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold whitespace-nowrap"
            >
              Manage SOS
            </button>
          </div>
        )}

        {/* Two-column Workspace Overview */}
        <section className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-[#e3f3ff]/78 dark:bg-slate-900 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-[0_6px_22px_rgba(2,132,199,0.1)]">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Recent Chats &amp; Groups
              </h2>
              <button
                onClick={() => setActiveScreen('chat_list')}
                className="text-xs font-semibold text-[#0284c7] dark:text-[#38bdf8] hover:underline"
              >
                Open Chat List
              </button>
            </div>

            {directChats.length === 0 && groupChats.length === 0 ? (
              <div className="py-8 text-center space-y-3">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No conversations yet. Start a 1-to-1 chat from Contacts.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    onClick={() => setActiveScreen('contacts')}
                    className="px-4 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold"
                  >
                    Browse Directory
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {directChats.slice(0, 4).map((chat) => (
                  <button
                    key={chat.chatId}
                    onClick={() => {
                      setActiveChat(chat.chatId, 'direct');
                      setActiveScreen('individual_chat');
                    }}
                    className="w-full py-3.5 flex items-center justify-between text-left hover:bg-[#dff1ff]/80 dark:hover:bg-slate-800/50 rounded-xl px-2 transition-colors"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {chat.title || 'Direct Chat'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-md">
                        {chat.lastMessage || 'Encrypted bilingual channel ready'}
                      </p>
                    </div>
                    <span className="text-xs text-[#0284c7] dark:text-[#38bdf8] font-medium">
                      Open
                    </span>
                  </button>
                ))}
                {groupChats.slice(0, 3).map((grp) => (
                  <button
                    key={grp.groupId}
                    onClick={() => {
                      setActiveChat(grp.groupId, 'group');
                      setActiveScreen('group_chat');
                    }}
                    className="w-full py-3.5 flex items-center justify-between text-left hover:bg-[#dff1ff]/80 dark:hover:bg-slate-800/50 rounded-xl px-2 transition-colors"
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {grp.name} ({grp.memberIds.length} members)
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-md">
                        {grp.lastMessage || 'Multi-language group channel'}
                      </p>
                    </div>
                    <span className="text-xs text-blue-700 dark:text-blue-400 font-medium">
                      Group
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 bg-[#e3f3ff]/78 dark:bg-slate-900 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-[0_6px_22px_rgba(2,132,199,0.1)]">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Cloud Notifications &amp; Activity
            </h2>
            {notifications.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                No pending notifications. Messages, SOS events, and billing updates appear here in real time.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-64 overflow-y-auto">
                {notifications.map((n) => (
                  <div
                    key={n.id}
                    className="p-3 rounded-xl bg-[#eef8ff]/85 dark:bg-slate-950 border border-[#7dd3fc]/70 dark:border-slate-800 flex items-start justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        {n.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{n.body}</p>
                    </div>
                    {!n.read && (
                      <button
                        onClick={() => markNotificationRead(n.id)}
                        className="text-xs text-[#0284c7] dark:text-[#38bdf8] font-medium shrink-0"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  // Screen 9: Contacts Screen
  if (activeScreen === 'contacts') {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = extractNormalizedPhoneDigits(searchQuery);
    const filteredContacts = contacts.filter((c) => {
      if (!q) return true;
      const e164 = getContactPhoneE164(c);
      const cDigits = extractNormalizedPhoneDigits(e164 || c.phoneMasked);
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.country.toLowerCase().includes(q) ||
        (c.preferredLanguageName || c.preferredLanguage || '').toLowerCase().includes(q) ||
        (e164 || c.phoneMasked || '').toLowerCase().includes(q) ||
        (qDigits.length >= 3 && cDigits.includes(qDigits))
      );
    });
    const filteredDir = directoryProfiles.filter((p) => {
      if (!q) return true;
      const savedMatch = findMatchingSavedContact(contacts, { uid: p.uid });
      const savedPhone = getContactPhoneE164(savedMatch);
      const pDigits = extractNormalizedPhoneDigits(savedPhone);
      return (
        p.fullName.toLowerCase().includes(q) ||
        p.country.toLowerCase().includes(q) ||
        p.preferredLanguageName.toLowerCase().includes(q) ||
        (savedMatch?.displayName || '').toLowerCase().includes(q) ||
        (qDigits.length >= 3 && pDigits.includes(qDigits))
      );
    });

    return (
      <div className="p-4 lg:p-8 max-w-4xl mx-auto space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-bold text-[#0C2D48] dark:text-white tracking-tight">
              Select Contact
            </h1>
            <p className="text-xs font-medium text-[#0369A1]/80 dark:text-slate-400">
              {filteredContacts.length + filteredDir.length} PK Chat contacts · Messages automatically adapt to each contact&apos;s language
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start">
            <button
              type="button"
              onClick={() => setQrModalTab('scan_code')}
              className="px-4 py-2.5 rounded-full pk-marble-surface hover:brightness-105 text-[#0284c7] dark:text-[#38bdf8] text-xs font-semibold flex items-center gap-2 whitespace-nowrap transition-all"
            >
              <QrCode className="w-4 h-4" />
              <span>Scan QR</span>
            </button>
            <button
              type="button"
              onClick={() => setShowNewGroup(true)}
              className="px-4 py-2.5 rounded-full pk-marble-surface hover:brightness-105 text-[#0284c7] dark:text-[#38bdf8] text-xs font-semibold flex items-center gap-2 whitespace-nowrap transition-all"
            >
              <Users className="w-4 h-4" />
              <span>New group</span>
            </button>
            <button
              type="button"
              onClick={() => openSaveContactSheet()}
              className="px-4 py-2.5 rounded-full pk-sky-glass-btn text-xs font-semibold flex items-center gap-2 whitespace-nowrap transition-all"
            >
              <UserPlus className="w-4 h-4" />
              <span>New contact</span>
            </button>
          </div>
        </div>

        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[#0369A1]/70 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, phone, country, or language..."
            className="w-full pl-10 pr-9 py-2.5 rounded-full pk-marble-surface text-sm text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#0284c7]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear contact search"
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full hover:bg-sky-100 dark:hover:bg-slate-800 text-slate-500"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* WhatsApp-style Quick Action Rows: New group & New contact */}
        <div className="grid sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setShowNewGroup(true)}
            className="flex items-center gap-3.5 px-4 py-3 rounded-2xl pk-marble-surface hover:brightness-105 text-left transition-all"
          >
            <span className="w-10 h-10 rounded-full pk-sky-glass-btn flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#0C2D48] dark:text-white">New group</p>
              <p className="text-[11px] text-[#0369A1]/80 dark:text-slate-400 truncate">
                Start a multi-language group conversation
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => openSaveContactSheet()}
            className="flex items-center gap-3.5 px-4 py-3 rounded-2xl pk-marble-surface hover:brightness-105 text-left transition-all"
          >
            <span className="w-10 h-10 rounded-full pk-sky-glass-btn flex items-center justify-center shrink-0">
              <UserPlus className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#0C2D48] dark:text-white">New contact</p>
              <p className="text-[11px] text-[#0369A1]/80 dark:text-slate-400 truncate">
                Save an E.164 phone number for Chats &amp; Calls
              </p>
            </div>
          </button>
        </div>

        {/* Encrypted Phone Lookup & Consent-Based Connection */}
        <div className="pk-marble-surface rounded-[22px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#0C2D48] dark:text-white flex items-center gap-2">
                <Phone className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8]" />
                <span>Find &amp; Connect by Phone Number</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                Type a phone number to check if that person is on PK Chat (SHA-256 encrypted lookup — raw numbers stay private). Both users can accept or cancel anytime.
              </p>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setLookupError(null);
              setRequestStatusMsg(null);
              setLookupMatch(null);
              setLookupSearched(false);
              setLookupBusy(true);
              try {
                const match = await lookupUserByPhone(lookupPhoneInput, lookupDialCode);
                setLookupMatch(match);
                setLookupSearched(true);
              } catch (err) {
                setLookupError(err instanceof Error ? err.message : 'Unable to search phone directory.');
              } finally {
                setLookupBusy(false);
              }
            }}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <select
              value={lookupDialCode}
              onChange={(e) => setLookupDialCode(e.target.value)}
              className="px-3 py-2.5 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-xs font-mono shrink-0"
            >
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.dialCode}>
                  {c.flag} {c.name} ({c.dialCode})
                </option>
              ))}
            </select>
            <input
              type="tel"
              inputMode="tel"
              value={lookupPhoneInput}
              onChange={(e) => setLookupPhoneInput(e.target.value)}
              placeholder="Type mobile number (e.g. 071 786 0693)"
              className="flex-1 px-4 py-2.5 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-sm font-mono"
            />
            <button
              type="submit"
              disabled={lookupBusy || !lookupPhoneInput.trim()}
              className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
            >
              {lookupBusy ? 'Checking...' : 'Find on PK CHAT'}
            </button>
          </form>

          {lookupError && <p className="text-xs text-rose-600 dark:text-rose-400">{lookupError}</p>}
          {requestStatusMsg && <p className="text-xs text-[#0284c7] dark:text-[#38bdf8] font-medium">{requestStatusMsg}</p>}

          {lookupSearched && !lookupMatch && !lookupError && (
            <p className="text-xs text-slate-600 dark:text-slate-400 bg-[#dff1ff]/80 dark:bg-slate-950 p-3 rounded-xl border border-[#7dd3fc]/75 dark:border-slate-800">
              No discoverable PK CHAT user found for this phone number (either they have not linked a phone number yet or they cancelled phone discovery).
            </p>
          )}

          {lookupMatch && (
            <div className="p-4 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-[#bae6fd] dark:border-sky-900 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">{lookupMatch.fullName}</p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  PK CHAT Member · {lookupMatch.country} · Speaks {lookupMatch.preferredLanguageName}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    setLookupError(null);
                    try {
                      await sendContactRequest(lookupMatch);
                      setRequestStatusMsg(`Connection request sent to ${lookupMatch.fullName}. They can accept or cancel anytime.`);
                      setLookupMatch(null);
                      setLookupSearched(false);
                      setLookupPhoneInput('');
                    } catch (err) {
                      setLookupError(err instanceof Error ? err.message : 'Unable to send request.');
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold"
                >
                  Send Connection Request
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLookupMatch(null);
                    setLookupSearched(false);
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {(incomingContactRequests.some((r) => r.status === 'pending') ||
            outgoingContactRequests.some((r) => r.status === 'pending')) && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid md:grid-cols-2 gap-4">
              {incomingContactRequests
                .filter((r) => r.status === 'pending')
                .map((req) => (
                  <div
                    key={req.requestId}
                    className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        Incoming Request: {req.senderName}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">
                        {req.senderCountry} · Speaks {req.senderPreferredLanguageName}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => respondToContactRequest(req, 'accepted')}
                        className="px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        onClick={() => respondToContactRequest(req, 'declined')}
                        className="px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 text-xs font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ))}

              {outgoingContactRequests
                .filter((r) => r.status === 'pending')
                .map((req) => (
                  <div
                    key={req.requestId}
                    className="p-3.5 rounded-xl bg-[#dff1ff]/82 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        Sent to: {req.receiverName}
                      </p>
                      <p className="text-[11px] text-slate-500">Awaiting receiver approval</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => respondToContactRequest(req, 'cancelled')}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-rose-600 shrink-0"
                    >
                      Cancel Request
                    </button>
                  </div>
                ))}
            </div>
          )}
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          {/* Saved Contacts */}
          <div className="bg-[#e3f3ff]/78 dark:bg-slate-900 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-[0_6px_22px_rgba(2,132,199,0.1)]">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              My Saved Contacts ({filteredContacts.length})
            </h2>
            {filteredContacts.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                {searchQuery.trim()
                  ? `No saved contacts match "${searchQuery.trim()}".`
                  : 'No saved contacts yet. Tap New contact to add someone with an E.164 phone number.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredContacts.map((c) => {
                  const phoneE164 = getContactPhoneE164(c);
                  return (
                    <div
                      key={c.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => openDirectChatForContact(c)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openDirectChatForContact(c);
                        }
                      }}
                      aria-label={`Open chat with ${c.displayName}`}
                      className="py-3.5 px-2 -mx-2 rounded-xl flex items-center justify-between gap-3 cursor-pointer hover:bg-sky-50/75 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 text-left flex-1">
                        <UserAvatar
                          src={profileMediaCache[c.contactUid]?.avatarDataUrl}
                          name={c.displayName}
                          blocked={c.blocked}
                          size="md"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {c.displayName}{' '}
                            {c.blocked && (
                              <span className="text-xs text-rose-600 dark:text-rose-400">· Blocked</span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {phoneE164 || c.phoneMasked ? `${phoneE164 || c.phoneMasked} · ` : ''}
                            {c.country} · {c.preferredLanguageName || c.preferredLanguage}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            launchOutgoingCall({
                              targetUid: c.contactUid,
                              callType: 'audio',
                              targetName: c.displayName,
                              targetPhone: phoneE164 || c.phoneMasked,
                            });
                          }}
                          className="p-2 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white"
                          title={`Voice call ${c.displayName}`}
                          aria-label={`Voice call ${c.displayName}`}
                        >
                          <Phone className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            launchOutgoingCall({
                              targetUid: c.contactUid,
                              callType: 'video',
                              targetName: c.displayName,
                              targetPhone: phoneE164 || c.phoneMasked,
                            });
                          }}
                          className="p-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white"
                          title={`Video call ${c.displayName}`}
                          aria-label={`Video call ${c.displayName}`}
                        >
                          <Video className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openSaveContactSheet({
                              id: c.id,
                              contactUid: c.contactUid,
                              displayName: c.displayName,
                              phoneNumber: phoneE164,
                              country: c.country,
                              preferredLanguage: c.preferredLanguage,
                            });
                          }}
                          className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0284c7] dark:text-[#38bdf8]"
                          title={`Edit ${c.displayName}`}
                          aria-label={`Edit ${c.displayName}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void toggleBlockContact(c.id, !c.blocked);
                          }}
                          className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                          title={c.blocked ? 'Unblock contact' : 'Block contact'}
                        >
                          <Ban className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void reportContact(c.id, 'Reported spam or abusive behavior');
                          }}
                          className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-rose-600"
                          title="Report contact"
                        >
                          <Flag className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Global PK CHAT Directory */}
          <div className="bg-[#e3f3ff]/78 dark:bg-slate-900 backdrop-blur-2xl border border-[#7dd3fc]/75 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-[0_6px_22px_rgba(2,132,199,0.1)]">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Verified PK CHAT Members ({filteredDir.length})
            </h2>
            {filteredDir.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                No PK CHAT members match your search.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
                {filteredDir.map((member) => {
                  const blockedByMe = (
                    profileMedia?.blockedUserIds ??
                    userProfile?.blockedUserIds ??
                    []
                  ).includes(member.uid);
                  const cachedMedia = profileMediaCache[member.uid];
                  const savedMatch = findMatchingSavedContact(contacts, { uid: member.uid });
                  const displayName = savedMatch?.displayName || member.fullName;
                  const savedPhone = getContactPhoneE164(savedMatch);
                  const avatarSrc = blockedByMe
                    ? ''
                    : sanitizeUserAvatarUrl(cachedMedia?.avatarDataUrl || member.avatarUrl);
                  return (
                    <div
                      key={member.uid}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        void startDirectChat({
                          ...member,
                          fullName: displayName,
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void startDirectChat({
                            ...member,
                            fullName: displayName,
                          });
                        }
                      }}
                      aria-label={`Open chat with ${displayName}`}
                      className="py-3.5 px-2 -mx-2 rounded-xl flex items-center justify-between gap-3 cursor-pointer hover:bg-sky-50/75 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 text-left flex-1">
                        <UserAvatar
                          src={avatarSrc}
                          name={displayName}
                          blocked={blockedByMe}
                          size="md"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {displayName}{' '}
                            {member.uid === userProfile?.uid && (
                              <span className="text-xs text-[#0284c7] dark:text-[#38bdf8]">(You)</span>
                            )}
                            {blockedByMe && (
                              <span className="text-xs text-rose-600 dark:text-rose-400"> · Blocked</span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {savedPhone ? `${savedPhone} · ` : ''}
                            {member.country} · Speaks {member.preferredLanguageName} · {member.onlineStatus}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {member.uid !== userProfile?.uid && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (blockedByMe) {
                                void unblockUserByUid(member.uid);
                              } else {
                                void blockUserByUid(member.uid, displayName);
                              }
                            }}
                            className="p-1.5 rounded-lg border border-[#7dd3fc]/70 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-[#dff1ff]/80 dark:hover:bg-slate-800"
                            title={blockedByMe ? 'Unblock user' : 'Block user'}
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openSaveContactSheet({
                              id: savedMatch?.id,
                              contactUid: member.uid,
                              displayName,
                              phoneNumber: savedPhone,
                              country: member.country,
                              preferredLanguage: member.preferredLanguage,
                            });
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#eef8ff]/75 dark:bg-transparent border border-[#7dd3fc]/75 dark:border-slate-700 text-xs font-medium hover:bg-[#dff1ff] dark:hover:bg-slate-800"
                        >
                          {savedMatch ? 'Edit' : 'Save'}
                        </button>
                        {member.uid !== userProfile?.uid && !blockedByMe && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                launchOutgoingCall({
                                  targetUid: member.uid,
                                  callType: 'audio',
                                  targetName: displayName,
                                  targetPhone: savedPhone || undefined,
                                });
                              }}
                              className="p-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white"
                              title={`Voice call ${displayName}`}
                              aria-label={`Voice call ${displayName}`}
                            >
                              <Phone className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                launchOutgoingCall({
                                  targetUid: member.uid,
                                  callType: 'video',
                                  targetName: displayName,
                                  targetPhone: savedPhone || undefined,
                                });
                              }}
                              className="p-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white"
                              title={`Video call ${displayName}`}
                              aria-label={`Video call ${displayName}`}
                            >
                              <Video className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openContactInfoProfile({
                              uid: member.uid,
                              name: displayName,
                              phone: savedPhone || undefined,
                              avatar: avatarSrc,
                              about: cachedMedia?.about || member.about,
                              country: member.country,
                              isOnline: member.onlineStatus === 'online',
                            });
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-medium"
                        >
                          Info
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {saveContactModalNode}
        {newGroupModalNode}
        <QrCodeModal
          open={qrModalTab !== null}
          initialTab={qrModalTab || 'scan_code'}
          onClose={() => setQrModalTab(null)}
        />

        {/* Contact Profile Modal from Contacts Screen */}
        {showContactInfoModal && contactProfileTarget && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Contact profile info"
            onClick={() => setShowContactInfoModal(false)}
            className="fixed inset-0 z-[76] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="max-w-sm w-full rounded-3xl bg-[#eef8ff]/95 dark:bg-[#111B21]/95 backdrop-blur-2xl border border-sky-200 dark:border-sky-800/60 shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 pk-sky-glass-header text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <User className="w-5 h-5" />
                  <h3 className="text-base font-bold">Contact info</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowContactInfoModal(false)}
                  aria-label="Close contact info"
                  className="p-1.5 rounded-full hover:bg-white/20"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs">
                <div className="flex flex-col items-center text-center gap-2">
                  <UserAvatar
                    src={contactProfileTarget.avatar}
                    name={contactProfileTarget.name}
                    size="lg"
                  />
                  <p className="text-lg font-bold text-[#111B21] dark:text-white">
                    {contactProfileTarget.name}
                  </p>
                  <p className="text-[13px] font-semibold text-[#0284C7] dark:text-[#38BDF8] flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {contactProfileTarget.phone ||
                        (contactProfileLoading ? 'Checking profile...' : 'Phone number not set')}
                    </span>
                  </p>
                  {(contactProfileTarget.about || contactProfileTarget.country) && (
                    <p className="text-[12px] text-slate-600 dark:text-slate-300">
                      {contactProfileTarget.about || contactProfileTarget.country}
                    </p>
                  )}
                </div>

                {/* WhatsApp-style Classic Blue Quick Actions */}
                {contactProfileTarget.uid && contactProfileTarget.uid !== userProfile?.uid && (
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const targetUid = contactProfileTarget.uid!;
                        const targetProfile =
                          directoryProfiles.find((p) => p.uid === targetUid) ||
                          ({
                            uid: targetUid,
                            fullName: contactProfileTarget.name,
                            avatarUrl: contactProfileTarget.avatar,
                            country: contactProfileTarget.country || 'Sri Lanka',
                            countryCode: 'LK',
                            preferredLanguage: 'en',
                            preferredLanguageName: 'English',
                            onlineStatus: contactProfileTarget.isOnline ? 'online' : 'offline',
                          } as UserProfile);
                        setShowContactInfoModal(false);
                        void startDirectChat(targetProfile);
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-2xl bg-[#e0f2fe] hover:bg-[#bae6fd] dark:bg-[#0284c7]/20 dark:hover:bg-[#0284c7]/35 border border-[#7dd3fc]/70 dark:border-[#38bdf8]/40 text-[#0369a1] dark:text-[#38bdf8] font-semibold transition-colors"
                    >
                      <MessageSquare className="w-5 h-5" />
                      <span>Message</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowContactInfoModal(false);
                        launchOutgoingCall({
                          targetUid: contactProfileTarget.uid,
                          callType: 'audio',
                          targetName: contactProfileTarget.name,
                          targetPhone: contactProfileTarget.phone,
                        });
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-2xl bg-[#0284c7] hover:bg-[#0369a1] text-white font-semibold transition-colors shadow-xs"
                    >
                      <Phone className="w-5 h-5" />
                      <span>Audio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowContactInfoModal(false);
                        launchOutgoingCall({
                          targetUid: contactProfileTarget.uid,
                          callType: 'video',
                          targetName: contactProfileTarget.name,
                          targetPhone: contactProfileTarget.phone,
                        });
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 py-3 px-2 rounded-2xl bg-[#0369a1] hover:bg-[#075985] text-white font-semibold transition-colors shadow-xs"
                    >
                      <Video className="w-5 h-5" />
                      <span>Video</span>
                    </button>
                  </div>
                )}

                {contactProfileTarget.uid && contactProfileTarget.uid !== userProfile?.uid && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetUid = contactProfileTarget.uid!;
                      const matched = findMatchingSavedContact(contacts, {
                        uid: targetUid,
                        phone: contactProfileTarget.phone,
                      });
                      setShowContactInfoModal(false);
                      openSaveContactSheet({
                        id: matched?.id,
                        contactUid: targetUid,
                        displayName: matched?.displayName || contactProfileTarget.name,
                        phoneNumber: getContactPhoneE164(matched) || contactProfileTarget.phone || '',
                        country: matched?.country || contactProfileTarget.country,
                        preferredLanguage: matched?.preferredLanguage,
                      });
                    }}
                    className="w-full py-2.5 px-3.5 rounded-2xl bg-sky-50 hover:bg-sky-100 dark:bg-[#202C33] dark:hover:bg-[#2A3942] border border-sky-200 dark:border-slate-700 text-[#0284C7] dark:text-[#38BDF8] font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <Edit3 className="w-4 h-4" />
                    <span>
                      {findMatchingSavedContact(contacts, {
                        uid: contactProfileTarget.uid,
                        phone: contactProfileTarget.phone,
                      })
                        ? 'Edit Contact'
                        : 'Save Contact'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Screen 10: Chat List Screen (Clean Streamlined WhatsApp Mobile Proportions + Sky-Blue Glass)
  if (activeScreen === 'chat_list') {
    if (officialInboxOpen || emergencyAlertInboxOpen) {
      const isGlobalAlertChannel = emergencyAlertInboxOpen;
      const latestEmergencyForSidebar =
        globalEmergencyAlerts.length > 0
          ? globalEmergencyAlerts[globalEmergencyAlerts.length - 1]
          : null;

      return (
        <div className="flex w-full min-w-0 min-h-[360px] h-[calc(100dvh-7.5rem-env(safe-area-inset-bottom,0px))] lg:h-[calc(100dvh-3.5rem)] overflow-hidden">
          {/* Desktop Chats Sidebar (Normal Chat Box Layout — Zero Modals) */}
          <aside className="hidden lg:flex flex-col w-72 xl:w-80 shrink-0 border-r border-slate-200 dark:border-[#222E35] bg-white/92 dark:bg-[#111B21]">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-[#222E35] bg-sky-50/80 dark:bg-[#202C33] flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-[#000000] dark:text-[#E9EDEF]">Chats</p>
              <button
                type="button"
                onClick={() => {
                  setOfficialInboxOpen(false);
                  setEmergencyAlertInboxOpen(false);
                }}
                className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
              >
                All Chats
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-[#222E35]">
              <button
                type="button"
                onClick={openOfficialInboxAndMarkRead}
                className={`w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left transition-colors ${
                  officialInboxOpen
                    ? 'bg-sky-100/85 dark:bg-[#2A3942]'
                    : 'hover:bg-sky-50/50 dark:hover:bg-[#202C33]'
                }`}
              >
                <PkChatOfficialAvatar size="header" showVerifiedBadge />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#000000] dark:text-[#E9EDEF] truncate">
                    PK Chat Official ✓
                  </p>
                  <p className="text-[11px] text-[#000000]/75 dark:text-[#8696A0] truncate">
                    {officialChannelNotifications[0]?.title ||
                      officialGreetings[0]?.title ||
                      'App Greetings & PRASANTH KERANSIYA Updates'}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={openEmergencyAlertInboxAndMarkRead}
                className={`w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left transition-colors ${
                  emergencyAlertInboxOpen
                    ? 'bg-sky-100/85 dark:bg-[#2A3942]'
                    : 'hover:bg-sky-50/50 dark:hover:bg-[#202C33]'
                }`}
              >
                <PkGlobalAlertOfficialAvatar size="header" showVerifiedBadge />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#000000] dark:text-[#E9EDEF] truncate">
                    {PK_GLOBAL_ALERT_OFFICIAL_NAME} ✓
                  </p>
                  <p className="text-[11px] text-[#000000]/75 dark:text-[#8696A0] truncate">
                    {latestEmergencyForSidebar
                      ? latestEmergencyForSidebar.title
                      : 'Official Emergency, Disaster & Weather Warnings'}
                  </p>
                </div>
              </button>

              {directChats.map((chat) => {
                const p = resolveDirectChatPartner(chat);
                return (
                  <button
                    key={chat.chatId}
                    type="button"
                    onClick={() => {
                      setOfficialInboxOpen(false);
                      setEmergencyAlertInboxOpen(false);
                      setActiveChat(chat.chatId, 'direct');
                      setActiveScreen('individual_chat');
                    }}
                    className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left hover:bg-sky-50/50 dark:hover:bg-[#202C33] transition-colors"
                  >
                    <UserAvatar src={p.avatar} name={p.name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#000000] dark:text-[#E9EDEF] truncate">
                        {p.name}
                      </p>
                      <p className="text-[11px] text-[#000000]/70 dark:text-[#8696A0] truncate">
                        {chat.lastMessage || 'Ready to chat'}
                      </p>
                    </div>
                  </button>
                );
              })}

              {groupChats.map((grp) => (
                <button
                  key={grp.groupId}
                  type="button"
                  onClick={() => {
                    setOfficialInboxOpen(false);
                    setEmergencyAlertInboxOpen(false);
                    setActiveChat(grp.groupId, 'group');
                    setActiveScreen('group_chat');
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left hover:bg-sky-50/50 dark:hover:bg-[#202C33] transition-colors"
                >
                  <UserAvatar isGroup name={grp.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#000000] dark:text-[#E9EDEF] truncate">
                      {grp.name}
                    </p>
                    <p className="text-[11px] text-[#000000]/70 dark:text-[#8696A0] truncate">
                      {grp.memberIds.length} members · {grp.lastMessage || 'Group active'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </aside>

          {/* Normal Full-Pane Official Channel Chat Box (No Floating Card, No Modal Backdrop, No "X" Close Button) */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#e3f3ff]/96 dark:bg-[#111b21]">
            {/* Standard Chat Header with Back Arrow Navigation */}
            <header className="sticky top-0 z-20 px-2.5 sm:px-4 py-2.5 pk-sky-glass-header text-white shadow-sm shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => {
                      setOfficialInboxOpen(false);
                      setEmergencyAlertInboxOpen(false);
                    }}
                    className="w-[38px] h-[38px] min-w-[38px] min-h-[38px] flex items-center justify-center rounded-full bg-white/12 hover:bg-white/24 text-white transition-colors shrink-0"
                    aria-label="Back to Chats"
                  >
                    <ArrowLeft className="w-[20px] h-[20px]" />
                  </button>
                  {isGlobalAlertChannel ? (
                    <PkGlobalAlertOfficialAvatar size="header" />
                  ) : (
                    <PkChatOfficialAvatar size="header" />
                  )}
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[15px] font-bold leading-tight truncate">
                      {isGlobalAlertChannel ? `${PK_GLOBAL_ALERT_OFFICIAL_NAME} ✓` : 'PK Chat Official ✓'}
                    </h2>
                    <p className="text-[11.5px] text-sky-100/95 truncate leading-tight mt-0.5">
                      {isGlobalAlertChannel
                        ? isGlobalAlertModeActive
                          ? `Worldwide Feed · ${globalEmergencyAlerts.length} Alert${globalEmergencyAlerts.length === 1 ? '' : 's'}${disasterLastCheckedLabel ? ` · Checked ${disasterLastCheckedLabel}` : ''}`
                          : `Monitoring: ${activeAlertMonitoringContext.country || activeCountryName} (${activeAlertMonitoringContext.sourceLabel}) · ${globalEmergencyAlerts.length} Alert${globalEmergencyAlerts.length === 1 ? '' : 's'}${disasterLastCheckedLabel ? ` · Checked ${disasterLastCheckedLabel}` : ''}`
                        : 'App Greetings, Birthday & Festival Wishes · PRASANTH KERANSIYA'}
                    </p>
                  </div>
                </div>

                {isGlobalAlertChannel && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <select
                      aria-label="Filter alert feed by country or worldwide"
                      value={alertCountrySelection}
                      onChange={(e) => handleChatAlertCountryChange(e.target.value)}
                      className="max-w-[118px] sm:max-w-[155px] h-[34px] px-2 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold border border-white/25 focus:outline-none truncate"
                    >
                      <option value="AUTO" className="text-slate-900 bg-white">
                        Auto: {consentedLocation?.countryCode || detectedNetworkCountry?.countryCode || userProfile?.countryCode || selectedCountry.code}
                      </option>
                      <option value="GLOBAL" className="text-slate-900 bg-white">
                        Worldwide
                      </option>
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code} className="text-slate-900 bg-white">
                          {c.name} ({c.code})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleManualRefreshGlobalAlerts}
                      disabled={disasterAlertsRefreshing || tempPreviewLoading}
                      className="w-[34px] h-[34px] min-w-[34px] min-h-[34px] flex items-center justify-center rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors disabled:opacity-60"
                      aria-label="Refresh official global alerts"
                      title="Refresh official global alerts"
                    >
                      <RefreshCw
                        className={`w-[16px] h-[16px] ${disasterAlertsRefreshing || tempPreviewLoading ? 'animate-spin' : ''}`}
                      />
                    </button>
                    <AlertLanguageDropdown
                      selectedCode={emergencyAlertLang}
                      onSelect={handleEmergencyAlertLangChange}
                      variant="header"
                      ariaLabel="Switch global alert language"
                    />
                  </div>
                )}
              </div>
            </header>

            {/* Temporary Pre-Release Country & Test Drill Toolbar (Strictly Gated Behind TEMP_TEST_CHAT_ENABLED) */}
            {isGlobalAlertChannel && TEMP_TEST_CHAT_ENABLED && (
              <div className="px-3 py-2 bg-sky-50/95 dark:bg-[#17232c]/95 border-b border-sky-200/80 dark:border-slate-700/80 shrink-0 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[11px] font-bold text-[#0369a1] dark:text-[#38bdf8]">
                    Pre-Release Alert Test · Country & Drill Preview (Local Only)
                  </span>
                  <div className="flex items-center gap-1.5">
                    {tempAlertCountryPreset && (
                      <button
                        type="button"
                        onClick={() => handleEmergencyAlertLangChange(tempAlertCountryPreset.suggestedLanguage)}
                        className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-white dark:bg-slate-800 border border-sky-300 dark:border-slate-600 text-[#0369a1] dark:text-[#38bdf8] hover:bg-sky-100/70 transition-colors"
                      >
                        Test Lang ({tempAlertCountryPreset.suggestedLanguage.toUpperCase()})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleToggleTempDrillAlerts}
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold border transition-colors ${
                        tempDrillAlerts.length > 0
                          ? 'bg-amber-500 text-white border-amber-600 hover:bg-amber-600'
                          : 'bg-white dark:bg-slate-800 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700 hover:bg-amber-50'
                      }`}
                    >
                      {tempDrillAlerts.length > 0 ? 'Clear [TEST DRILL]' : 'Inject [TEST DRILL]'}
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleSelectTempAlertCountry(null)}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold border transition-colors ${
                      !tempAlertCountryPreset
                        ? 'bg-[#0284c7] text-white border-[#0284c7]'
                        : 'bg-white/90 dark:bg-slate-800 text-[#000000] dark:text-slate-200 border-sky-200 dark:border-slate-700 hover:bg-sky-100/60'
                    }`}
                  >
                    Live ({consentedLocation?.countryCode || userProfile?.countryCode || selectedCountry.code})
                  </button>
                  {TEMP_ALERT_TEST_COUNTRIES.map((preset) => {
                    const isSelected = tempAlertCountryPreset?.code === preset.code;
                    return (
                      <button
                        key={preset.code}
                        type="button"
                        onClick={() => handleSelectTempAlertCountry(preset)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold border transition-colors ${
                          isSelected
                            ? 'bg-[#0284c7] text-white border-[#0284c7]'
                            : 'bg-white/90 dark:bg-slate-800 text-[#000000] dark:text-slate-200 border-sky-200 dark:border-slate-700 hover:bg-sky-100/60'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Clean Frosted-Glass Chat Message Canvas */}
            <div className="relative flex-1 min-h-0 flex flex-col pk-chat-canvas">
              {isGlobalAlertChannel ? (
                <div className="relative z-10 flex-1 min-h-0 p-3.5 sm:p-5 overflow-y-auto overscroll-contain scroll-pt-16 pb-8 space-y-2.5">
                  {(disasterApiUnreachable || tempPreviewError) && (
                    <div
                      role="status"
                      className="w-full max-w-[92%] sm:max-w-[78%] rounded-xl px-3 py-2 bg-amber-50/95 dark:bg-amber-950/60 border border-amber-300/80 dark:border-amber-700/70 text-[11.5px] text-amber-950 dark:text-amber-100 flex items-center justify-between gap-2"
                    >
                      <span className="leading-snug">
                        {tempPreviewError
                          ? `Alert server unreachable: ${tempPreviewError}`
                          : 'Unable to reach the live official alert server right now. Check your connection or API host configuration and tap Retry.'}
                      </span>
                      <button
                        type="button"
                        onClick={handleManualRefreshGlobalAlerts}
                        className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold shrink-0"
                      >
                        Retry
                      </button>
                    </div>
                  )}

                  {globalEmergencyAlerts.length > 0 ? (
                    <MessengerDisasterAlerts
                      variant="chat_message"
                      maxVisible={30}
                      showAllGlobal={isGlobalAlertModeActive}
                      userLocation={
                        isGlobalAlertModeActive
                          ? null
                          : {
                              country: activeAlertMonitoringContext.country,
                              countryCode: activeAlertMonitoringContext.countryCode,
                              city: activeAlertMonitoringContext.city,
                              region: activeAlertMonitoringContext.region,
                              latitude: activeAlertMonitoringContext.latitude,
                              longitude: activeAlertMonitoringContext.longitude,
                              language: emergencyAlertLang,
                            }
                      }
                      alertsOverride={effectiveAlertsOverride}
                      allowTestDrillAlerts={TEMP_TEST_CHAT_ENABLED && tempDrillAlerts.length > 0}
                      selectedLanguage={emergencyAlertLang}
                      onLanguageChange={handleEmergencyAlertLangChange}
                    />
                  ) : (
                    <div className="w-fit max-w-[88%] rounded-[14px] rounded-tl-[4px] px-3.5 py-2.5 pk-received-bubble-glass text-[#000000] dark:text-[#e9edef] text-[12.5px] leading-snug space-y-1">
                      <p className="font-medium">
                        {isGlobalAlertModeActive ? (
                          'No active verified government disaster, health, or space-weather alerts worldwide right now.'
                        ) : (
                          <>
                            No active verified government disaster, health, or space-weather alerts for{' '}
                            <span className="font-bold">{activeAlertMonitoringContext.country || activeCountryName}</span>{' '}
                            right now.
                          </>
                        )}
                      </p>
                      <p className="text-[11px] text-[#000000]/75 dark:text-[#aebac1]">
                        Monitoring: {activeAlertMonitoringContext.country || activeCountryName} (
                        {activeAlertMonitoringContext.sourceLabel})
                        {disasterLastCheckedLabel ? ` · Last checked ${disasterLastCheckedLabel}` : ''}
                        {disasterFeedErrors.length > 0 && !disasterApiUnreachable
                          ? ` · ${disasterFeedErrors.length} regional feed${disasterFeedErrors.length === 1 ? '' : 's'} retrying`
                          : ''}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="relative flex-1 min-h-0 flex flex-col">
                  {(officialDoveFlightActive || officialWishHeartShower.length > 0) && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 z-[95] overflow-hidden"
                    >
                      {officialDoveFlightActive && (
                        <div
                          data-testid="pk-official-peace-dove-flight"
                          className="absolute top-5 inset-x-0 h-14"
                        >
                          <span className="inline-flex items-center gap-1 animate-pk-peace-dove-flight text-[30px] drop-shadow-[0_4px_12px_rgba(255,255,255,0.85)] select-none">
                            🕊️
                          </span>
                        </div>
                      )}
                      {officialWishHeartShower.length > 0 && (
                        <PkChatHeartShowerOverlay particles={officialWishHeartShower} />
                      )}
                    </div>
                  )}
                  <div className="relative z-10 flex-1 min-h-0 overflow-y-auto overscroll-contain scroll-pt-16 px-3.5 sm:px-5 pt-4 pb-10 flex flex-col space-y-3.5">
                  {/* Official app news & PRASANTH KERANSIYA updates rendered strictly as compact short chat text bubbles */}
                  {officialChannelNotifications
                    .slice()
                    .reverse()
                    .map((n) => {
                      const dt = parseAnyTimestampDate(n.createdAt) || new Date();
                      const dateTimeLabel = Number.isNaN(dt.getTime())
                        ? ''
                        : `${dt.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })} · ${dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
                      return (
                        <div key={n.id} className="flex flex-col items-start shrink-0">
                          <div className="w-fit max-w-[88%] rounded-[14px] rounded-tl-[4px] px-3 py-2 pk-received-bubble-glass text-[#000000] dark:text-[#e9edef]">
                            <p className="text-[13px] font-semibold leading-snug break-words">{n.title}</p>
                            {n.body && (
                              <p className="text-[12.5px] leading-snug mt-0.5 break-words">{n.body}</p>
                            )}
                            <div className="mt-1 flex justify-end">
                              <span className="text-[10.5px] font-semibold text-[#000000] dark:text-[#d1d7db] tabular-nums">
                                {dateTimeLabel}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}

                  {/* ALL Official Greetings — unboxed natural incoming chat stream, Tamil -> English -> Sinhala, zero clipping */}
                  {officialGreetings
                    .slice()
                    .reverse()
                    .map((g, idx) => {
                      const selectedReaction = officialGreetingReactions[g.id] || null;
                      const isLiked = selectedReaction === 'like';
                      const isHearted = selectedReaction === 'heart';
                      const isWelcome = g.id === WELCOME_GREETING_ID;
                      const repliesForWish = officialOwnerReplies.filter((r) => r.wishId === g.id);
                      const msgDate = g.createdAtIso
                        ? new Date(g.createdAtIso)
                        : new Date(officialClockTick - (officialGreetings.length - 1 - idx) * 60_000);
                      const safeDate = Number.isNaN(msgDate.getTime()) ? new Date() : msgDate;
                      const compactDateTime = `${safeDate.toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })} · ${safeDate.toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}`;
                      const sections = g.sections;
                      return (
                        <div
                          key={g.id}
                          data-testid={isWelcome ? 'pk-official-welcome-card' : `pk-official-greeting-${g.occasion}`}
                          className="flex flex-col items-start gap-1.5 shrink-0 w-full"
                        >
                          <div
                            className={
                              isWelcome
                                ? 'w-full max-w-[94%] sm:max-w-[86%] rounded-[14px] rounded-tl-[4px] px-3.5 py-2.5 pk-received-bubble-glass text-[#0f172a] dark:text-[#e9edef]'
                                : 'w-full max-w-[94%] sm:max-w-[86%] rounded-[16px] rounded-tl-[4px] px-3.5 py-2.5 bg-[#e8f5ff]/92 dark:bg-[#102c42]/92 border border-[#7dd3fc]/55 dark:border-[#38bdf8]/30 text-[#0f172a] dark:text-[#e9edef]'
                            }
                          >
                            <div className="flex items-baseline justify-between gap-2 mb-1.5">
                              <span className="text-[12.5px] font-bold text-[#0369a1] dark:text-[#7dd3fc] break-words">
                                🕊️💙 {g.title.replace(/^🕊️[💙💚]\s*/, '')}
                              </span>
                              <span className="text-[10px] font-semibold text-[#0369a1]/80 dark:text-[#bae6fd] shrink-0 whitespace-nowrap">
                                PK Chat Official ✓
                              </span>
                            </div>

                            {sections ? (
                              <div className="space-y-2.5 text-[13px] leading-relaxed text-[#0f172a] dark:text-[#f1f5f9]">
                                <p className="whitespace-pre-line break-words">
                                  {sections.ta}
                                </p>
                                <p className="pt-2 border-t border-[#7dd3fc]/35 dark:border-[#38bdf8]/20 whitespace-pre-line break-words">
                                  {sections.en}
                                </p>
                                <p className="pt-2 border-t border-[#7dd3fc]/35 dark:border-[#38bdf8]/20 whitespace-pre-line break-words">
                                  {sections.si}
                                </p>
                                <p className="pt-1 text-[11.5px] font-bold italic text-[#0369a1] dark:text-[#7dd3fc] break-words">
                                  {isWelcome
                                    ? getLocalizedWelcomeFoundersSignature(appLanguage)
                                    : sections.signature || OFFICIAL_FOUNDERS_SIGNATURE}
                                </p>
                              </div>
                            ) : (
                              <p className="text-[13px] leading-relaxed whitespace-pre-line break-words">
                                {g.body.trim()}
                              </p>
                            )}

                            <div className="mt-2.5 pt-2 border-t border-[#7dd3fc]/35 dark:border-[#38bdf8]/20 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-pressed={isLiked}
                                  aria-label="Thumbs up greeting"
                                  onClick={() => handleToggleOfficialReaction(g.id, 'like')}
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all inline-flex items-center gap-1 ${
                                    isLiked
                                      ? 'bg-[#0284c7] text-white border-[#0284c7] shadow-sm'
                                      : 'bg-white/75 dark:bg-slate-800/75 text-[#0369a1] dark:text-[#7dd3fc] border-[#7dd3fc]/70 dark:border-[#38bdf8]/35 hover:bg-white'
                                  }`}
                                >
                                  <span aria-hidden="true">👍</span>
                                  <span>{isLiked ? 'Liked' : 'Like'}</span>
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={isHearted}
                                  aria-label="Classic Blue Heart greeting"
                                  onClick={() => handleToggleOfficialReaction(g.id, 'heart')}
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all inline-flex items-center gap-1 ${
                                    isHearted
                                      ? 'bg-[#0284c7] text-white border-[#0284c7] shadow-[0_3px_10px_rgba(2,132,199,0.35)]'
                                      : 'bg-white/75 dark:bg-slate-800/75 text-[#0284c7] dark:text-[#7dd3fc] border-[#7dd3fc]/80 dark:border-[#38bdf8]/40 hover:bg-white'
                                  }`}
                                >
                                  <span aria-hidden="true">💙</span>
                                  <span>{isHearted ? 'Hearted' : 'Heart'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSendOfficialQuickReply(g.id, g.title, 'Same to you')}
                                  className="px-2 py-1 text-[10.5px] font-semibold text-[#0369a1] dark:text-[#7dd3fc] hover:underline"
                                >
                                  Same to you
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSendOfficialQuickReply(g.id, g.title, 'Thanks')}
                                  className="px-2 py-1 text-[10.5px] font-semibold text-[#0369a1] dark:text-[#7dd3fc] hover:underline"
                                >
                                  Thanks
                                </button>
                              </div>
                              <span className="text-[10.5px] font-semibold text-[#0f172a]/75 dark:text-[#cbd5e1] tabular-nums whitespace-nowrap">
                                {compactDateTime}
                              </span>
                            </div>
                          </div>

                          {/* Auto-Acknowledgment Pill from PK Chat Official on Heart 💙 / Thumbs Up 👍 */}
                          {officialAutoAcks[g.id] && (
                            <div
                              data-testid={`pk-official-auto-ack-${g.id}`}
                              className="w-fit max-w-[88%] rounded-[14px] rounded-tl-[4px] px-3 py-1.5 bg-[#e0f2fe]/95 dark:bg-[#0c2d48]/92 border border-[#7dd3fc]/75 dark:border-[#38bdf8]/35 text-[11.5px] font-medium text-[#0369a1] dark:text-[#bae6fd] shadow-xs break-words"
                            >
                              <span>{officialAutoAcks[g.id].text}</span>
                              <span className="ml-2 text-[10px] font-semibold opacity-75 tabular-nums whitespace-nowrap">
                                {new Date(officialAutoAcks[g.id].createdAtIso).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                          )}

                          {/* Routed Replies Shown as Compact Normal Right-Aligned Chat Bubbles */}
                          {repliesForWish.length > 0 && (
                            <div className="w-full space-y-1">
                              {repliesForWish.slice(-3).map((rep) => (
                                <div key={rep.id} className="flex flex-col items-end">
                                  <div className="w-fit max-w-[78%] px-3 py-1.5 rounded-[14px] rounded-tr-[4px] pk-sent-bubble-glass text-[#000000] dark:text-white text-[12.5px] leading-snug">
                                    <span>{rep.replyText}</span>
                                    <span className="ml-2 text-[10px] font-semibold text-[#000000] dark:text-sky-100/90 tabular-nums">
                                      {rep.sentAt} ✓✓
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Clean Channel Footer */}
            <footer className="px-4 py-2 bg-[#dff1ff]/95 dark:bg-[#202c33] border-t border-[#7dd3fc]/75 dark:border-[#2a3942] flex items-center justify-between gap-2 text-[11px] text-[#000000] dark:text-[#d1d7db] shrink-0">
              <span className="truncate font-medium">
                {isGlobalAlertChannel
                  ? 'Verified Official Government, WHO, NASA & Meteorological Feeds Only'
                  : 'PK Chat Official (com.pkset.app) · Greetings, Wishes & Updates — PRASANTH KERANSIYA'}
              </span>
              {isGlobalAlertChannel && (
                <button
                  type="button"
                  onClick={() => {
                    setEmergencyAlertInboxOpen(false);
                    setActiveScreen('sos_emergency');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold shrink-0 inline-flex items-center gap-1"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>SOS</span>
                </button>
              )}
            </footer>
          </div>
        </div>
      );
    }

    return (
      <div className="relative min-h-full p-3 sm:p-5 lg:p-8 space-y-3">
        <div className="relative z-10 space-y-3">
          {/* Compact My Phone Number Display & Save Strip (Supabase + localStorage) */}
          <div className="rounded-[20px] bg-white/62 dark:bg-white/[0.06] backdrop-blur-[14px] border border-white/85 dark:border-[#00c6ff]/30 px-3.5 py-2.5 shadow-xs">
            {userAccount?.phoneNumber && !editingChatListPhone ? (
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-full bg-[#e0f2fe] dark:bg-[#0284c7]/25 text-[#0284c7] dark:text-[#38bdf8] flex items-center justify-center shrink-0">
                    <Phone className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0369a1] dark:text-[#7dd3fc] leading-tight">
                      My Phone Number
                    </p>
                    <p
                      data-testid="pk-saved-phone"
                      className="text-[14px] font-bold font-mono text-[#0f172a] dark:text-white truncate"
                    >
                      {userAccount.phoneNumber}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setHomePhoneInput(userAccount.phoneNumber || '');
                    setHomePhoneStatus(null);
                    setEditingChatListPhone(true);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[#e0f2fe] hover:bg-[#bae6fd] dark:bg-[#0284c7]/25 dark:hover:bg-[#0284c7]/35 text-[#0369a1] dark:text-[#7dd3fc] text-xs font-semibold transition-colors shrink-0"
                >
                  Edit
                </button>
              </div>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setHomePhoneBusy(true);
                  setHomePhoneStatus(null);
                  try {
                    await linkPhoneForDiscovery(homePhoneInput, true, homePhoneDial);
                    setHomePhoneInput('');
                    setEditingChatListPhone(false);
                    setHomePhoneStatus(null);
                  } catch (err) {
                    setHomePhoneStatus(
                      err instanceof Error ? err.message : 'Unable to save phone number.'
                    );
                  } finally {
                    setHomePhoneBusy(false);
                  }
                }}
                className="space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[#0369a1] dark:text-[#7dd3fc] flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-[#0284c7] dark:text-[#38bdf8]" />
                    <span>Save Your Phone Number</span>
                  </span>
                  {userAccount?.phoneNumber && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingChatListPhone(false);
                        setHomePhoneStatus(null);
                      }}
                      className="text-[11px] font-semibold text-[#475569] hover:text-[#0f172a] dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Country dial code"
                    value={homePhoneDial}
                    onChange={(e) => setHomePhoneDial(e.target.value)}
                    className="px-2 py-2 rounded-xl bg-[#f0f9ff] dark:bg-slate-900 border border-[#bae6fd] dark:border-slate-700 text-xs font-mono text-[#0f172a] dark:text-white shrink-0"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.dialCode}>
                        {c.flag} {c.dialCode}
                      </option>
                    ))}
                  </select>
                  <input
                    id="pk-phone-input"
                    type="tel"
                    inputMode="tel"
                    value={homePhoneInput}
                    onChange={(e) => setHomePhoneInput(e.target.value)}
                    placeholder="Enter phone number (e.g. 071 786 0693)"
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#f0f9ff] dark:bg-slate-900 border border-[#bae6fd] dark:border-slate-700 text-xs font-mono text-[#0f172a] dark:text-white placeholder:text-[#64748b] focus:outline-none focus:ring-2 focus:ring-[#0284c7]"
                  />
                  <button
                    type="submit"
                    disabled={homePhoneBusy || !homePhoneInput.trim()}
                    className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white text-xs font-semibold transition-colors shrink-0"
                  >
                    {homePhoneBusy ? 'Saving...' : 'Save'}
                  </button>
                </div>
                {homePhoneStatus && (
                  <p className="text-[11px] font-medium text-[#b91c1c] dark:text-rose-300">
                    {homePhoneStatus}
                  </p>
                )}
              </form>
            )}
          </div>

          {/* Primary Glass Search Bar + Desktop Quick Create Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-xl">
              <Search className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="chat-search"
                ref={chatSearchInputRef}
                type="search"
                value={chatSearchQuery}
                onChange={(e) => setChatSearchQuery(e.target.value)}
                placeholder="Search or start new chat..."
                className="w-full pl-10 pr-4 py-2.5 rounded-[20px] bg-white/58 dark:bg-white/[0.05] backdrop-blur-[14px] border border-white/85 dark:border-[#00c6ff]/30 text-[14px] text-[#0f172a] dark:text-white placeholder:text-[#475569] dark:placeholder:text-slate-400 shadow-xs focus:outline-none focus:ring-2 focus:ring-[#0284c7]"
              />
            </div>
            <div className="hidden sm:flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  if (!userProfile) return;
                  setChatActionError(null);
                  try {
                    await startDirectChat(userProfile);
                  } catch (err) {
                    setChatActionError(
                      err instanceof Error ? err.message : 'Unable to start 1-to-1 chat.'
                    );
                  }
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-2xl pk-sky-glass-btn text-[13px] font-semibold whitespace-nowrap"
              >
                + New Chat
              </button>
              <button
                type="button"
                onClick={() => setShowNewGroup(true)}
                className="min-h-[40px] px-3.5 py-2 rounded-2xl bg-white/58 dark:bg-slate-800/80 backdrop-blur-[14px] border border-white/85 dark:border-slate-700 text-[#0f172a] dark:text-white text-[13px] font-semibold whitespace-nowrap hover:border-[#0284c7] transition-colors"
              >
                + Group
              </button>
            </div>
          </div>

          {/* Clean Single-Row Glass Filter Chips (All | Unread | Groups | Direct) */}
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
            {(['all', 'unread', 'groups', 'direct'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setChatFilter(tab)}
                className={`px-4 py-1.5 rounded-full text-xs font-semibold capitalize whitespace-nowrap shrink-0 border transition-all ${
                  chatFilter === tab
                    ? 'bg-[#0284c7] text-white border-[#0284c7] shadow-[0_2px_10px_rgba(2,132,199,0.28)]'
                    : 'bg-white/50 dark:bg-white/[0.05] backdrop-blur-md border-[#0284c7]/25 dark:border-[#00c6ff]/30 text-[#475569] dark:text-white hover:border-[#0284c7]'
                }`}
              >
                {tab}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowNewGroup(true)}
              className="sm:hidden px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 bg-white/50 dark:bg-white/[0.05] backdrop-blur-md border border-[#0284c7]/25 dark:border-[#00c6ff]/30 text-[#0369a1] dark:text-[#38bdf8]"
            >
              + Group
            </button>
          </div>

          {/* Floating Viber Emoji Overlay Layer */}
          {floatingEmojis.length > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 bottom-20 h-64 z-[65] overflow-hidden"
            >
              {floatingEmojis.map((fe) => (
                <span
                  key={fe.id}
                  className="animate-pk-viber-float absolute bottom-2 text-3xl select-none"
                  style={{ left: `${fe.leftPct}%` }}
                >
                  {fe.emoji}
                </span>
              ))}
            </div>
          )}

          {chatSecurityToast && (
            <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-[#bae6fd] dark:border-sky-800 flex items-center justify-between gap-3 text-xs text-[#0369a1] dark:text-sky-200 font-medium">
              <span>{chatSecurityToast}</span>
              <button
                type="button"
                onClick={() => setChatSecurityToast(null)}
                className="font-semibold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {chatActionError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 flex items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200">
              <span>{chatActionError}</span>
              <button
                type="button"
                onClick={() => setChatActionError(null)}
                className="font-semibold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

        <div className="space-y-3">
          {/* Locked Chats Folder at Top of Chats Tab */}
          {lockedChatIds.length > 0 && (
            <div className="rounded-2xl bg-sky-50/90 dark:bg-sky-950/35 border border-sky-200/80 dark:border-sky-800/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowLockedChatsFolder((v) => !v)}
                className="w-full min-h-[56px] px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-sky-100/70 dark:hover:bg-sky-900/40 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-full pk-sky-glass-btn flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[15px] font-bold text-[#0F172A] dark:text-[#E9EDEF] leading-tight">
                      Locked chats
                    </p>
                    <p className="text-[12px] text-[#0284C7] dark:text-[#38BDF8]">
                      {showLockedChatsFolder
                        ? 'Tap to hide locked conversations'
                        : `${lockedChatIds.length} private chat${lockedChatIds.length > 1 ? 's' : ''} · Tap to unlock`}
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-[#0EA5E9] text-white text-[11px] font-bold tabular-nums">
                  {lockedChatIds.length}
                </span>
              </button>
            </div>
          )}

          {/* Unified Chronological WhatsApp Chat List: Newest messages ALWAYS move to the top (including PK Chat Official & Emergency Alerts) */}
          {(() => {
            const myUid = userProfile?.uid || '';
            const q = chatSearchQuery.trim().toLowerCase();

            type UnifiedChatEntry = {
              key: string;
              sortTs: number;
              node: React.ReactNode;
            };

            const unifiedEntries: UnifiedChatEntry[] = [];

            // 1) PK Chat Official (com.pkset.app official channel) — official PK CHAT brand logo avatar; greetings, birthday, Independence Day, and festival wishes
            if (
              chatFilter !== 'groups' &&
              (chatFilter !== 'unread' || unreadOfficialCount > 0) &&
              (!q ||
                'pk chat official'.includes(q) ||
                'prasanth keransiya'.includes(q) ||
                'prashanth keransiya'.includes(q) ||
                (officialGreetings[0]?.title || '').toLowerCase().includes(q) ||
                (officialChannelNotifications[0]?.title || '').toLowerCase().includes(q))
            ) {
              const latestNotifMs =
                parseAnyTimestampDate(officialChannelNotifications[0]?.createdAt)?.getTime() || 0;
              const welcomeGreeting = officialGreetings.find((g) => g.id === WELCOME_GREETING_ID);
              const welcomeMs = welcomeGreeting?.createdAtIso
                ? Date.parse(welcomeGreeting.createdAtIso) || 0
                : 0;
              const latestGreetingActiveMs = officialGreetings.some((g) => g.activeToday)
                ? new Date().setHours(0, 5, 0, 0)
                : new Date().setHours(0, 0, 0, 0) - 86400000;
              const officialSortTs = Math.max(latestNotifMs, welcomeMs, latestGreetingActiveMs);
              const officialTimeLabel =
                officialSortTs > 0 ? formatMsgTime(new Date(officialSortTs).toISOString()) : 'Today';
              const welcomeIsNewest = welcomeMs > 0 && welcomeMs >= latestNotifMs;
              const officialPreviewText = welcomeIsNewest
                ? `Welcome to PK Chat! 🕊️💙 ${getLocalizedWelcomeFoundersSignature(appLanguage)}`
                : officialChannelNotifications[0]?.title
                  ? `${officialChannelNotifications[0].title}${officialChannelNotifications[0].body ? ` — ${officialChannelNotifications[0].body}` : ''}`
                  : officialGreetings[0]?.title ||
                    'App Greetings, Birthday & Festival Wishes — PRASANTH KERANSIYA';

              unifiedEntries.push({
                key: '__pk_chat_official__',
                sortTs: officialSortTs,
                node: (
                  <button
                    key="__pk_chat_official__"
                    type="button"
                    onClick={openOfficialInboxAndMarkRead}
                    className="w-full min-h-[72px] h-[72px] px-4 py-2 rounded-[14px] pk-glass-row hover:bg-white/75 dark:hover:bg-[#202C33] flex items-center justify-between gap-3 text-left transition-colors"
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <PkChatOfficialAvatar size="list" showVerifiedBadge />
                      <div className="min-w-0 flex-1">
                        <p className="text-[16px] font-semibold text-[#000000] dark:text-[#E9EDEF] truncate leading-snug">
                          PK Chat Official ✓
                        </p>
                        <p className="text-[13.5px] text-[#000000]/75 dark:text-[#8696A0] truncate leading-snug flex items-center gap-1">
                          <span className="truncate">{officialPreviewText}</span>
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end justify-center gap-1 shrink-0">
                      <span className="text-[12px] font-medium text-[#000000]/70 dark:text-[#8696A0] tabular-nums whitespace-nowrap">
                        {officialTimeLabel}
                      </span>
                      {unreadOfficialCount > 0 && (
                        <span
                          aria-label={`${unreadOfficialCount} unread official messages`}
                          className="bg-gradient-to-br from-[#38BDF8] to-[#0EA5E9] text-white text-[11px] font-bold h-[20px] min-w-[20px] rounded-full flex items-center justify-center px-1 tabular-nums shadow-[0_2px_8px_rgba(14,165,233,0.38)]"
                        >
                          {unreadOfficialCount}
                        </span>
                      )}
                    </div>
                  </button>
                ),
              });
            }

            // 2) PK Global Alert Official — natural safety globe+shield avatar; official emergency, disaster, health & weather warnings ONLY
            const latestEmergency =
              globalEmergencyAlerts.length > 0
                ? globalEmergencyAlerts[globalEmergencyAlerts.length - 1]
                : null;
            if (
              chatFilter !== 'groups' &&
              (chatFilter !== 'unread' || unreadEmergencyAlertCount > 0) &&
              (!q ||
                PK_GLOBAL_ALERT_OFFICIAL_NAME.toLowerCase().includes(q) ||
                'global alert'.includes(q) ||
                (latestEmergency?.title || '').toLowerCase().includes(q))
            ) {
              const latestBadge = latestEmergency
                ? getEmergencyAlertCategoryLabel(latestEmergency, emergencyAlertLang)
                : null;
              const latestPlace = latestEmergency
                ? [latestEmergency.country, latestEmergency.region]
                    .filter((p, idx, arr) => {
                      const clean = (p || '').trim();
                      if (!clean) return false;
                      return idx === 0 || clean.toLowerCase() !== (arr[0] || '').trim().toLowerCase();
                    })
                    .join(' · ')
                : '';
              const emergencySortTs =
                parseAnyTimestampDate(latestEmergency?.createdAt || latestEmergency?.issuedAt)?.getTime() ||
                Date.now() - 86400000;

              unifiedEntries.push({
                key: '__pk_emergency_alert_official__',
                sortTs: emergencySortTs,
                node: (
                  <button
                    key="__pk_emergency_alert_official__"
                    type="button"
                    onClick={openEmergencyAlertInboxAndMarkRead}
                    className="w-full min-h-[72px] h-[72px] px-4 py-2 rounded-[14px] pk-glass-row hover:bg-white/75 dark:hover:bg-[#202C33] flex items-center justify-between gap-3 text-left transition-colors"
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <PkGlobalAlertOfficialAvatar size="list" showVerifiedBadge />
                      <div className="min-w-0 flex-1">
                        <p className="text-[16px] font-semibold text-[#000000] dark:text-[#E9EDEF] truncate leading-snug">
                          {PK_GLOBAL_ALERT_OFFICIAL_NAME} ✓
                        </p>
                        <p className="text-[13.5px] text-[#000000]/75 dark:text-[#8696A0] truncate leading-snug">
                          {latestEmergency && latestBadge
                            ? `${latestBadge.emoji} ${latestPlace ? `${latestPlace} — ` : ''}${latestEmergency.title}`
                            : 'Official Emergency, Disaster, Health & Weather Warnings'}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end justify-center gap-1 shrink-0">
                      <span className="text-[12px] font-semibold text-[#000000] dark:text-[#38BDF8] tabular-nums whitespace-nowrap">
                        {latestEmergency
                          ? formatMessengerAlertTimeLabel(latestEmergency.createdAt, latestEmergency.issuedAt)
                          : ''}
                      </span>
                      {unreadEmergencyAlertCount > 0 && (
                        <span
                          aria-label={`${unreadEmergencyAlertCount} unread global alerts`}
                          className="bg-gradient-to-br from-rose-500 to-rose-600 text-white text-[11px] font-bold h-[20px] min-w-[20px] rounded-full flex items-center justify-center px-1 tabular-nums shadow-xs"
                        >
                          {unreadEmergencyAlertCount}
                        </span>
                      )}
                    </div>
                  </button>
                ),
              });
            }

            // 3) Direct Chats — sorted by latest message / chat updatedAt timestamp
            if (chatFilter !== 'groups') {
              const safeMessages = Array.isArray(messages) ? messages : [];
              (Array.isArray(directChats) ? directChats : []).forEach((chat) => {
                if (!chat || !chat.chatId) return;
                const partner = resolveDirectChatPartner(chat);
                const unreadCount = safeMessages.filter(
                  (m) =>
                    m &&
                    m.chatId === chat.chatId &&
                    !m.deleted &&
                    m.senderId !== myUid &&
                    !(Array.isArray(m.readBy) ? m.readBy : []).includes(myUid)
                ).length;
                const isLocked = lockedChatIds.includes(chat.chatId);
                if (isLocked && !showLockedChatsFolder) return;
                if (chatFilter === 'unread' && unreadCount === 0) return;
                if (
                  q &&
                  !partner.name.toLowerCase().includes(q) &&
                  !(chat.lastMessage || '').toLowerCase().includes(q)
                ) {
                  return;
                }

                const isChatMuted = mutedChatIds.includes(chat.chatId);
                const latestOutgoing =
                  chat.lastSenderId === userProfile?.uid
                    ? safeMessages
                        .filter((m) => m && m.chatId === chat.chatId && m.senderId === userProfile?.uid)
                        .slice(-1)[0]
                    : null;
                const latestChatMessage = safeMessages
                  .filter((m) => m && m.chatId === chat.chatId && !m.deleted)
                  .slice(-1)[0];
                const isSensitiveLastMessage =
                  Boolean(chat.lastMessage?.includes(CONSENT_BLUR_PREFIX)) ||
                  Boolean(latestChatMessage?.originalText?.includes(CONSENT_BLUR_PREFIX));
                const isLatestVoiceMessage =
                  !isSensitiveLastMessage && latestChatMessage?.messageType === 'voice';
                const isSafeScannedPhoto =
                  !isSensitiveLastMessage && latestChatMessage?.messageType === 'image';
                const isSafeScannedVideo =
                  !isSensitiveLastMessage && latestChatMessage?.messageType === 'video';
                const isSafeScannedDocument =
                  !isSensitiveLastMessage && latestChatMessage?.messageType === 'document';
                const previewDelivered = Boolean(
                  latestOutgoing?.deliveredTo?.some((id) => id !== latestOutgoing.senderId)
                );
                const previewSeen = Boolean(
                  userSettings?.readReceipts !== false &&
                    latestOutgoing?.readBy?.some((id) => id !== latestOutgoing.senderId)
                );
                const liveRowActivity =
                  chatActivities && typeof chatActivities === 'object'
                    ? chatActivities[chat.chatId]
                    : undefined;
                const partnerStatus = partner.uid ? activeStatusByUid.get(partner.uid) || null : null;
                const sortTs = Math.max(
                  parseAnyTimestampDate(chat.updatedAt)?.getTime() || 0,
                  parseAnyTimestampDate(latestChatMessage?.createdAt)?.getTime() || 0
                );
                const openChatRow = () => {
                  setActiveChat(chat.chatId, 'direct');
                  setActiveScreen('individual_chat');
                };

                unifiedEntries.push({
                  key: chat.chatId,
                  sortTs,
                  node: (
                    <div
                      key={chat.chatId}
                      role="button"
                      tabIndex={0}
                      onClick={openChatRow}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                          ev.preventDefault();
                          openChatRow();
                        }
                      }}
                      className="w-full min-h-[72px] h-[72px] px-4 py-2 rounded-[14px] pk-glass-row hover:bg-white/75 dark:hover:bg-[#202C33] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <ChatListAvatarWithStatusRing
                          src={partner.avatar}
                          name={partner.name}
                          blocked={partner.blocked}
                          isOnline={partner.isOnline}
                          statusInfo={partnerStatus}
                          size="md"
                          onOpenStatus={
                            partnerStatus
                              ? () => openAuthorStatusViewer(partnerStatus.authorUid, 'chat_list')
                              : undefined
                          }
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-[16px] font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate leading-snug flex items-center gap-1.5">
                            <span className="truncate">{partner.name}</span>
                            {partner.isOnline && (
                              <span className="text-[11px] font-semibold text-[#0284C7] dark:text-[#38BDF8] shrink-0">
                                · Online
                              </span>
                            )}
                            {isLocked && <Lock className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />}
                            {isChatMuted && <BellOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                          </p>
                          <p className="text-[14px] text-[#667781] dark:text-[#8696A0] truncate leading-snug flex items-center gap-1">
                            {!liveRowActivity &&
                              (chat.lastSenderId === userProfile?.uid ||
                                (Boolean(supabaseUser?.id) && chat.lastSenderId === supabaseUser?.id)) && (
                                latestChatMessage?.deliveryStatus === 'sending' ? (
                                  <Clock
                                    className="w-3 h-3 text-[#667781] dark:text-[#8696A0] shrink-0"
                                    aria-label="Sending"
                                  />
                                ) : (
                                  <PkReadReceiptTick isDelivered={previewDelivered} isSeen={previewSeen} />
                                )
                              )}
                            <span className="truncate">
                              {liveRowActivity?.activity === 'recording' ? (
                                <span className="font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                                  recording audio...
                                </span>
                              ) : liveRowActivity?.activity === 'typing' || chat.typingUserId ? (
                                <span className="font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                                  typing...
                                </span>
                              ) : isSensitiveLastMessage ? (
                                '⬛ Sensitive Media (Tap with Age Verification)'
                              ) : isLatestVoiceMessage ? (
                                <span className="inline-flex items-center gap-1.5 text-[#0284C7] dark:text-[#38BDF8]">
                                  <AudioLines className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                  <span className="tabular-nums font-medium text-[#334155] dark:text-sky-200">
                                    {formatVoiceSeconds(
                                      VOICE_DURATION_CACHE.get(latestChatMessage?.mediaPreviewData || '') || 0
                                    )}
                                  </span>
                                </span>
                              ) : isSafeScannedPhoto ? (
                                `📷 Photo${chat.lastMessage ? ` · ${chat.lastMessage}` : ''}`
                              ) : isSafeScannedVideo ? (
                                `🎬 Video${chat.lastMessage ? ` · ${chat.lastMessage}` : ''}`
                              ) : isSafeScannedDocument ? (
                                `📄 ${latestChatMessage?.mediaName || 'Document'}`
                              ) : latestChatMessage?.messageType === 'location' ||
                                  latestChatMessage?.msgType === 'location' ||
                                  (typeof latestChatMessage?.lat === 'number' &&
                                    typeof latestChatMessage?.lng === 'number') ? (
                                '📍 Location'
                              ) : chat.lastMessage === 'Online' && partner.isOnline ? (
                                <span className="font-medium text-[#0284C7] dark:text-[#38BDF8]">
                                  Online
                                </span>
                              ) : isEncryptedEnvelopeText(chat.lastMessage) ? (
                                '🔒 Encrypted message'
                              ) : (
                                chat.lastMessage || 'Ready for encrypted messaging'
                              )}
                            </span>
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end justify-center gap-1 shrink-0">
                        {chat.updatedAt ? (
                          <span
                            className={`text-[12px] tabular-nums whitespace-nowrap ${
                              unreadCount > 0
                                ? 'text-[#0284C7] dark:text-[#38BDF8] font-semibold'
                                : 'text-[#667781] dark:text-[#8696A0]'
                            }`}
                          >
                            {formatMsgTime(chat.updatedAt)}
                          </span>
                        ) : partner.presenceLabel ? (
                          <span className="text-[12px] text-[#667781] dark:text-[#8696A0] tabular-nums whitespace-nowrap">
                            {partner.presenceLabel}
                          </span>
                        ) : null}
                        {unreadCount > 0 && (
                          <span
                            aria-label={`${unreadCount} unread messages`}
                            className="bg-gradient-to-br from-[#38BDF8] to-[#0EA5E9] text-white text-[11px] font-bold h-[20px] min-w-[20px] rounded-full flex items-center justify-center px-1 tabular-nums shadow-[0_2px_8px_rgba(14,165,233,0.38)]"
                          >
                            {unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  ),
                });
              });
            }

            // 4) Group Chats — sorted by latest message / group timestamp
            if (chatFilter !== 'direct') {
              (Array.isArray(groupChats) ? groupChats : []).forEach((grp) => {
                if (!grp || !grp.groupId) return;
                const safeMsgs = Array.isArray(messages) ? messages : [];
                const groupUnreadCount = safeMsgs.filter(
                  (m) =>
                    m &&
                    m.chatId === grp.groupId &&
                    !m.deleted &&
                    m.senderId !== myUid &&
                    !(Array.isArray(m.readBy) ? m.readBy : []).includes(myUid)
                ).length;
                const isLocked = lockedChatIds.includes(grp.groupId);
                if (isLocked && !showLockedChatsFolder) return;
                if (chatFilter === 'unread' && groupUnreadCount === 0) return;
                if (
                  q &&
                  !(grp.name || '').toLowerCase().includes(q) &&
                  !(grp.lastMessage || '').toLowerCase().includes(q)
                ) {
                  return;
                }
                const latestGroupMsg = safeMsgs
                  .filter((m) => m && m.chatId === grp.groupId && !m.deleted)
                  .slice(-1)[0];
                const sortTs = Math.max(
                  parseAnyTimestampDate(grp.updatedAt)?.getTime() || 0,
                  parseAnyTimestampDate(latestGroupMsg?.createdAt)?.getTime() || 0
                );

                unifiedEntries.push({
                  key: grp.groupId,
                  sortTs,
                  node: (
                    <button
                      key={grp.groupId}
                      onClick={() => {
                        setActiveChat(grp.groupId, 'group');
                        setActiveScreen('group_chat');
                      }}
                      className="w-full min-h-[72px] h-[72px] px-4 py-2 rounded-[14px] pk-glass-row hover:bg-white/75 dark:hover:bg-[#202C33] flex items-center justify-between gap-3 text-left transition-colors"
                    >
                      <div className="flex items-center gap-3.5 min-w-0 flex-1">
                        <UserAvatar isGroup name={grp.name} size="md" className="!w-[48px] !h-[48px]" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[16px] font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate leading-snug flex items-center gap-1.5">
                            <span className="truncate">{grp.name}</span>
                            {isLocked && <Lock className="w-3.5 h-3.5 text-[#0284C7] shrink-0" />}
                            {mutedChatIds.includes(grp.groupId) && (
                              <BellOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                          </p>
                          <p className="text-[14px] text-[#667781] dark:text-[#8696A0] truncate leading-snug">
                            {(() => {
                              const grpAct =
                                chatActivities && typeof chatActivities === 'object'
                                  ? chatActivities[grp.groupId]
                                  : undefined;
                              if (grpAct?.activity === 'recording') {
                                return (
                                  <span className="font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                                    {grpAct.userName ? `${grpAct.userName} is recording audio...` : 'recording audio...'}
                                  </span>
                                );
                              }
                              if (grpAct?.activity === 'typing') {
                                return (
                                  <span className="font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                                    {grpAct.userName ? `${grpAct.userName} is typing...` : 'typing...'}
                                  </span>
                                );
                              }
                              return `${Array.isArray(grp.memberIds) ? grp.memberIds.length : 0} members · ${grp.lastMessage || 'Group active'}`;
                            })()}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end justify-center gap-1 shrink-0">
                        <span
                          className={`text-[12px] font-medium tabular-nums whitespace-nowrap ${
                            groupUnreadCount > 0
                              ? 'text-[#0284C7] dark:text-[#38BDF8] font-semibold'
                              : 'text-[#667781] dark:text-[#8696A0]'
                          }`}
                        >
                          {grp.updatedAt ? formatMsgTime(grp.updatedAt) : 'Group'}
                        </span>
                        {groupUnreadCount > 0 && (
                          <span
                            aria-label={`${groupUnreadCount} unread group messages`}
                            className="bg-gradient-to-br from-[#38BDF8] to-[#0EA5E9] text-white text-[11px] font-bold h-[20px] min-w-[20px] rounded-full flex items-center justify-center px-1 tabular-nums shadow-[0_2px_8px_rgba(14,165,233,0.38)]"
                          >
                            {groupUnreadCount}
                          </span>
                        )}
                      </div>
                    </button>
                  ),
                });
              });
            }

            unifiedEntries.sort((a, b) => b.sortTs - a.sortTs);
            return unifiedEntries.map((entry) => entry.node);
          })()}

          {directChats.length === 0 && groupChats.length === 0 && (
            <div className="p-8 rounded-[14px] pk-glass-row text-center text-sm text-[#475569] dark:text-[#8696A0]">
              No chats found. Tap the sky-blue New Chat button below to start messaging.
            </div>
          )}
        </div>

        {/* Light Sky-Blue Glass New Chat FAB (56px x 56px, 16px Radius, 16px from Bottom-Right) */}
        <button
          type="button"
          onClick={() => setActiveScreen('contacts')}
          aria-label="New Chat"
          title="New Chat"
          style={{ bottom: 'calc(64px + 16px + env(safe-area-inset-bottom, 0px))' }}
          className="fixed right-4 z-40 w-[56px] h-[56px] rounded-[16px] pk-sky-glass-btn flex items-center justify-center transition-transform active:scale-95"
        >
          <MessageSquarePlus className="w-6 h-6" />
        </button>

        {newGroupModalNode}
        {saveContactModalNode}
        {scheduleModalNode}
        {tajTributeModalNode}

        <SafeRenderBoundary compact label="Live Location">
          <PkLiveLocationModal
            open={liveLocationModalState.open}
            onClose={() => setLiveLocationModalState({ open: false })}
            initialLat={liveLocationModalState.initialLat}
            initialLng={liveLocationModalState.initialLng}
            initialLabel={liveLocationModalState.initialLabel}
            initialMode={liveLocationModalState.initialMode}
            chatId={currentChatId || undefined}
            sharedWith={
              (
                groupChats.find((g) => g.groupId === currentChatId)?.memberIds ||
                directChats.find((c) => c.chatId === currentChatId)?.participantIds ||
                []
              ).filter((pid) => pid && pid !== userProfile?.uid)
            }
            userId={userProfile?.uid}
            userName={userProfile?.fullName}
            onShareLocationToChat={({ lat, lng, accuracy, mode, label, expiresAtMs }) =>
              sendLocationToChat(mode, { lat, lng, accuracy, label, expiresAtMs })
            }
          />
        </SafeRenderBoundary>
        </div>
      </div>
    );
  }

  // Screens 11 & 12: Individual Chat Screen & Group Chat Screen
  const isGroup = activeScreen === 'group_chat';
  const activePartner = !isGroup ? resolveDirectChatPartner(activeDirectChat) : null;
  const currentTitle = isGroup
    ? activeGroupChat?.name || 'Group Chat'
    : activePartner?.name || 'Direct Chat';

  if (!currentChatId) {
    return (
      <div className="p-8 text-center space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Select or start a {isGroup ? 'group' : 'direct'} conversation first.
        </p>
        <button
          onClick={() => setActiveScreen('chat_list')}
          className="px-5 py-2.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-semibold"
        >
          Go to Chat List
        </button>
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 min-h-[360px] h-[100dvh] lg:h-[calc(100dvh-3.5rem)] overflow-hidden">
      {/* WhatsApp Conversation List Sidebar */}
      <aside className="hidden lg:flex flex-col w-72 xl:w-80 shrink-0 border-r border-slate-200 dark:border-[#222E35] bg-white dark:bg-[#111B21]">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-[#222E35] bg-sky-50/70 dark:bg-[#202C33] flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-[#111B21] dark:text-[#E9EDEF]">Chats</p>
          <button
            type="button"
            onClick={() => setActiveScreen('chat_list')}
            className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
          >
            All Chats
          </button>
        </div>
        <div className="p-2.5 border-b border-slate-200/80 dark:border-[#222E35]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#54656F] dark:text-[#8696A0] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search or start new chat"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] dark:placeholder:text-[#8696A0] text-xs focus:outline-none"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-[#222E35]">
          {directChats
            .filter((c) =>
              (c.title || 'Direct Conversation').toLowerCase().includes(searchQuery.toLowerCase())
            )
            .map((chat) => {
              const p = resolveDirectChatPartner(chat);
              const selected = !isGroup && chat.chatId === currentChatId;
              const pStatus = p.uid ? activeStatusByUid.get(p.uid) || null : null;
              const openSidebarChat = () => {
                setActiveChat(chat.chatId, 'direct');
                setActiveScreen('individual_chat');
              };
              return (
                <div
                  key={chat.chatId}
                  role="button"
                  tabIndex={0}
                  onClick={openSidebarChat}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      openSidebarChat();
                    }
                  }}
                  className={`w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-sky-50/90 dark:bg-[#2A3942]'
                      : 'hover:bg-sky-50/40 dark:hover:bg-[#202C33]'
                  }`}
                >
                  <ChatListAvatarWithStatusRing
                    src={p.avatar}
                    name={p.name}
                    blocked={p.blocked}
                    isOnline={p.isOnline}
                    statusInfo={pStatus}
                    size="sm"
                    onOpenStatus={
                      pStatus ? () => openAuthorStatusViewer(pStatus.authorUid, 'individual_chat') : undefined
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                      {p.name}
                    </p>
                    <p className="text-[11px] text-[#667781] dark:text-[#8696A0] truncate">
                      {chat.typingUserId ? (
                        <span className="font-semibold text-[#0284C7] dark:text-[#38BDF8]">typing...</span>
                      ) : (
                        chat.lastMessage || 'Ready to chat'
                      )}
                    </p>
                  </div>
                </div>
              );
            })}
          {groupChats
            .filter((g) => g.name.toLowerCase().includes(searchQuery.toLowerCase()))
            .map((grp) => {
              const selected = isGroup && grp.groupId === currentChatId;
              return (
                <button
                  key={grp.groupId}
                  type="button"
                  onClick={() => {
                    setActiveChat(grp.groupId, 'group');
                    setActiveScreen('group_chat');
                  }}
                  className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition-colors ${
                    selected
                      ? 'bg-sky-50/90 dark:bg-[#2A3942]'
                      : 'hover:bg-sky-50/40 dark:hover:bg-[#202C33]'
                  }`}
                >
                  <UserAvatar isGroup name={grp.name} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                      {grp.name}
                    </p>
                    <p className="text-[11px] text-[#667781] dark:text-[#8696A0] truncate">
                      {Array.isArray(grp?.memberIds) ? grp.memberIds.length : 0} members · {grp?.lastMessage || 'Group active'}
                    </p>
                  </div>
                </button>
              );
            })}
        </div>
      </aside>

      {/* Active Conversation Thread */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Inside Chat Header (Exact WhatsApp 56px Height, 40px Avatar, 16px Name, 12px Subtitle, 22px Icons — Light Sky-Blue Glassmorphism) */}
        <div className="pt-[env(safe-area-inset-top,0px)] lg:pt-0 pk-sky-glass-header text-white shadow-sm shrink-0">
          <div className="h-[56px] min-h-[56px] px-2 lg:px-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setActiveScreen('chat_list')}
              className="lg:hidden w-[40px] h-[40px] min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full bg-white/10 hover:bg-white/22 text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 shrink-0"
              aria-label="Back to Chat List"
            >
              <ArrowLeft className="w-[21px] h-[21px]" />
            </button>
            {(() => {
              const openHeaderContactInfo = () => {
                const matchedContact = activePartner?.uid
                  ? contacts.find((c) => c.contactUid === activePartner.uid)
                  : undefined;
                const matchedDir = activePartner?.uid
                  ? directoryProfiles.find((p) => p.uid === activePartner.uid)
                  : undefined;
                openContactInfoProfile({
                  uid: activePartner?.uid,
                  name: currentTitle,
                  phone: activePartner?.phone || matchedContact?.phoneMasked,
                  avatar: activePartner?.avatar,
                  about: matchedDir?.about,
                  country: matchedContact?.country || matchedDir?.country,
                  isOnline: Boolean(rtdbPartnerPresence?.online || activePartner?.isOnline),
                  isGroup,
                  memberCount: Array.isArray(activeGroupChat?.memberIds) ? activeGroupChat.memberIds.length : 1,
                  fromChatHeader: true,
                });
              };
              return (
                <div className="flex items-center gap-2.5 min-w-0 rounded-xl py-0.5 pr-1 hover:bg-white/10 transition-colors">
                  <button
                    type="button"
                    onClick={openHeaderContactInfo}
                    className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    aria-label="View contact info"
                  >
                    <UserAvatar
                      src={activePartner?.avatar}
                      name={currentTitle}
                      isGroup={isGroup}
                      blocked={activePartner?.blocked}
                      size="sm"
                      className="!w-[40px] !h-[40px] border-white/40"
                    />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={openHeaderContactInfo}
                        className="min-w-0 text-left rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                        aria-label="View contact info"
                      >
                        <span className="block text-[16px] font-semibold text-white truncate leading-tight">
                          {currentTitle}
                        </span>
                      </button>
                      {!isGroup && activeDirectChat?.e2eeEnabled && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowSafetyNumberModal(true);
                          }}
                          title="End-to-End Encrypted — Tap to verify Safety Number"
                          aria-label="Verify Safety Number"
                          className="inline-flex shrink-0 p-0.5 rounded hover:bg-white/15 transition-colors"
                        >
                          <Lock className="w-3 h-3 text-white/90" />
                        </button>
                      )}
                      {currentChatId && mutedChatIds.includes(currentChatId) && (
                        <BellOff className="w-3.5 h-3.5 text-white/85 shrink-0" />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={openHeaderContactInfo}
                      className="text-[12px] truncate flex items-center gap-1.5 leading-tight mt-0.5 text-left max-w-full rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                  {(() => {
                    const liveAct =
                      currentChatId && chatActivities && typeof chatActivities === 'object'
                        ? chatActivities[currentChatId]
                        : undefined;
                    if (liveAct?.activity === 'recording') {
                      return (
                        <span className="font-semibold text-[#E0F2FE] animate-pulse">
                          {isGroup && liveAct.userName
                            ? `${liveAct.userName} is recording audio...`
                            : 'recording audio...'}
                        </span>
                      );
                    }
                    const isPartnerTypingNow =
                      liveAct?.activity === 'typing' ||
                      rtdbPartnerTyping ||
                      Boolean(
                        !isGroup &&
                          activeDirectChat?.typingUserId &&
                          activeDirectChat.typingUserId !== userProfile?.uid
                      );
                    if (isPartnerTypingNow) {
                      return (
                        <span className="font-semibold text-[#E0F2FE] animate-pulse">
                          {isGroup && liveAct?.userName
                            ? `${liveAct.userName} is typing...`
                            : 'typing...'}
                        </span>
                      );
                    }
                    if (isGroup) {
                      return (
                        <span className="text-white/85 truncate">
                          {`${Array.isArray(activeGroupChat?.memberIds) ? activeGroupChat.memberIds.length : 1} participants · Auto-translate`}
                        </span>
                      );
                    }
                    if (intentionalDataOff) {
                      return <span className="text-white/75">offline</span>;
                    }
                    if (userSettings?.lastSeenVisible === false) {
                      return <span className="text-white/80 truncate">tap here for contact info</span>;
                    }
                    const partnerUid = activePartner?.uid || '';
                    const liveOnline =
                      Boolean(
                        partnerUid &&
                          Array.isArray(onlineUserIds) &&
                          onlineUserIds.includes(partnerUid)
                      ) ||
                      (rtdbPartnerPresence !== null
                        ? Boolean(rtdbPartnerPresence?.online)
                        : Boolean(activePartner?.isOnline));
                    if (liveOnline) {
                      return <span className="text-white/95 font-medium">online</span>;
                    }
                    const knownLastSeenMs =
                      (partnerUid && lastSeenByUid && typeof lastSeenByUid === 'object'
                        ? lastSeenByUid[partnerUid]
                        : undefined) ||
                      rtdbPartnerPresence?.lastSeenMs;
                    if (knownLastSeenMs) {
                      return (
                        <span className="text-white/80 truncate">
                          {formatLastSeenLabel(knownLastSeenMs).toLowerCase()}
                        </span>
                      );
                    }
                    return (
                      <span className="text-white/85 truncate">
                        {(activePartner?.presenceLabel || 'tap here for contact info').toLowerCase()}
                      </span>
                    );
                  })()}
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                const peerUid = !isGroup
                  ? (
                      Array.isArray(activeDirectChat?.participantIds)
                        ? activeDirectChat.participantIds
                        : []
                    ).find((id) => id !== userProfile?.uid)
                  : undefined;
                launchOutgoingCall({
                  targetUid: peerUid,
                  participantIds: isGroup
                    ? activeGroupChat?.memberIds || []
                    : activeDirectChat?.participantIds || [],
                  callType: 'video',
                  targetName: currentTitle.includes('@') ? 'PK Chat Contact' : currentTitle,
                  targetPhone: isGroup ? undefined : activePartner?.phone || undefined,
                });
              }}
              className="w-[40px] h-[40px] min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full bg-white/12 hover:bg-white/24 border border-white/15 text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              aria-label="Start Video Call"
              title="Video Call"
            >
              <Video className="w-[20px] h-[20px]" />
            </button>
            <button
              type="button"
              onClick={() => {
                const peerUid = !isGroup
                  ? (
                      Array.isArray(activeDirectChat?.participantIds)
                        ? activeDirectChat.participantIds
                        : []
                    ).find((id) => id !== userProfile?.uid)
                  : undefined;
                launchOutgoingCall({
                  targetUid: peerUid,
                  participantIds: isGroup
                    ? activeGroupChat?.memberIds || []
                    : activeDirectChat?.participantIds || [],
                  callType: 'audio',
                  targetName: currentTitle.includes('@') ? 'PK Chat Contact' : currentTitle,
                  targetPhone: isGroup ? undefined : activePartner?.phone || undefined,
                });
              }}
              className="w-[40px] h-[40px] min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full bg-white/12 hover:bg-white/24 border border-white/15 text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              aria-label="Start Audio Call"
              title="Audio Call"
            >
              <Phone className="w-[20px] h-[20px]" />
            </button>
            <div ref={chatHeaderMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setShowChatHeaderMenu((v) => !v)}
                aria-label="Chat room options"
                aria-expanded={showChatHeaderMenu}
                className="w-[40px] h-[40px] min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full bg-white/12 hover:bg-white/24 border border-white/15 text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              >
                <MoreVertical className="w-[20px] h-[20px]" />
              </button>
              {showChatHeaderMenu && (
                <div
                  role="menu"
                  aria-label="Chat room options menu"
                  className="absolute right-0 mt-2 w-64 rounded-2xl bg-white/95 dark:bg-[#1B2A34]/95 backdrop-blur-xl border border-sky-200/80 dark:border-sky-800/60 shadow-2xl py-1.5 z-50 text-xs text-slate-800 dark:text-[#e9edef]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const matchedContact = activePartner?.uid
                        ? contacts.find((c) => c.contactUid === activePartner.uid)
                        : undefined;
                      const matchedDir = activePartner?.uid
                        ? directoryProfiles.find((p) => p.uid === activePartner.uid)
                        : undefined;
                      openContactInfoProfile({
                        uid: activePartner?.uid,
                        name: currentTitle,
                        phone: isGroup ? undefined : activePartner?.phone || matchedContact?.phoneMasked,
                        avatar: isGroup ? undefined : activePartner?.avatar,
                        about: isGroup ? activeGroupChat?.description : matchedDir?.about,
                        country: isGroup ? undefined : matchedContact?.country || matchedDir?.country,
                        isOnline: Boolean(rtdbPartnerPresence?.online || activePartner?.isOnline),
                        isGroup,
                        memberCount: isGroup
                          ? Array.isArray(activeGroupChat?.memberIds)
                            ? activeGroupChat.memberIds.length
                            : 0
                          : undefined,
                        fromChatHeader: true,
                      });
                      setShowChatHeaderMenu(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-sky-50 dark:hover:bg-sky-950/60 flex items-center gap-2.5 font-medium"
                  >
                    <User className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
                    <span>View contact</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMediaDocsTab('media');
                      setShowMediaDocsModal(true);
                      setShowChatHeaderMenu(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-sky-50 dark:hover:bg-sky-950/60 flex items-center gap-2.5 font-medium"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
                    <span>Media, links, and docs</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowInChatSearch((v) => !v);
                      setShowChatHeaderMenu(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-sky-50 dark:hover:bg-sky-950/60 flex items-center gap-2.5 font-medium"
                  >
                    <Search className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
                    <span>Search</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      if (currentChatId) {
                        const next = toggleMutedChatId(currentChatId);
                        setMutedChatIds(next);
                        setChatSecurityToast(
                          next.includes(currentChatId)
                            ? '🔕 Notifications muted for this chat.'
                            : '🔔 Notifications unmuted for this chat.'
                        );
                      }
                      setShowChatHeaderMenu(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-sky-50 dark:hover:bg-sky-950/60 flex items-center justify-between gap-2 font-medium"
                  >
                    <span className="flex items-center gap-2.5">
                      <BellOff className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
                      <span>Mute notifications</span>
                    </span>
                    <span className="text-[10px] font-bold text-[#0284C7] dark:text-[#38BDF8]">
                      {currentChatId && mutedChatIds.includes(currentChatId) ? 'Muted' : 'On'}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowDisappearingModal(true);
                      setShowChatHeaderMenu(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-sky-50 dark:hover:bg-sky-950/60 flex items-center justify-between gap-2 font-medium"
                  >
                    <span className="flex items-center gap-2.5">
                      <Clock className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
                      <span>Disappearing messages</span>
                    </span>
                    <span className="text-[10px] font-bold text-[#0284C7] dark:text-[#38BDF8] uppercase">
                      {chatSettings.disappearingTimer || 'Off'}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowChatThemeModal(true);
                      setShowChatHeaderMenu(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-sky-50 dark:hover:bg-sky-950/60 flex items-center gap-2.5 font-semibold text-[#0284C7] dark:text-[#38BDF8]"
                  >
                    <Palette className="w-3.5 h-3.5" />
                    <span>Chat theme</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      if (currentChatId) {
                        const next = toggleLockedChatId(currentChatId);
                        setLockedChatIds(next);
                        setChatSecurityToast(
                          next.includes(currentChatId)
                            ? '🔒 Chat moved to Locked chats folder.'
                            : '🔓 Chat removed from Locked chats folder.'
                        );
                      }
                      setShowChatHeaderMenu(false);
                    }}
                    className="w-full px-4 py-2.5 text-left hover:bg-sky-50 dark:hover:bg-sky-950/60 flex items-center justify-between gap-2 font-medium"
                  >
                    <span className="flex items-center gap-2.5">
                      <Lock className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
                      <span>Chat lock</span>
                    </span>
                    <span className="text-[10px] font-bold text-[#0284C7] dark:text-[#38BDF8]">
                      {currentChatId && lockedChatIds.includes(currentChatId) ? 'Locked' : 'Off'}
                    </span>
                  </button>
                  <div className="my-1 border-t border-sky-100 dark:border-sky-900/50" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setGlobalShowOriginal((v) => !v);
                      setShowChatHeaderMenu(false);
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-sky-50 dark:hover:bg-sky-950/60 flex items-center justify-between gap-2 font-medium"
                  >
                    <span>Message Translation</span>
                    <span className="text-[11px] font-bold text-[#0284C7] dark:text-[#38BDF8]">
                      {globalShowOriginal ? 'Original' : 'Translated'}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowChatHeaderMenu(false);
                      window.dispatchEvent(
                        new CustomEvent('pkchat-open-remember', {
                          detail: {
                            category: 'message',
                            title: `Chat Reminder · ${currentTitle}`,
                            note: messageInput.trim() || '',
                            targetId: currentChatId || undefined,
                          },
                        })
                      );
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-sky-50 dark:hover:bg-sky-950/60 flex items-center gap-2.5 font-medium"
                  >
                    <BellPlus className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8]" />
                    <span>Set Remember Alert</span>
                  </button>
                </div>
              )}
            </div>
          </div>
          </div>
        </div>

        {/* Inline In-Chat Search Bar */}
        {showInChatSearch && (
          <div className="px-3 py-2 bg-sky-50/95 dark:bg-[#111B21] border-b border-sky-200/80 dark:border-sky-900/50 flex items-center gap-2 shrink-0">
            <Search className="w-4 h-4 text-[#0284C7] shrink-0" />
            <input
              type="search"
              autoFocus
              value={inChatSearchQuery}
              onChange={(e) => setInChatSearchQuery(e.target.value)}
              placeholder="Search messages in this chat..."
              className="flex-1 min-w-0 bg-transparent text-xs text-slate-900 dark:text-white focus:outline-none"
            />
            {inChatSearchQuery && (
              <span className="text-[11px] font-semibold text-[#0284C7] dark:text-[#38BDF8] tabular-nums">
                {
                  activeMessages.filter((m) =>
                    (m.originalText || '').toLowerCase().includes(inChatSearchQuery.trim().toLowerCase())
                  ).length
                }{' '}
                match(es)
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setShowInChatSearch(false);
                setInChatSearchQuery('');
              }}
              aria-label="Close in-chat search"
              className="p-1 rounded-full hover:bg-sky-200/50 text-slate-600 dark:text-slate-300"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Pinned Message Banner (Synced via RTDB) */}
        {chatSettings.pinnedMessageId && chatSettings.pinnedMessageText && (
          <div className="px-3.5 py-2 bg-white/90 dark:bg-[#182834]/95 backdrop-blur-md border-b border-sky-200/75 dark:border-sky-900/60 flex items-center justify-between gap-2.5 text-xs shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Pin className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8] shrink-0" />
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wide text-[#0284C7] dark:text-[#38BDF8]">
                  Pinned message {chatSettings.pinnedByName ? `· ${chatSettings.pinnedByName}` : ''}
                </p>
                <p className="truncate text-slate-800 dark:text-slate-100 font-medium">
                  {chatSettings.pinnedMessageText}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => currentChatId && void setChatPinnedMessageInRtdb(currentChatId, null)}
              className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-[#0284C7]"
              title="Unpin message"
            >
              Unpin
            </button>
          </div>
        )}

        {/* Inline Error Banner (Replaces native alerts & surfaces LOCKDOWN notices) */}
        {chatActionError && (
          <div
            role="alert"
            className="px-4 py-2.5 bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-800 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800 dark:text-rose-200 shrink-0"
          >
            <span className="flex-1 min-w-[180px]">{chatActionError}</span>
            <div className="flex items-center gap-3 shrink-0">
              {isNativeAndroidBridgeAvailable() &&
                /permission|microphone|camera|denied/i.test(chatActionError) && (
                  <button
                    type="button"
                    onClick={() => openAndroidAppSettings()}
                    className="px-2.5 py-1 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-bold"
                  >
                    Open App Settings
                  </button>
                )}
              <button
                type="button"
                onClick={() => setChatActionError(null)}
                className="font-semibold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {offlineOutboxCount > 0 && (
          <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200 shrink-0">
            <span className="flex items-center gap-1.5 font-medium">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>{offlineOutboxCount} queued offline — will send automatically when back online.</span>
            </span>
            <button
              type="button"
              onClick={() => void flushOfflineOutbox()}
              className="font-bold underline shrink-0"
            >
              Retry Now
            </button>
          </div>
        )}

        {/* Clean, Calm Classic Blue Frosted-Glass Chat Canvas (Zero Visual Clutter) */}
        {(() => {
          const localTheme = currentChatId ? localChatThemes[currentChatId] : undefined;
          const activeTheme =
            localTheme && (!sharedChatTheme || (localTheme.updatedAtMs || 0) > sharedChatTheme.updatedAtMs)
              ? localTheme
              : sharedChatTheme || localTheme || null;
          const customBgPhoto = activeTheme?.kind === 'photo' ? activeTheme.photoDataUrl : userSettings?.customWallpaperData;
          const customGradient = activeTheme?.kind === 'preset' ? activeTheme.backgroundCss : undefined;
          return (
            <div
              className="relative flex-1 min-h-0 flex flex-col overflow-hidden pk-chat-canvas"
              style={
                customBgPhoto
                  ? undefined
                  : customGradient
                    ? { backgroundImage: customGradient, backgroundRepeat: 'no-repeat', backgroundSize: 'cover' }
                    : undefined
              }
            >
              {customBgPhoto && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute inset-0 z-0 flex items-center justify-center overflow-hidden"
                >
                  <img
                    src={customBgPhoto}
                    alt=""
                    loading="eager"
                    decoding="async"
                    className="w-full h-full object-cover object-center opacity-55 dark:opacity-35 transition-all duration-200"
                    referrerPolicy="no-referrer"
                  />
                  {/* Soft Classic Blue Frosted Veil keeps message rows crisp over custom wallpapers */}
                  <div className="absolute inset-0 bg-[#EEF6FD]/68 dark:bg-[#0B141E]/72 backdrop-blur-[2px]" />
                </div>
              )}

              {/* Independent 2-Second Realistic 3D Water Pouring & Rain Sliding Effect INSIDE the Chat Box (Never Canceled by Sending Another Message) */}
              {chatBoxWaterEffect && (
                <div
                  key={chatBoxWaterEffect.id}
                  aria-hidden="true"
                  data-chatbox-water-effect="active"
                  className="pointer-events-none absolute inset-0 z-[45] overflow-hidden"
                >
                  {/* Translucent 3D Cascading Water Sheet Pouring Down the Chat Box Glass */}
                  <div
                    className="animate-pk-water-pour-sheet absolute inset-x-0 -top-12 h-[125%] backdrop-blur-[1.5px]"
                    style={{
                      background:
                        'linear-gradient(180deg, rgba(186,230,253,0.42) 0%, rgba(56,189,248,0.22) 38%, rgba(14,165,233,0.16) 72%, rgba(255,255,255,0.04) 100%)',
                    }}
                  />
                  {/* Slanted Falling 3D Rain Streaks Inside Chat Box */}
                  {Array.from({ length: 34 }).map((_, idx) => {
                    const leftPct = (idx * 11 + (idx % 5) * 3) % 98;
                    const durationSec = 0.48 + (idx % 5) * 0.09;
                    const delaySec = ((idx * 13) % 9) * 0.09;
                    const heightPx = 22 + (idx % 4) * 11;
                    return (
                      <span
                        key={`${chatBoxWaterEffect.id}_streak_${idx}`}
                        className="animate-pk-rain-3d-streak absolute -top-10 rounded-full bg-gradient-to-b from-white/10 via-[#e0f2fe]/88 to-[#38bdf8] shadow-[0_0_8px_rgba(56,189,248,0.45)]"
                        style={{
                          left: `${leftPct}%`,
                          width: idx % 3 === 0 ? '2.5px' : '1.5px',
                          height: `${heightPx}px`,
                          animationDuration: `${durationSec}s`,
                          animationDelay: `${delaySec}s`,
                        }}
                      />
                    );
                  })}
                  {/* Refractive 3D Water Rivulets & Glossy Droplets Sliding Down Inside Chat Box */}
                  {Array.from({ length: 18 }).map((_, idx) => {
                    const leftPct = 4 + ((idx * 19 + (idx % 4) * 5) % 90);
                    const topPct = 4 + ((idx * 17) % 36);
                    const widthPx = 7 + (idx % 4) * 3;
                    const delaySec = (idx % 6) * 0.12;
                    return (
                      <React.Fragment key={`${chatBoxWaterEffect.id}_riv_${idx}`}>
                        <span
                          className="animate-pk-water-rivulet-slide absolute rounded-full border border-white/80 shadow-[inset_2px_2px_4px_rgba(255,255,255,0.95),0_4px_12px_rgba(2,132,199,0.4)]"
                          style={{
                            left: `${leftPct}%`,
                            top: `${topPct}%`,
                            width: `${widthPx}px`,
                            height: `${Math.round(widthPx * 1.95)}px`,
                            background:
                              'radial-gradient(circle at 32% 28%, rgba(255,255,255,0.96) 0%, rgba(186,230,253,0.76) 46%, rgba(2,132,199,0.42) 100%)',
                            animationDelay: `${delaySec}s`,
                          }}
                        />
                        {idx % 3 === 0 && (
                          <span
                            className="animate-pk-water-splash-ripple absolute rounded-full border border-sky-200/85"
                            style={{
                              left: `${leftPct}%`,
                              bottom: `${8 + (idx % 4) * 6}%`,
                              width: `${widthPx + 8}px`,
                              height: `${widthPx + 4}px`,
                              animationDelay: `${0.35 + delaySec}s`,
                            }}
                          />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              )}

              {/* Lifelike 3D Plane Takeoff & Arrival/Landing Overlay Inside Chat Box */}
              {planeFlightOverlay && (
                <div
                  key={planeFlightOverlay.id}
                  aria-hidden="true"
                  data-plane-flight-mode={planeFlightOverlay.mode}
                  className="pointer-events-none absolute inset-0 z-[48] overflow-hidden"
                >
                  {planeFlightOverlay.mode === 'sender_takeoff' ? (
                    <div className="absolute inset-0 flex items-center">
                      {/* Soft Sky Contrail Behind Climbing Plane */}
                      <div
                        className="animate-pk-plane-contrail absolute left-[8%] top-[54%] w-[78%] h-[4px] rounded-full -rotate-[12deg]"
                        style={{
                          background:
                            'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(224,242,254,0.82) 55%, rgba(255,255,255,0.96) 100%)',
                          filter: 'blur(1.5px)',
                        }}
                      />
                      <div className="animate-pk-plane-takeoff-fly w-full flex items-center">
                        <svg
                          viewBox="0 0 96 44"
                          className="w-24 sm:w-28 h-12 drop-shadow-[0_12px_18px_rgba(2,132,199,0.42)]"
                        >
                          <defs>
                            <linearGradient id="pkPlaneBodyGrad" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#ffffff" />
                              <stop offset="55%" stopColor="#e0f2fe" />
                              <stop offset="100%" stopColor="#94a3b8" />
                            </linearGradient>
                            <linearGradient id="pkPlaneWingGrad" x1="0" y1="0" x2="1" y2="0">
                              <stop offset="0%" stopColor="#0284c7" />
                              <stop offset="100%" stopColor="#38bdf8" />
                            </linearGradient>
                          </defs>
                          {/* Back Wing */}
                          <path d="M44 19 L58 6 L66 7 L54 20 Z" fill="#7dd3fc" opacity="0.88" />
                          {/* Tail Fin */}
                          <path d="M12 22 L6 8 L15 8 L24 20 Z" fill="url(#pkPlaneWingGrad)" />
                          {/* Fuselage */}
                          <path
                            d="M10 23 C22 19, 64 17, 86 21 C91 22, 92 25, 86 27 C66 29, 26 28, 12 26 Z"
                            fill="url(#pkPlaneBodyGrad)"
                            stroke="#0369a1"
                            strokeWidth="0.9"
                          />
                          {/* Cockpit Window */}
                          <path d="M77 20.5 L84 21.5 L82 23.5 L76 23 Z" fill="#0f172a" opacity="0.85" />
                          {/* Cabin Windows */}
                          <circle cx="67" cy="22.5" r="1.1" fill="#0284c7" />
                          <circle cx="61" cy="22.5" r="1.1" fill="#0284c7" />
                          <circle cx="55" cy="22.5" r="1.1" fill="#0284c7" />
                          <circle cx="49" cy="22.5" r="1.1" fill="#0284c7" />
                          <circle cx="43" cy="22.5" r="1.1" fill="#0284c7" />
                          {/* Main Front Wing + Engine */}
                          <path d="M40 25 L26 39 L36 39 L56 26 Z" fill="url(#pkPlaneWingGrad)" />
                          <ellipse cx="44" cy="30" rx="5.5" ry="2.2" fill="#334155" />
                        </svg>
                      </div>
                    </div>
                  ) : (
                    <div className="absolute inset-0 flex flex-col justify-end pb-10">
                      {/* Runway Strip Inside Recipient Chat Box */}
                      <div className="relative mx-auto w-[86%] max-w-md h-10 flex items-center justify-center">
                        <div className="absolute inset-x-0 bottom-1 h-2.5 rounded-full bg-gradient-to-r from-transparent via-slate-700/65 to-transparent backdrop-blur-xs" />
                        <div className="absolute inset-x-8 bottom-2 h-[1.5px] border-b border-dashed border-sky-200/90" />
                        <div className="animate-pk-plane-arrive-land flex items-center">
                          <svg
                            viewBox="0 0 96 44"
                            className="w-24 sm:w-28 h-12 drop-shadow-[0_8px_12px_rgba(15,23,42,0.45)]"
                          >
                            <defs>
                              <linearGradient id="pkPlaneLandBody" x1="0" y1="0" x2="1" y2="1">
                                <stop offset="0%" stopColor="#ffffff" />
                                <stop offset="60%" stopColor="#e0f2fe" />
                                <stop offset="100%" stopColor="#94a3b8" />
                              </linearGradient>
                              <linearGradient id="pkPlaneLandWing" x1="0" y1="0" x2="1" y2="0">
                                <stop offset="0%" stopColor="#0284c7" />
                                <stop offset="100%" stopColor="#38bdf8" />
                              </linearGradient>
                            </defs>
                            <path d="M44 19 L58 6 L66 7 L54 20 Z" fill="#7dd3fc" opacity="0.88" />
                            <path d="M12 22 L6 8 L15 8 L24 20 Z" fill="url(#pkPlaneLandWing)" />
                            <path
                              d="M10 23 C22 19, 64 17, 86 21 C91 22, 92 25, 86 27 C66 29, 26 28, 12 26 Z"
                              fill="url(#pkPlaneLandBody)"
                              stroke="#0369a1"
                              strokeWidth="0.9"
                            />
                            <path d="M77 20.5 L84 21.5 L82 23.5 L76 23 Z" fill="#0f172a" opacity="0.85" />
                            <path d="M40 25 L26 37 L36 37 L56 26 Z" fill="url(#pkPlaneLandWing)" />
                            {/* Landing Gear Wheels */}
                            <line x1="76" y1="27" x2="76" y2="32" stroke="#334155" strokeWidth="1.4" />
                            <circle cx="76" cy="33" r="1.8" fill="#0f172a" />
                            <line x1="48" y1="28" x2="48" y2="33" stroke="#334155" strokeWidth="1.6" />
                            <circle cx="48" cy="34" r="2" fill="#0f172a" />
                          </svg>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* PK Exclusive Key Occasion Reveal Overlay (Morning Dawn, Afternoon, Night Moon, Birthday, Christmas, New Year, Festivals) */}
              {activeOccasionOverlay && (
                <PkOccasionAnimationOverlay
                  id={activeOccasionOverlay.id}
                  occasion={activeOccasionOverlay.occasion}
                />
              )}

              {/* Directional Mini Emoji Shower Overlay (Sender Top-Down; Recipient Rise-Then-Fall) */}
              {miniEmojiShower && (
                <PkMiniEmojiShowerOverlay
                  id={miniEmojiShower.id}
                  emojis={miniEmojiShower.emojis}
                  mode={miniEmojiShower.mode}
                />
              )}

              {/* Synchronized ~2-Second Realistic 3D Ambient Display Effects */}
              {activeEffectOverlay && (
                <div
                  key={activeEffectOverlay.id}
                  aria-hidden="true"
                  data-ambient-effect={activeEffectOverlay.type}
                  className={`pointer-events-none fixed inset-0 z-[68] overflow-hidden animate-pk-ambient-veil-long bg-gradient-to-b ${FULL_SCREEN_EFFECT_CONFIG[activeEffectOverlay.type].accentGradient}`}
                >
                  {activeEffectOverlay.type === 'sunrise' ? (
                    <>
                      {/* Realistic Golden Dawn Horizon Atmospheric Gradient */}
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(180deg, rgba(14,116,144,0.16) 0%, rgba(56,189,248,0.16) 36%, rgba(251,191,36,0.34) 72%, rgba(249,115,22,0.46) 100%)',
                        }}
                      />
                      {/* Volumetric Realistic Solar Halo & Horizon Light Shafts */}
                      <div
                        className="animate-pk-sunrise-rays absolute left-1/2 bottom-0 w-[145vw] max-w-[980px] aspect-square rounded-full"
                        style={{
                          background:
                            'radial-gradient(circle at 50% 62%, rgba(255,251,235,0.92) 0%, rgba(253,224,71,0.52) 24%, rgba(251,146,60,0.28) 48%, rgba(56,189,248,0) 74%)',
                        }}
                      />
                      {/* Photorealistic 3D Rising Sun Disc */}
                      <div className="animate-pk-sunrise-orb absolute left-1/2 bottom-16 flex items-center justify-center">
                        <div className="w-52 h-52 sm:w-64 sm:h-64 rounded-full bg-gradient-to-t from-orange-500/65 via-amber-300/75 to-yellow-100/90 blur-2xl absolute" />
                        <div
                          className="w-28 h-28 sm:w-32 sm:h-32 rounded-full shadow-[0_0_72px_rgba(253,224,71,0.96),0_0_120px_rgba(249,115,22,0.65),inset_-6px_-8px_22px_rgba(234,88,12,0.42),inset_8px_8px_20px_rgba(255,255,255,0.95)]"
                          style={{
                            background:
                              'radial-gradient(circle at 38% 34%, #ffffff 0%, #fef9c3 30%, #fde047 58%, #fb923c 86%, #ea580c 100%)',
                          }}
                        />
                      </div>
                      {/* Subtle Soft Warm Horizon Mist */}
                      <div
                        className="absolute inset-x-0 bottom-0 h-24"
                        style={{
                          background:
                            'linear-gradient(180deg, rgba(255,237,213,0) 0%, rgba(255,237,213,0.48) 55%, rgba(251,146,60,0.34) 100%)',
                        }}
                      />
                    </>
                  ) : activeEffectOverlay.type === 'night' ? (
                    <>
                      {/* Deep Realistic Midnight Sky Gradient */}
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            'radial-gradient(ellipse at 78% 18%, rgba(56,189,248,0.16) 0%, rgba(15,23,42,0.62) 48%, rgba(2,6,23,0.82) 100%)',
                        }}
                      />
                      {/* Lifelike Luminous 3D Shaded Crescent Moon with Lunar Texture */}
                      <div className="animate-pk-moon-glow absolute top-14 right-8 sm:right-14 flex items-center justify-center">
                        <div className="w-36 h-36 rounded-full bg-sky-200/20 blur-2xl absolute" />
                        <svg
                          viewBox="0 0 100 100"
                          className="w-24 h-24 sm:w-28 sm:h-28 drop-shadow-[0_0_28px_rgba(224,242,254,0.85)]"
                        >
                          <defs>
                            <radialGradient id="pkRealMoonGrad" cx="35%" cy="32%" r="68%">
                              <stop offset="0%" stopColor="#ffffff" />
                              <stop offset="48%" stopColor="#e2e8f0" />
                              <stop offset="82%" stopColor="#bae6fd" />
                              <stop offset="100%" stopColor="#94a3b8" />
                            </radialGradient>
                            <mask id="pkCrescentMask">
                              <rect width="100" height="100" fill="black" />
                              <circle cx="50" cy="50" r="36" fill="white" />
                              <circle cx="64" cy="40" r="30" fill="black" />
                            </mask>
                          </defs>
                          <g mask="url(#pkCrescentMask)">
                            <circle cx="50" cy="50" r="36" fill="url(#pkRealMoonGrad)" />
                            {/* Subtle Realistic Lunar Maria / Craters */}
                            <circle cx="34" cy="42" r="5" fill="#94a3b8" opacity="0.28" />
                            <circle cx="42" cy="64" r="7" fill="#94a3b8" opacity="0.22" />
                            <circle cx="29" cy="57" r="3.2" fill="#64748b" opacity="0.26" />
                            <circle cx="48" cy="76" r="4" fill="#94a3b8" opacity="0.2" />
                          </g>
                        </svg>
                      </div>
                      {/* Multi-Depth Realistic Twinkling Starfield */}
                      {Array.from({ length: 38 }).map((_, idx) => {
                        const leftPct = 2 + ((idx * 17 + (idx % 5) * 6) % 95);
                        const topPct = 4 + ((idx * 11 + (idx % 4) * 8) % 74);
                        const sizePx = idx % 7 === 0 ? 4.5 : idx % 3 === 0 ? 2.8 : 1.8;
                        return (
                          <span
                            key={`${activeEffectOverlay.id}_star_${idx}`}
                            className="animate-pk-star-twinkle absolute rounded-full bg-white shadow-[0_0_10px_rgba(224,242,254,0.96)]"
                            style={{
                              left: `${leftPct}%`,
                              top: `${topPct}%`,
                              width: `${sizePx}px`,
                              height: `${sizePx}px`,
                              animationDelay: `${(idx % 7) * 85}ms`,
                            }}
                          />
                        );
                      })}
                      {/* Graceful Shooting Star Streaks */}
                      {[
                        { top: '18%', right: '16%', delay: '0.22s' },
                        { top: '34%', right: '32%', delay: '0.78s' },
                      ].map((s, idx) => (
                        <span
                          key={`${activeEffectOverlay.id}_shoot_${idx}`}
                          className="animate-pk-shooting-star absolute h-[1.5px] w-28 rounded-full bg-gradient-to-r from-white via-[#e0f2fe] to-transparent"
                          style={{
                            top: s.top,
                            right: s.right,
                            animationDelay: s.delay,
                          }}
                        />
                      ))}
                    </>
                  ) : activeEffectOverlay.type === 'hearts' ? (
                    <PkChatHeartShowerOverlay
                      particles={createBlueGlassHeartShower(20, activeEffectOverlay.id)}
                      className="z-10"
                    />
                  ) : activeEffectOverlay.type === 'arrive' ? (
                    <>
                      {/* On the way Smooth Drive-Across (Strictly English Default, Localized Only When Language Changed) */}
                      <div className="absolute inset-x-0 bottom-28 sm:bottom-32 h-24 flex items-center">
                        <div className="absolute inset-x-0 bottom-2 h-[2px] bg-gradient-to-r from-transparent via-sky-300/80 to-transparent" />
                        <div className="animate-pk-car-arrive flex items-center gap-2">
                          <div className="w-16 h-6 rounded-full bg-gradient-to-l from-amber-200/80 via-sky-200/45 to-transparent blur-md -mr-5" />
                          <span className="pk-emoji-glyph text-5xl sm:text-6xl drop-shadow-[0_6px_16px_rgba(2,132,199,0.55)] select-none">
                            🚗
                          </span>
                        </div>
                      </div>
                      <div className="absolute inset-x-0 bottom-20 flex justify-center">
                        <span className="px-4 py-1.5 rounded-full bg-[#0284c7]/90 text-white text-xs font-bold shadow-lg border border-white/50 backdrop-blur-md">
                          🚗 {getLocalizedGreeting('on_the_way', composerEmojiLang)}
                        </span>
                      </div>
                    </>
                  ) : (
                    Array.from({ length: 18 }).map((_, idx) => {
                      const cfg = FULL_SCREEN_EFFECT_CONFIG[activeEffectOverlay.type];
                      const sym = cfg.particles[idx % cfg.particles.length];
                      const leftPct = 4 + ((idx * 17) % 90);
                      const delayMs = (idx % 6) * 140;
                      return (
                        <span
                          key={`${activeEffectOverlay.id}_${idx}`}
                          className={`pk-emoji-glyph absolute text-3xl sm:text-4xl select-none ${cfg.animationClass} ${
                            cfg.animationClass === 'animate-pk-heart-rise' ? 'bottom-8' : 'top-0'
                          }`}
                          style={{
                            left: `${leftPct}%`,
                            animationDelay: `${delayMs}ms`,
                          }}
                        >
                          {sym}
                        </span>
                      );
                    })
                  )}
                </div>
              )}

          {/* Floating Viber Emoji Stage inside Active Thread */}
          {floatingEmojis.length > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-x-0 bottom-20 h-64 z-[65] overflow-hidden"
            >
              {floatingEmojis.map((fe) => (
                <span
                  key={fe.id}
                  className="animate-pk-viber-float absolute bottom-2 text-3xl select-none"
                  style={{ left: `${fe.leftPct}%` }}
                >
                  {fe.emoji}
                </span>
              ))}
            </div>
          )}

          {/* Realistic HTML5 Canvas 3D Festival & Celebration Animation Overlay */}
          {chatAnimation && (
            <FestivalCanvasOverlay
              title={CHAT_ANIMATION_META[chatAnimation].title}
              subtitle={CHAT_ANIMATION_META[chatAnimation].subtitle}
              effectKind={CHAT_ANIMATION_META[chatAnimation].effectKind}
              particleSymbol={CHAT_ANIMATION_META[chatAnimation].particleSymbol}
              floaters={CHAT_ANIMATION_META[chatAnimation].floaters}
              customMessage={animatedGreetingText}
              onSameToYou={
                currentChatId
                  ? async () => {
                      const replyText = `Same to You! 🤝✨ ${CHAT_ANIMATION_META[chatAnimation].emoji}`;
                      const targetParticipantIds =
                        activeScreen === 'group_chat'
                          ? activeGroupChat?.memberIds || [userProfile?.uid || '']
                          : activeDirectChat?.participantIds || [userProfile?.uid || ''];
                      await sendMessage({
                        chatId: currentChatId,
                        chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
                        participantIds: targetParticipantIds,
                        text: replyText,
                        messageType: 'text',
                        e2eeEnabled:
                          activeScreen === 'individual_chat'
                            ? Boolean(activeDirectChat?.e2eeEnabled)
                            : false,
                      });
                      setChatSecurityToast('Same to You வாழ்த்துச் செய்தி வெற்றிகரமாக அனுப்பப்பட்டது! 🤝✨');
                      if (animationTimerRef.current !== null) {
                        window.clearTimeout(animationTimerRef.current);
                        animationTimerRef.current = null;
                      }
                      setChatAnimation(null);
                      setAnimatedGreetingText(null);
                    }
                  : undefined
              }
              onClose={() => {
                if (animationTimerRef.current !== null) {
                  window.clearTimeout(animationTimerRef.current);
                  animationTimerRef.current = null;
                }
                setChatAnimation(null);
                setAnimatedGreetingText(null);
              }}
            />
          )}

          <div
            ref={messagesScrollRef}
            onScroll={(ev) => {
              const el = ev.currentTarget;
              const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              const farFromBottom = distanceFromBottom > 180;
              setShowScrollToBottom(farFromBottom);
              if (!farFromBottom) {
                setScrolledUpNewCount(0);
              }
            }}
            onClick={(ev) => {
              if (ev.target === ev.currentTarget && longPressMsgId) {
                setLongPressMsgId(null);
              }
            }}
            className="relative z-10 flex-1 overflow-y-auto px-3 py-3 sm:px-5 sm:py-4 lg:px-7"
          >
            <div className="max-w-4xl mx-auto">
            {chatSecurityToast && (
              <div className="p-2.5 rounded-xl bg-sky-50/95 dark:bg-sky-950/80 border border-[#bae6fd] dark:border-sky-700/60 flex items-center justify-between gap-3 text-xs text-[#0369a1] dark:text-sky-200 font-medium shadow-xs">
                <span>{chatSecurityToast}</span>
                <button
                  type="button"
                  onClick={() => setChatSecurityToast(null)}
                  className="font-semibold underline shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}
            {/* Auto-Expiring Active Live Locations Banner (from Supabase `live_locations`) */}
            {activeChatLiveLocations
              .filter((loc) => !isExpiresAtExpired(loc.expiresAtMs, liveLocNowMs))
              .map((loc) => (
                <div
                  key={loc.id}
                  className="p-3 rounded-2xl bg-[#0b141a] text-white border border-[#38bdf8]/60 flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Radio className="w-4 h-4 text-[#38bdf8] shrink-0 animate-pulse" />
                    <div className="min-w-0">
                      <p className="font-bold text-[#38bdf8] truncate">
                        Live Location · {loc.userName}
                      </p>
                      <p className="text-[11px] font-mono text-[#8696a0] tabular-nums">
                        {loc.latitude.toFixed(5)}, {loc.longitude.toFixed(5)} · Expires in{' '}
                        {formatCountdownMs(loc.expiresAtMs - liveLocNowMs)}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setLiveLocationModalState({
                          open: true,
                          initialLat: loc.latitude,
                          initialLng: loc.longitude,
                          initialLabel: loc.label || `Live Location (${loc.userName})`,
                          initialMode: 'live_8h',
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-bold"
                    >
                      Live Map
                    </button>
                    <a
                      href={buildGoogleMapsUrl(loc.latitude, loc.longitude)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg bg-[#202c33] hover:bg-[#2a3942] border border-[#38bdf8]/40 text-sky-200 text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <span>Open in Google Maps</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                    {loc.userId === userProfile?.uid && (
                      <button
                        type="button"
                        onClick={async () => {
                          await stopLiveLocationInSupabase(loc.id, currentChatId || undefined);
                          setActiveChatLiveLocations((prev) => prev.filter((item) => item.id !== loc.id));
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold"
                      >
                        Stop
                      </button>
                    )}
                  </div>
                </div>
              ))}
            {activeMessages.length === 0 ? (
              <div className="my-4 p-6 rounded-2xl bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border border-sky-200/75 dark:border-slate-800 text-center text-sm font-medium text-slate-800 dark:text-slate-200 shadow-xs">
                Send a message, photo, or document below to start chatting. All messages translate automatically.
              </div>
            ) : (
              (() => {
                const visibleMessages = activeMessages.filter((msg) => {
                  const q = inChatSearchQuery.trim().toLowerCase();
                  if (!q) return true;
                  const metaEdit = messageMetaMap[msg.messageId]?.editedText;
                  return (metaEdit || msg.originalText || '').toLowerCase().includes(q);
                });

                return visibleMessages.map((msg, msgIdx) => {
                const prevMsg = msgIdx > 0 ? visibleMessages[msgIdx - 1] : null;
                const msgDateKey = getMsgDateKey(msg.createdAt);
                const prevDateKey = prevMsg ? getMsgDateKey(prevMsg.createdAt) : null;
                const showDateSeparator = !prevMsg || msgDateKey !== prevDateKey;

                const msgMeta = messageMetaMap[msg.messageId];
                const isDeleted = Boolean(
                  msg.deleted || msg.deletedForEveryone || msgMeta?.deletedForEveryone
                );
                const isMine = Boolean(
                  msg.senderId &&
                    (msg.senderId === userProfile?.uid ||
                      (supabaseUser?.id && msg.senderId === supabaseUser.id) ||
                      (userAccount?.uid && msg.senderId === userAccount.uid) ||
                      msg.senderId === 'pkchat_local_user')
                );
                const prevIsMine = prevMsg
                  ? Boolean(
                      prevMsg.senderId &&
                        (prevMsg.senderId === userProfile?.uid ||
                          (supabaseUser?.id && prevMsg.senderId === supabaseUser.id) ||
                          (userAccount?.uid && prevMsg.senderId === userAccount.uid) ||
                          prevMsg.senderId === 'pkchat_local_user')
                    )
                  : null;
                const isSameSenderRun =
                  Boolean(prevMsg) &&
                  !showDateSeparator &&
                  prevMsg?.senderId === msg.senderId &&
                  prevIsMine === isMine;

                const myTargetLangRaw = userProfile?.preferredLanguage || appLanguage || 'en';
                const myTargetLangMeta = findWorldLanguage(myTargetLangRaw, worldLanguages);
                const myTargetLang = myTargetLangMeta?.code || myTargetLangRaw;
                const myTargetLangName =
                  myTargetLangMeta?.name ||
                  userProfile?.preferredLanguageName ||
                  'English';
                const translatedObj = (Array.isArray(translations) ? translations : []).find(
                  (t) =>
                    Boolean(t?.messageId) &&
                    t.messageId === msg.messageId &&
                    typeof t.targetLanguage === 'string' &&
                    t.targetLanguage.toLowerCase() === myTargetLang.toLowerCase()
                );
                const voiceCacheKey = `${msg.messageId}::${myTargetLang.toLowerCase()}`;
                const showOrig = showOriginalMap[msg.messageId] ?? globalShowOriginal;
                const decryptedText = decryptedCache[msg.messageId];
                const resolvedPlainFallback = resolveChatMessagePlainText(msg, decryptedText);
                const rawOriginal = msg.edited
                  ? resolveChatMessagePlainText(msg)
                  : msgMeta?.editedText || resolvedPlainFallback;
                const themeNotice = !isDeleted ? parseThemeNoticeMessage(rawOriginal) : null;
                const dateSeparatorEl = showDateSeparator ? (
                  <div
                    role="separator"
                    aria-label={formatMsgDateLabel(msg.createdAt)}
                    className="my-4 flex items-center gap-3 select-none"
                  >
                    <span className="h-px flex-1 bg-[#0284c7]/15 dark:bg-sky-300/15" />
                    <span className="px-3 py-1 rounded-lg bg-white/88 dark:bg-[#14222E]/90 backdrop-blur-md border border-sky-200/80 dark:border-sky-800/60 shadow-[0_1px_2px_rgba(2,132,199,0.08)] text-[11px] font-semibold tracking-wide text-[#0369A1] dark:text-sky-200 whitespace-nowrap">
                      {formatMsgDateLabel(msg.createdAt)}
                    </span>
                    <span className="h-px flex-1 bg-[#0284c7]/15 dark:bg-sky-300/15" />
                  </div>
                ) : null;

                if (themeNotice) {
                  return (
                    <React.Fragment key={msg.messageId}>
                      {dateSeparatorEl}
                      <div className="flex justify-center my-2">
                        <div className="px-3.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border border-sky-200/80 dark:border-sky-800/60 shadow-xs text-[12px] text-slate-700 dark:text-sky-100 flex items-center gap-1.5">
                          <Palette className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8] shrink-0" />
                          <span>
                            <strong>{themeNotice.actorName}</strong> changed the chat theme for everyone.
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowChatThemeModal(true)}
                            className="font-bold text-[#0284C7] dark:text-[#38BDF8] hover:underline ml-0.5"
                          >
                            Change
                          </button>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                }
                const pollPayload = !isDeleted ? parsePkPollMessage(rawOriginal) : null;
                const consentMeta = parseConsentProtectedMedia(rawOriginal);
                const baseOriginal = consentMeta.cleanText;
                // Private Chat Box media rule: never block or blur photos/videos users choose to send or view in private chat
                const isConsentMediaRevealed = true;
                const minorSafetyLocked = false;
                const displayedText = msg.edited
                  ? baseOriginal
                  : msgMeta?.editedText
                    ? msgMeta.editedText
                    : showOrig
                      ? baseOriginal
                      : parseConsentProtectedMedia(translatedObj?.translatedText || '').cleanText ||
                        baseOriginal;
                const docBadge =
                  msg.messageType === 'document'
                    ? getDocExtensionBadge(msg.mediaName, msg.mediaMimeType)
                    : null;
                const isStarred = starredMessageIds.includes(msg.messageId);
                const isPinned = chatSettings.pinnedMessageId === msg.messageId;
                const reactionsMap =
                  msgMeta?.reactions && typeof msgMeta.reactions === 'object'
                    ? msgMeta.reactions
                    : {};
                const reactionEntries = Object.entries(reactionsMap);
                const groupedReactions = reactionEntries.reduce<Record<string, number>>((acc, [, em]) => {
                  if (typeof em === 'string' && em) acc[em] = (acc[em] || 0) + 1;
                  return acc;
                }, {});
                const swipeOffset = swipeState?.msgId === msg.messageId ? swipeState.offsetX : 0;
                const isSwipeReady = swipeOffset >= 44;
                const isVoiceBubbleWithIntegratedMeta = Boolean(
                  msg.messageType === 'voice' && msg.mediaPreviewData && !isDeleted
                );
                // Strictly suppress any "Voice message" / "[Voice message]" text line below voice notes
                const isDefaultVoicePlaceholderText = isVoiceBubbleWithIntegratedMeta;
                const smallEmojiBubbleInfo =
                  !isDeleted &&
                  !pollPayload &&
                  !msg.mediaPreviewData &&
                  msg.messageType !== 'voice' &&
                  msg.messageType !== 'image' &&
                  msg.messageType !== 'video' &&
                  msg.messageType !== 'document' &&
                  !parsePkLocationPayload(baseOriginal, msg)
                    ? extractSmallEmojiMessage(displayedText) || extractSmallEmojiMessage(baseOriginal)
                    : null;
                const detectedOccasionForBubble =
                  !isDeleted &&
                  !pollPayload &&
                  !smallEmojiBubbleInfo &&
                  !msg.mediaPreviewData &&
                  msg.messageType !== 'voice' &&
                  msg.messageType !== 'image' &&
                  msg.messageType !== 'video' &&
                  msg.messageType !== 'document' &&
                  !parsePkLocationPayload(baseOriginal, msg)
                    ? resolveGreetingOccasionFromEffect(msg.effect) ||
                      resolveGreetingOccasionFromEffect(
                        msg.metadata && typeof msg.metadata === 'object'
                          ? msg.metadata.effect
                          : undefined
                      ) ||
                      detectKeyOccasion(baseOriginal, msg.occasionKey) ||
                      detectKeyOccasion(displayedText, msg.occasionKey)
                    : null;
                const isStandaloneEmojiBubble = Boolean(
                  smallEmojiBubbleInfo && !msg.replyToText && !msg.forwardedFrom
                );
                const isOccasionStickerOnlyBubble = Boolean(
                  detectedOccasionForBubble && !msg.replyToText && !msg.forwardedFrom
                );
                const isFramelessCardBubble = isStandaloneEmojiBubble || isOccasionStickerOnlyBubble;
                const matchedRepliedMsg = msg.replyToId
                  ? activeMessages.find((candidate) => candidate.messageId === msg.replyToId)
                  : undefined;
                const resolvedReplySender = matchedRepliedMsg
                  ? matchedRepliedMsg.senderId === userProfile?.uid
                    ? 'You'
                    : matchedRepliedMsg.senderName || msg.replyToSender || 'Message'
                  : msg.replyToSender
                    ? msg.replyToSender === 'You' && !isMine
                      ? msg.senderName || 'Message'
                      : msg.replyToSender
                    : 'Replied message';

                const showUnreadDividerHere =
                  Boolean(unreadDividerInfo) &&
                  unreadDividerInfo?.chatId === currentChatId &&
                  unreadDividerInfo?.firstUnreadMsgId === msg.messageId;

                const showBubbleTail = !isFramelessCardBubble && !isSameSenderRun;
                const receiptNode = isMine ? (
                  msg.pendingOfflineSync || msg.deliveryStatus === 'queued' ? (
                    <span
                      className="inline-flex items-center gap-0.5 text-[10px] text-amber-600 dark:text-amber-300 font-semibold"
                      title="Queued offline — sends automatically when online"
                      aria-label="Queued offline"
                    >
                      <Clock className="w-3 h-3 shrink-0" />
                    </span>
                  ) : msg.deliveryStatus === 'sending' ? (
                    <span
                      className="inline-flex items-center gap-0.5 text-[10px] text-[#667781] dark:text-[#8696A0] font-semibold"
                      title="Sending..."
                      aria-label="Sending message"
                    >
                      <Clock className="w-3 h-3 shrink-0" />
                    </span>
                  ) : (
                    <PkReadReceiptTick
                      isDelivered={Boolean(
                        msg.deliveryStatus === 'delivered' ||
                          (Array.isArray(msg.deliveredTo) &&
                            msg.deliveredTo.some((id) => Boolean(id) && id !== msg.senderId)) ||
                          (Array.isArray(msg.readBy) &&
                            msg.readBy.some((id) => Boolean(id) && id !== msg.senderId))
                      )}
                      isSeen={Boolean(
                        (isGroup || userSettings?.readReceipts !== false) &&
                          Array.isArray(msg.readBy) &&
                          msg.readBy.some((id) => Boolean(id) && id !== msg.senderId)
                      )}
                    />
                  )
                ) : null;

                return (
                  <React.Fragment key={msg.messageId}>
                    {dateSeparatorEl}
                    {showUnreadDividerHere && unreadDividerInfo && (
                      <div className="my-3 flex items-center gap-3 select-none">
                        <span className="h-px flex-1 bg-[#0284c7]/20 dark:bg-sky-400/25" />
                        <div className="px-3.5 py-1 rounded-lg bg-white/92 dark:bg-[#152431]/95 backdrop-blur-md border border-sky-200/85 dark:border-sky-800/60 shadow-xs text-[11px] font-bold tracking-wide text-[#0284C7] dark:text-[#38BDF8] whitespace-nowrap">
                          {unreadDividerInfo.count === 1
                            ? '1 unread message'
                            : `${unreadDividerInfo.count} unread messages`}
                        </div>
                        <span className="h-px flex-1 bg-[#0284c7]/20 dark:bg-sky-400/25" />
                      </div>
                    )}
                    <div
                      data-pk-message-id={msg.messageId}
                      className={`relative flex flex-col ${isSameSenderRun ? 'mt-1' : 'mt-2.5'} ${
                        isMine ? 'items-end pl-8 sm:pl-14' : 'items-start pr-8 sm:pr-14'
                      } ${
                        highlightedReplyMsgId === msg.messageId
                          ? 'rounded-2xl bg-[#0284c7]/14 dark:bg-[#38bdf8]/16 transition-colors duration-300'
                          : ''
                      }`}
                    >
                    {/* Smooth WhatsApp-Style Swipe-Right Reply Indicator */}
                    {swipeOffset > 6 && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 z-10 flex items-center justify-center"
                        style={{
                          opacity: Math.min(1, swipeOffset / 40),
                          transform: `translateY(-50%) scale(${isSwipeReady ? 1.08 : 0.72 + Math.min(0.28, swipeOffset / 150)})`,
                          transition: 'transform 120ms ease-out',
                        }}
                      >
                        <span
                          className={`w-9 h-9 rounded-full flex items-center justify-center shadow-md backdrop-blur-md border transition-colors ${
                            isSwipeReady
                              ? 'bg-[#0284C7] text-white border-white/70'
                              : 'bg-white/90 dark:bg-[#152431]/90 text-[#0284C7] dark:text-[#38BDF8] border-sky-200/80 dark:border-sky-700/60'
                          }`}
                        >
                          <Reply className="w-4 h-4" />
                        </span>
                      </div>
                    )}
                    <div
                      onClick={(ev) => {
                        if (isDeleted) return;
                        if (longPressTriggeredRef.current) {
                          longPressTriggeredRef.current = false;
                          return;
                        }
                        const targetEl = ev.target as HTMLElement | null;
                        if (targetEl?.closest('button, a, audio, video, input')) return;
                        if (longPressMsgId === msg.messageId) {
                          setLongPressMsgId(null);
                          setExpandedReactionPickerMsgId(null);
                        }
                      }}
                      onContextMenu={(ev) => {
                        if (isDeleted) return;
                        const targetEl = ev.target as HTMLElement | null;
                        if (targetEl?.closest('a, input')) return;
                        ev.preventDefault();
                        setLongPressMsgId(msg.messageId);
                        setExpandedReactionPickerMsgId(null);
                      }}
                      onPointerDown={(ev) => {
                        if (isDeleted) return;
                        if (ev.button !== 0 && ev.pointerType === 'mouse') return;
                        longPressTriggeredRef.current = false;
                        swipeStartXRef.current = {
                          msgId: msg.messageId,
                          x: ev.clientX,
                          y: ev.clientY,
                          lockedAxis: null,
                          thresholdNotified: false,
                        };
                        if (longPressTimerRef.current !== null) {
                          window.clearTimeout(longPressTimerRef.current);
                        }
                        longPressTimerRef.current = window.setTimeout(() => {
                          longPressTriggeredRef.current = true;
                          try {
                            navigator.vibrate?.(15);
                          } catch {
                            // Ignore if vibrate unsupported
                          }
                          setLongPressMsgId(msg.messageId);
                          setExpandedReactionPickerMsgId(null);
                        }, 420);
                      }}
                      onPointerMove={(ev) => {
                        const start = swipeStartXRef.current;
                        if (!start || start.msgId !== msg.messageId) return;
                        const dx = ev.clientX - start.x;
                        const dy = ev.clientY - start.y;

                        if (!start.lockedAxis) {
                          if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
                            start.lockedAxis = 'y';
                            if (longPressTimerRef.current !== null) {
                              window.clearTimeout(longPressTimerRef.current);
                              longPressTimerRef.current = null;
                            }
                            return;
                          }
                          if (dx > 10 && dx > Math.abs(dy) * 1.35) {
                            start.lockedAxis = 'x';
                            if (longPressTimerRef.current !== null) {
                              window.clearTimeout(longPressTimerRef.current);
                              longPressTimerRef.current = null;
                            }
                          }
                        }

                        if (start.lockedAxis === 'x') {
                          const clamped =
                            dx <= 0
                              ? 0
                              : dx <= 64
                                ? dx
                                : Math.min(76, 64 + (dx - 64) * 0.22);
                          if (clamped >= 44 && !start.thresholdNotified) {
                            start.thresholdNotified = true;
                            try {
                              navigator.vibrate?.(12);
                            } catch {
                              // Ignore if vibrate unsupported
                            }
                          }
                          setSwipeState({ msgId: msg.messageId, offsetX: clamped });
                        }
                      }}
                      onPointerUp={() => {
                        if (longPressTimerRef.current !== null) {
                          window.clearTimeout(longPressTimerRef.current);
                          longPressTimerRef.current = null;
                        }
                        if (swipeState?.msgId === msg.messageId && swipeState.offsetX >= 44) {
                          setReplyTarget(msg);
                          window.setTimeout(() => messageInputRef.current?.focus(), 40);
                        }
                        swipeStartXRef.current = null;
                        setSwipeState(null);
                      }}
                      onPointerCancel={() => {
                        if (longPressTimerRef.current !== null) {
                          window.clearTimeout(longPressTimerRef.current);
                          longPressTimerRef.current = null;
                        }
                        swipeStartXRef.current = null;
                        setSwipeState(null);
                      }}
                      style={{
                        transform: swipeOffset > 0 ? `translateX(${swipeOffset}px)` : undefined,
                        transition: swipeOffset > 0 ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
                      }}
                      data-standalone-emoji={isStandaloneEmojiBubble ? 'true' : undefined}
                      data-occasion-card={isOccasionStickerOnlyBubble ? 'true' : undefined}
                      className={
                        isFramelessCardBubble
                          ? `touch-pan-y relative w-fit max-w-[82%] sm:max-w-[68%] bg-transparent border-0 shadow-none px-0 py-0 cursor-pointer ${
                              longPressMsgId === msg.messageId ? 'scale-[1.03]' : ''
                            }`
                          : `touch-pan-y relative w-fit max-w-[82%] sm:max-w-[68%] ${
                              isVoiceBubbleWithIntegratedMeta ? 'rounded-[16px] px-2.5 py-2' : 'rounded-[14px] px-[12px] py-[7px]'
                            } cursor-pointer transition-shadow ${
                              isMine
                                ? `pk-sent-bubble-glass text-[#000000] dark:text-[#F0F9FF] ${showBubbleTail ? 'rounded-tr-[3px]' : ''}`
                                : `pk-received-bubble-glass text-[#000000] dark:text-[#F1F5F9] ${showBubbleTail ? 'rounded-tl-[3px]' : ''}`
                            } ${longPressMsgId === msg.messageId ? 'ring-2 ring-[#0284C7] shadow-md' : ''} ${
                              inChatSearchQuery.trim() && displayedText.toLowerCase().includes(inChatSearchQuery.trim().toLowerCase())
                                ? 'ring-2 ring-[#38BDF8]'
                                : ''
                            }`
                      }
                    >
                      {/* Subtle WhatsApp-Style Bubble Tail (First message in each sender run) */}
                      {showBubbleTail && (
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute top-0 w-2.5 h-3 ${
                            isMine
                              ? '-right-1.5 text-[#D1ECFF] dark:text-[#0C4A6E]'
                              : '-left-1.5 text-[#FFFFFF] dark:text-[#182632]'
                          }`}
                        >
                          <svg viewBox="0 0 8 13" width="8" height="13" fill="currentColor" className="block">
                            {isMine ? (
                              <path d="M5.188 1H0v11.193l6.467-8.625C7.526 2.156 6.958 1 5.188 1z" />
                            ) : (
                              <path d="M1.533 3.568L8 12.193V1H2.812C1.042 1 .474 2.156 1.533 3.568z" />
                            )}
                          </svg>
                        </span>
                      )}
                      {((isGroup && !isMine && !isStandaloneEmojiBubble) ||
                        (!isMine && !isFramelessCardBubble && msg.senderLanguage !== myTargetLang)) && (
                        <div className="flex items-center justify-between gap-3 text-[11px] mb-1">
                          {isGroup && !isMine && (
                            <span className="font-bold text-[#0369a1] dark:text-[#38bdf8] truncate">
                              {msg.senderName}
                            </span>
                          )}
                          {msg.senderLanguage !== myTargetLang && (
                            <span className="text-[10px] font-semibold text-[#0284c7]/85 dark:text-sky-300/90 tabular-nums shrink-0">
                              {msg.senderLanguage.toUpperCase()} → {myTargetLang.toUpperCase()}
                            </span>
                          )}
                        </div>
                      )}

                      {msg.replyToText && (
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            jumpToRepliedMessage(msg.replyToId);
                          }}
                          className="w-full text-left mb-1.5 px-2.5 py-1.5 rounded-xl bg-sky-950/[0.06] dark:bg-white/[0.08] hover:bg-sky-950/[0.1] dark:hover:bg-white/[0.12] border border-sky-300/50 dark:border-sky-400/20 text-[12px] leading-snug transition-colors"
                        >
                          <p className="text-[10.5px] font-bold text-[#0284c7] dark:text-[#38bdf8] flex items-center gap-1 mb-0.5 truncate">
                            <Reply className="w-3 h-3 shrink-0" />
                            <span className="truncate">{resolvedReplySender}</span>
                          </p>
                          <p className="opacity-85 line-clamp-2 break-words text-[#0f172a] dark:text-sky-100/90">
                            {msg.replyToText}
                          </p>
                        </button>
                      )}

                      {msg.forwardedFrom && (
                        <p className="text-[11px] italic opacity-75 mb-1 flex items-center gap-1">
                          <Forward className="w-3 h-3 shrink-0" />
                          <span>Forwarded</span>
                        </p>
                      )}

                      {msg.mediaPreviewData && msg.messageType === 'image' && (
                        <div className="mb-2 group relative rounded-xl overflow-hidden bg-black/20">
                          {consentMeta.isProtected && !isConsentMediaRevealed ? (
                            <div className="relative overflow-hidden rounded-xl">
                              <img
                                src={msg.mediaPreviewData}
                                alt="Protected media hidden until consent"
                                className="rounded-xl max-h-64 w-full object-cover blur-2xl scale-110 brightness-50 pointer-events-none select-none"
                                referrerPolicy="no-referrer"
                              />
                              <div className="absolute inset-0 bg-black/95 flex flex-col items-center justify-center text-center p-4 gap-2">
                                <EyeOff className="w-6 h-6 text-[#33b3ff]" />
                                <p className="text-xs font-bold text-white">
                                  🔞 Consent-Protected Media (தனியுரிமைப் பாதுகாப்பு)
                                </p>
                                <p className="text-[11px] text-slate-300">
                                  {minorSafetyLocked
                                    ? 'Restricted in Minor Safety Mode (<18)'
                                    : 'Blurred until mutual consent is granted.'}
                                </p>
                                {!minorSafetyLocked && (
                                  <button
                                    type="button"
                                    onClick={() => setConsentPromptMsg(msg)}
                                    className="px-3 py-1.5 rounded-lg bg-[#33b3ff] hover:bg-sky-400 text-slate-950 text-[11px] font-bold flex items-center gap-1"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Tap to Grant Consent &amp; View</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                data-media-type="photo"
                                data-media-src={msg.mediaPreviewData}
                                data-media-name={msg.mediaName || 'pk-chat-photo.jpg'}
                                onClick={() =>
                                  setLightboxImage({
                                    src: msg.mediaPreviewData!,
                                    name: msg.mediaName || 'pk-chat-photo.jpg',
                                    type: 'photo',
                                  })
                                }
                                className="pk-chat-media-card block w-full text-left cursor-zoom-in"
                              >
                                <img
                                  src={msg.mediaPreviewData}
                                  alt={msg.mediaName || 'Photo attachment'}
                                  className="rounded-xl max-h-64 w-full object-cover"
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={(ev) => {
                                    const imgEl = ev.currentTarget;
                                    const retries = Number(imgEl.dataset.retryCount || '0');
                                    const baseSrc = msg.mediaPreviewData || '';
                                    if (retries < 2 && baseSrc.startsWith('https://')) {
                                      imgEl.dataset.retryCount = String(retries + 1);
                                      const sep = baseSrc.includes('?') ? '&' : '?';
                                      window.setTimeout(() => {
                                        imgEl.src = `${baseSrc}${sep}_pkretry=${Date.now()}`;
                                      }, 650 * (retries + 1));
                                    }
                                  }}
                                />
                              </button>
                              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxImage({
                                      src: msg.mediaPreviewData!,
                                      name: msg.mediaName || 'pk-chat-photo.jpg',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 opacity-90 hover:underline"
                                >
                                  <ZoomIn className="w-3.5 h-3.5" />
                                  <span>View Full Photo</span>
                                </button>
                                <div className="flex items-center gap-2">
                                  {consentMeta.isProtected && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRevealedConsentMediaIds((prev) =>
                                          prev.filter((id) => id !== msg.messageId)
                                        )
                                      }
                                      className="inline-flex items-center gap-1 text-amber-300 hover:underline font-semibold"
                                    >
                                      <EyeOff className="w-3.5 h-3.5" />
                                      <span>Re-Hide</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSharePhotoResult(null);
                                      setShareSelectedUids([]);
                                        setSharePhotoTarget({
                                          src: msg.mediaPreviewData!,
                                          name: msg.mediaName || 'pk-chat-photo.jpg',
                                          caption: displayedText || undefined,
                                        });
                                    }}
                                    className="inline-flex items-center gap-1 opacity-95 hover:underline font-semibold text-[#0284c7] dark:text-[#38bdf8]"
                                  >
                                    <Share2 className="w-3.5 h-3.5" />
                                    <span>Share 100+</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      triggerMediaDownload(
                                        msg.mediaPreviewData!,
                                        msg.mediaName || 'pk-chat-photo.jpg'
                                      )
                                    }
                                    className="inline-flex items-center gap-1 opacity-90 hover:underline font-semibold"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>Download</span>
                                  </button>
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      )}

                      {msg.messageType === 'document' && (
                        <div className="mb-1.5 p-2.5 rounded-xl bg-black/10 dark:bg-white/10 border border-white/15 flex items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-10 h-10 rounded-xl flex items-center justify-center text-[10px] font-extrabold tracking-wider shrink-0 shadow-xs ${
                                docBadge?.colorClass || 'bg-[#0284c7] text-white'
                              }`}
                            >
                              {docBadge?.ext || 'FILE'}
                            </span>
                            <div className="min-w-0">
                              <p className="text-[13px] font-semibold truncate leading-snug">
                                {msg.mediaName || 'Document'}
                              </p>
                              <p className="text-[11px] opacity-80 truncate">
                                {(docBadge?.ext || 'FILE').toUpperCase()} · {msg.mediaPreviewData ? 'Tap to save' : 'Attachment'}
                              </p>
                            </div>
                          </div>
                          {msg.mediaPreviewData && (
                            <button
                              type="button"
                              onClick={() =>
                                triggerMediaDownload(
                                  msg.mediaPreviewData!,
                                  msg.mediaName || 'pk-chat-document'
                                )
                              }
                              aria-label="Download attachment"
                              title="Download"
                              className="w-9 h-9 rounded-full bg-[#e0f2fe]/95 text-[#0369a1] hover:bg-[#bae6fd] border border-[#7dd3fc] flex items-center justify-center shrink-0"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}

                      {msg.messageType === 'video' && (
                        <div className="mb-2 space-y-1.5">
                          {consentMeta.isProtected && !isConsentMediaRevealed ? (
                            <div className="p-4 rounded-xl bg-slate-950/90 border border-[#33b3ff]/40 text-center space-y-2">
                              <EyeOff className="w-6 h-6 text-[#33b3ff] mx-auto" />
                              <p className="text-xs font-bold text-white">
                                🔞 Consent-Protected Video Clip
                              </p>
                              <p className="text-[11px] text-slate-300">
                                {minorSafetyLocked
                                  ? 'Restricted in Minor Safety Mode (<18)'
                                  : 'Video playback is locked until mutual consent is confirmed.'}
                              </p>
                              {!minorSafetyLocked && (
                                <button
                                  type="button"
                                  onClick={() => setConsentPromptMsg(msg)}
                                  className="px-3 py-1.5 rounded-lg bg-[#33b3ff] hover:bg-sky-400 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Grant Consent &amp; Play</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <>
                              {msg.mediaPreviewData && isSafeMediaUrl(msg.mediaPreviewData) ? (
                                <video
                                  src={msg.mediaPreviewData}
                                  controls
                                  playsInline
                                  preload="metadata"
                                  className="rounded-xl max-h-64 w-full bg-black"
                                  onError={(ev) => {
                                    const videoEl = ev.currentTarget;
                                    const retries = Number(videoEl.dataset.retryCount || '0');
                                    const baseSrc = msg.mediaPreviewData || '';
                                    if (retries < 2 && baseSrc.startsWith('https://')) {
                                      videoEl.dataset.retryCount = String(retries + 1);
                                      const sep = baseSrc.includes('?') ? '&' : '?';
                                      window.setTimeout(() => {
                                        videoEl.src = `${baseSrc}${sep}_pkretry=${Date.now()}`;
                                        videoEl.load();
                                      }, 750 * (retries + 1));
                                    }
                                  }}
                                />
                              ) : (
                                <div className="p-2.5 rounded-xl bg-black/10 dark:bg-white/10 flex items-center gap-2 text-xs font-medium">
                                  <Film className="w-4 h-4 shrink-0" />
                                  <span className="truncate">{msg.mediaName || 'Video clip'}</span>
                                </div>
                              )}
                              {msg.mediaPreviewData && (
                                <div className="flex items-center justify-end text-[11px]">
                                  <div className="flex items-center gap-2 shrink-0">
                                    {consentMeta.isProtected && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setRevealedConsentMediaIds((prev) =>
                                            prev.filter((id) => id !== msg.messageId)
                                          )
                                        }
                                        className="inline-flex items-center gap-1 text-amber-300 hover:underline font-semibold"
                                      >
                                        <EyeOff className="w-3.5 h-3.5" />
                                        <span>Re-Hide</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      data-media-type="video"
                                      data-media-src={msg.mediaPreviewData}
                                      data-media-name={msg.mediaName || 'pk-chat-video.mp4'}
                                      onClick={() =>
                                        setLightboxImage({
                                          src: msg.mediaPreviewData!,
                                          name: msg.mediaName || 'pk-chat-video.mp4',
                                          type: 'video',
                                        })
                                      }
                                      className="pk-chat-media-card inline-flex items-center gap-1 hover:underline font-semibold"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                      <span>Full Screen</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        triggerMediaDownload(
                                          msg.mediaPreviewData!,
                                          msg.mediaName || 'pk-chat-video.mp4'
                                        )
                                      }
                                      className="inline-flex items-center gap-1 hover:underline font-semibold"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                      <span>Download</span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {isVoiceBubbleWithIntegratedMeta && (
                        <SafeRenderBoundary
                          label="Voice note"
                          fallback={
                            <div className="w-full min-w-[180px] max-w-[240px] px-2.5 py-2 rounded-xl bg-sky-50/80 dark:bg-sky-950/50 border border-sky-200/80 dark:border-sky-800/60 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#0369A1] dark:text-sky-200">
                              <span className="inline-flex items-center gap-1.5">
                                <AudioLines className="w-3.5 h-3.5 shrink-0" />
                                <span>00:00</span>
                              </span>
                              <span className="opacity-80">{formatMsgTime(msg.createdAt)}</span>
                            </div>
                          }
                        >
                          <WhatsAppVoiceNoteBubble
                            messageId={msg.messageId}
                            src={typeof msg.mediaPreviewData === 'string' ? msg.mediaPreviewData : ''}
                            audioUrl={msg.audioUrl || msg.mediaPreviewData}
                            storagePath={msg.storagePath}
                            storageBucket={msg.storageBucket}
                            mimeType={msg.mediaMimeType}
                            isMine={isMine}
                            originalText={baseOriginal}
                            targetLanguage={myTargetLang}
                            targetLanguageName={myTargetLangName}
                            autoTranslateIncoming={
                              !isMine &&
                              msg.deliveryStatus !== 'sending' &&
                              !String(msg.mediaPreviewData || '').startsWith('blob:') &&
                              (languagePref?.voiceTranslationEnabled ?? true) &&
                              !intentionalDataOff
                            }
                            cachedTranslation={translatedObj}
                            showOriginalPref={showOrig}
                            translatingExternal={Boolean(voiceTranslationPendingKeys[voiceCacheKey])}
                            translationErrorExternal={null}
                            onRequestTranslate={async (force) => {
                              await translateVoiceMessage({
                                message: msg,
                                targetLanguage: myTargetLang,
                                targetLanguageName: myTargetLangName,
                                force,
                              });
                            }}
                            onToggleShowOriginal={() =>
                              setShowOriginalMap((prev) => ({
                                ...prev,
                                [msg.messageId]: !showOrig,
                              }))
                            }
                            onPlayTranslatedTts={handlePlayTranslatedTts}
                            isPlayingTts={playingMsgId === msg.messageId}
                            fallbackCaption={displayedText}
                            timestampLabel={formatMsgTime(msg.createdAt)}
                            metaTrailing={
                              <>
                                {isPinned && <Pin className="w-3 h-3 text-[#0284C7] dark:text-[#38BDF8]" />}
                                {isStarred && <Star className="w-3 h-3 fill-amber-400 text-amber-500" />}
                                {receiptNode}
                              </>
                            }
                          />
                        </SafeRenderBoundary>
                      )}

                      {(() => {
                        if (isDeleted) {
                          return (
                            <p className="text-sm leading-relaxed italic opacity-80 flex items-center gap-1.5">
                              <span>🚫</span>
                              <span>This message was deleted</span>
                            </p>
                          );
                        }
                        if (pollPayload) {
                          const votesObj = msgMeta?.pollVotes || {};
                          const totalVotes = Object.keys(votesObj).length;
                          const safeUidKey = (userProfile?.uid || '').replace(/[.#$/[\]\s]/g, '_');
                          const myVoteIdx = votesObj[safeUidKey];
                          return (
                            <div className="min-w-[220px] space-y-2 py-0.5">
                              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#0284C7] dark:text-[#38BDF8]">
                                <BarChart3 className="w-3.5 h-3.5" />
                                <span>Poll · {totalVotes} vote{totalVotes === 1 ? '' : 's'}</span>
                              </div>
                              <p className="text-[15px] font-bold leading-snug">{pollPayload.question}</p>
                              <div className="space-y-1.5">
                                {pollPayload.options.map((opt, idx) => {
                                  const count = Object.values(votesObj).filter((v) => v === idx).length;
                                  const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                                  const selectedOpt = myVoteIdx === idx;
                                  return (
                                    <button
                                      key={idx}
                                      type="button"
                                      onClick={() =>
                                        currentChatId &&
                                        userProfile?.uid &&
                                        void votePollInRtdb(currentChatId, msg.messageId, userProfile.uid, idx)
                                      }
                                      className={`relative w-full text-left px-3 py-2 rounded-xl border overflow-hidden transition-all ${
                                        selectedOpt
                                          ? 'border-[#0EA5E9] bg-sky-50/90 dark:bg-sky-950/60'
                                          : 'border-sky-200/70 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 hover:border-[#38BDF8]'
                                      }`}
                                    >
                                      <div
                                        className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#38BDF8]/30 to-[#0EA5E9]/25 transition-all duration-300"
                                        style={{ width: `${pct}%` }}
                                      />
                                      <div className="relative flex items-center justify-between gap-2 text-xs font-semibold">
                                        <span className="truncate">{opt}</span>
                                        <span className="tabular-nums text-[11px] text-[#0284C7] dark:text-[#38BDF8] shrink-0">
                                          {count} ({pct}%)
                                        </span>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        }
                        const sosEmergencyPayload = parseSosEmergencyChatMessage(rawOriginal);
                        if (sosEmergencyPayload) {
                          return (
                            <div className="min-w-[235px] max-w-[320px] rounded-xl bg-rose-50/95 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-700 p-3 space-y-2 text-[#000000] dark:text-white">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300 flex items-center gap-1">
                                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                                  <span>SOS EMERGENCY</span>
                                </span>
                                {sosEmergencyPayload.relayStep && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-600 text-white">
                                    Relay #{sosEmergencyPayload.relayStep}
                                  </span>
                                )}
                              </div>
                              <p className="text-[13.5px] font-extrabold text-rose-800 dark:text-rose-100 leading-snug">
                                {sosEmergencyPayload.urgentMessage || SOS_URGENT_PROTECTION_MESSAGE}
                              </p>
                              <div className="text-[11.5px] space-y-1 text-[#000000] dark:text-slate-100">
                                <p>
                                  <span className="font-semibold">From:</span> {sosEmergencyPayload.senderName}
                                </p>
                                <p className="font-mono">
                                  <span className="font-sans font-semibold">Phone:</span>{' '}
                                  {sosEmergencyPayload.senderPhone || 'Not provided'}
                                </p>
                                <p className="tabular-nums text-[11px] opacity-90">
                                  <span className="font-semibold">Time:</span>{' '}
                                  {formatSosTimestamp(sosEmergencyPayload.timestampIso)}
                                </p>
                                {sosEmergencyPayload.lat !== null && sosEmergencyPayload.lng !== null && (
                                  <div className="space-y-1.5 pt-1">
                                    <p className="font-mono text-[11px]">
                                      GPS: {sosEmergencyPayload.lat.toFixed(5)}, {sosEmergencyPayload.lng.toFixed(5)}
                                    </p>
                                    <PkOsmMap
                                      lat={sosEmergencyPayload.lat}
                                      lng={sosEmergencyPayload.lng}
                                      mode="sos"
                                      heightClass="h-32"
                                      interactive={false}
                                    />
                                  </div>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-2 pt-1">
                                {sosEmergencyPayload.telHref && (
                                  <a
                                    href={sosEmergencyPayload.telHref}
                                    onClick={() => {
                                      if (!isMine) {
                                        void acknowledgeSosEmergencyMessage({
                                          alertId: sosEmergencyPayload.alertId,
                                          senderUid: msg.senderId,
                                          chatId: msg.chatId,
                                          action: 'direct_call',
                                        });
                                      }
                                    }}
                                    className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm"
                                  >
                                    <PhoneCall className="w-3.5 h-3.5 shrink-0" />
                                    <span>Call {sosEmergencyPayload.senderPhone}</span>
                                  </a>
                                )}
                                {sosEmergencyPayload.lat !== null && sosEmergencyPayload.lng !== null && (
                                  <a
                                    href={buildGoogleMapsUrl(
                                      sosEmergencyPayload.lat,
                                      sosEmergencyPayload.lng
                                    )}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="min-h-[44px] px-3 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold inline-flex items-center justify-center gap-1"
                                  >
                                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                                    <span>Open in Google Maps</span>
                                    <ExternalLink className="w-3 h-3 shrink-0" />
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        }
                        const sosAckPayload = parseSosAcknowledgementChatMessage(rawOriginal);
                        if (sosAckPayload) {
                          return (
                            <div className="rounded-xl bg-sky-50/95 dark:bg-sky-950/60 border border-[#7dd3fc] dark:border-sky-800 px-3 py-2 text-[12px] text-[#000000] dark:text-sky-100 space-y-0.5">
                              <p className="font-bold text-[#0369a1] dark:text-sky-300">
                                SOS Receipt Acknowledged
                              </p>
                              <p>
                                <strong>{sosAckPayload.responderName}</strong> opened and confirmed your SOS alert.
                              </p>
                              <p className="text-[10.5px] opacity-80 tabular-nums">
                                {formatSosTimestamp(sosAckPayload.timestampIso)}
                              </p>
                            </div>
                          );
                        }
                        const locPayload = parsePkLocationPayload(baseOriginal, msg);
                        if (locPayload) {
                          const effectiveLiveExpiryMs =
                            locPayload.mode === 'live_8h'
                              ? locPayload.expiresAtMs ||
                                msg.expiresAtMs ||
                                (typeof msg.createdAt === 'string' && Number.isFinite(Date.parse(msg.createdAt))
                                  ? Date.parse(msg.createdAt) + 8 * 60 * 60 * 1000
                                  : undefined)
                              : undefined;
                          if (
                            locPayload.mode === 'live_8h' &&
                            effectiveLiveExpiryMs &&
                            isExpiresAtExpired(effectiveLiveExpiryMs)
                          ) {
                            return null;
                          }
                          const mapsLink =
                            locPayload.mapsUrl || buildStandardGoogleMapsUrl(locPayload.lat, locPayload.lng);
                          return (
                            <div className="min-w-[235px] max-w-[310px] p-3 rounded-xl bg-[#0b141a] text-white border border-[#38bdf8]/60 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold flex items-center gap-1.5 text-[#38bdf8]">
                                  {locPayload.mode === 'live_8h' ? (
                                    <Radio className="w-4 h-4 shrink-0" />
                                  ) : (
                                    <MapPin className="w-4 h-4 shrink-0" />
                                  )}
                                  <span>
                                    {locPayload.mode === 'live_8h'
                                      ? 'Live Location'
                                      : 'Shared GPS Location'}
                                  </span>
                                </span>
                                {locPayload.mode === 'live_8h' && effectiveLiveExpiryMs && (
                                  <span className="text-[10px] font-mono text-sky-300 tabular-nums">
                                    {formatCountdownMs(effectiveLiveExpiryMs - Date.now())}
                                  </span>
                                )}
                              </div>
                              <div className="rounded-lg overflow-hidden border border-[#38bdf8]/40 bg-slate-900">
                                <PkOsmMap
                                  lat={locPayload.lat}
                                  lng={locPayload.lng}
                                  accuracyMeters={locPayload.accuracy}
                                  label={locPayload.label}
                                  mode={locPayload.mode === 'live_8h' ? 'live' : 'pin'}
                                  heightClass="h-40"
                                  interactive={true}
                                />
                              </div>
                              <p className="text-xs text-slate-200">{locPayload.label}</p>
                              <p className="text-[11px] font-mono text-[#8696a0] tabular-nums">
                                Lat {locPayload.lat.toFixed(5)} · Lng {locPayload.lng.toFixed(5)}
                                {typeof locPayload.accuracy === 'number' ? ` · ±${locPayload.accuracy}m` : ''}
                              </p>
                              <div className="flex flex-wrap gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLiveLocationModalState({
                                      open: true,
                                      initialLat: locPayload.lat,
                                      initialLng: locPayload.lng,
                                      initialLabel: locPayload.label,
                                      initialMode: locPayload.mode,
                                    })
                                  }
                                  className="px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-bold inline-flex items-center gap-1.5"
                                >
                                  <Navigation className="w-3.5 h-3.5" />
                                  <span>Live Map</span>
                                </button>
                                <a
                                  href={mapsLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2.5 py-1.5 rounded-lg bg-[#202c33] hover:bg-[#2a3942] border border-[#38bdf8]/40 text-sky-200 text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  <span>Google Maps</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                                <a
                                  href={`https://www.openstreetmap.org/?mlat=${locPayload.lat.toFixed(6)}&mlon=${locPayload.lng.toFixed(6)}#map=16/${locPayload.lat.toFixed(6)}/${locPayload.lng.toFixed(6)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2.5 py-1.5 rounded-lg bg-[#202c33] hover:bg-[#2a3942] border border-[#38bdf8]/40 text-sky-200 text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  <span>Map Preview</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              </div>
                            </div>
                          );
                        }
                        // Signature Glossy Cyan-Blue 3D Glass Heart (Strictly "PK I love you" only — no Z, no Chat)
                        if (
                          displayedText.toLowerCase().includes('pk i love you') ||
                          displayedText.toLowerCase().includes('pk chat i love you') ||
                          displayedText.trim() === '🩵'
                        ) {
                          return (
                            <button
                              type="button"
                              onClick={() => launchFullScreenEffectOverlay('hearts', '🩵')}
                              className="flex flex-col items-center justify-center gap-1 py-1 px-2 rounded-2xl transition-transform active:scale-95"
                              title="Tap to replay glossy cyan-blue 3D glass heart shower"
                            >
                              <PkChatBlueGlassHeart size={52} filled glow />
                              <span className="text-xs font-extrabold tracking-wide text-[#0369a1] dark:text-cyan-200">
                                PK I love you
                              </span>
                            </button>
                          );
                        }

                        // Lifelike Plane Flight Bubble: Compact Sender Indicator (✓ Delivered / ✓✓ Read) & Landed Plane for Recipient
                        if (isPlaneFlightMessage(displayedText)) {
                          const planeReadByRecipient = Boolean(
                            msg.readBy?.some((id) => id !== msg.senderId)
                          );
                          const isLandedForRecipient =
                            !isMine &&
                            (Boolean(landedPlaneIds[msg.messageId]) ||
                              playedReceiverAmbientIdsRef.current.has(msg.messageId));
                          if (isMine) {
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  launchFullScreenEffectOverlay('plane', '✈️', undefined, 'sender_takeoff', msg.messageId)
                                }
                                className="flex items-center gap-2.5 px-3 py-2 rounded-2xl bg-gradient-to-r from-sky-50 via-white to-cyan-50 dark:from-sky-950/60 dark:to-slate-900 border border-sky-300/75 dark:border-sky-600/50 text-left transition-transform active:scale-95"
                                title="Tap to replay 3D plane takeoff"
                              >
                                <span className="pk-emoji-glyph text-2xl leading-none">
                                  {planeReadByRecipient ? '🛬' : '✈️'}
                                </span>
                                <div className="min-w-0">
                                  <p className="text-xs font-extrabold text-[#0369a1] dark:text-sky-200 leading-tight flex items-center gap-1">
                                    <span>{planeReadByRecipient ? 'Landed · Read' : 'Plane Sent'}</span>
                                    {planeReadByRecipient ? (
                                      <CheckCheck className="w-3.5 h-3.5 text-[#0284c7] dark:text-[#38bdf8]" />
                                    ) : (
                                      <Check className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                                    )}
                                  </p>
                                  <p className="text-[10px] text-slate-600 dark:text-slate-300 leading-tight">
                                    {planeReadByRecipient
                                      ? 'Arrived in recipient chat'
                                      : 'Delivered · Flying to recipient'}
                                  </p>
                                </div>
                              </button>
                            );
                          }
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                launchFullScreenEffectOverlay(
                                  'plane',
                                  '🛬',
                                  undefined,
                                  'recipient_landing',
                                  msg.messageId
                                )
                              }
                              className="w-full max-w-[230px] px-3 py-2.5 rounded-2xl bg-gradient-to-br from-sky-50 via-white to-blue-50 dark:from-slate-900 dark:to-sky-950/70 border border-sky-300/80 dark:border-sky-600/50 text-left transition-transform active:scale-95 space-y-1.5"
                              title="Tap to replay plane arrival and landing"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="pk-emoji-glyph text-2xl leading-none">🛬</span>
                                <span className="text-[11px] font-extrabold text-[#0369a1] dark:text-sky-200">
                                  {isLandedForRecipient ? 'Landed' : 'Arriving'}
                                </span>
                              </div>
                              {/* Mini Runway Strip Showing Plane Remaining Landed */}
                              <div className="relative h-2 rounded-full bg-slate-700/75 dark:bg-slate-800 overflow-hidden flex items-center px-2">
                                <div className="w-full border-b border-dashed border-sky-200/90" />
                              </div>
                              <p className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                                {isLandedForRecipient
                                  ? 'Plane landed safely · Tap to replay'
                                  : 'Tap to watch arrival & landing'}
                              </p>
                            </button>
                          );
                        }

                        if (smallEmojiBubbleInfo) {
                          const matchingSoundmoji = SOUNDMOJIS.find((sm) => displayedText.trim() === sm.emoji);
                          return (
                            <div className={`py-0.5 flex items-center ${isMine ? 'justify-end' : 'justify-start'}`}>
                              <PkSettledEmojiBubble
                                emojis={smallEmojiBubbleInfo.emojis}
                                isMine={isMine}
                                onReplay={() => {
                                  launchMiniEmojiShower(
                                    smallEmojiBubbleInfo.emojis,
                                    isMine ? 'sender_top_down' : 'recipient_rise_then_fall'
                                  );
                                  if (matchingSoundmoji && msg.messageType === 'sticker') {
                                    playSoundmojiAudio(matchingSoundmoji.id);
                                  }
                                }}
                              />
                            </div>
                          );
                        }
                        if (isDefaultVoicePlaceholderText) {
                          return null;
                        }
                        if (detectedOccasionForBubble) {
                          return (
                            <div className={`flex items-center ${isMine ? 'justify-end' : 'justify-start'}`}>
                              <PkOccasionStickerCard
                                occasion={detectedOccasionForBubble}
                                rawText={displayedText || baseOriginal}
                                isMine={isMine}
                                onReplay={() => launchOccasionOverlay(detectedOccasionForBubble)}
                              />
                            </div>
                          );
                        }
                        const safeBubbleText =
                          displayedText && displayedText.trim().length > 0 && !isEncryptedEnvelopeText(displayedText)
                            ? displayedText
                            : resolveChatMessagePlainText(msg, decryptedText);
                        const hasVisibleBody = safeBubbleText.trim().length > 0;
                        const hasLocationMeta = Boolean(parsePkLocationPayload(baseOriginal, msg));
                        if (hasLocationMeta) {
                          return null;
                        }
                        const isEncryptedPlaceholder =
                          !hasVisibleBody &&
                          msg.messageType !== 'location' &&
                          msg.msgType !== 'location' &&
                          Boolean(
                            msg.e2eeEnabled ||
                              msg.encryptedPayload ||
                              isEncryptedEnvelopeText(msg.originalText) ||
                              isEncryptedEnvelopeText(msg.content)
                          );
                        if (!hasVisibleBody && !isEncryptedPlaceholder && msg.messageType !== 'text') {
                          return null;
                        }
                        return (
                          <div className={isVoiceBubbleWithIntegratedMeta ? 'mt-1.5 pt-1 border-t border-sky-900/10 dark:border-white/10 space-y-1' : 'space-y-1'}>
                            {hasVisibleBody ? (
                              <p className="text-[14.5px] leading-[1.42] whitespace-pre-wrap break-words">
                                {safeBubbleText}
                              </p>
                            ) : isEncryptedPlaceholder ? (
                              <p className="inline-flex items-center gap-1.5 text-[13px] italic text-[#475569] dark:text-sky-200/80">
                                <Lock className="w-3.5 h-3.5 shrink-0 text-[#0284C7] dark:text-[#38BDF8]" />
                                <span>Encrypted message</span>
                              </p>
                            ) : (
                              <p className="text-[13px] italic text-[#475569] dark:text-sky-200/75">
                                Message unavailable
                              </p>
                            )}
                          </div>
                        );
                      })()}

                      {!isDeleted && !isFramelessCardBubble && !isDefaultVoicePlaceholderText && translatedObj && !pollPayload && (
                        <div className="mt-2 pt-1.5 border-t border-black/10 dark:border-white/15 flex flex-wrap items-center justify-between gap-3 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              setShowOriginalMap((prev) => ({
                                ...prev,
                                [msg.messageId]: !showOrig,
                              }))
                            }
                            className="underline opacity-90 hover:opacity-100"
                          >
                            {showOrig ? 'Show Translated' : 'Show Original'}
                          </button>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handlePlayTranslatedTts(displayedText, msg.messageId)}
                              className="hover:underline font-medium"
                            >
                              {playingMsgId === msg.messageId
                                ? 'Playing...'
                                : msg.messageType === 'voice'
                                  ? 'Replay Voice'
                                  : 'Listen'}
                            </button>
                            {msg.e2eeEnabled && msg.encryptedPayload && !decryptedText && (
                              <button
                                type="button"
                                onClick={() => handleDecryptMessage(msg)}
                                className="hover:underline flex items-center gap-1"
                              >
                                <Shield className="w-3 h-3" />
                                <span>Decrypt</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {!isVoiceBubbleWithIntegratedMeta && (
                      <div
                        className={
                          isFramelessCardBubble
                            ? `mt-1 flex items-center ${isMine ? 'justify-end' : 'justify-start'}`
                            : 'mt-1 flex items-center justify-end gap-1 text-[11px] leading-none text-[#475569] dark:text-sky-200/80 tabular-nums'
                        }
                      >
                        <div
                          className={
                            isFramelessCardBubble
                              ? 'inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/85 dark:bg-[#0B141A]/85 backdrop-blur-md text-[11px] leading-none text-[#475569] dark:text-[#CBD5E1] tabular-nums shadow-xs'
                              : 'inline-flex items-center gap-1'
                          }
                        >
                        {isPinned && <Pin className="w-3 h-3 text-[#0284C7] dark:text-[#38BDF8]" />}
                        {isStarred && <Star className="w-3 h-3 fill-amber-400 text-amber-500" />}
                        {!isDeleted && (msg.edited || msgMeta?.editedText) && (
                          <span className="italic opacity-85 mr-0.5">edited</span>
                        )}
                        {!isDeleted && typeof msg.burnAfterSeconds === 'number' && msg.burnAfterSeconds > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 font-semibold text-amber-600 dark:text-amber-300"
                            title="Auto-shredding burn timer active"
                          >
                            <Flame className="w-3 h-3" />
                            <span>
                              {msg.burnAfterSeconds >= 86400
                                ? `${Math.round(msg.burnAfterSeconds / 86400)}d`
                                : msg.burnAfterSeconds >= 3600
                                  ? `${Math.round(msg.burnAfterSeconds / 3600)}h`
                                  : msg.burnAfterSeconds >= 60
                                    ? `${Math.round(msg.burnAfterSeconds / 60)}m`
                                    : `${msg.burnAfterSeconds}s`}
                            </span>
                          </span>
                        )}
                        <span>{formatMsgTime(msg.createdAt)}</span>
                        {receiptNode}
                        </div>
                      </div>
                      )}
                    </div>

                    {/* WhatsApp-Style Reaction Badge Row Anchored Cleanly on Message */}
                    {!isDeleted && Object.keys(groupedReactions).length > 0 && (() => {
                      const safeUidKey = (userProfile?.uid || '').replace(/[.#$/[\]\s]/g, '_');
                      const mySelectedEmoji = msgMeta?.reactions?.[safeUidKey];
                      return (
                        <div
                          className={`-mt-2 relative z-10 flex flex-wrap items-center gap-1 ${
                            isMine ? 'justify-end pr-2' : 'justify-start pl-2'
                          }`}
                        >
                          {Object.entries(groupedReactions).map(([emoji, count]) => {
                            const isMineReaction = mySelectedEmoji === emoji;
                            return (
                              <button
                                key={emoji}
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  void handleToggleReaction(msg.messageId, emoji);
                                }}
                                title={isMineReaction ? 'Tap to remove reaction' : `React with ${emoji}`}
                                className={`animate-pk-reaction-burst px-2 py-0.5 rounded-full backdrop-blur-md border shadow-sm text-[13px] leading-none flex items-center gap-1 hover:scale-110 active:scale-95 transition-transform ${
                                  isMineReaction
                                    ? 'bg-sky-50/95 dark:bg-sky-900/90 border-[#0284C7] dark:border-[#38BDF8]'
                                    : 'bg-white/95 dark:bg-[#1E2C36]/95 border-sky-200/80 dark:border-sky-800/70'
                                }`}
                              >
                                <span className="pk-emoji-glyph">{emoji}</span>
                                {count > 1 && (
                                  <span className="text-[10px] font-bold text-[#0284C7] dark:text-[#38BDF8] tabular-nums">
                                    {count}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}

                    {/* WhatsApp-Style Long-Press Floating Emoji Reaction Bar (+ Preferred Emoji Picker) & Action Menu */}
                    {!isDeleted && longPressMsgId === msg.messageId && (() => {
                      const safeUidKey = (userProfile?.uid || '').replace(/[.#$/[\]\s]/g, '_');
                      const mySelectedEmoji =
                        msgMeta?.reactions && typeof msgMeta.reactions === 'object'
                          ? msgMeta.reactions[safeUidKey]
                          : undefined;
                      const isExpandedPicker = expandedReactionPickerMsgId === msg.messageId;
                      return (
                        <div
                          onClick={(ev) => ev.stopPropagation()}
                          className="mt-1.5 space-y-1.5 max-w-[calc(100vw-2rem)] relative z-20"
                        >
                          <div className="inline-flex flex-wrap items-center gap-0.5 px-1.5 sm:px-2 py-1 rounded-2xl sm:rounded-full max-w-[calc(100vw-2rem)] bg-white/95 dark:bg-[#1B2A34]/95 backdrop-blur-xl border border-sky-200/90 dark:border-sky-700/80 shadow-lg">
                            {QUICK_REACTION_EMOJIS.map((emoji) => {
                              const isSelected = mySelectedEmoji === emoji;
                              return (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => void handleToggleReaction(msg.messageId, emoji)}
                                  className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full text-[18px] sm:text-[20px] flex items-center justify-center transition-transform hover:scale-125 active:scale-95 ${
                                    isSelected
                                      ? 'bg-sky-100 dark:bg-sky-800/70 ring-1 ring-[#0284C7]'
                                      : 'hover:bg-sky-50 dark:hover:bg-sky-900/50'
                                  }`}
                                  aria-label={`React with ${emoji}`}
                                >
                                  <span className="pk-emoji-glyph">{emoji}</span>
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedReactionPickerMsgId((prev) =>
                                  prev === msg.messageId ? null : msg.messageId
                                )
                              }
                              aria-label="Pick more reaction emojis"
                              title="More emojis"
                              className={`w-8 h-8 ml-0.5 rounded-full flex items-center justify-center transition-colors ${
                                isExpandedPicker
                                  ? 'bg-[#0284C7] text-white'
                                  : 'bg-sky-100/80 dark:bg-white/10 text-[#0369A1] dark:text-sky-200 hover:bg-sky-200/80'
                              }`}
                            >
                              <Plus className={`w-4 h-4 transition-transform ${isExpandedPicker ? 'rotate-45' : ''}`} />
                            </button>
                          </div>

                          {isExpandedPicker && (
                            <div className="p-2 rounded-2xl bg-white/95 dark:bg-[#152431]/95 backdrop-blur-xl border border-sky-200/90 dark:border-sky-700/80 shadow-xl grid grid-cols-5 sm:grid-cols-6 gap-1 max-w-[min(264px,calc(100vw-2rem))]">
                              {EXTENDED_REACTION_EMOJIS.map((emoji) => {
                                const isSelected = mySelectedEmoji === emoji;
                                return (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => void handleToggleReaction(msg.messageId, emoji)}
                                    className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl text-[18px] sm:text-[20px] flex items-center justify-center transition-transform hover:scale-120 active:scale-95 ${
                                      isSelected
                                        ? 'bg-sky-100 dark:bg-sky-800/70 ring-1 ring-[#0284C7]'
                                        : 'hover:bg-sky-50 dark:hover:bg-white/10'
                                    }`}
                                    aria-label={`React with ${emoji}`}
                                  >
                                    <span className="pk-emoji-glyph">{emoji}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-[#7dd3fc]/75 dark:border-slate-700 shadow-lg text-[12px] font-semibold text-slate-800 dark:text-slate-100">
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTarget(msg);
                              setLongPressMsgId(null);
                              window.setTimeout(() => messageInputRef.current?.focus(), 40);
                            }}
                            className="min-h-[36px] px-2.5 py-1 rounded-xl hover:bg-sky-50 dark:hover:bg-white/10 hover:text-[#0284c7] dark:hover:text-white flex items-center gap-1.5 transition-colors"
                          >
                            <Reply className="w-3.5 h-3.5" /> Reply
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setForwardMsg(msg);
                              setLongPressMsgId(null);
                            }}
                            className="min-h-[36px] px-2.5 py-1 rounded-xl hover:bg-sky-50 dark:hover:bg-white/10 hover:text-[#0284c7] dark:hover:text-white flex items-center gap-1.5 transition-colors"
                          >
                            <Forward className="w-3.5 h-3.5" /> Forward
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (navigator.clipboard?.writeText) {
                                void navigator.clipboard.writeText(displayedText).catch(() => {});
                              }
                              setChatSecurityToast('Message copied.');
                              setLongPressMsgId(null);
                            }}
                            className="min-h-[36px] px-2.5 py-1 rounded-xl hover:bg-sky-50 dark:hover:bg-white/10 hover:text-[#0284c7] dark:hover:text-white flex items-center gap-1.5 transition-colors"
                          >
                            <Copy className="w-3.5 h-3.5" /> Copy
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = toggleStarredMessageId(msg.messageId);
                              setStarredMessageIds(next);
                              setChatSecurityToast(
                                next.includes(msg.messageId) ? 'Message starred.' : 'Message unstarred.'
                              );
                              setLongPressMsgId(null);
                            }}
                            className="min-h-[36px] px-2.5 py-1 rounded-xl hover:bg-amber-50 dark:hover:bg-white/10 hover:text-amber-600 flex items-center gap-1.5 transition-colors"
                          >
                            <Star className={`w-3.5 h-3.5 ${isStarred ? 'fill-amber-400 text-amber-500' : ''}`} />{' '}
                            {isStarred ? 'Unstar' : 'Star'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!currentChatId) return;
                              if (isPinned) {
                                await setChatPinnedMessageInRtdb(currentChatId, null);
                                setChatSecurityToast('Message unpinned.');
                              } else {
                                await setChatPinnedMessageInRtdb(currentChatId, {
                                  messageId: msg.messageId,
                                  text: displayedText,
                                  byName: userProfile?.fullName || 'You',
                                });
                                setChatSecurityToast('Message pinned to top of chat.');
                              }
                              setLongPressMsgId(null);
                            }}
                            className="min-h-[36px] px-2.5 py-1 rounded-xl hover:bg-sky-50 dark:hover:bg-white/10 hover:text-[#0284c7] flex items-center gap-1.5 transition-colors"
                          >
                            <Pin className="w-3.5 h-3.5" /> {isPinned ? 'Unpin' : 'Pin'}
                          </button>
                          {isMine && msg.messageType === 'text' && !pollPayload && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsg(msg);
                                setEditingMsgText(displayedText);
                                setLongPressMsgId(null);
                              }}
                              className="min-h-[36px] px-2.5 py-1 rounded-xl hover:bg-sky-50 dark:hover:bg-white/10 hover:text-[#0284c7] flex items-center gap-1.5 transition-colors"
                            >
                              <Edit3 className="w-3.5 h-3.5" /> Edit
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteDialogMsg(msg);
                            }}
                            className="min-h-[36px] px-2.5 py-1 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 flex items-center gap-1.5 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setLongPressMsgId(null);
                              setExpandedReactionPickerMsgId(null);
                            }}
                            aria-label="Close message actions"
                            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10 hover:text-slate-800 dark:hover:text-white transition-colors"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      );
                    })()}
                    </div>
                  </React.Fragment>
                );
              });
              })()
            )}
            <div ref={messagesEndRef} />
            </div>
          </div>

          {showScrollToBottom && (
            <button
              type="button"
              onClick={() => {
                messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
                setShowScrollToBottom(false);
                setScrolledUpNewCount(0);
              }}
              aria-label="Scroll to latest message"
              title="Scroll to bottom"
              className="absolute bottom-4 right-4 z-20 w-10 h-10 rounded-full bg-white/95 dark:bg-[#202C33]/95 backdrop-blur-md border border-sky-200/85 dark:border-white/15 text-[#0284C7] dark:text-[#38BDF8] shadow-lg flex items-center justify-center hover:scale-105 active:scale-95 transition-transform"
            >
              {scrolledUpNewCount > 0 && (
                <span className="absolute -top-2 -right-1 min-w-[20px] h-[20px] px-1 rounded-full bg-[#0EA5E9] text-white text-[10px] font-bold flex items-center justify-center shadow-sm tabular-nums">
                  {scrolledUpNewCount > 99 ? '99+' : scrolledUpNewCount}
                </span>
              )}
              <ChevronDown className="w-5 h-5" />
            </button>
          )}
        </div>
          );
        })()}

        {/* WhatsApp Bottom Input Bar & Voice Recorder (Classic Blue Frosted Glass) */}
        <div className="relative bg-[#EEF6FD]/95 dark:bg-[#0B141E]/95 backdrop-blur-md border-t border-sky-200/75 dark:border-sky-900/50 px-2.5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] lg:px-5 shrink-0">
          {/* WhatsApp Slide-Up-to-Lock Floating Padlock Indicator while Holding Mic */}
          {recording && !recordLocked && (
            <div
              className="pointer-events-none absolute right-3.5 -top-24 z-30 flex flex-col items-center gap-1 px-2.5 py-2.5 rounded-full bg-white/95 dark:bg-[#202C33]/95 border border-sky-200/80 dark:border-sky-400/25 shadow-lg text-[#0284C7] dark:text-[#38BDF8] transition-transform"
              style={{ transform: `translateY(${Math.max(-24, micDragOffsetY * 0.4)}px)` }}
            >
              <Lock className="w-4 h-4" />
              <ChevronUp className="w-3.5 h-3.5 animate-bounce" />
            </div>
          )}

          {/* Active Hold-to-Record Bar (Live ECG Waveform | Slide Left to Cancel | Slide Up to Lock) */}
          {recording && !recordLocked && (
            <div className="max-w-4xl mx-auto mb-2 px-3 py-2 rounded-full bg-white/95 dark:bg-[#202C33]/95 border border-sky-200/80 dark:border-white/10 shadow-sm flex items-center justify-between gap-2.5 text-xs">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-red-50 dark:bg-red-950/50 text-[#EA0038] animate-pulse shrink-0">
                  <Mic className="w-4 h-4" />
                </span>
                <span className="font-mono font-bold tabular-nums text-[14px] text-[#111B21] dark:text-[#E9EDEF] shrink-0">
                  {Math.floor(recordElapsedSec / 60)}:{String(recordElapsedSec % 60).padStart(2, '0')}
                </span>
                <div className="flex-1 min-w-[72px] max-w-[160px]">
                  <PkEcgWaveform variant="recording" active compact />
                </div>
                <span
                  className="hidden sm:inline text-xs text-[#667781] dark:text-[#8696A0] truncate transition-transform"
                  style={{ transform: `translateX(${Math.max(-60, micDragOffsetX)}px)` }}
                >
                  &lt; Slide to cancel · ↑ Lock
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRecordLocked(true)}
                className="min-h-[34px] px-2.5 py-1 rounded-full bg-sky-50 dark:bg-sky-950/50 text-[#0284C7] dark:text-[#38BDF8] text-[11px] font-bold flex items-center gap-1 shrink-0"
                aria-label="Lock hands-free recording"
              >
                <Lock className="w-3 h-3" />
                <span>Lock</span>
              </button>
            </div>
          )}

          {/* Full Locked Hands-Free Voice Recorder (Timer + Live ECG Heartbeat Waveform + Delete + Pause/Resume + Send) */}
          {recording && recordLocked && (
            <div className="max-w-4xl mx-auto p-3 rounded-3xl bg-white/95 dark:bg-[#202C33]/95 border border-sky-200/80 dark:border-sky-400/20 shadow-md space-y-3">
              <div className="flex items-center gap-3">
                <span
                  className={`inline-flex items-center justify-center w-3 h-3 rounded-full shrink-0 ${
                    recordingPaused ? 'bg-amber-400' : 'bg-[#EA0038] animate-pulse'
                  }`}
                />
                <span className="font-mono font-bold tabular-nums text-[15px] text-[#111B21] dark:text-[#E9EDEF] shrink-0">
                  {Math.floor(recordElapsedSec / 60)}:{String(recordElapsedSec % 60).padStart(2, '0')}
                </span>
                <div className="flex-1 min-w-0">
                  <PkEcgWaveform
                    variant="recording"
                    active={!recordingPaused}
                    paused={recordingPaused}
                  />
                </div>
                <span className="text-[11px] font-semibold text-[#0284C7] dark:text-[#38BDF8] shrink-0">
                  {recordingPaused ? 'Paused' : 'Hands-free'}
                </span>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <button
                  type="button"
                  onClick={handleCancelActiveRecording}
                  className="w-[44px] h-[44px] rounded-full bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-[#EA0038] flex items-center justify-center transition-transform active:scale-95"
                  aria-label="Delete voice recording"
                  title="Delete recording"
                >
                  <Trash2 className="w-5 h-5" />
                </button>

                <button
                  type="button"
                  onClick={handleTogglePauseRecording}
                  className="w-[44px] h-[44px] rounded-full bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 border border-sky-200 dark:border-sky-700 text-[#EA0038] dark:text-[#38BDF8] flex items-center justify-center transition-transform active:scale-95"
                  aria-label={recordingPaused ? 'Resume voice recording' : 'Pause voice recording'}
                  title={recordingPaused ? 'Resume recording' : 'Pause recording'}
                >
                  {recordingPaused ? <Mic className="w-5 h-5" /> : <Pause className="w-5 h-5" />}
                </button>

                <button
                  type="button"
                  onClick={handleSendActiveRecordingNow}
                  className="w-[48px] h-[48px] rounded-full pk-sky-glass-btn flex items-center justify-center transition-transform active:scale-95"
                  aria-label="Send voice note"
                  title="Send voice note"
                >
                  <Send className="w-[22px] h-[22px]" />
                </button>
              </div>
            </div>
          )}

          {pendingVoiceNote && !recording && (
            <div className="max-w-4xl mx-auto mb-2 px-3 py-2 rounded-full bg-white dark:bg-[#202C33] border border-sky-200/80 dark:border-white/10 shadow-sm flex flex-wrap items-center justify-between gap-2.5 text-xs text-[#111B21] dark:text-[#E9EDEF]">
              <audio
                ref={voicePreviewAudioRef}
                src={pendingVoiceNote.url}
                onTimeUpdate={(e) => {
                  const el = e.currentTarget;
                  const totalDur =
                    readAudioElementFiniteDuration(el) || Math.max(0.5, pendingVoiceNote.durationSec || 0);
                  if (totalDur > 0) {
                    setVoicePreviewProgress(Math.max(0, Math.min(1, el.currentTime / totalDur)));
                  }
                }}
                onEnded={(e) => {
                  const el = e.currentTarget;
                  setVoicePreviewProgress(1);
                  setVoicePreviewPlaying(false);
                  endVoiceNotePlayback('pk_voice_preview');
                  window.setTimeout(() => {
                    if (voicePreviewAudioRef.current === el && el.paused) {
                      try {
                        el.currentTime = 0;
                      } catch {
                        // ignore
                      }
                      setVoicePreviewProgress(0);
                    }
                  }, 240);
                }}
                onPause={(e) => {
                  if (!e.currentTarget.ended) {
                    endVoiceNotePlayback('pk_voice_preview');
                    setVoicePreviewPlaying(false);
                  }
                }}
                onPlay={() => {
                  beginVoiceNotePlayback('pk_voice_preview');
                  setVoicePreviewPlaying(true);
                }}
                className="hidden"
              />
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <button
                  type="button"
                  disabled={voiceBusy}
                  onClick={handleDiscardPendingVoiceNote}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 text-[#EA0038] shrink-0"
                  title="Delete Voice Note"
                  aria-label="Delete Voice Note"
                >
                  <Trash2 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  disabled={voiceBusy}
                  onClick={handleToggleVoicePreviewPlay}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full pk-sky-glass-btn shrink-0"
                  title={voicePreviewPlaying ? 'Pause Voice Preview' : 'Play Voice Preview'}
                  aria-label={voicePreviewPlaying ? 'Pause Voice Preview' : 'Play Voice Preview'}
                >
                  {voicePreviewPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                </button>

                <div className="flex-1 min-w-[120px] flex flex-col justify-center">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#54656F] dark:text-[#AEBAC1] mb-0.5">
                    <span>Voice note</span>
                    <span className="font-mono tabular-nums">
                      {Math.floor(pendingVoiceNote.durationSec / 60)}:
                      {String(pendingVoiceNote.durationSec % 60).padStart(2, '0')}
                    </span>
                  </div>
                  <PkEcgWaveform
                    variant="playback"
                    progressRatio={voicePreviewProgress}
                    active={voicePreviewPlaying}
                    seed={pendingVoiceNote.url}
                    compact
                    isMine
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={voiceBusy}
                  onClick={handleCycleVoicePlaybackSpeed}
                  className="min-h-[36px] px-2.5 rounded-full bg-sky-50 dark:bg-[#2A3942] hover:bg-sky-100 dark:hover:bg-[#374853] text-[#0284C7] dark:text-[#38BDF8] font-bold font-mono text-[11px]"
                  title="Toggle Playback Speed"
                >
                  {voicePlaybackSpeed}x
                </button>
                <button
                  type="button"
                  disabled={voiceBusy}
                  onClick={handleDownloadPendingVoiceNote}
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full bg-sky-50 dark:bg-[#2A3942] hover:bg-sky-100 text-[#0284C7] dark:text-[#38BDF8]"
                  title="Download Voice Note"
                  aria-label="Download Voice Note"
                >
                  <Download className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={voiceBusy}
                  onClick={handleSendPendingVoiceNote}
                  className="min-h-[40px] px-4 py-1.5 rounded-full pk-sky-glass-btn disabled:opacity-60 font-bold flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{voiceBusy ? 'Sending...' : 'Send'}</span>
                </button>
              </div>
            </div>
          )}

          {replyTarget && (
            <div className="max-w-4xl mx-auto mb-2 px-3 py-2 rounded-2xl bg-white/92 dark:bg-[#152431]/95 backdrop-blur-md border border-sky-300/70 dark:border-sky-500/30 flex items-center justify-between gap-2.5 shadow-sm">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-bold text-[#0284c7] dark:text-[#38bdf8] flex items-center gap-1 leading-tight">
                  <Reply className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Replying to{' '}
                    {replyTarget.senderId === userProfile?.uid
                      ? 'You'
                      : replyTarget.senderName || 'Message'}
                  </span>
                </p>
                <p className="text-[12px] text-[#000000]/80 dark:text-sky-100/90 truncate mt-0.5">
                  {replyTarget.messageType === 'voice'
                    ? `🎙️ ${formatVoiceSeconds(VOICE_DURATION_CACHE.get(replyTarget.mediaPreviewData || '') || 0)}`
                    : replyTarget.originalText ||
                      (replyTarget.messageType === 'image'
                        ? 'Photo'
                        : replyTarget.messageType === 'video'
                          ? 'Video'
                          : 'Media message')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                aria-label="Cancel reply"
                className="min-w-[44px] min-h-[44px] -mr-1 rounded-full flex items-center justify-center text-[#0284c7] dark:text-[#38bdf8] hover:bg-sky-50 dark:hover:bg-white/10 shrink-0 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {mediaUploadProgress && (
            <div className="mb-2.5 p-3 rounded-2xl bg-sky-50/90 dark:bg-sky-950/50 border border-[#7dd3fc] dark:border-sky-800 space-y-2 shadow-xs">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 dark:text-white truncate">
                    {mediaUploadProgress.phase === 'scanning'
                      ? `Cyber Shield scanning: ${mediaUploadProgress.fileName}`
                      : mediaUploadProgress.phase === 'metadata'
                        ? `Validating video duration (max 4 hours): ${mediaUploadProgress.fileName}`
                        : `Uploading large media: ${mediaUploadProgress.fileName}`}
                  </p>
                  <p className="text-[11px] text-[#0284c7] dark:text-[#38bdf8] font-medium tabular-nums">
                    {mediaUploadProgress.phase === 'uploading'
                      ? `${mediaUploadProgress.pct}% · ${formatFileSize(mediaUploadProgress.loadedBytes)} / ${formatFileSize(mediaUploadProgress.totalBytes)}`
                      : `Total size: ${formatFileSize(mediaUploadProgress.totalBytes)} · Zero-crash stream check`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCancelMediaUpload}
                  className="px-2.5 py-1.5 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-[11px] font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
                >
                  Cancel Upload
                </button>
              </div>
              <div className="w-full h-2 rounded-full bg-sky-200/80 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#0284c7] to-[#38bdf8] transition-all duration-200"
                  style={{ width: `${Math.max(4, mediaUploadProgress.pct)}%` }}
                />
              </div>
            </div>
          )}

          {pendingAttachment && (
            <div className="mb-2.5 p-2.5 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-[#bae6fd] dark:border-sky-900 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {pendingAttachment.messageType === 'image' && pendingAttachment.mediaPreviewData ? (
                    <img
                      src={pendingAttachment.mediaPreviewData}
                      alt={pendingAttachment.mediaName}
                      className={`w-14 h-14 rounded-xl object-cover border border-[#7dd3fc] dark:border-sky-800 shrink-0 ${
                        pendingAttachment.requireConsentBlur ? 'blur-md' : ''
                      }`}
                    />
                  ) : pendingAttachment.messageType === 'video' && pendingAttachment.mediaPreviewData ? (
                    <video
                      src={pendingAttachment.mediaPreviewData}
                      muted
                      playsInline
                      preload="metadata"
                      className={`w-14 h-14 rounded-xl object-cover border border-[#7dd3fc] dark:border-sky-800 shrink-0 bg-black ${
                        pendingAttachment.requireConsentBlur ? 'blur-md' : ''
                      }`}
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-[#0284c7] text-white flex items-center justify-center shrink-0">
                      {pendingAttachment.messageType === 'video' ? (
                        <Film className="w-5 h-5" />
                      ) : (
                        <FileText className="w-5 h-5" />
                      )}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {pendingAttachment.messageType === 'image'
                        ? 'Photo ready'
                        : pendingAttachment.messageType === 'video'
                          ? 'Video ready'
                          : pendingAttachment.mediaName}
                    </p>
                    <p className="text-[11px] text-[#0284c7] dark:text-[#38bdf8]">
                      {pendingAttachment.messageType === 'image'
                        ? 'Tap Send, Share to Contacts, or Share Status'
                        : pendingAttachment.messageType === 'video'
                        ? `${pendingAttachment.durationLabel ? `${pendingAttachment.durationLabel} · ` : ''}Tap Send, Share to Contacts, or Share Status`
                        : `${pendingAttachment.sizeLabel} · Ready to send`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {(pendingAttachment.messageType === 'image' || pendingAttachment.messageType === 'video') &&
                    pendingAttachment.mediaPreviewData && (
                      <>
                        <button
                          type="button"
                          disabled={shareStatusBusy}
                          onClick={async () => {
                            if (shareStatusBusy) return;
                            const cleanType: CleanMediaType =
                              pendingAttachment.messageType === 'video' ? 'video' : 'photo';
                            const snapshot = createCleanMediaSnapshot(
                              cleanType,
                              pendingAttachment.mediaPreviewData
                            );
                            if (!snapshot) return;
                            setShareStatusBusy(true);
                            setChatActionError(null);
                            try {
                              await publishCleanMediaToStatus(snapshot);
                              setPendingAttachment((prev) =>
                                prev?.mediaPreviewData === snapshot.src ? null : prev
                              );
                              setCleanMedia('photo', null);
                              setChatSecurityToast(
                                snapshot.type === 'video'
                                  ? 'Video posted to your 24-hour Status!'
                                  : 'Photo posted to your 24-hour Status!'
                              );
                            } catch (err) {
                              setChatActionError(
                                err instanceof Error ? err.message : 'Unable to post to Status.'
                              );
                            } finally {
                              setShareStatusBusy(false);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-600 disabled:opacity-50 text-white text-[11px] font-bold"
                        >
                          {shareStatusBusy ? 'Posting...' : 'Status'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const cleanType: CleanMediaType =
                              pendingAttachment.messageType === 'video' ? 'video' : 'photo';
                            const snapshot = createCleanMediaSnapshot(
                              cleanType,
                              pendingAttachment.mediaPreviewData
                            );
                            if (!snapshot) return;
                            setCleanMedia(snapshot.type, snapshot.src);
                            setSharePhotoResult(null);
                            setShareSelectedUids([]);
                            setSharePhotoTarget({
                              src: snapshot.src,
                              type: snapshot.type,
                              name: '',
                            });
                          }}
                          className="px-2.5 py-1.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-bold flex items-center gap-1"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Share (100+)</span>
                        </button>
                      </>
                    )}
                  <button
                    type="button"
                    onClick={() => {
                      setPendingAttachment(null);
                      setCleanMedia('photo', null);
                    }}
                    className="p-1.5 rounded-lg hover:bg-black/10 text-slate-600 dark:text-slate-300 shrink-0"
                    aria-label="Remove attachment"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {(pendingAttachment.messageType === 'image' || pendingAttachment.messageType === 'video') && (
                <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer pt-1 border-t border-[#bae6fd]/70 dark:border-sky-900">
                  <input
                    type="checkbox"
                    checked={Boolean(pendingAttachment.requireConsentBlur)}
                    onChange={(e) =>
                      setPendingAttachment((prev) =>
                        prev ? { ...prev, requireConsentBlur: e.target.checked } : prev
                      )
                    }
                    className="rounded text-[#33b3ff]"
                  />
                  <span>
                    🔒 Blur Media &amp; Require Mutual Consent to View (செக்ஸுவல் / தனியுரிமைப் பாதுகாப்பு)
                  </span>
                </label>
              )}
            </div>
          )}

          {showAttachMenu && (
            <div
              role="menu"
              aria-label="Chat attachment options"
              className="max-w-4xl mx-auto mb-2.5 p-4 rounded-3xl pk-marble-surface border border-[#7dd3fc]/80 dark:border-[#374248] shadow-xl grid grid-cols-4 gap-y-4 gap-x-2 text-center"
            >
              {/* Row 1: Camera, Photos, Document, Location */}
              <button
                type="button"
                onClick={() => {
                  pendingConsentPresetRef.current = false;
                  setShowAttachMenu(false);
                  cameraInputRef.current?.click();
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <Camera className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Camera
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  pendingConsentPresetRef.current = false;
                  setShowAttachMenu(false);
                  photoInputRef.current?.click();
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0369A1] dark:text-[#7DD3FC] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <ImageIcon className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Photos
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  docInputRef.current?.click();
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <FileText className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Document
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setLiveLocationModalState({ open: true, initialMode: 'live_8h' });
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0369A1] dark:text-[#7DD3FC] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <MapPin className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Location
                </span>
              </button>

              {/* Row 2: Contact, Order, Catalog, Quick replies */}
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setAttachModalMode('contact');
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <User className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Contact
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setAttachModalMode('order');
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0369A1] dark:text-[#7DD3FC] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <ShoppingBag className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Order
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setAttachModalMode('catalog');
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <Store className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Catalog
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setAttachModalMode('quick_replies');
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0369A1] dark:text-[#7DD3FC] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <Zap className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Quick replies
                </span>
              </button>

              {/* Row 3: Poll, Event */}
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setShowPollModal(true);
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <BarChart3 className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Poll
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu(false);
                  setAttachModalMode('event');
                }}
                className="flex flex-col items-center gap-1.5 group"
              >
                <span className="w-12 h-12 rounded-2xl bg-[#E0F2FE] dark:bg-[#1E3A5F] border border-[#7DD3FC]/80 dark:border-[#38BDF8]/40 text-[#0369A1] dark:text-[#7DD3FC] flex items-center justify-center shadow-sm group-active:scale-95 transition-transform">
                  <CalendarDays className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-slate-800 dark:text-[#E9EDEF] leading-tight">
                  Event
                </span>
              </button>
            </div>
          )}

          {showStickers && (
            <div className="max-w-4xl mx-auto mb-2.5 p-3 rounded-2xl bg-[#dff1ff]/92 dark:bg-slate-950/95 backdrop-blur-xl border border-[#7dd3fc]/75 dark:border-slate-800 space-y-2.5 shadow-xl">
              {/* Clean WhatsApp-Style Picker Tabs: Emojis · 3D Emoji · Sound Emoji · Sticker Emoji · Occasions · Stylish Text */}
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#7dd3fc]/60 dark:border-slate-800">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(
                    [
                      { id: 'emojis', label: '😊 Emojis' },
                      { id: '3d', label: '✨ 3D Emoji' },
                      { id: 'soundmojis', label: '🔊 Sound Emoji' },
                      { id: 'stickers', label: '🎨 Stickers' },
                      { id: 'occasions', label: '🎆 Occasions' },
                      { id: 'fonts', label: '𝓕 Stylish Text' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setEmojiPickerTab(tab.id)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors ${
                        emojiPickerTab === tab.id
                          ? 'pk-sky-glass-btn shadow-xs'
                          : 'bg-white/80 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-[#7dd3fc]/55 dark:border-slate-700 hover:bg-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowStickers(false)}
                  aria-label="Close emoji picker"
                  className="w-9 h-9 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-black/10 shrink-0 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* WhatsApp-Style Per-Emoji Skin-Tone Popover */}
              {skinTonePickerTarget && isSkinToneEligibleEmoji(skinTonePickerTarget.baseEmoji) && (
                <div
                  role="dialog"
                  aria-label="Choose emoji skin tone"
                  className="p-2 rounded-2xl bg-white/95 dark:bg-[#182834]/95 border border-sky-200/90 dark:border-sky-700/70 shadow-lg flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    {EMOJI_SKIN_TONE_MODIFIERS.map((tone) => {
                      const variant = applySkinToneToEmoji(skinTonePickerTarget.baseEmoji, tone.modifier);
                      const activeMod = savedEmojiSkinTones[stripSkinToneModifier(skinTonePickerTarget.baseEmoji)] || '';
                      const isSelected = activeMod === tone.modifier;
                      return (
                        <button
                          key={tone.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            const updated = saveEmojiSkinTone(skinTonePickerTarget.baseEmoji, tone.modifier);
                            setSavedEmojiSkinTones(updated);
                            setRecentEmojis(recordRecentEmoji(variant));
                            if (skinTonePickerTarget.mode === 'send' || messageInput.trim() === '') {
                              void handleSendSticker(variant);
                            } else {
                              setMessageInput((prev) => `${prev}${variant}`);
                            }
                            setSkinTonePickerTarget(null);
                          }}
                          className={`w-[42px] h-[42px] rounded-xl pk-emoji-glyph text-2xl flex items-center justify-center transition-transform hover:scale-110 active:scale-95 ${
                            isSelected
                              ? 'pk-sky-glass-pill ring-2 ring-[#0EA5E9]'
                              : 'hover:bg-sky-50 dark:hover:bg-slate-800'
                          }`}
                          title={`${tone.label} tone (${variant})`}
                          aria-label={`Select ${tone.label} skin tone ${variant}`}
                        >
                          {variant}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSkinTonePickerTarget(null)}
                    aria-label="Close skin tone selector"
                    className="p-1.5 rounded-lg text-slate-500 hover:bg-sky-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {emojiPickerTab === 'occasions' && (() => {
                const partner = activeDirectChat ? resolveDirectChatPartner(activeDirectChat) : null;
                const partnerProfile = partner?.uid
                  ? directoryProfiles.find((p) => p.uid === partner.uid)
                  : null;
                const tailoredIndependence = getTailoredIndependenceGreetings(
                  undefined,
                  partnerProfile?.countryCode,
                  userAccount?.phoneNumber || userAccount?.countryDialCode,
                  userProfile?.countryCode || selectedCountry?.code
                );
                return (
                  <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                    {/* Mode Switcher: Normal vs Animation */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold text-[#0369a1] dark:text-[#38bdf8]">
                        Christmas, New Year, Birthday, Daily Wishes &amp; Independence Day
                      </p>
                      <div
                        role="group"
                        aria-label="Occasion send mode"
                        className="inline-flex items-center rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/80 dark:border-slate-700 p-0.5 text-[11px] font-bold"
                      >
                        <button
                          type="button"
                          onClick={() => setPkMomentSendMode('normal')}
                          className={`px-2.5 py-1 rounded-lg transition-colors ${
                            pkMomentSendMode === 'normal'
                              ? 'bg-[#0284c7] text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-300 hover:text-[#0284c7]'
                          }`}
                        >
                          Normal
                        </button>
                        <button
                          type="button"
                          onClick={() => setPkMomentSendMode('animated')}
                          className={`px-2.5 py-1 rounded-lg transition-colors ${
                            pkMomentSendMode === 'animated'
                              ? 'bg-[#0284c7] text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-300 hover:text-[#0284c7]'
                          }`}
                        >
                          ✨ Animation
                        </button>
                      </div>
                    </div>

                    {/* Christmas, New Year, Birthday & Daily Expressions */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        {
                          id: 'occ_xmas',
                          emoji: '🎄',
                          label: 'Merry Christmas',
                          sub: 'Festive greeting',
                          msg: localizeGreetingEmojiMessage('🎄 Merry Christmas! Peace, warmth, and joy to your home.', composerEmojiLang),
                          fx: 'confetti' as FullScreenEffectType,
                        },
                        {
                          id: 'occ_ny',
                          emoji: '🎆',
                          label: 'Happy New Year',
                          sub: 'New Year wish',
                          msg: localizeGreetingEmojiMessage('🎆 Happy New Year! Wishing you joy, health, and prosperity.', composerEmojiLang),
                          fx: 'confetti' as FullScreenEffectType,
                        },
                        {
                          id: 'occ_bday',
                          emoji: '🎂',
                          label: 'Happy Birthday',
                          sub: 'Birthday wish',
                          msg: localizeGreetingEmojiMessage('🎂🎉 Happy Birthday! May your year ahead shine brightly.', composerEmojiLang),
                          fx: 'confetti' as FullScreenEffectType,
                        },
                        {
                          id: 'occ_otw',
                          emoji: '🚗',
                          label: 'On the way',
                          sub: 'Arriving soon',
                          msg:
                            composerEmojiLang !== 'en'
                              ? `🚗 ${getLocalizedGreeting('on_the_way', composerEmojiLang)}`
                              : '🚗 On the way',
                          fx: 'arrive' as FullScreenEffectType,
                        },
                      ].map((occ) => (
                        <button
                          key={occ.id}
                          type="button"
                          onClick={() => {
                            if (pkMomentSendMode === 'normal') {
                              setMessageInput((prev) =>
                                prev.trim().length > 0 ? `${prev.trimEnd()} ${occ.msg}` : occ.msg
                              );
                              setShowStickers(false);
                            } else {
                              void handleSendSticker(occ.msg, undefined, occ.fx);
                            }
                          }}
                          className="p-2.5 rounded-2xl bg-[#eef8ff]/95 dark:bg-slate-900 border border-[#7dd3fc]/80 dark:border-slate-700 hover:border-[#0284c7] flex flex-col items-start gap-0.5 text-left transition-transform active:scale-95 shadow-xs"
                        >
                          <span className="pk-emoji-glyph text-2xl leading-none">{occ.emoji}</span>
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-full mt-0.5">
                            {occ.label}
                          </span>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-full">
                            {occ.sub}
                          </span>
                        </button>
                      ))}
                    </div>

                    {/* Tailored Country-Specific & Global Independence Day Greetings */}
                    <div className="space-y-1.5 pt-1 border-t border-sky-200/70 dark:border-slate-800">
                      <p className="text-[11px] font-extrabold text-[#0369a1] dark:text-[#38bdf8]">
                        🌍 Independence Day Wishes (Tailored by Country &amp; Global)
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                        {tailoredIndependence.map((ind) => {
                          const finalMsg =
                            composerEmojiLang !== 'en'
                              ? localizeGreetingEmojiMessage(ind.messageText, composerEmojiLang)
                              : ind.messageText;
                          return (
                            <button
                              key={ind.id}
                              type="button"
                              onClick={() => {
                                if (pkMomentSendMode === 'normal') {
                                  setMessageInput((prev) =>
                                    prev.trim().length > 0 ? `${prev.trimEnd()} ${finalMsg}` : finalMsg
                                  );
                                  setShowStickers(false);
                                } else {
                                  void handleSendSticker(finalMsg, undefined, 'confetti');
                                }
                              }}
                              className="p-2 rounded-xl bg-white/90 dark:bg-slate-900 border border-sky-200/80 dark:border-slate-700 hover:border-[#0284c7] flex items-center gap-2 text-left transition-transform active:scale-95"
                            >
                              <span className="pk-emoji-glyph text-xl leading-none shrink-0">{ind.flag}</span>
                              <div className="min-w-0">
                                <p className="text-[11px] font-bold text-slate-900 dark:text-white truncate">
                                  {ind.countryName}
                                </p>
                                <p className="text-[9px] text-slate-500 dark:text-slate-400 truncate">
                                  {ind.dateLabel} · Independence Day
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Daily Realistic Expressions (Sunrise, Good Night, Rain, Plane, PK I love you) */}
                    <div className="space-y-1.5 pt-1 border-t border-sky-200/70 dark:border-slate-800">
                      <p className="text-[11px] font-extrabold text-[#0369a1] dark:text-[#38bdf8]">
                        Daily Realistic Expressions
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {PK_EXCLUSIVE_MOMENTS.map((moment) => (
                          <button
                            key={moment.id}
                            type="button"
                            onClick={() => void handleSelectPkExclusiveMoment(moment)}
                            className="p-2 rounded-2xl bg-[#eef8ff]/95 dark:bg-slate-900 border border-[#7dd3fc]/80 dark:border-slate-700 hover:border-[#0284c7] flex flex-col items-start gap-0.5 text-left transition-transform active:scale-95 shadow-xs"
                          >
                            <span className="pk-emoji-glyph text-2xl leading-none">{moment.glyph}</span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-full mt-0.5">
                              {moment.label}
                            </span>
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-full">
                              {moment.sublabel}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {emojiPickerTab === '3d' && (
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold text-[#0369a1] dark:text-[#38bdf8]">
                    Tap to send 3D Emoji (✈️ Plane · 🌧️ Water Glass · 🌅 Sunrise · 🌙 Good Night · 🚗 On the way · 🩵 PK I love you)
                  </p>
                  <div className="grid grid-cols-5 sm:grid-cols-8 gap-2 max-h-56 overflow-y-auto pr-1">
                    {THREE_D_LIVE_EMOJIS.map((item) => {
                      const eligible = isSkinToneEligibleEmoji(item.emoji);
                      const baseKey = stripSkinToneModifier(item.emoji);
                      const displayEmoji = eligible
                        ? applySkinToneToEmoji(item.emoji, savedEmojiSkinTones[baseKey] || '')
                        : item.emoji;
                      return (
                        <button
                          key={item.emoji}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onPointerDown={() => {
                            if (!eligible) return;
                            emojiHoldTriggeredRef.current = false;
                            if (emojiHoldTimerRef.current !== null) {
                              window.clearTimeout(emojiHoldTimerRef.current);
                            }
                            emojiHoldTimerRef.current = window.setTimeout(() => {
                              emojiHoldTriggeredRef.current = true;
                              setSkinTonePickerTarget({ baseEmoji: baseKey, mode: 'send' });
                            }, 380);
                          }}
                          onPointerUp={() => {
                            if (emojiHoldTimerRef.current !== null) {
                              window.clearTimeout(emojiHoldTimerRef.current);
                              emojiHoldTimerRef.current = null;
                            }
                          }}
                          onPointerLeave={() => {
                            if (emojiHoldTimerRef.current !== null) {
                              window.clearTimeout(emojiHoldTimerRef.current);
                              emojiHoldTimerRef.current = null;
                            }
                          }}
                          onContextMenu={(ev) => {
                            if (!eligible) return;
                            ev.preventDefault();
                            setSkinTonePickerTarget({ baseEmoji: baseKey, mode: 'send' });
                          }}
                          onClick={() => {
                            if (emojiHoldTriggeredRef.current) {
                              emojiHoldTriggeredRef.current = false;
                              return;
                            }
                            const payloadToSend =
                              item.emoji === '🩵'
                                ? '🩵 PK I love you'
                                : item.emoji === '🚗'
                                  ? composerEmojiLang !== 'en'
                                    ? `🚗 ${getLocalizedGreeting('on_the_way', composerEmojiLang)}`
                                    : '🚗 On the way'
                                  : displayEmoji;
                            void handleSendSticker(payloadToSend, undefined, item.effect);
                          }}
                          className="relative min-h-[52px] rounded-2xl bg-[#eef8ff]/90 dark:bg-slate-900 border border-white/80 dark:border-slate-700 flex flex-col items-center justify-center gap-0.5 hover:scale-105 active:scale-95 transition-transform shadow-xs px-1 py-1.5 select-none"
                          aria-label={`Send ${item.label} emoji ${displayEmoji}`}
                          title={eligible ? `${item.label} · Hold for skin tones` : `Send ${item.label}`}
                        >
                          {item.emoji === '🩵' ? (
                            <PkChatBlueGlassHeart size={24} filled glow />
                          ) : (
                            <span className="pk-emoji-glyph text-2xl">{displayEmoji}</span>
                          )}
                          <span className="text-[9px] font-semibold text-[#0369a1] dark:text-sky-300 truncate max-w-full">
                            {item.label}
                          </span>
                          {eligible && (
                            <span
                              aria-hidden="true"
                              className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#38BDF8]"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {emojiPickerTab === 'soundmojis' && (
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold text-[#0369a1] dark:text-[#38bdf8] flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Tap any Sound Emoji to play live audio &amp; send it immediately</span>
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {SOUNDMOJIS.map((sm) => (
                      <button
                        key={sm.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          void handleSendSticker(sm.emoji, sm.id);
                        }}
                        className="p-2.5 rounded-2xl bg-[#eef8ff]/90 dark:bg-slate-900 border border-[#7dd3fc]/80 dark:border-slate-700 hover:border-[#0EA5E9] flex flex-col items-center justify-center gap-1 transition-transform hover:scale-105 active:scale-95 shadow-xs"
                        aria-label={`Send ${sm.label} sound emoji`}
                      >
                        <span className="pk-emoji-glyph text-3xl animate-pk-3d-emoji">{sm.emoji}</span>
                        <span className="text-[11px] font-bold text-[#0369a1] dark:text-[#38BDF8] flex items-center gap-1">
                          <Volume2 className="w-3 h-3" />
                          <span>{sm.label}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {emojiPickerTab === 'emojis' && (() => {
                const isSearching = emojiSearchQuery.trim().length > 0;
                const activeCategoryMeta =
                  activeEmojiCategory === 'recent'
                    ? { id: 'recent' as const, label: 'Recently Used', emojis: recentEmojis }
                    : WHATSAPP_EMOJI_CATEGORIES.find((c) => c.id === activeEmojiCategory) ||
                      WHATSAPP_EMOJI_CATEGORIES[0];
                const visibleEmojis = isSearching
                  ? searchWhatsAppEmojis(emojiSearchQuery)
                  : activeCategoryMeta.emojis;
                const activeGlobeLangMeta =
                  globeLanguageOptions.find((l) => l.code === composerEmojiLang) ||
                  globeLanguageOptions[0];

                return (
                  <div className="space-y-2">
                    {/* Strictly "PK I love you" Blue Glass Heart + Send as Sticker Emoji Toggle + Globe Switcher */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-sky-200/70 dark:border-slate-800">
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          void handleSendSticker('🩵 PK I love you', undefined, 'hearts');
                        }}
                        className="px-3 py-1.5 rounded-2xl bg-gradient-to-br from-cyan-50 via-sky-100 to-blue-100 dark:from-cyan-950/60 dark:to-sky-900/60 border border-cyan-300/80 dark:border-cyan-600/50 flex flex-col items-center justify-center gap-0.5 hover:scale-[1.03] active:scale-95 transition-transform shadow-xs"
                        aria-label="Send PK I love you glossy cyan-blue 3D glass heart"
                      >
                        <PkChatBlueGlassHeart size={30} filled glow />
                        <span className="text-[10px] font-extrabold text-[#0369a1] dark:text-cyan-200 leading-tight">
                          PK I love you
                        </span>
                      </button>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setSendAsStickerEmojiMode((v) => !v)}
                          aria-pressed={sendAsStickerEmojiMode}
                          className={`min-h-[34px] px-3 py-1.5 rounded-full text-[11px] font-bold border transition-colors ${
                            sendAsStickerEmojiMode
                              ? 'bg-[#0284c7] text-white border-[#0284c7] shadow-xs'
                              : 'bg-white/90 dark:bg-slate-900 border-sky-200 dark:border-slate-700 text-[#0369a1] dark:text-sky-200 hover:border-[#0284c7]'
                          }`}
                        >
                          {sendAsStickerEmojiMode ? '✓ Send as Sticker Emoji' : 'Send as Sticker Emoji'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setGlobeLangSidebarOpen((o) => !o)}
                          className="min-h-[34px] px-2.5 py-1.5 rounded-full bg-white/90 dark:bg-slate-900 border border-sky-200 dark:border-slate-700 text-[11px] font-semibold text-[#0369a1] dark:text-sky-200 flex items-center gap-1 hover:border-[#0284c7]"
                          title="Choose language for greeting emojis"
                        >
                          <Globe className="w-3.5 h-3.5" />
                          <span>{activeGlobeLangMeta.label}</span>
                        </button>
                      </div>
                    </div>

                    {/* Localized Greeting & Year-Time Emojis Strip (Good Morning, Good Night, New Year, Seasonal) */}
                    {!isSearching && (
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                        {YEAR_TIME_GREETING_EMOJIS.map((yt) => {
                          const localizedBody = getLocalizedGreeting(yt.key, composerEmojiLang);
                          const fullMsg = `${yt.emoji} ${localizedBody}`;
                          return (
                            <button
                              key={yt.id}
                              type="button"
                              onClick={() => {
                                const fx = detectFullScreenEmojiEffect(fullMsg) || undefined;
                                void handleSendSticker(fullMsg, undefined, fx);
                              }}
                              className="shrink-0 px-2.5 py-1.5 rounded-xl bg-white/90 dark:bg-slate-900 border border-sky-200/80 dark:border-slate-700 hover:border-[#0284c7] flex items-center gap-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100 transition-transform active:scale-95"
                              title={`Send in ${activeGlobeLangMeta.label}: ${fullMsg}`}
                            >
                              <span className="pk-emoji-glyph text-base leading-none">{yt.emoji}</span>
                              <span>{yt.shortLabel}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* WhatsApp-Style Search Bar + Backspace */}
                    <div className="flex items-center gap-1.5">
                      <div className="flex-1 flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/90 dark:bg-slate-900/90 border border-sky-200/80 dark:border-slate-700">
                        <Search className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#38BDF8] shrink-0" />
                        <input
                          type="text"
                          value={emojiSearchQuery}
                          onChange={(e) => setEmojiSearchQuery(e.target.value)}
                          placeholder="Search emojis (rain, morning, night, love, flag)..."
                          aria-label="Search emojis"
                          className="w-full bg-transparent text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                        />
                        {emojiSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setEmojiSearchQuery('')}
                            aria-label="Clear emoji search"
                            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleBackspaceMessageInput}
                        disabled={!messageInput}
                        aria-label="Delete last character or emoji"
                        title="Backspace"
                        className="w-9 h-8 rounded-full bg-white/85 dark:bg-slate-900/85 border border-sky-200/80 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-[#0284C7] disabled:opacity-40 shrink-0 transition-colors"
                      >
                        <Delete className="w-4 h-4" />
                      </button>
                    </div>

                    {/* All 8 Official WhatsApp Emoji Category Tabs + Recents */}
                    {!isSearching && (
                      <div
                        role="tablist"
                        aria-label="Emoji categories"
                        className="flex items-center justify-between gap-1 pb-1 border-b border-sky-200/70 dark:border-slate-800 overflow-x-auto"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activeEmojiCategory === 'recent'}
                          aria-label="Recently Used"
                          title="Recently Used"
                          onClick={() => {
                            setActiveEmojiCategory('recent');
                            setSkinTonePickerTarget(null);
                          }}
                          className={`min-w-[36px] h-[32px] px-1.5 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                            activeEmojiCategory === 'recent'
                              ? 'pk-sky-glass-pill text-[#0284C7] dark:text-[#38BDF8]'
                              : 'text-slate-500 dark:text-slate-400 hover:bg-white/60 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <Clock className="w-4 h-4" />
                        </button>
                        {WHATSAPP_EMOJI_CATEGORIES.map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            role="tab"
                            aria-selected={activeEmojiCategory === cat.id}
                            aria-label={cat.label}
                            title={cat.label}
                            onClick={() => {
                              setActiveEmojiCategory(cat.id);
                              setSkinTonePickerTarget(null);
                            }}
                            className={`min-w-[36px] h-[32px] px-1.5 rounded-full pk-emoji-glyph text-[18px] flex items-center justify-center transition-transform active:scale-95 shrink-0 ${
                              activeEmojiCategory === cat.id
                                ? 'pk-sky-glass-pill'
                                : 'opacity-75 hover:opacity-100 hover:bg-white/60 dark:hover:bg-slate-800/70'
                            }`}
                          >
                            {cat.icon}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Category Title + Hint */}
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-[#0369a1] dark:text-[#38bdf8]">
                        {isSearching
                          ? `Search Results (${visibleEmojis.length})`
                          : activeCategoryMeta.label}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {sendAsStickerEmojiMode
                          ? 'Tap any emoji to send as a big Sticker Emoji'
                          : 'Hold hand/people emojis (blue dot) for skin tones'}
                      </span>
                    </div>

                    {/* Smooth-Scrolling WhatsApp Emoji Grid */}
                    {visibleEmojis.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        No matching emojis found for &ldquo;{emojiSearchQuery}&rdquo;.
                      </p>
                    ) : (
                      <div className="grid grid-cols-8 sm:grid-cols-11 gap-1 max-h-48 overflow-y-auto overscroll-contain pr-1">
                        {visibleEmojis.map((em, idx) => {
                          const eligible = isSkinToneEligibleEmoji(em);
                          const baseKey = stripSkinToneModifier(em);
                          const displayEmoji = eligible
                            ? applySkinToneToEmoji(em, savedEmojiSkinTones[baseKey] || '')
                            : em;
                          return (
                            <button
                              key={`${activeEmojiCategory}_${idx}_${em}`}
                              type="button"
                              onPointerDown={() => {
                                if (!eligible) return;
                                emojiHoldTriggeredRef.current = false;
                                if (emojiHoldTimerRef.current !== null) {
                                  window.clearTimeout(emojiHoldTimerRef.current);
                                }
                                emojiHoldTimerRef.current = window.setTimeout(() => {
                                  emojiHoldTriggeredRef.current = true;
                                  setSkinTonePickerTarget({ baseEmoji: baseKey, mode: 'insert' });
                                }, 360);
                              }}
                              onPointerUp={() => {
                                if (emojiHoldTimerRef.current !== null) {
                                  window.clearTimeout(emojiHoldTimerRef.current);
                                  emojiHoldTimerRef.current = null;
                                }
                              }}
                              onPointerLeave={() => {
                                if (emojiHoldTimerRef.current !== null) {
                                  window.clearTimeout(emojiHoldTimerRef.current);
                                  emojiHoldTimerRef.current = null;
                                }
                              }}
                              onContextMenu={(ev) => {
                                if (!eligible) return;
                                ev.preventDefault();
                                setSkinTonePickerTarget({ baseEmoji: baseKey, mode: 'insert' });
                              }}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                if (emojiHoldTriggeredRef.current) {
                                  emojiHoldTriggeredRef.current = false;
                                  return;
                                }
                                setRecentEmojis(recordRecentEmoji(displayEmoji));
                                // Tapping a standalone emoji when the chat box is empty sends it IMMEDIATELY;
                                // when composing text/emojis, appends cleanly to the draft.
                                if (sendAsStickerEmojiMode || messageInput.trim() === '') {
                                  const fx = detectFullScreenEmojiEffect(displayEmoji) || undefined;
                                  void handleSendSticker(displayEmoji, undefined, fx);
                                } else {
                                  setMessageInput((prev) => `${prev}${displayEmoji}`);
                                }
                              }}
                              className="relative min-h-[40px] rounded-xl hover:bg-white/75 dark:hover:bg-slate-800 pk-emoji-glyph text-[26px] flex items-center justify-center transition-transform active:scale-90 select-none"
                              aria-label={
                                sendAsStickerEmojiMode || messageInput.trim() === ''
                                  ? `Send ${displayEmoji} immediately`
                                  : `Insert ${displayEmoji}`
                              }
                              title={
                                sendAsStickerEmojiMode || messageInput.trim() === ''
                                  ? `Tap to send ${displayEmoji} immediately`
                                  : eligible
                                    ? 'Tap to insert · Hold for skin tones'
                                    : `Insert ${displayEmoji}`
                              }
                            >
                              {displayEmoji}
                              {eligible && (
                                <span
                                  aria-hidden="true"
                                  className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full bg-[#38BDF8]"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {emojiPickerTab === 'stickers' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#0369a1] dark:text-[#38bdf8]">
                      Viber-Style Stickers &amp; Greeting Cards
                    </span>
                    <button
                      type="button"
                      onClick={() => setGlobeLangSidebarOpen((o) => !o)}
                      className="px-2 py-0.5 rounded-full bg-white/90 dark:bg-slate-900 border border-sky-200 dark:border-slate-700 text-[10px] font-bold text-[#0369a1] dark:text-sky-200 flex items-center gap-1"
                    >
                      <Globe className="w-3 h-3" />
                      <span>
                        {(
                          globeLanguageOptions.find((l) => l.code === composerEmojiLang) ||
                          globeLanguageOptions[0]
                        ).label}
                      </span>
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 max-h-56 overflow-y-auto pr-1">
                    {VIBER_STYLE_STICKERS.map((st) => {
                      const localizedMsg =
                        st.key === 'pk_chat_love' ||
                        st.key === 'take_care' ||
                        st.key === 'thanks' ||
                        st.key === 'congrats' ||
                        st.emoji === '✈️'
                          ? st.messageText
                          : composerEmojiLang !== 'en'
                            ? localizeGreetingEmojiMessage(st.messageText, composerEmojiLang)
                            : st.messageText;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            const fx =
                              st.key === 'take_care'
                                ? undefined
                                : detectFullScreenEmojiEffect(localizedMsg) || undefined;
                            void handleSendSticker(localizedMsg, undefined, fx);
                          }}
                          className={`p-2.5 rounded-2xl bg-gradient-to-br ${st.gradient} border ${st.border} flex flex-col items-center justify-center gap-1 text-center hover:scale-[1.03] active:scale-95 transition-transform shadow-xs`}
                        >
                          {st.isBlueHeart ? (
                            <PkChatBlueGlassHeart size={34} filled glow />
                          ) : (
                            <span className="pk-emoji-glyph text-3xl leading-none">{st.emoji}</span>
                          )}
                          <span className={`text-[11px] font-extrabold leading-tight ${st.accentText}`}>
                            {st.title}
                          </span>
                          <span className="text-[9px] opacity-75 truncate max-w-full">
                            {st.subtitle}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-sky-200/70 dark:border-slate-800">
                    {STICKERS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => void handleSendSticker(localizeGreetingEmojiMessage(s, composerEmojiLang))}
                        className="px-2.5 py-1 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-900 border border-[#7dd3fc]/75 dark:border-slate-800 text-xs font-medium hover:border-[#0284c7]"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {emojiPickerTab === 'fonts' && (
                <div className="space-y-2 text-xs">
                  <p className="text-[11px] font-semibold text-[#0369a1] dark:text-[#38bdf8]">
                    Select a style for text you type, or tap &ldquo;Apply to Input&rdquo; to format text already entered:
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'normal', label: 'Normal', sample: 'Hello PK Chat' },
                        { id: 'bold', label: '𝗕𝗼𝗹𝗱', sample: applyStylishFont('Hello PK Chat', 'bold') },
                        { id: 'italic', label: '𝘐𝘵𝘢𝘭𝘪𝘤', sample: applyStylishFont('Hello PK Chat', 'italic') },
                        { id: 'fancy', label: '𝓕𝓪𝓷𝓬𝔂', sample: applyStylishFont('Hello PK Chat', 'fancy') },
                        { id: 'mono', label: '𝙼𝚘𝚗𝚘', sample: applyStylishFont('Hello PK Chat', 'mono') },
                        { id: 'caps', label: 'CAPS ✨', sample: applyStylishFont('Hello PK Chat', 'caps') },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={`picker_font_${opt.id}`}
                        type="button"
                        onClick={() => {
                          setFontStyle(opt.id);
                          if (messageInput.trim() && opt.id !== 'normal') {
                            setMessageInput((prev) => applyStylishFont(prev, opt.id));
                          }
                        }}
                        className={`p-2 rounded-xl border text-left transition-colors ${
                          fontStyle === opt.id
                            ? 'bg-[#0284c7] text-white border-[#0284c7]'
                            : 'bg-[#eef8ff]/85 dark:bg-slate-900 border-[#7dd3fc]/70 dark:border-slate-700 text-slate-900 dark:text-white'
                        }`}
                      >
                        <p className="font-bold text-xs">{opt.label}</p>
                        <p className="text-[11px] opacity-85 truncate">{opt.sample}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {showTanglishCards && (
            <div className="mb-2.5 p-3 rounded-2xl bg-[#dff1ff]/88 dark:bg-slate-950 backdrop-blur-xl border border-[#7dd3fc]/75 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#0284c7] dark:text-[#38bdf8] flex items-center gap-1.5">
                  <Smile className="w-3.5 h-3.5" />
                  <span>Tanglish &amp; 3D Emoji Greeting Cards (Auto-Translates Live)</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowTanglishCards(false)}
                  className="text-slate-500 hover:text-slate-800 dark:hover:text-white"
                  aria-label="Close Tanglish and 3D Emoji Greeting Cards"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Universal Celebrations & Special Days 3D Cards Grid */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  🎉 Celebrations &amp; Special Days ({FESTIVAL_3D_CARDS.length} 3D Cards — Tap Card to Send &amp; Animate)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 max-h-72 overflow-y-auto pr-1">
                  {FESTIVAL_3D_CARDS.map((card) => (
                    <div
                      key={card.id}
                      className={`rounded-2xl bg-gradient-to-br ${card.gradient} text-white p-2.5 shadow-sm flex flex-col justify-between gap-2 transition-transform hover:scale-[1.02]`}
                    >
                      <button
                        type="button"
                        onClick={async () => {
                          if (!currentChatId) return;
                          setShowTanglishCards(false);
                          triggerAnimationEffect(card.text, card.animation);
                          const participantIds =
                            activeScreen === 'group_chat'
                              ? activeGroupChat?.memberIds || [userProfile?.uid || '']
                              : activeDirectChat?.participantIds || [userProfile?.uid || ''];
                          try {
                            await sendMessage({
                              chatId: currentChatId,
                              chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
                              participantIds,
                              text: card.text,
                              messageType: 'text',
                              e2eeEnabled:
                                activeScreen === 'individual_chat'
                                  ? Boolean(activeDirectChat?.e2eeEnabled)
                                  : true,
                            });
                          } catch (err) {
                            setChatActionError(
                              err instanceof Error ? err.message : 'Unable to send festival card.'
                            );
                          }
                        }}
                        className="text-center flex flex-col items-center gap-0.5"
                      >
                        <span className="text-2xl drop-shadow-sm">{card.emoji}</span>
                        <span className="text-xs font-extrabold leading-tight">{card.title}</span>
                        <span className="text-[10px] text-white/85 leading-tight">{card.effectTa}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerAnimationEffect(card.text, card.animation)}
                        className="w-full py-1 rounded-lg bg-black/20 hover:bg-black/35 text-[10px] font-semibold"
                      >
                        Preview 3D
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* 3D Animated Emoji Cards */}
              <div className="grid sm:grid-cols-2 gap-2">
                {THREE_D_EMOJI_CARDS.map((card) => (
                  <div
                    key={card.id}
                    className={`rounded-2xl bg-gradient-to-br ${card.gradient} text-white p-3.5 flex flex-col justify-between gap-2 shadow-sm`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-xl drop-shadow-sm">{card.emoji}</span>
                        <span className="text-[10px] font-bold uppercase tracking-wide bg-white/20 px-2 py-0.5 rounded-md">
                          {card.badge}
                        </span>
                      </div>
                      <p className="text-xs font-extrabold">{card.label}</p>
                      <p className="text-[11px] text-white/90 leading-snug">{card.text}</p>
                    </div>
                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          if (!currentChatId) return;
                          setShowTanglishCards(false);
                          if (card.animation) {
                            triggerAnimationEffect(card.text, card.animation);
                          }
                          const participantIds =
                            activeScreen === 'group_chat'
                              ? activeGroupChat?.memberIds || [userProfile?.uid || '']
                              : activeDirectChat?.participantIds || [userProfile?.uid || ''];
                          try {
                            await sendMessage({
                              chatId: currentChatId,
                              chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
                              participantIds,
                              text: card.text,
                              messageType: 'text',
                              e2eeEnabled:
                                activeScreen === 'individual_chat'
                                  ? Boolean(activeDirectChat?.e2eeEnabled)
                                  : true,
                            });
                          } catch (err) {
                            setChatActionError(
                              err instanceof Error ? err.message : 'Unable to send 3D card.'
                            );
                          }
                        }}
                        className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#e8f5ff]/95 text-[#0369a1] hover:bg-[#bae6fd] text-[11px] font-bold"
                      >
                        Send 3D Card &amp; Animate
                      </button>
                      {card.id === '3d_love' && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowTanglishCards(false);
                            setShowTajTributeModal(true);
                          }}
                          className="py-1.5 px-2.5 rounded-lg bg-black/75 border border-amber-400/60 text-amber-300 hover:bg-black text-[11px] font-bold whitespace-nowrap"
                        >
                          🏛️ Tribute View
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {TANGLISH_GREETING_CARDS.map((card) => (
                  <div
                    key={card.id}
                    className={`rounded-2xl bg-gradient-to-br ${card.gradient} text-white p-3 flex flex-col justify-between gap-2 shadow-xs`}
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="text-lg">{card.emoji}</span>
                        <span className="text-[10px] font-semibold uppercase tracking-wide bg-white/20 px-2 py-0.5 rounded-md">
                          Tanglish
                        </span>
                      </div>
                      <p className="text-xs font-bold leading-snug">{card.tanglish}</p>
                      <p className="text-[11px] text-white/80">{card.meaning}</p>
                    </div>
                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          if (!currentChatId) return;
                          setShowTanglishCards(false);
                          triggerAnimationEffect(card.tanglish);
                          const participantIds =
                            activeScreen === 'group_chat'
                              ? activeGroupChat?.memberIds || [userProfile?.uid || '']
                              : activeDirectChat?.participantIds || [userProfile?.uid || ''];
                          try {
                            await sendMessage({
                              chatId: currentChatId,
                              chatType: activeScreen === 'group_chat' ? 'group' : 'direct',
                              participantIds,
                              text: `${card.emoji} ${card.tanglish}`,
                              messageType: 'text',
                              e2eeEnabled: activeScreen === 'individual_chat' ? Boolean(activeDirectChat?.e2eeEnabled) : true,
                            });
                          } catch (err) {
                            setChatActionError(err instanceof Error ? err.message : 'Unable to send greeting card.');
                          }
                        }}
                        className="flex-1 py-1.5 px-2 rounded-lg bg-[#e8f5ff]/95 text-[#0369a1] hover:bg-[#bae6fd] text-[11px] font-bold"
                      >
                        Send &amp; Translate
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMessageInput(`${card.emoji} ${card.tanglish}`);
                          setShowTanglishCards(false);
                        }}
                        className="py-1.5 px-2 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!isGroup && activePartner?.blocked && (
            <div className="max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl bg-rose-50/90 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 flex items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
              <span>You blocked this contact. Manage blocked users in Settings.</span>
              <button
                type="button"
                onClick={() => setActiveScreen('privacy_security')}
                className="font-bold text-[#0284c7] dark:text-[#38bdf8] underline shrink-0"
              >
                Open Settings
              </button>
            </div>
          )}

          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            onChange={handlePhotoSelection}
            className="hidden"
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handlePhotoSelection}
            className="hidden"
          />
          <input
            ref={docInputRef}
            type="file"
            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rtf,application/pdf,text/plain"
            onChange={handleDocumentSelection}
            className="hidden"
          />
          <input
            ref={videoInputRef}
            type="file"
            accept="video/*,.mp4,.webm,.mov,.m4v"
            onChange={handleVideoSelection}
            className="hidden"
          />

          {/* Press-and-Hold Globe (🌐) Language Side Bar — English first, followed by country/regional language */}
          {globeLangSidebarOpen && (
            <div
              role="dialog"
              aria-label="Greeting Emoji Language Bar"
              className="max-w-4xl mx-auto mb-2 flex justify-start"
            >
              <div className="w-64 max-w-[85vw] rounded-2xl bg-[#eaf6ff]/95 dark:bg-[#111b21]/95 backdrop-blur-2xl border border-[#7dd3fc]/85 dark:border-slate-700 shadow-[0_10px_30px_rgba(2,132,199,0.2)] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between px-1.5 pb-1 border-b border-sky-200/70 dark:border-slate-800">
                  <span className="text-[11px] font-extrabold text-[#0369a1] dark:text-[#38bdf8] flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5" />
                    <span>Emoji Language</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setGlobeLangSidebarOpen(false)}
                    aria-label="Close Language Bar"
                    className="p-0.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="px-1.5 text-[10px] text-slate-600 dark:text-slate-400 leading-snug">
                  Translates Good Morning, Good Night, New Year &amp; seasonal greeting emojis when sent.
                </p>
                <div className="max-h-52 overflow-y-auto space-y-1 pr-0.5">
                  {globeLanguageOptions.map((opt) => {
                    const active = composerEmojiLang === opt.code;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => handleSelectComposerEmojiLang(opt.code)}
                        className={`w-full min-h-[40px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left text-xs transition-colors ${
                          active
                            ? 'bg-[#0284c7] text-white font-bold shadow-xs'
                            : 'bg-white/80 dark:bg-slate-900/80 hover:bg-sky-100/80 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-medium'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="pk-emoji-glyph text-base">{opt.flag}</span>
                          <span className="truncate">
                            {opt.label}
                            <span className={`ml-1.5 text-[10px] ${active ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'}`}>
                              {opt.nativeLabel}
                            </span>
                          </span>
                        </span>
                        {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Exact WhatsApp Bottom Composer: Single Spacious 48px Glass Pill (Emoji | Message | Cut/Clear | Paperclip | Camera) + 48x48 Sky-Blue Glass Mic/Send */}
          {!(recording && recordLocked) && (
          <form onSubmit={handleSendText} className="max-w-4xl mx-auto flex items-center gap-2">
            <div className="flex-1 min-w-0 min-h-[48px] flex items-center gap-0.5 px-1.5 py-1 rounded-[24px] bg-white/95 dark:bg-[#202C33]/95 backdrop-blur-md border border-sky-200/80 dark:border-white/10 shadow-[0_2px_10px_rgba(14,165,233,0.12)]">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setShowAttachMenu(false);
                  setShowTanglishCards(false);
                  setShowStickers((s) => !s);
                }}
                className={`w-[40px] h-[40px] flex items-center justify-center rounded-full shrink-0 transition-colors ${
                  showStickers
                    ? 'bg-sky-100 text-[#0284C7] dark:bg-sky-900/50 dark:text-[#38BDF8]'
                    : 'hover:bg-sky-50 dark:hover:bg-white/10 text-[#54656F] dark:text-[#8696A0]'
                }`}
                aria-label="Open emojis, 3D emojis, sound emojis, and stickers"
                title="Emojis & Stickers"
              >
                <Smile className="w-[22px] h-[22px]" />
              </button>

              {/* WhatsApp-Style Globe (🌐) Language Switcher: Visible when idle or on sm+; tucks aside while typing on narrow phones so text input stays wide */}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onPointerDown={() => {
                  globeHoldTriggeredRef.current = false;
                  if (globeHoldTimerRef.current !== null) {
                    window.clearTimeout(globeHoldTimerRef.current);
                  }
                  globeHoldTimerRef.current = window.setTimeout(() => {
                    globeHoldTriggeredRef.current = true;
                    setGlobeLangSidebarOpen(true);
                  }, 320);
                }}
                onPointerUp={() => {
                  if (globeHoldTimerRef.current !== null) {
                    window.clearTimeout(globeHoldTimerRef.current);
                    globeHoldTimerRef.current = null;
                  }
                }}
                onPointerLeave={() => {
                  if (globeHoldTimerRef.current !== null) {
                    window.clearTimeout(globeHoldTimerRef.current);
                    globeHoldTimerRef.current = null;
                  }
                }}
                onClick={() => {
                  if (globeHoldTriggeredRef.current) {
                    globeHoldTriggeredRef.current = false;
                    return;
                  }
                  setGlobeLangSidebarOpen((o) => !o);
                }}
                aria-label="Press and hold or tap to choose greeting emoji language"
                title="Hold or tap for Language Switcher (English default)"
                className={`${
                  messageInput.length > 0 ? 'hidden sm:flex' : 'flex'
                } relative w-[36px] h-[36px] items-center justify-center rounded-full shrink-0 transition-colors select-none ${
                  globeLangSidebarOpen || composerEmojiLang !== 'en'
                    ? 'bg-sky-100 text-[#0284C7] dark:bg-sky-900/50 dark:text-[#38BDF8]'
                    : 'hover:bg-sky-50 dark:hover:bg-white/10 text-[#54656F] dark:text-[#8696A0]'
                }`}
              >
                <Globe className="w-[19px] h-[19px]" />
                {composerEmojiLang !== 'en' && (
                  <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 px-1 rounded-full bg-[#0284c7] text-[8px] font-black uppercase text-white leading-tight">
                    {composerEmojiLang.slice(0, 2)}
                  </span>
                )}
              </button>

              <input
                ref={messageInputRef}
                type="text"
                value={messageInput}
                onChange={(e) => {
                  setMessageInput(e.target.value);
                  if (currentChatId) {
                    setTypingStatus(currentChatId, e.target.value.length > 0);
                  }
                }}
                placeholder={
                  pendingAttachment
                    ? 'Add a caption...'
                    : 'Message'
                }
                aria-label="Message"
                className="flex-1 min-w-0 bg-transparent px-2 py-1.5 text-[15px] pk-emoji-glyph text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] dark:placeholder:text-[#8696A0] focus:outline-none"
              />

              {/* WhatsApp-Style Cut / Backspace & Clear Symbol When Composing Text/Emojis */}
              {messageInput.length > 0 && (
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setMessageInput((prev) => Array.from(prev).slice(0, -1).join(''));
                    }}
                    aria-label="Remove last character or emoji"
                    title="Cut / Backspace"
                    className="w-[34px] h-[34px] flex items-center justify-center rounded-full hover:bg-sky-50 dark:hover:bg-white/10 text-[#54656F] dark:text-[#8696A0] transition-colors"
                  >
                    <Delete className="w-[18px] h-[18px]" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setMessageInput('');
                      if (currentChatId) setTypingStatus(currentChatId, false);
                    }}
                    aria-label="Clear message box"
                    title="Clear text"
                    className="w-[30px] h-[30px] flex items-center justify-center rounded-full hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-400 hover:text-rose-500 transition-colors"
                  >
                    <X className="w-[16px] h-[16px]" />
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={attachingBusy}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setShowStickers(false);
                  setShowTanglishCards(false);
                  setGlobeLangSidebarOpen(false);
                  setShowAttachMenu((v) => !v);
                }}
                className={`w-[40px] h-[40px] flex items-center justify-center rounded-full shrink-0 transition-colors ${
                  showAttachMenu
                    ? 'bg-sky-100 text-[#0284C7] dark:bg-sky-900/50 dark:text-[#38BDF8]'
                    : 'hover:bg-sky-50 dark:hover:bg-white/10 text-[#54656F] dark:text-[#8696A0]'
                }`}
                aria-label="Attach photo, document, poll, schedule wish, or location"
                title="Attach"
              >
                <Paperclip className="w-[21px] h-[21px] -rotate-45" />
              </button>

              {!messageInput.trim() && (
                <button
                  type="button"
                  disabled={attachingBusy}
                  onClick={() => {
                    pendingConsentPresetRef.current = false;
                    cameraInputRef.current?.click();
                  }}
                  className="w-[40px] h-[40px] flex items-center justify-center rounded-full shrink-0 hover:bg-sky-50 dark:hover:bg-white/10 text-[#54656F] dark:text-[#8696A0] transition-colors"
                  aria-label="Open camera photo"
                  title="Camera"
                >
                  <Camera className="w-[21px] h-[21px]" />
                </button>
              )}
            </div>

            {messageInput.trim() || pendingAttachment ? (
              <button
                type="submit"
                disabled={attachingBusy}
                aria-label="Send message"
                title="Send"
                className="w-[48px] h-[48px] rounded-full pk-sky-glass-btn disabled:opacity-50 flex items-center justify-center shrink-0 transition-transform active:scale-95"
              >
                <Send className="w-[22px] h-[22px]" />
              </button>
            ) : (
              <button
                type="button"
                onPointerDown={handleMicPointerDown}
                onPointerMove={handleMicPointerMove}
                onPointerUp={handleMicPointerUp}
                onClick={(e) => {
                  // Fallback for keyboard Enter/Space activation
                  if (e.detail === 0) void handleToggleVoiceRecord();
                }}
                disabled={voiceBusy}
                className={`w-[48px] h-[48px] rounded-full pk-sky-glass-btn flex items-center justify-center shrink-0 transition-all active:scale-95 touch-none select-none ${
                  recording ? 'ring-4 ring-[#38BDF8]/50 scale-110' : ''
                }`}
                aria-label={recording ? 'Release or slide up to lock voice message' : 'Hold or tap to record voice message'}
                title={recording ? 'Slide left to cancel, slide up to lock, or release to send' : 'Hold or tap to record voice note'}
              >
                <Mic className="w-[22px] h-[22px]" />
              </button>
            )}
          </form>
          )}
        </div>
      </div>

      {/* Fullscreen Photo & Video Media Modal with Landscape Video Rotate Control */}
      <SafeRenderBoundary compact label="Media Viewer">
        <PkMediaModal
          media={lightboxImage}
          onOpenMedia={(item) => setLightboxImage(item)}
          onClose={() => setLightboxImage(null)}
          onDownload={(src, name) => triggerMediaDownload(src, name)}
          onShareMedia={(src, type) => {
            const snapshot = createCleanMediaSnapshot(type, src);
            if (!snapshot) return;
            setCleanMedia(snapshot.type, snapshot.src);
            setSharePhotoResult(null);
            setShareSelectedUids([]);
            setSharePhotoTarget({ src: snapshot.src, type: snapshot.type, name: '' });
          }}
          onShareToStatus={async (src, type) => {
            const snapshot = createCleanMediaSnapshot(type, src);
            if (!snapshot) {
              throw new Error('Selected media is unavailable.');
            }
            await publishCleanMediaToStatus(snapshot);
            setChatSecurityToast(
              snapshot.type === 'video'
                ? 'Video posted to your 24-hour Status!'
                : 'Photo posted to your 24-hour Status!'
            );
          }}
        />
      </SafeRenderBoundary>

      {/* Forward Message Modal */}
      {forwardMsg && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-sm w-full rounded-3xl bg-[#e3f3ff]/92 dark:bg-slate-900/95 backdrop-blur-2xl border border-[#7dd3fc] dark:border-slate-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Forward Message</h3>
              <button onClick={() => setForwardMsg(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {directChats.map((chat) => (
                <button
                  key={chat.chatId}
                  onClick={async () => {
                    setChatActionError(null);
                    try {
                      await sendMessage({
                        chatId: chat.chatId,
                        chatType: 'direct',
                        participantIds: Array.isArray(chat?.participantIds) ? chat.participantIds : [],
                        text: forwardMsg.originalText,
                        forwardedFrom: forwardMsg.senderName,
                      });
                      setForwardMsg(null);
                    } catch (err) {
                      setChatActionError(
                        err instanceof Error ? err.message : 'Unable to forward message.'
                      );
                      setForwardMsg(null);
                    }
                  }}
                  className="w-full p-3 rounded-xl bg-[#eef8ff]/85 dark:bg-transparent border border-[#7dd3fc]/75 dark:border-slate-800 text-left text-sm hover:bg-[#dff1ff] dark:hover:bg-slate-800"
                >
                  {chat.title || chat.chatId}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Schedule Wish / Status Post Modal (scheduled_posts) */}
      {saveContactModalNode}
      {newGroupModalNode}
      {scheduleModalNode}
      {tajTributeModalNode}

      <SafeRenderBoundary compact label="Live Location">
        <PkLiveLocationModal
          open={liveLocationModalState.open}
          onClose={() => setLiveLocationModalState({ open: false })}
          initialLat={liveLocationModalState.initialLat}
          initialLng={liveLocationModalState.initialLng}
          initialLabel={liveLocationModalState.initialLabel}
          initialMode={liveLocationModalState.initialMode}
          chatId={currentChatId || undefined}
          sharedWith={
            (
              groupChats.find((g) => g.groupId === currentChatId)?.memberIds ||
              directChats.find((c) => c.chatId === currentChatId)?.participantIds ||
              []
            ).filter((pid) => pid && pid !== userProfile?.uid)
          }
          userId={userProfile?.uid}
          userName={userProfile?.fullName}
          onShareLocationToChat={({ lat, lng, accuracy, mode, label, expiresAtMs }) =>
            sendLocationToChat(mode, { lat, lng, accuracy, label, expiresAtMs })
          }
        />
      </SafeRenderBoundary>

      {/* Mutual Consent Confirmation Modal for Blurred Sensitive Media */}
      {consentPromptMsg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Consent-Protected Media Verification"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="max-w-sm w-full rounded-3xl bg-[#202c33] border-2 border-[#33b3ff] p-6 shadow-2xl space-y-4 text-white">
            <div className="flex items-center gap-2 text-[#33b3ff]">
              <Eye className="w-5 h-5 shrink-0" />
              <h3 className="text-sm font-bold">
                🔞 Mutual Consent Media Verification
              </h3>
            </div>
            <p className="text-xs text-[#e9edef] leading-relaxed">
              இந்தப் புகைப்படம் / வீடியோ தனியுரிமைப் பாதுகாப்பில் (Blurred) உள்ளது. இரு தரப்பினரின் சம்மதத்துடன் இதைப் பார்க்க விரும்புகிறீர்களா?
            </p>
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConsentPromptMsg(null)}
                className="flex-1 py-2.5 px-3 rounded-xl bg-slate-700 hover:bg-slate-600 text-xs font-bold"
              >
                Keep Hidden
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = consentPromptMsg.messageId;
                  setRevealedConsentMediaIds((prev) =>
                    prev.includes(id) ? prev : [...prev, id]
                  );
                  setConsentPromptMsg(null);
                }}
                className="flex-1 py-2.5 px-3 rounded-xl bg-[#33b3ff] hover:bg-sky-400 text-slate-950 text-xs font-bold"
              >
                Confirm Consent &amp; View
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Block / Unblock Partner Confirmation Modal (No native window.confirm) */}
      {/* WhatsApp-Style Delete Message Modal (Delete for everyone / Delete for me) */}
      {deleteDialogMsg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delete message options"
          className="fixed inset-0 z-[72] bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xs rounded-3xl pk-glass p-5 space-y-3 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Delete message?
            </h3>
            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {deleteDialogMsg.senderId === userProfile?.uid
                ? 'Choose whether to delete this message for everyone in the chat or only for yourself.'
                : 'Remove this message from your chat view.'}
            </p>
            <div className="flex flex-col gap-2 pt-1">
              {deleteDialogMsg.senderId === userProfile?.uid && (
                <button
                  type="button"
                  onClick={async () => {
                    const id = deleteDialogMsg.messageId;
                    setDeleteDialogMsg(null);
                    setLongPressMsgId(null);
                    if (currentChatId) {
                      await deleteMessageForEveryoneInRtdb(currentChatId, id);
                    }
                    await deleteMessage(id);
                    setChatSecurityToast('🚫 This message was deleted for everyone.');
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold text-center shadow-xs"
                >
                  Delete for everyone
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  const id = deleteDialogMsg.messageId;
                  setDeleteDialogMsg(null);
                  setLongPressMsgId(null);
                  await deleteMessageForMe(id);
                  setChatSecurityToast('🗑️ Message deleted for you.');
                }}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-bold text-center shadow-xs"
              >
                Delete for me
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeleteDialogMsg(null);
                  setLongPressMsgId(null);
                }}
                className="w-full min-h-[42px] px-4 py-2 rounded-2xl bg-white/70 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-sm font-semibold text-center border border-[#7dd3fc]/60 dark:border-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {blockConfirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Block or Unblock User Confirmation"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="max-w-sm w-full rounded-3xl bg-[#e3f3ff]/92 dark:bg-[#202c33] backdrop-blur-2xl border border-[#7dd3fc] dark:border-[#2a3942] p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <Ban className="w-5 h-5 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {blockConfirmTarget.currentlyBlocked
                  ? `Unblock ${blockConfirmTarget.name}?`
                  : `Block ${blockConfirmTarget.name}?`}
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-[#aebac1] leading-relaxed">
              {blockConfirmTarget.currentlyBlocked
                ? 'இந்தப் பயனரைத் தடையிலிருந்து நீக்கினால், மீண்டும் செய்திகள் மற்றும் அழைப்புகளைப் பரிமாறலாம்.'
                : 'நீங்கள் இந்தப் பயனரை பிளாக் செய்தால், அவர்களால் உங்களுக்குச் செய்திகளோ அழைப்புகளோ அனுப்ப முடியாது.'}
            </p>
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                disabled={blockBusy}
                onClick={() => setBlockConfirmTarget(null)}
                className="flex-1 py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-white text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={blockBusy}
                onClick={async () => {
                  setBlockBusy(true);
                  setChatActionError(null);
                  try {
                    if (blockConfirmTarget.currentlyBlocked) {
                      await unblockUserByUid(blockConfirmTarget.uid);
                      setChatSecurityToast(`✔ ${blockConfirmTarget.name} unblocked.`);
                    } else {
                      await blockUserByUid(blockConfirmTarget.uid, blockConfirmTarget.name);
                      setChatSecurityToast(`🚫 ${blockConfirmTarget.name} blocked.`);
                    }
                    setBlockConfirmTarget(null);
                  } catch (err) {
                    setChatActionError(
                      err instanceof Error ? err.message : 'Unable to update block status.'
                    );
                    setBlockConfirmTarget(null);
                  } finally {
                    setBlockBusy(false);
                  }
                }}
                className={`flex-1 py-2.5 px-3 rounded-xl text-white text-xs font-bold ${
                  blockConfirmTarget.currentlyBlocked
                    ? 'bg-[#0284c7] hover:bg-[#0369a1]'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {blockBusy
                  ? 'Updating...'
                  : blockConfirmTarget.currentlyBlocked
                    ? 'Confirm Unblock'
                    : 'Confirm Block'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Select Unlimited Photo & Video Share Modal (100+ Contacts + One-Tap Status) */}
      {sharePhotoTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Share Media to Multiple Contacts or Status"
          className="fixed inset-0 z-[98] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full max-h-[88vh] flex flex-col rounded-3xl bg-[#e3f3ff]/92 dark:bg-slate-900/95 backdrop-blur-2xl border border-[#7dd3fc] dark:border-sky-500/30 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-gradient-to-r from-[#0284c7] to-[#00B4D8] text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold flex items-center gap-1.5">
                  <Share2 className="w-4 h-4 shrink-0" />
                  <span>
                    Share {sharePhotoTarget.type === 'video' ? 'Video' : 'Photo'} (Contacts &amp; Status)
                  </span>
                </h3>
                <p className="text-[11px] text-sky-100 truncate">
                  Send individually to selected contacts or post directly to Status
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSharePhotoTarget(null)}
                className="p-1.5 rounded-xl hover:bg-white/20"
                aria-label="Close multi-select share modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-3 flex-1 overflow-y-auto text-xs">
              <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-[#dff1ff]/85 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800">
                {sharePhotoTarget.type === 'video' ? (
                  <video
                    src={sharePhotoTarget.src}
                    muted
                    playsInline
                    className="w-12 h-12 rounded-xl object-cover bg-black shrink-0"
                  />
                ) : (
                  <img
                    src={sharePhotoTarget.src}
                    alt=""
                    className="w-12 h-12 rounded-xl object-cover shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-slate-900 dark:text-white truncate">
                    {sharePhotoTarget.type === 'video' ? 'Selected Video' : 'Selected Photo'}
                  </p>
                  <p className="text-[11px] text-[#0284c7] dark:text-[#38bdf8] font-semibold">
                    {shareSelectedUids.length} selected · Unlimited Recipients
                  </p>
                </div>
                <button
                  type="button"
                  disabled={shareStatusBusy || sharePhotoBusy}
                  onClick={async () => {
                    if (!sharePhotoTarget || shareStatusBusy || sharePhotoBusy) return;
                    const snapshot = createCleanMediaSnapshot(
                      sharePhotoTarget.type === 'video' ? 'video' : 'photo',
                      sharePhotoTarget.src
                    );
                    if (!snapshot) return;
                    setShareStatusBusy(true);
                    setSharePhotoResult(null);
                    try {
                      await publishCleanMediaToStatus(snapshot);
                      setChatSecurityToast(
                        snapshot.type === 'video'
                          ? 'Video posted to your 24-hour Status!'
                          : 'Photo posted to your 24-hour Status!'
                      );
                      setPendingAttachment((prev) =>
                        prev?.mediaPreviewData === snapshot.src ? null : prev
                      );
                      setCleanMedia('photo', null);
                      setShareSelectedUids([]);
                      setSharePhotoResult(null);
                      setSharePhotoTarget(null);
                    } catch (err) {
                      setSharePhotoResult(
                        err instanceof Error ? err.message : 'Unable to post to Status.'
                      );
                    } finally {
                      setShareStatusBusy(false);
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-600 disabled:opacity-50 text-white text-[11px] font-bold shrink-0"
                >
                  {shareStatusBusy ? 'Posting...' : 'Share Status'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={shareContactFilter}
                  onChange={(e) => setShareContactFilter(e.target.value)}
                  placeholder="Search contacts..."
                  className="flex-1 px-3 py-2 rounded-xl bg-[#eef8ff]/90 dark:bg-slate-950 border border-[#7dd3fc]/75 dark:border-slate-800 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShareSelectedUids(allShareableContacts.map((c) => c.uid))}
                  className="px-2.5 py-2 rounded-xl bg-[#0284c7]/15 text-[#0284c7] dark:text-[#38bdf8] font-bold text-[11px] whitespace-nowrap"
                >
                  Select All ({allShareableContacts.length})
                </button>
                {shareSelectedUids.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShareSelectedUids([])}
                    className="px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold text-[11px]"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {allShareableContacts.length === 0 ? (
                  <p className="text-center text-slate-500 py-6">
                    Add PK Chat contacts first to share photos or videos across multiple chats cleanly.
                  </p>
                ) : (
                  allShareableContacts
                    .filter((c) =>
                      c.name.toLowerCase().includes(shareContactFilter.trim().toLowerCase())
                    )
                    .map((contact) => {
                      const checked = shareSelectedUids.includes(contact.uid);
                      return (
                        <label
                          key={contact.uid}
                          className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                            checked
                              ? 'bg-[#cceaff]/90 dark:bg-sky-950/50 border-[#0284c7]'
                              : 'bg-[#eef8ff]/85 dark:bg-slate-950 border-[#7dd3fc]/75 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setShareSelectedUids((prev) =>
                                  e.target.checked
                                    ? [...prev, contact.uid]
                                    : prev.filter((id) => id !== contact.uid)
                                )
                              }
                              className="rounded accent-[#0284c7]"
                            />
                            <UserAvatar src={contact.avatar} name={contact.name} size="sm" />
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 dark:text-white truncate">
                                {contact.name}
                              </p>
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                {contact.subtitle}
                              </p>
                            </div>
                          </div>
                        </label>
                      );
                    })
                )}
              </div>

              {sharePhotoResult && (
                <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-[#bae6fd] dark:border-sky-800 text-[#0369a1] dark:text-sky-200 font-semibold text-xs">
                  {sharePhotoResult}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSharePhotoTarget(null)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold"
              >
                Close
              </button>
              <button
                type="button"
                disabled={sharePhotoBusy || shareStatusBusy || shareSelectedUids.length === 0}
                onClick={async () => {
                  if (!sharePhotoTarget || sharePhotoBusy || shareStatusBusy) return;
                  const targetUids = Array.from(new Set(shareSelectedUids.filter(Boolean)));
                  if (targetUids.length === 0) return;
                  const snapshot = createCleanMediaSnapshot(
                    sharePhotoTarget.type === 'video' ? 'video' : 'photo',
                    sharePhotoTarget.src
                  );
                  if (!snapshot) {
                    setSharePhotoResult('Selected media is unavailable. Please select it again.');
                    return;
                  }
                  setSharePhotoBusy(true);
                  setSharePhotoResult(null);
                  try {
                    setCleanMedia(snapshot.type, snapshot.src);
                    let deliveredCount = 0;
                    await shareMediaToContacts(
                      targetUids,
                      async (payload) => {
                        const c = allShareableContacts.find((item) => item.uid === payload.to);
                        const prof = directoryProfiles.find((p) => p.uid === payload.to);
                        const singleRes = await sharePhotoToManyContacts({
                          recipients: [
                            {
                              uid: payload.to,
                              fullName: c?.name || prof?.fullName,
                              preferredLanguage: prof?.preferredLanguage,
                              preferredLanguageName: prof?.preferredLanguageName,
                            },
                          ],
                          photoDataUrl: payload.mediaUrl,
                          mediaType: payload.type,
                          mediaName: '',
                          caption: '',
                        });
                        if (singleRes.deliveredCount <= 0) {
                          throw new Error('Recipient delivery failed.');
                        }
                        deliveredCount += singleRes.deliveredCount;
                      },
                      { clearAfterSend: false, mediaOverride: snapshot }
                    );

                    const label = snapshot.type === 'video' ? 'Video' : 'Photo';
                    if (deliveredCount > 0) {
                      setChatSecurityToast(
                        `${label} shared cleanly to ${deliveredCount} of ${targetUids.length} contact(s)!`
                      );
                      setPendingAttachment((prev) =>
                        prev?.mediaPreviewData === snapshot.src ? null : prev
                      );
                      setCleanMedia('photo', null);
                      setShareSelectedUids([]);
                      setSharePhotoResult(null);
                      setSharePhotoTarget(null);
                    } else {
                      setSharePhotoResult(
                        `Unable to deliver ${label.toLowerCase()} to the selected contacts. Please try again.`
                      );
                    }
                  } catch (err) {
                    setSharePhotoResult(
                      err instanceof Error ? err.message : 'Unable to send to selected contacts.'
                    );
                  } finally {
                    setSharePhotoBusy(false);
                  }
                }}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {sharePhotoBusy
                    ? 'Sending...'
                    : `Send to ${shareSelectedUids.length} Contact(s)`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden File Input for Custom Chat Theme Photo (< 250KB RTDB) */}
      <input
        ref={themePhotoInputRef}
        type="file"
        accept="image/jpeg,image/jpg,image/png,image/webp,image/*"
        onChange={handleChatThemePhotoUpload}
        className="hidden"
      />

      {/* Chat Theme Modal ("Set theme for: You / Everyone" + Presets + <250KB Gallery Photo) */}
      {showChatThemeModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chat theme"
          className="fixed inset-0 z-[76] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full rounded-3xl bg-[#eef8ff]/95 dark:bg-[#111B21]/95 backdrop-blur-2xl border border-sky-200 dark:border-sky-800/60 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 pk-sky-glass-header flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Palette className="w-5 h-5" />
                <h3 className="text-base font-bold">Chat theme</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowChatThemeModal(false)}
                aria-label="Close chat theme modal"
                className="p-1.5 rounded-full hover:bg-white/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="space-y-1.5">
                <p className="font-bold text-slate-700 dark:text-sky-200">Set theme for:</p>
                <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-sky-100/80 dark:bg-[#202C33]">
                  <button
                    type="button"
                    onClick={() => setChatThemeScope('everyone')}
                    className={`py-2 px-3 rounded-xl font-bold transition-all ${
                      chatThemeScope === 'everyone'
                        ? 'pk-sky-glass-btn'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Everyone (Both Screens)
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatThemeScope('self')}
                    className={`py-2 px-3 rounded-xl font-bold transition-all ${
                      chatThemeScope === 'self'
                        ? 'pk-sky-glass-btn'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    You Only
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {CHAT_THEME_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={chatThemeBusy}
                    onClick={() =>
                      void handleApplyChatTheme({
                        id: preset.id,
                        label: preset.label,
                        kind: 'preset',
                        backgroundCss: preset.backgroundCss,
                      })
                    }
                    className="group rounded-2xl border border-sky-200/80 dark:border-slate-700 overflow-hidden bg-white dark:bg-[#182229] hover:border-[#0EA5E9] transition-all text-left shadow-xs"
                  >
                    <div
                      className="h-16 w-full"
                      style={{ background: preset.previewSwatch }}
                    />
                    <p className="px-2.5 py-2 text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {preset.label}
                    </p>
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={chatThemeBusy}
                onClick={() => themePhotoInputRef.current?.click()}
                className="w-full py-3 px-4 rounded-2xl pk-sky-glass-btn font-bold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <ImageIcon className="w-4 h-4" />
                <span>
                  {chatThemeBusy
                    ? 'Compressing & syncing wallpaper...'
                    : 'Choose Custom Gallery Photo (< 250 KB)'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* View Contact / Chat Info Modal */}
      {showContactInfoModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Contact info"
          onClick={() => setShowContactInfoModal(false)}
          className="fixed inset-0 z-[76] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-sm w-full rounded-3xl bg-[#eef8ff]/95 dark:bg-[#111B21]/95 backdrop-blur-2xl border border-sky-200 dark:border-sky-800/60 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 pk-sky-glass-header text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <User className="w-5 h-5" />
                <h3 className="text-base font-bold">
                  {contactProfileTarget?.isGroup ?? isGroup ? 'Group info' : 'Contact info'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowContactInfoModal(false)}
                aria-label="Close contact info"
                className="p-1.5 rounded-full hover:bg-white/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="flex flex-col items-center text-center gap-2">
                <UserAvatar
                  src={contactProfileTarget?.avatar || activePartner?.avatar}
                  name={contactProfileTarget?.name || currentTitle}
                  isGroup={contactProfileTarget?.isGroup ?? isGroup}
                  size="lg"
                />
                <p className="text-lg font-bold text-[#111B21] dark:text-white">
                  {contactProfileTarget?.name || currentTitle}
                </p>
                {!(contactProfileTarget?.isGroup ?? isGroup) ? (
                  <>
                    <p className="text-[13px] font-semibold text-[#0284C7] dark:text-[#38BDF8] flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {contactProfileTarget?.phone ||
                          (contactProfileLoading ? 'Loading profile...' : 'Phone number not set')}
                      </span>
                    </p>
                    <p className="text-[12px] text-slate-600 dark:text-slate-300">
                      {(() => {
                        const targetUid = contactProfileTarget?.uid || activePartner?.uid || '';
                        const targetOnline =
                          userSettings?.lastSeenVisible !== false &&
                          (Boolean(
                            targetUid &&
                              Array.isArray(onlineUserIds) &&
                              onlineUserIds.includes(targetUid)
                          ) ||
                            Boolean(rtdbPartnerPresence?.online) ||
                            Boolean(activePartner?.isOnline));
                        const targetLastSeen =
                          userSettings?.lastSeenVisible !== false
                            ? (targetUid && lastSeenByUid && typeof lastSeenByUid === 'object'
                                ? lastSeenByUid[targetUid]
                                : undefined) ||
                              rtdbPartnerPresence?.lastSeenMs
                            : undefined;
                        if (contactProfileTarget?.about) return contactProfileTarget.about;
                        if (targetOnline) return 'online';
                        if (targetLastSeen) return formatLastSeenLabel(targetLastSeen).toLowerCase();
                        return contactProfileTarget?.country || 'PK Chat Contact';
                      })()}
                    </p>
                  </>
                ) : (
                  <p className="text-[12px] text-[#0284C7] dark:text-[#38BDF8] font-medium">
                    {Array.isArray(activeGroupChat?.memberIds) ? activeGroupChat.memberIds.length : 1} participants
                  </p>
                )}
              </div>

              {/* WhatsApp-style Quick Actions: Message / Audio / Video */}
              {!(contactProfileTarget?.isGroup ?? isGroup) && (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setShowContactInfoModal(false)}
                      className="flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-2xl bg-[#e0f2fe] hover:bg-[#bae6fd] dark:bg-[#0284c7]/20 dark:hover:bg-[#0284c7]/35 border border-[#7dd3fc]/70 dark:border-[#38bdf8]/40 text-[#0369a1] dark:text-[#38bdf8] font-semibold transition-colors"
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span>Message</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowContactInfoModal(false);
                        launchOutgoingCall({
                          targetUid: contactProfileTarget?.uid || activePartner?.uid,
                          callType: 'audio',
                          targetName: contactProfileTarget?.name || currentTitle,
                          targetPhone: contactProfileTarget?.phone,
                        });
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-2xl bg-[#0284c7] hover:bg-[#0369a1] text-white font-semibold transition-colors shadow-xs"
                    >
                      <Phone className="w-4 h-4" />
                      <span>Audio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowContactInfoModal(false);
                        launchOutgoingCall({
                          targetUid: contactProfileTarget?.uid || activePartner?.uid,
                          callType: 'video',
                          targetName: contactProfileTarget?.name || currentTitle,
                          targetPhone: contactProfileTarget?.phone,
                        });
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-2xl bg-[#0369a1] hover:bg-[#075985] text-white font-semibold transition-colors shadow-xs"
                    >
                      <Video className="w-4 h-4" />
                      <span>Video</span>
                    </button>
                  </div>

                  {(contactProfileTarget?.uid || activePartner?.uid) !== userProfile?.uid && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetUid = contactProfileTarget?.uid || activePartner?.uid;
                        const matched = findMatchingSavedContact(contacts, {
                          uid: targetUid,
                          phone: contactProfileTarget?.phone,
                        });
                        setShowContactInfoModal(false);
                        openSaveContactSheet({
                          id: matched?.id,
                          contactUid: targetUid,
                          displayName: matched?.displayName || contactProfileTarget?.name || currentTitle,
                          phoneNumber: getContactPhoneE164(matched) || contactProfileTarget?.phone || '',
                          country: matched?.country || contactProfileTarget?.country,
                          preferredLanguage: matched?.preferredLanguage,
                        });
                      }}
                      className="w-full py-2.5 px-3.5 rounded-2xl bg-sky-50 hover:bg-sky-100 dark:bg-[#202C33] dark:hover:bg-[#2A3942] border border-sky-200 dark:border-slate-700 text-[#0284C7] dark:text-[#38BDF8] font-semibold flex items-center justify-center gap-2 transition-colors"
                    >
                      <Edit3 className="w-4 h-4" />
                      <span>
                        {findMatchingSavedContact(contacts, {
                          uid: contactProfileTarget?.uid || activePartner?.uid,
                          phone: contactProfileTarget?.phone,
                        })
                          ? 'Edit Contact'
                          : 'Save Contact'}
                      </span>
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!currentChatId) return;
                    const next = toggleMutedChatId(currentChatId);
                    setMutedChatIds(next);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-white/90 dark:bg-[#202C33] border border-sky-200/70 dark:border-slate-700 flex items-center justify-between font-semibold text-slate-800 dark:text-white"
                >
                  <span className="flex items-center gap-2">
                    <BellOff className="w-4 h-4 text-[#0284C7]" />
                    <span>Mute notifications</span>
                  </span>
                  <span className="text-[11px] font-bold text-[#0284C7] dark:text-[#38BDF8]">
                    {currentChatId && mutedChatIds.includes(currentChatId) ? 'Muted' : 'On'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowContactInfoModal(false);
                    setShowDisappearingModal(true);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-white/90 dark:bg-[#202C33] border border-sky-200/70 dark:border-slate-700 flex items-center justify-between font-semibold text-slate-800 dark:text-white"
                >
                  <span className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#0284C7]" />
                    <span>Disappearing messages</span>
                  </span>
                  <span className="text-[11px] font-bold text-[#0284C7] dark:text-[#38BDF8]">
                    {chatSettings.disappearingTimer || 'Off'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowContactInfoModal(false);
                    setShowChatThemeModal(true);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-white/90 dark:bg-[#202C33] border border-sky-200/70 dark:border-slate-700 flex items-center justify-between font-semibold text-slate-800 dark:text-white"
                >
                  <span className="flex items-center gap-2">
                    <Palette className="w-4 h-4 text-[#0284C7]" />
                    <span>Chat theme</span>
                  </span>
                  <span className="text-[11px] font-bold text-[#0284C7] dark:text-[#38BDF8]">Change</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (!currentChatId) return;
                    const next = toggleLockedChatId(currentChatId);
                    setLockedChatIds(next);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-white/90 dark:bg-[#202C33] border border-sky-200/70 dark:border-slate-700 flex items-center justify-between font-semibold text-slate-800 dark:text-white"
                >
                  <span className="flex items-center gap-2">
                    {currentChatId && lockedChatIds.includes(currentChatId) ? (
                      <Lock className="w-4 h-4 text-[#0284C7]" />
                    ) : (
                      <Unlock className="w-4 h-4 text-[#0284C7]" />
                    )}
                    <span>Chat lock</span>
                  </span>
                  <span className="text-[11px] font-bold text-[#0284C7] dark:text-[#38BDF8]">
                    {currentChatId && lockedChatIds.includes(currentChatId) ? 'Locked' : 'Off'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Media, Links, and Docs Gallery Modal */}
      {showMediaDocsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Media, links, and docs"
          className="fixed inset-0 z-[76] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full max-h-[84vh] flex flex-col rounded-3xl bg-[#eef8ff]/95 dark:bg-[#111B21]/95 backdrop-blur-2xl border border-sky-200 dark:border-sky-800/60 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 pk-sky-glass-header flex items-center justify-between">
              <h3 className="text-base font-bold">Media, links, and docs</h3>
              <button
                type="button"
                onClick={() => setShowMediaDocsModal(false)}
                aria-label="Close media, links, and docs"
                className="p-1.5 rounded-full hover:bg-white/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-4 pt-3 pb-2 grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'media', label: 'Media' },
                  { id: 'links', label: 'Links' },
                  { id: 'docs', label: 'Docs' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMediaDocsTab(tab.id)}
                  className={`py-2 rounded-xl text-xs font-bold transition-all ${
                    mediaDocsTab === tab.id
                      ? 'pk-sky-glass-btn'
                      : 'bg-sky-100/70 dark:bg-[#202C33] text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="p-4 overflow-y-auto flex-1 text-xs">
              {mediaDocsTab === 'media' && (() => {
                const mediaItems = activeMessages.filter(
                  (m) => (m.messageType === 'image' || m.messageType === 'video') && Boolean(m.mediaPreviewData)
                );
                return mediaItems.length === 0 ? (
                  <p className="text-center text-slate-500 py-8">No shared photos or videos in this chat yet.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {mediaItems.map((m) => (
                      <button
                        key={m.messageId}
                        type="button"
                        onClick={() => {
                          if (m.messageType === 'image' && m.mediaPreviewData) {
                            setLightboxImage({
                              src: m.mediaPreviewData,
                              name: m.mediaName || 'PK Chat Photo',
                            });
                          }
                        }}
                        className="aspect-square rounded-xl overflow-hidden border border-sky-200/70 bg-black/10"
                      >
                        {m.messageType === 'image' ? (
                          <img
                            src={m.mediaPreviewData}
                            alt={m.mediaName || 'Shared photo'}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-slate-900 text-sky-300">
                            <Film className="w-6 h-6" />
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                );
              })()}

              {mediaDocsTab === 'links' && (() => {
                const linkMsgs = activeMessages.filter((m) => /https?:\/\/\S+/i.test(m.originalText || ''));
                return linkMsgs.length === 0 ? (
                  <p className="text-center text-slate-500 py-8">No links shared in this chat yet.</p>
                ) : (
                  <div className="space-y-2">
                    {linkMsgs.map((m) => (
                      <div
                        key={m.messageId}
                        className="p-3 rounded-2xl bg-white/90 dark:bg-[#202C33] border border-sky-200/70 dark:border-slate-700"
                      >
                        <p className="font-semibold text-[#0284C7] dark:text-[#38BDF8] break-all">
                          {m.originalText}
                        </p>
                        <p className="text-[10px] text-slate-500 mt-1">{m.senderName}</p>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {mediaDocsTab === 'docs' && (() => {
                const docMsgs = activeMessages.filter((m) => m.messageType === 'document');
                return docMsgs.length === 0 ? (
                  <p className="text-center text-slate-500 py-8">No documents shared in this chat yet.</p>
                ) : (
                  <div className="space-y-2">
                    {docMsgs.map((m) => (
                      <div
                        key={m.messageId}
                        className="p-3 rounded-2xl bg-white/90 dark:bg-[#202C33] border border-sky-200/70 dark:border-slate-700 flex items-center gap-2.5"
                      >
                        <FileText className="w-5 h-5 text-[#0284C7] shrink-0" />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-800 dark:text-white truncate">
                            {m.mediaName || m.originalText}
                          </p>
                          <p className="text-[10px] text-slate-500">{m.senderName}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Disappearing Messages Modal (24h, 7d, 90d, Off) */}
      {showDisappearingModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Disappearing messages"
          className="fixed inset-0 z-[76] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="max-w-sm w-full rounded-3xl bg-[#eef8ff]/95 dark:bg-[#111B21]/95 backdrop-blur-2xl border border-sky-200 dark:border-sky-800/60 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 pk-sky-glass-header flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5" />
                <h3 className="text-base font-bold">Disappearing messages</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowDisappearingModal(false)}
                aria-label="Close disappearing messages modal"
                className="p-1.5 rounded-full hover:bg-white/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-2.5 text-xs">
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                New messages in this chat will disappear after the selected timer. Synced live via Firebase Realtime Database.
              </p>
              {(
                [
                  { id: '24h', label: '24 hours' },
                  { id: '7d', label: '7 days' },
                  { id: '90d', label: '90 days' },
                  { id: 'off', label: 'Off' },
                ] as const
              ).map((opt) => {
                const active = (chatSettings.disappearingTimer || 'off') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={async () => {
                      if (!currentChatId) return;
                      await setChatDisappearingTimerInRtdb(currentChatId, opt.id);
                      setShowDisappearingModal(false);
                      setChatSecurityToast(`⏱ Disappearing messages set to ${opt.label}.`);
                    }}
                    className={`w-full px-4 py-3 rounded-2xl border flex items-center justify-between font-bold transition-all ${
                      active
                        ? 'pk-sky-glass-btn border-white/60'
                        : 'bg-white/90 dark:bg-[#202C33] border-sky-200/70 dark:border-slate-700 text-slate-800 dark:text-white'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && <Check className="w-4 h-4" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Create Poll Modal */}
      {showPollModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create poll"
          className="fixed inset-0 z-[76] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCreatePoll}
            className="max-w-sm w-full rounded-3xl bg-[#eef8ff]/95 dark:bg-[#111B21]/95 backdrop-blur-2xl border border-sky-200 dark:border-sky-800/60 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 pk-sky-glass-header flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5" />
                <h3 className="text-base font-bold">Create poll</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPollModal(false)}
                aria-label="Close poll modal"
                className="p-1.5 rounded-full hover:bg-white/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">Question</label>
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  placeholder="Ask a question..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700 text-slate-900 dark:text-white"
                />
              </div>
              <div className="space-y-2">
                <label className="block font-bold text-slate-700 dark:text-sky-200">Options</label>
                {pollOptions.map((opt, idx) => (
                  <input
                    key={`poll_opt_${idx}`}
                    type="text"
                    required={idx < 2}
                    maxLength={80}
                    value={opt}
                    onChange={(e) =>
                      setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                    }
                    placeholder={`Option ${idx + 1}`}
                    className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700 text-slate-900 dark:text-white"
                  />
                ))}
                {pollOptions.length < 4 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions((prev) => [...prev, ''])}
                    className="text-[11px] font-bold text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                  >
                    + Add option
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="w-full py-3 rounded-2xl pk-sky-glass-btn font-bold flex items-center justify-center gap-1.5"
              >
                <Send className="w-4 h-4" />
                <span>Send Poll</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 4-Column Chat "+" Attachment Modals (Contact Sharing, Order, Catalog, Quick Replies, Event) */}
      <SafeRenderBoundary compact label="Chat Attachments">
        <ChatAttachmentSheetModal
          mode={attachModalMode}
          onClose={() => setAttachModalMode(null)}
          uid={userProfile?.uid || ''}
          contacts={contacts}
          directoryProfiles={directoryProfiles}
          directChats={directChats}
          emergencyContacts={emergencyContacts}
          onSendMessageText={handleSendAttachmentText}
          onInsertDraftText={(draft) => setMessageInput(draft)}
        />
      </SafeRenderBoundary>

      {/* Edit Sent Message Modal */}
      {editingMsg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit message"
          className="fixed inset-0 z-[76] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveEditedMessage}
            className="max-w-sm w-full rounded-3xl bg-[#eef8ff]/95 dark:bg-[#111B21]/95 backdrop-blur-2xl border border-sky-200 dark:border-sky-800/60 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 pk-sky-glass-header flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit3 className="w-5 h-5" />
                <h3 className="text-base font-bold">Edit message</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingMsg(null);
                  setEditingMsgText('');
                }}
                aria-label="Cancel editing message"
                className="p-1.5 rounded-full hover:bg-white/20"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <textarea
                rows={3}
                required
                value={editingMsgText}
                onChange={(e) => setEditingMsgText(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white resize-none focus:outline-none focus:border-[#0EA5E9]"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingMsg(null);
                    setEditingMsgText('');
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl pk-sky-glass-btn font-bold"
                >
                  Save edit
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
      {!isGroup && (
        <SafetyNumberModal
          open={showSafetyNumberModal}
          onClose={() => setShowSafetyNumberModal(false)}
          ownUid={supabaseUser?.id || userProfile?.uid || ''}
          peerUid={
            activeDirectChat?.participantIds?.find(
              (id) => id !== (supabaseUser?.id || userProfile?.uid || '')
            ) || ''
          }
          peerName={currentTitle}
          peerFallbackPublicKey={
            directoryProfiles.find(
              (p) =>
                p.uid ===
                activeDirectChat?.participantIds?.find(
                  (id) => id !== (supabaseUser?.id || userProfile?.uid || '')
                )
            )?.e2eePublicKey
          }
        />
      )}
    </div>
  );
}
