import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  broadcastChatActivityToSupabase,
  broadcastDeleteMessageForEveryoneInSupabase,
  broadcastEditMessageInSupabase,
  broadcastSupabaseCallSignal,
  buildActiveCallSignalTopic,
  buildEyeVerificationStoragePath,
  buildUserCallSignalTopic,
  computeEyeHashHex,
  DELETED_ACCOUNT_BLOCKS_STORAGE_KEY,
  deleteStatusInSupabase,
  deleteTemporaryCompletedCallFromSupabase,
  deleteTemporaryDeliveredMessageFromSupabase,
  isAccountPermanentlyDeleted,
  recordDeletedAccountBlock,
  fetchActiveStatusesFromSupabase,
  fetchChatMessagesFromSupabase,
  fetchPendingScheduledMessagesFromSupabase,
  fetchPhoneProfileFromSupabase,
  fetchProfileFromSupabase,
  fetchRecentCallsFromSupabase,
  fetchRecentUserMessagesFromSupabase,
  fetchStatusLikesFromSupabase,
  lookupPhoneProfileInSupabase,
  mapSupabaseRowToCallRecord,
  PKCHAT_REALTIME_RECONNECT_EVENT,
  buildCanonicalDirectChatId,
  markMessageDeliveredInSupabase,
  markMessageReadInSupabase,
  normalizeAudioMimeType,
  normalizeDirectParticipantIds,
  publishMessageToSupabaseDetailed,
  publishStatusToSupabase,
  refreshSupabaseSessionDetailed,
  savePhoneProfileToSupabase,
  saveProfileToSupabase,
  saveScheduledMessageToSupabase,
  saveSosAlertToSupabase,
  saveStatusLikeToSupabase,
  sendEmailOtpWithSupabase,
  subscribeAllUserMessagesFromSupabase,
  subscribeChatMessagesFromSupabase,
  subscribeGlobalOnlinePresenceInSupabase,
  subscribeStatusLikesFromSupabase,
  subscribeStatusesFromSupabase,
  subscribeUserCallSignalsFromSupabase,
  updateScheduledMessageStatusInSupabase,
  updateSosAlertInSupabase,
  updateStatusInSupabase,
  updateUserLastSeenInSupabase,
  uploadEyeVerificationPhotoToSupabase,
  upsertLiveLocationToSupabase,
  verifyEmailOtpWithSupabase,
  type ChatActivityEvent,
  type ChatActivityKind,
  type MessageMutationEvent,
} from '../lib/supabaseRealtime';
import {
  AUTH_DISMISSED_EVENT,
  AUTH_RECOVERED_EVENT,
  dispatchAuthRequiredEvent,
  enqueuePendingAction,
  flushPendingActionQueue,
  isAuthModalDismissedByUser,
  resetAuthLoopGuardsOnSignIn,
} from '../components/AuthReloginModal';
import {
  applyLocalDeleteForEveryone,
  applyLocalMessageEdit,
  clearLocalVaultSessionOnSignOut,
  loadLocalFirstCalls,
  loadLocalFirstMessages,
  mergeMessageListsSafely,
  mergeMessageRecord,
  persistCallAndAckCleanup,
  persistMessageAndAckCleanup,
  saveLocalFirstCall,
  saveLocalFirstMessage,
  saveLocalFirstMessagesBatch,
  setLocalVaultOwnerUid,
} from '../lib/localFirstStorage';
import { PK_BACKUP_RESTORED_EVENT, clearBackupMetaOnSignOut } from '../lib/backupRestore';
import { RUNTIME_HEAL_EVENT } from '../lib/runtimeSelfHealShield';
import {
  isValidFaceDescriptor,
  loadLocalRegisteredPhotoAccounts,
  saveRegisteredPhotoAccountLocally,
  type RegisteredPhotoAccount,
} from '../lib/photoFaceMatcher';
import {
  initiateSosPhoneDial,
  resolveSosEmergencyDialNumber,
} from '../hooks/useCompassAndSos';
import {
  buildStandardGoogleMapsUrl,
  getCurrentLocationSafe,
} from '../lib/locationSafe';
import {
  ALL_SCREENS_META,
  BUILT_IN_WALLPAPERS,
  COUNTRIES,
  LANGUAGES,
} from '../data/constants';
import {
  AllowlistedRemediationAction,
  CallRecord,
  ChatMessage,
  ConsentedLocation,
  ContactRecord,
  ContactRequest,
  CountryOption,
  DirectChat,
  DisasterAlert,
  EmergencyContact,
  GlobalSecurityState,
  GmailApprovalRequest,
  GroupChat,
  GuardianScanResult,
  LanguageOption,
  LanguagePreference,
  LocationConsentRecord,
  PaymentRecord,
  PhoneDirectoryEntry,
  PrivacyVisibilityOption,
  ProfileMediaRecord,
  ScheduledPost,
  ScreenId,
  SecurityAuditLog,
  SecurityIncident,
  SecurityLogItem,
  SosAlert,
  StatusPrivacyMode,
  StatusReactionRecord,
  StatusUpdate,
  StatusViewerRecord,
  SubscriptionRecord,
  TranslatedMessage,
  UserAccount,
  UserDevice,
  UserProfile,
  PkChatUserMode,
  UserSettings,
  WallpaperItem,
} from '../types/pkchat';
import { WORLD_LANGUAGES_CATALOG, findWorldLanguage } from '../data/worldLanguages';
import {
  ENCRYPTED_FALLBACK_PLACEHOLDER,
  clearE2eeMemoryOnSignOut,
  decryptE2eePayload,
  getDecryptErrorReason,
  isEncryptedEnvelopeText,
  isMessageDecryptUnrecoverable,
  markMessageDecryptUnrecoverable,
  sanitizeVisibleChatText,
  detectPlatformLabel,
  encryptE2eePayload,
  encryptE2eeText,
  getOrCreateDeviceId,
  getOrCreateE2eeKeyPair,
  hashPin,
  isMessageExpiredByBurnTimer,
  secureShredMediaObjectUrl,
  secureShredTextPayload,
  setCryptoOwnerUid,
  verifyPin,
} from '../lib/crypto';
import {
  decryptE2eeMessageEnvelope,
  encryptE2eeMessageEnvelope,
  fetchPeerPublicKeyFromSupabase,
  isUserKeysRemoteAvailable,
  publishIdentityPublicKeyToSupabase,
} from '../lib/e2eeKeyStore';

const loggedContextDecryptFailureIds = new Set<string>();
const failedDecryptMessageKeys = new Map<string, number>();
const FAILED_DECRYPT_RETRY_COOLDOWN_MS = 2 * 60_000;
const PERMANENT_DECRYPT_FAILURE_REASONS = new Set([
  'auth_mismatch',
  'malformed_payload',
  'iv_missing',
]);

function shouldSkipFailedDecryptRetry(key: string): boolean {
  const failedAt = failedDecryptMessageKeys.get(key);
  return Boolean(failedAt && Date.now() - failedAt < FAILED_DECRYPT_RETRY_COOLDOWN_MS);
}

function recordFailedDecrypt(key: string, label: string, payload: Record<string, unknown>): void {
  if (failedDecryptMessageKeys.size > 300) {
    failedDecryptMessageKeys.clear();
  }
  failedDecryptMessageKeys.set(key, Date.now());
  const reason = String(payload.reason || '');
  const chatId = String(payload.chatId || '');
  const messageId = String(payload.messageId || '');
  if (PERMANENT_DECRYPT_FAILURE_REASONS.has(reason) && messageId) {
    markMessageDecryptUnrecoverable(chatId, messageId, reason as 'auth_mismatch' | 'malformed_payload' | 'iv_missing');
  }
  // Never spam console logs for old/mismatched messages — log at most once per label+chat+reason via info.
  if (reason === 'auth_mismatch') {
    const authLogKey = `${label}|${chatId}|auth_mismatch`;
    if (loggedContextDecryptFailureIds.has(authLogKey)) return;
    if (loggedContextDecryptFailureIds.size > 300) loggedContextDecryptFailureIds.clear();
    loggedContextDecryptFailureIds.add(authLogKey);
    console.info(`[PKCHAT E2EE] ${label} (showing placeholder, retries stopped for this session):`, {
      chatId,
      reason,
    });
    return;
  }
  const logKey = `${label}|${messageId}|${reason}`;
  if (loggedContextDecryptFailureIds.has(logKey)) return;
  if (loggedContextDecryptFailureIds.size > 300) {
    loggedContextDecryptFailureIds.clear();
  }
  loggedContextDecryptFailureIds.add(logKey);
  console.warn(`[PKCHAT E2EE] ${label}:`, payload);
}
import { initNativePushNotifications } from '../lib/nativePushNotifications';
import {
  EYE_VERIFICATION_BUCKET,
  getSupabaseClient,
  isAccessTokenForCurrentProject,
} from '../lib/supabaseClient';
import {
  CountryWeatherBriefingPayload,
  OtpReadinessStatus,
  fetchDetectedNetworkCountry,
  fetchOfficialDisasters,
  fetchOtpStatus,
  fetchSecurityStatus,
  fetchWorldLanguagesCatalog,
  isStaticHostedWithoutApi,
  recheckSecurityStatus,
  refreshWorldLanguagesCatalog,
  requestSmsGatewayOtp,
  requestVoiceCallOtp,
  resolveAdminThreat,
  resolveApiUrl,
  runGuardianAudit,
  sendGmailApprovalRequest,
  transcribeAndTranslateAudio,
  translateBatch,
  translateText,
  triggerAdminTestIncident,
  validateProfileImageUpload,
  validateSubscriptionAction,
  verifyGatewayOtp,
  verifyGmailApprovalReply,
} from '../lib/api';
import { getSecurityCopyForLanguage } from '../lib/securityTranslations';
import { isAuthenticOfficialBulletin } from '../lib/securityShield';
import { announceSecurityStatusVoice } from '../lib/securityTts';
import { playNotificationTone, startUrgentSosSiren, stopUrgentSosSiren } from '../lib/audioTones';
import { PK_APP_EXPERIENCE } from '../lib/pkExperienceController';
import {
  getStoredOfficialWelcome,
  getStoredWelcomeVoicePlayed,
  markOfficialIdsRead,
  recordOfficialWelcomeSent,
  triggerOfficialWelcomeVoiceCall,
} from '../lib/officialInboxEngine';
import {
  EMERGENCY_SIREN_CHANNEL,
  EMERGENCY_SIREN_EVENT,
  EmergencySirenAlertPayload,
  dispatchLocalEmergencySirenBroadcast,
  formatSosOnTheWayMessage,
  formatSosSirenChatPayload,
  getFastAccurateGps,
  isIntentionalDataOff,
  isLowDataPackageActive,
  parseSosSirenChatPayload,
  setIntentionalDataOff,
} from '../lib/connectivityAndDnd';
import { triggerOfflineSimSmsSos } from '../lib/offlineSmsSos';
import {
  TEMP_TEST_CHAT_ENABLED,
  TEMP_TEST_CONTACT_UID,
  buildTempTestAutoReplyMessage,
  buildTempTestDirectChat,
  buildTempTestDirectoryProfile,
  getTempTestChatId,
  isTempTestChatId,
} from '../lib/tempTestChat';
import {
  SOS_URGENT_PROTECTION_MESSAGE,
  SosRelayChainState,
  SosRelayContactStep,
  PendingSosQueueItem,
  buildSosAcknowledgementChatMessage,
  buildSosEmergencyChatMessage,
  enqueuePendingSosAlert,
  getPendingSosAlerts,
  isSosAlertAcknowledged,
  parseSosAcknowledgementChatMessage,
  parseSosEmergencyChatMessage,
  recordSosReceiptAcknowledgement,
  removePendingSosAlert,
  sanitizePhoneForTel,
} from '../lib/sosEmergencyEngine';
import {
  OFFLINE_OUTBOX_STORAGE_KEY,
  OfflineQueuedMessageRecord,
  enqueueOfflineMessage,
  getOfflineOutbox,
  queuedRecordToChatMessage,
  removeOfflineOutboxItem,
} from '../lib/offlineOutbox';
import {
  WEATHER_UPDATED_EVENT,
  WeatherSnapshot,
  getInstantWeatherSnapshot,
  refreshWeatherSnapshotIfNeeded,
} from '../lib/weatherService';
import {
  type LocalOtpConfirmationResult,
  WEB_PREVIEW_TEST_OTP,
  confirmLocalPhoneOtp,
  isValidVerifiedPhone,
  isWebPreviewTestPhoneBypass,
  mapPhoneAuthError,
  normalizePhoneToE164,
  sendLocalPhoneOtp,
} from '../lib/phoneAuth';
import {
  isVipFounderFreeNumber,
  setActiveUserMode,
  STANDARD_FREE_TRIAL_DAYS,
} from '../lib/subscriptionBilling';
import { deleteProfilePhotosFromStorage, uploadProfilePhotoToStorage } from '../lib/profileStorage';
import {
  STATUS_TTL_MS,
  clearLegacyLocalStatuses,
  computeAuthorizedViewerIds,
  deleteStatusMediaFromStorage,
  extractVideoThumbnailDataUrl,
  isStatusActive,
  loadLocalStatuses,
  saveLocalStatuses,
  toEpochMs,
  uploadOriginalStatusMedia,
  uploadStatusMedia,
} from '../lib/statusMedia';
import {
  broadcastCallRingingAckWithRetry,
  deleteMessageForEveryoneInRtdb,
  editMessageInRtdb,
  publishCallToRtdb,
  setUserOnlinePresenceInRtdb,
  updateCallInRtdb,
} from '../lib/realtimeDb';
import { mergeCallRecordLists } from '../lib/callSignaling';
import { clearServerIceCache } from '../lib/webrtcConfig';
import {
  clearPkLocalLegacyCaches,
  extractNormalizedPhoneDigits,
  findMatchingSavedContact,
  getContactPhoneE164,
  getDialpadContactsStorageKey,
  getDisplayNameForUi,
  getEmergencyContactsStorageKey,
  loadLocalCallRecords,
  loadLocalContacts,
  loadLocalDirectChats,
  loadLocalMessages,
  loadLocalProfileSnapshot,
  resolveWhatsAppStyleDisplayName,
  saveLocalCallRecords,
  saveLocalContacts,
  saveLocalDirectChats,
  saveLocalMessages,
  saveLocalPhoneNumber,
  saveLocalProfileSnapshot,
  sanitizeLocalPhoneNumber,
} from '../lib/pkLocalProfile';
import { reverseGeocodeConsentedCoords } from '../lib/emergencyService';
import {
  autoDeleteCountryEmergencyData,
  clearLegacySosPreseedCaches,
  isPreseededNonUserSosNumber,
} from '../lib/countryEmergencyCleanup';
import {
  analyzeImageDataUrlForExplicitContent,
  detectExplicitSexualContent,
} from '../lib/securityShield';

const DEFAULT_SECURITY_STATE: GlobalSecurityState = {
  stateId: 'global',
  status: 'NORMAL',
  threatLevel: 'low',
  reasonCode: 'SYSTEM_HEALTHY',
  restrictLogin: false,
  restrictMessages: false,
  restrictAccountChanges: false,
  restrictCalls: false,
  recheckIntervalSeconds: 10,
  threatResolved: true,
  lockdownStartedAt: null,
  recoveringStartedAt: null,
  updatedBy: 'system',
};

const OWNER_EMAILS = new Set(['jeradkaran2022@gmail.com', 'jeradprasanth27@gmail.com']);

const VOICE_TRANSLATIONS_STORAGE_PREFIX = 'pkchat_voice_translations_v1_';

function getVoiceTranslationsStorageKey(ownerUid?: string | null): string | null {
  const clean = typeof ownerUid === 'string' ? ownerUid.trim() : '';
  if (!clean || clean === 'pkchat_local_user') return null;
  return `${VOICE_TRANSLATIONS_STORAGE_PREFIX}${clean}`;
}

function loadLocalTranslations(ownerUid?: string | null): TranslatedMessage[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const key = getVoiceTranslationsStorageKey(ownerUid);
    if (!key) return [];
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as TranslatedMessage[]) : [];
  } catch {
    return [];
  }
}

function saveLocalTranslations(items: TranslatedMessage[], ownerUid?: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const key = getVoiceTranslationsStorageKey(ownerUid);
    if (!key) return;
    const capped = items.slice(-250);
    localStorage.setItem(key, JSON.stringify(capped));
  } catch {
    // ignore storage quota errors
  }
}

function getVoiceTranslationCacheKey(messageId: string, targetLanguage: string): string {
  return `${messageId}::${targetLanguage.trim().toLowerCase()}`;
}

function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const rKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * rKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isValidHardenedGpsFix(lat?: number, lng?: number, accuracyMeters?: number): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  if (typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) && accuracyMeters > 50_000) {
    return false;
  }
  return true;
}

export interface HomeLocationCoords {
  latitude: number;
  longitude: number;
  label?: string;
  savedAtIso: string;
}

const HOME_LOCATION_STORAGE_KEY = 'pk_home_location_v1';

function readStoredHomeLocation(): HomeLocationCoords | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(HOME_LOCATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HomeLocationCoords>;
    if (!isValidHardenedGpsFix(parsed?.latitude, parsed?.longitude)) return null;
    return {
      latitude: Number(parsed.latitude!.toFixed(5)),
      longitude: Number(parsed.longitude!.toFixed(5)),
      label: typeof parsed.label === 'string' && parsed.label.trim() ? parsed.label.trim().slice(0, 80) : 'Home',
      savedAtIso: typeof parsed.savedAtIso === 'string' ? parsed.savedAtIso : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

interface PkChatContextValue {
  authReady: boolean;
  supabaseConnected: boolean;
  networkError: string | null;
  clearNetworkError: () => void;
  retryConnection: () => Promise<void>;
  activeScreen: ScreenId;
  setActiveScreen: (screen: ScreenId) => void;
  selectedCountry: CountryOption;
  setSelectedCountry: (country: CountryOption) => void;
  pendingPhone: string;
  setPendingPhone: (phone: string) => void;
  otpConfirmation: LocalOtpConfirmationResult | null;
  otpChannelMode: 'supabase' | 'gateway' | 'preview_test';
  otpReadiness: OtpReadinessStatus | null;
  refreshOtpReadiness: (dialCode?: string) => Promise<OtpReadinessStatus | null>;
  isWebPreviewTestSession: boolean;
  isLocalPreviewSession: boolean;
  otpStatusMessage: string | null;
  otpError: string | null;
  otpErrorCode: string | null;
  sendPhoneOtp: (
    phoneE164: string,
    recaptchaContainerId: string,
    recaptchaSize?: 'invisible' | 'normal',
    trustedDevice?: boolean
  ) => Promise<boolean>;
  sendVoiceCallOtp: (phoneE164: string) => Promise<boolean>;
  verifyPhoneOtp: (code: string) => Promise<boolean>;
  supabaseUser: {
    id: string;
    email?: string | null;
    phone?: string | null;
    user_metadata?: Record<string, unknown>;
  } | null;
  isSessionLocked: boolean;
  sendEmailOtp: (email: string) => Promise<{ ok: boolean; email: string; error?: string }>;
  verifyEmailOtp: (params: {
    email: string;
    token: string;
    fullName?: string;
    phoneNumber?: string;
    avatarUrl?: string;
    enterChatsImmediately?: boolean;
    mode?: 'new_user' | 'old_user';
  }) => Promise<{ ok: boolean; error?: string; isReturningUser?: boolean }>;
  startTrialWithLanguage: (params: {
    languageCode: string;
    languageName: string;
    fullName?: string;
    userMode?: PkChatUserMode;
  }) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  logoutUser: () => Promise<void>;
  deleteAccountAndData: () => Promise<{ ok: boolean; error?: string }>;

  // User records
  userAccount: UserAccount | null;
  userAccountLoaded: boolean;
  userProfile: UserProfile | null;
  directoryProfiles: UserProfile[];
  languagePref: LanguagePreference | null;
  userSettings: UserSettings | null;
  userDevices: UserDevice[];
  currentDeviceId: string;
  e2eeFingerprint: string;

  // Onboarding & Dynamic All-World Languages
  worldLanguages: LanguageOption[];
  worldLanguagesVersion: string;
  refreshLanguageCatalog: () => Promise<void>;
  appLanguage: string;
  appLanguageName: string;
  updateAppLanguage: (code: string, name: string) => Promise<void>;
  completeOnboardingProfile: (params: {
    fullName: string;
    avatarUrl?: string;
    country: CountryOption;
    preferredLanguageCode: string;
    preferredLanguageName: string;
    trusted?: boolean;
    phoneNumber?: string;
    phoneCountryCode?: string;
    detectedCountry?: string;
    irisVerified?: boolean;
    eyeVerified?: boolean;
    eyePhotoUrl?: string;
    eyeDescriptor?: Record<string, unknown> | null;
    photoVerifiedAtIso?: string;
    verificationMetadata?: Record<string, unknown>;
    allowPhoneDiscovery?: boolean;
    userMode?: PkChatUserMode;
    allowLocalFallback?: boolean;
    dateOfBirth?: string;
  }) => Promise<void>;
  userDob: string;
  saveDateOfBirth: (dob: string) => Promise<void>;
  signInMatchedOldUserByPhoto: (
    matchedAccount: RegisteredPhotoAccount,
    liveCaptureDataUrl?: string
  ) => Promise<{
    ok: boolean;
    requiresEmailOtp?: boolean;
    email?: string;
    matchedName?: string;
    error?: string;
  }>;
  updatePreferredLanguage: (code: string, name: string) => Promise<void>;
  updateLanguageSettings: (patch: Partial<LanguagePreference>) => Promise<void>;
  updateProfile: (patch: Partial<UserProfile>) => Promise<void>;
  updateUserSettings: (patch: Partial<UserSettings>) => Promise<void>;

  // Personal Profile Customization, Privacy & Multi-Device Media Sync
  profileMedia: ProfileMediaRecord | null;
  profileMediaCache: Record<string, ProfileMediaRecord | null>;
  profileSyncLoading: boolean;
  profileSyncError: string | null;
  saveProfileCustomization: (params: {
    fullName?: string;
    phoneNumber?: string;
    about?: string;
    bio?: string;
    statusMessage?: string;
    country?: string;
    countryCode?: string;
    avatarDataUrl?: string;
    coverDataUrl?: string;
    avatarMimeType?: string;
    coverMimeType?: string;
    profileVisibility?: PrivacyVisibilityOption;
    profilePhotoVisibility?: PrivacyVisibilityOption;
    aboutVisibility?: PrivacyVisibilityOption;
    blockedUserIds?: string[];
  }) => Promise<void>;
  loadContactProfileMedia: (targetUid: string) => Promise<ProfileMediaRecord | null>;
  blockUserByUid: (targetUid: string, displayName?: string) => Promise<void>;
  unblockUserByUid: (targetUid: string) => Promise<void>;

  // Messaging
  contacts: ContactRecord[];
  directChats: DirectChat[];
  groupChats: GroupChat[];
  messages: ChatMessage[];
  translations: TranslatedMessage[];
  voiceTranslationPendingKeys: Record<string, boolean>;
  voiceTranslationErrors: Record<string, string>;
  translateVoiceMessage: (params: {
    message: ChatMessage;
    targetLanguage?: string;
    targetLanguageName?: string;
    force?: boolean;
  }) => Promise<TranslatedMessage | null>;
  activeChatId: string | null;
  activeChatType: 'direct' | 'group';
  setActiveChat: (chatId: string | null, type?: 'direct' | 'group') => void;
  addContact: (params: {
    contactUid: string;
    displayName: string;
    country: string;
    preferredLanguage: string;
    preferredLanguageName: string;
    phoneMasked?: string;
    phoneE164?: string;
  }) => Promise<void>;
  saveOrUpdateContact: (params: {
    id?: string;
    contactUid?: string;
    displayName: string;
    phoneNumber: string;
    dialCode?: string;
    country?: string;
    preferredLanguage?: string;
    preferredLanguageName?: string;
  }) => Promise<ContactRecord>;
  toggleBlockContact: (contactId: string, blocked: boolean) => Promise<void>;
  reportContact: (contactId: string, reason: string) => Promise<void>;
  incomingContactRequests: ContactRequest[];
  outgoingContactRequests: ContactRequest[];
  linkPhoneForDiscovery: (phoneRaw: string, discoverable: boolean, dialCode?: string) => Promise<void>;
  lookupUserByPhone: (phoneRaw: string, dialCode?: string) => Promise<PhoneDirectoryEntry | null>;
  sendContactRequest: (target: PhoneDirectoryEntry) => Promise<void>;
  respondToContactRequest: (request: ContactRequest, decision: 'accepted' | 'cancelled' | 'declined') => Promise<void>;
  startDirectChat: (targetUser: UserProfile) => Promise<string>;
  createGroupChat: (params: { name: string; description?: string; memberIds: string[] }) => Promise<string>;
  sendMessage: (params: {
    chatId: string;
    chatType: 'direct' | 'group';
    participantIds: string[];
    text: string;
    messageType?: ChatMessage['messageType'];
    msgType?: string;
    e2eeEnabled?: boolean;
    mediaName?: string;
    mediaMimeType?: string;
    mediaSize?: number;
    mediaDuration?: number;
    thumbnailUrl?: string;
    mediaPreviewData?: string;
    storagePath?: string;
    storageBucket?: string;
    lat?: number;
    lng?: number;
    accuracy?: number;
    mapsUrl?: string;
    replyToId?: string;
    replyToText?: string;
    replyToSender?: string;
    occasionKey?: string;
    effect?: string;
    metadata?: Record<string, unknown>;
    forwardedFrom?: string;
    burnAfterSeconds?: number;
  }) => Promise<void>;
  retryFailedMessage: (messageId: string) => Promise<boolean>;
  editMessage: (messageId: string, newText: string) => Promise<boolean>;
  deleteMessage: (messageId: string) => Promise<void>;
  deleteMessageForMe: (messageId: string) => Promise<void>;
  deletedForMeIds: string[];
  markMessageRead: (message: ChatMessage) => Promise<void>;
  setTypingStatus: (chatId: string, isTyping: boolean, participantIds?: string[]) => Promise<void>;
  setChatActivity: (chatId: string, activity: ChatActivityKind, participantIds?: string[]) => Promise<void>;
  onlineUserIds: string[];
  lastSeenByUid: Record<string, number>;
  chatActivities: Record<string, { userId: string; userName?: string; activity: 'typing' | 'recording'; ts: number }>;
  offlineOutboxCount: number;
  flushOfflineOutbox: () => Promise<number>;
  unreadMessagesCount: number;

  // Calls
  callRecords: CallRecord[];
  ringingAckCallIds: string[];
  unseenMissedCallsCount: number;
  markMissedCallsSeen: () => void;
  activeCall: CallRecord | null;
  setActiveCallId: (callId: string | null) => void;
  startCall: (params: {
    callId?: string;
    participantIds: string[];
    callType: 'audio' | 'video';
    targetLanguage: string;
    targetName?: string;
    targetPhone?: string;
    offerSdp?: string;
  }) => Promise<CallRecord>;
  updateCallStatus: (
    callId: string,
    status: CallRecord['status'],
    durationSeconds?: number,
    answerSdp?: string,
    renegotiation?: {
      callType?: 'audio' | 'video';
      offerSdp?: string;
      sourceLanguage?: string;
      targetLanguage?: string;
    },
    participantIdsOverride?: string[]
  ) => Promise<void>;

  // Wallpapers
  wallpapers: WallpaperItem[];
  uploadCustomWallpaper: (title: string, dataUrl: string) => Promise<string>;

  // Safety, Location Consent, Emergency Reports & Disasters
  locationConsent: LocationConsentRecord | null;
  consentedLocation: ConsentedLocation | null;
  locationLoading: boolean;
  locationError: string | null;
  grantGpsLocation: (autoTravelUpdate?: boolean) => Promise<ConsentedLocation | null>;
  setManualConsentedLocation: (loc: {
    country: string;
    countryCode: string;
    province?: string;
    district?: string;
    city?: string;
    latitude?: number;
    longitude?: number;
  }) => Promise<ConsentedLocation>;
  stopLocationSharing: () => Promise<void>;
  toggleAutoTravelUpdate: (enabled: boolean) => Promise<void>;
  emergencyContacts: EmergencyContact[];
  sosAlerts: SosAlert[];
  disasterAlerts: DisasterAlert[];
  disasterFeedErrors: string[];
  disasterAlertsLastCheckedAt: string | null;
  disasterAlertsRefreshing: boolean;
  disasterApiUnreachable: boolean;
  disasterCountryBriefing: CountryWeatherBriefingPayload | null;
  detectedNetworkCountry: { countryName: string; countryCode: string; source: string } | null;
  alertCountrySelection: string;
  setAlertCountrySelection: (selection: string) => void;
  activeAlertScope: {
    selection: string;
    isGlobalMode: boolean;
    countryName: string;
    countryCode: string;
    sourceLabel: string;
  };
  refreshDisasterAlerts: (
    forceRefresh?: boolean,
    overrideCountry?: { country?: string; countryCode?: string; global?: boolean } | null
  ) => Promise<void>;
  addEmergencyContact: (contact: Omit<EmergencyContact, 'id' | 'userId' | 'createdAt'>) => Promise<void>;
  replaceEmergencyContacts: (
    nextContacts: Array<Omit<EmergencyContact, 'id' | 'userId' | 'createdAt'>>
  ) => Promise<EmergencyContact[]>;
  removeEmergencyContact: (id: string) => Promise<void>;
  clearAllEmergencyContacts: () => Promise<number>;
  triggerSosAlert: (params: {
    alertId?: string;
    shareLiveLocation: boolean;
    latitude?: number;
    longitude?: number;
    note?: string;
    initiateEmergencyCall?: boolean;
    preferredCallNumber?: string;
    skipSupabaseWrite?: boolean;
  }) => Promise<void>;
  resolveSosAlert: (
    alertId: string,
    status: 'resolved' | 'cancelled',
    sendSafeAlert?: boolean
  ) => Promise<{ safeNotifiedCount: number }>;
  sosTrackingExpiresAtMs: number | null;
  sosLastTrackSyncAtMs: number | null;
  homeLocation: HomeLocationCoords | null;
  saveHomeLocation: (coords: { latitude: number; longitude: number; label?: string }) => HomeLocationCoords | null;
  clearHomeLocation: () => void;
  publishOfficialDisasterAlert: (alert: Omit<DisasterAlert, 'alertId' | 'verifiedOfficial'>) => Promise<void>;

  // Billing
  subscription: SubscriptionRecord | null;
  paymentRecords: PaymentRecord[];
  performSubscriptionAction: (
    action: 'start_trial' | 'subscribe_monthly' | 'subscribe_annual' | 'cancel' | 'verify_vip_founder',
    provider?: string,
    playBillingPurchaseToken?: string
  ) => Promise<void>;

  // Security & App Lock
  securityLogs: SecurityLogItem[];
  logSecurityEvent: (eventType: string, severity: 'info' | 'warning' | 'critical', detail: string) => Promise<void>;
  revokeDevice: (deviceId: string) => Promise<void>;
  isAppLocked: boolean;
  unlockWithPin: (pin: string) => Promise<boolean>;
  unlockWithBiometric: (credentialIdBase64?: string) => Promise<boolean>;
  lockAppNow: () => void;
  setPinLock: (pin: string | null) => Promise<void>;
  isAdminUser: boolean;
  adminMfaVerified: boolean;
  setAdminMfaVerified: (verified: boolean) => void;
  allUsersCount: number;
  allSubscriptionsCount: number;
  notifications: Array<{ id: string; category: string; title: string; body: string; read: boolean; createdAt?: unknown }>;
  markNotificationRead: (id: string) => Promise<void>;
  scheduledPosts: ScheduledPost[];
  schedulePKPost: (params: {
    postType: 'chat_wish' | 'status';
    receiverId: string;
    chatId: string;
    message: string;
    emojiKey: string;
    mediaUrl: string;
    wishTime: Date;
  }) => Promise<void>;
  cancelScheduledPost: (postId: string) => Promise<void>;

  // WhatsApp-style 24-hour Status / Updates
  statuses: StatusUpdate[];
  unseenStatusCount: number;
  statusPrivacyDefault: StatusPrivacyMode;
  statusExcludedDefault: string[];
  statusAllowedDefault: string[];
  saveStatusPrivacyPreferences: (prefs: {
    privacyMode: StatusPrivacyMode;
    excludedViewerIds: string[];
    allowedViewerIds: string[];
  }) => void;
  createStatusUpdate: (params: {
    mediaType: 'text' | 'image' | 'video';
    fileOrBlob?: File | Blob;
    directMediaUrl?: string;
    mimeTypeOverride?: string;
    thumbnailDataUrl?: string;
    textContent?: string;
    backgroundColor?: string;
    fontStyle?: 'sans' | 'serif' | 'mono';
    caption?: string;
    privacyMode?: StatusPrivacyMode;
    excludedViewerIds?: string[];
    allowedViewerIds?: string[];
    onProgress?: (pct: number) => void;
    onProgressDetail?: (detail: { pct: number; loadedBytes: number; totalBytes: number }) => void;
    onStageChange?: (stage: string) => void;
    signal?: AbortSignal;
  }) => Promise<StatusUpdate>;
  enqueueStatusUpdates: (
    items: Array<{
      mediaType: 'text' | 'image' | 'video';
      fileOrBlob?: File | Blob;
      mimeTypeOverride?: string;
      thumbnailDataUrl?: string;
      textContent?: string;
      backgroundColor?: string;
      fontStyle?: 'sans' | 'serif' | 'mono';
      caption?: string;
      trimStartSec?: number;
      trimEndSec?: number;
      originalFileSizeBytes?: number;
      originalDurationSec?: number;
      privacyMode?: StatusPrivacyMode;
      excludedViewerIds?: string[];
      allowedViewerIds?: string[];
    }>
  ) => StatusUpdate[];
  retryStatusUpload: (statusId: string) => void;
  markStatusViewed: (statusId: string) => Promise<void>;
  reactToStatus: (statusId: string, emoji: string) => Promise<void>;
  replyToStatus: (status: StatusUpdate, replyText: string) => Promise<string>;
  deleteStatusUpdate: (status: StatusUpdate) => Promise<void>;
  updateStatusPrivacy: (params: {
    statusId: string;
    privacyMode: StatusPrivacyMode;
    excludedViewerIds: string[];
    allowedViewerIds: string[];
  }) => Promise<void>;

  // Multi-Language Security Protection, 10s Recheck, PKC Security Shield & Gmail Owner Approval
  globalSecurityState: GlobalSecurityState;
  securityIncidents: SecurityIncident[];
  securityAuditLogs: SecurityAuditLog[];
  gmailApprovals: GmailApprovalRequest[];
  recheckCountdown: number;
  isVoiceSpeaking: boolean;
  gmailAccessToken: string | null;
  connectOwnerGmail: () => Promise<boolean>;
  disconnectOwnerGmail: () => void;
  refreshSecurityStatus: () => Promise<void>;
  playCurrentSecurityVoiceAlert: () => Promise<void>;
  runSecurityGuardianScan: () => Promise<GuardianScanResult>;
  triggerSecurityLockdownDrill: (category?: SecurityIncident['category'], summary?: string) => Promise<void>;
  resolveSecurityThreatAdmin: (immediateNormal?: boolean) => Promise<void>;
  requestOwnerGmailApproval: (params: {
    incidentId: string;
    riskLevel: 'HIGH' | 'CRITICAL' | 'MEDIUM';
    explanation: string;
    proposedChanges: string;
    proposedCodeDiff: string;
    testResults: string;
    actionId: AllowlistedRemediationAction;
  }) => Promise<{ approval: GmailApprovalRequest; instructions: string }>;
  checkOwnerGmailApprovalReply: (approvalId: string) => Promise<{
    verified: boolean;
    decision?: 'APPROVE' | 'REJECT';
    message?: string;
  }>;

  // Weather, Intentional Data-Off, Dual SOS Modes (1-Tap & 1s Long Press Siren) & 100+ Contact Photo Share
  weatherSnapshot: WeatherSnapshot;
  refreshWeatherNow: () => Promise<void>;
  intentionalDataOff: boolean;
  toggleIntentionalDataOff: (next: boolean) => Promise<void>;
  incomingSosSiren: EmergencySirenAlertPayload | null;
  dismissIncomingSosSiren: () => void;
  acknowledgeOnTheWaySosSiren: () => Promise<void>;
  acknowledgeSosEmergencyMessage: (params: {
    alertId: string;
    senderUid?: string;
    chatId?: string;
    action?: 'opened_message' | 'tap_stop_alarm' | 'on_the_way' | 'direct_call';
  }) => Promise<void>;
  sosRelayStatus: SosRelayChainState | null;
  pendingSosQueueCount: number;
  flushPendingSosQueue: () => Promise<number>;
  triggerQuickSosOneTap: () => Promise<{
    sentContacts: number;
    hasGps: boolean;
    offlineSmsDispatched: boolean;
    queuedOffline?: boolean;
    alertId?: string;
    locationError?: string;
  }>;
  triggerLongPressSosSiren: (options?: { demoLocalPreview?: boolean }) => Promise<{
    sentContacts: number;
    hasGps: boolean;
    offlineSmsDispatched: boolean;
    alertId: string;
  }>;
  sharePhotoToManyContacts: (params: {
    recipients: Array<{
      uid: string;
      fullName?: string;
      preferredLanguage?: string;
      preferredLanguageName?: string;
    }>;
    photoDataUrl: string;
    mediaName?: string;
    mediaType?: 'image' | 'photo' | 'video';
    caption?: string;
  }) => Promise<{ deliveredCount: number; failedCount: number }>;
}

const PkChatContext = createContext<PkChatContextValue | undefined>(undefined);

export function PkChatProvider({ children }: { children: React.ReactNode }) {
  const initialLocalProfile = useMemo(() => loadLocalProfileSnapshot(), []);
  const [authReady, setAuthReady] = useState(false);
  const [supabaseUser, setSupabaseUser] = useState<{
    id: string;
    email?: string | null;
    phone?: string | null;
    user_metadata?: Record<string, unknown>;
  } | null>(null);
  const [isSessionLocked, setIsSessionLocked] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('pkchat_session_locked_v1') === '1';
    } catch {
      return false;
    }
  });
  const [supabaseConnected, setSupabaseConnected] = useState(true);
  const [activeScreen, setActiveScreenState] = useState<ScreenId>(() => {
    try {
      const locked = window.localStorage.getItem('pkchat_session_locked_v1') === '1';
      const loggedOut = window.localStorage.getItem('pkchat_logged_out_v1') === '1';
      return locked && !loggedOut ? 'chat_list' : 'welcome';
    } catch {
      return 'welcome';
    }
  });
  const [selectedCountry, setSelectedCountry] = useState<CountryOption>(() => {
    const pendingSavedPhone = (() => {
      try {
        return sessionStorage.getItem('pk_pending_phone') || '';
      } catch {
        return '';
      }
    })();
    const savedPhone = String(initialLocalProfile?.phoneNumber || pendingSavedPhone || '').replace(/[\s\-()]/g, '');
    if (savedPhone.startsWith('+')) {
      const byDial = [...COUNTRIES]
        .sort((a, b) => b.dialCode.length - a.dialCode.length)
        .find((c) => savedPhone.startsWith(c.dialCode));
      if (byDial) return byDial;
    }
    if (initialLocalProfile?.countryCode) {
      const byIso = COUNTRIES.find((c) => c.code === initialLocalProfile.countryCode);
      if (byIso) return byIso;
    }

    // Smart timezone / browser locale inference so Sri Lanka / regional users never silently default to US
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      const tzToIso: Record<string, string> = {
        'Asia/Colombo': 'LK',
        'Asia/Kolkata': 'IN',
        'Asia/Calcutta': 'IN',
        'Asia/Dubai': 'AE',
        'Europe/London': 'GB',
        'Asia/Singapore': 'SG',
        'Asia/Kuala_Lumpur': 'MY',
        'Asia/Jakarta': 'ID',
        'Asia/Tokyo': 'JP',
        'Australia/Sydney': 'AU',
        'Asia/Riyadh': 'SA',
        'Asia/Qatar': 'QA',
        'Asia/Doha': 'QA',
      };
      if (tz && tzToIso[tz]) {
        const byTz = COUNTRIES.find((c) => c.code === tzToIso[tz]);
        if (byTz) return byTz;
      }

      const locales =
        typeof navigator !== 'undefined'
          ? [...(navigator.languages || []), navigator.language].filter(Boolean)
          : [];
      for (const rawLoc of locales) {
        const normalized = String(rawLoc || '').trim();
        const regionMatch = normalized.match(/[-_]([A-Za-z]{2})\b/);
        if (regionMatch?.[1]) {
          const regionCode = regionMatch[1].toUpperCase();
          const byRegion = COUNTRIES.find((c) => c.code === regionCode);
          if (byRegion) return byRegion;
        }
        const baseLang = normalized.toLowerCase().split(/[-_]/)[0];
        if (baseLang === 'si' || baseLang === 'ta') {
          const lk = COUNTRIES.find((c) => c.code === 'LK');
          if (lk) return lk;
        }
        if (baseLang === 'hi') {
          const india = COUNTRIES.find((c) => c.code === 'IN');
          if (india) return india;
        }
      }
    } catch {
      // Ignore Intl/navigator detection errors
    }

    return (
      COUNTRIES.find((c) => c.code === 'LK') ||
      COUNTRIES.find((c) => c.code === 'US') ||
      COUNTRIES[0]
    );
  });
  const selectedCountryRef = useRef(selectedCountry);
  selectedCountryRef.current = selectedCountry;
  const [pendingPhone, setPendingPhoneState] = useState(() => {
    try {
      return sessionStorage.getItem('pk_pending_phone') || '';
    } catch {
      return '';
    }
  });
  const pendingPhoneRef = useRef(pendingPhone);
  const setPendingPhone = useCallback((phone: string) => {
    pendingPhoneRef.current = phone;
    setPendingPhoneState(phone);
    try {
      if (phone) {
        sessionStorage.setItem('pk_pending_phone', phone);
      } else {
        sessionStorage.removeItem('pk_pending_phone');
      }
    } catch {
      // Ignore storage errors
    }
  }, []);
  const pendingFullNameRef = useRef('');
  const setPendingFullName = useCallback((name: string) => {
    pendingFullNameRef.current = name.trim().slice(0, 100);
    try {
      if (pendingFullNameRef.current) {
        sessionStorage.setItem('pk_pending_fullname', pendingFullNameRef.current);
      } else {
        sessionStorage.removeItem('pk_pending_fullname');
      }
    } catch {
      // Ignore storage restrictions
    }
  }, []);
  const pendingLangRef = useRef<{ code: string; name: string } | null>(null);
  const setPendingLang = useCallback((lang: { code: string; name: string } | null) => {
    pendingLangRef.current = lang;
    try {
      if (lang) {
        sessionStorage.setItem('pk_pending_lang', JSON.stringify(lang));
      } else {
        sessionStorage.removeItem('pk_pending_lang');
      }
    } catch {
      // Ignore storage restrictions
    }
  }, []);
  const [otpConfirmation, setOtpConfirmation] = useState<LocalOtpConfirmationResult | null>(null);
  const [otpChannelMode, setOtpChannelMode] = useState<'supabase' | 'gateway' | 'preview_test'>('supabase');
  const [otpReadiness, setOtpReadiness] = useState<OtpReadinessStatus | null>(null);
  const [isWebPreviewTestSession, setIsWebPreviewTestSession] = useState(false);
  const [isLocalPreviewSession, setIsLocalPreviewSession] = useState(true);
  const [otpStatusMessage, setOtpStatusMessage] = useState<string | null>(null);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpErrorCode, setOtpErrorCode] = useState<string | null>(null);

  const currentDeviceId = useMemo(() => getOrCreateDeviceId(), []);
  const [e2eeFingerprint, setE2eeFingerprint] = useState('');
  const [e2eePubKey, setE2eePubKey] = useState('');
  const e2eePubKeyRef = useRef(e2eePubKey);
  e2eePubKeyRef.current = e2eePubKey;

  // Local-first & synced states (hydrated immediately from localStorage so PK Chat opens instantly)
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(() => ({
    uid: initialLocalProfile.uid,
    ...(initialLocalProfile.phoneNumber ? { phoneNumber: initialLocalProfile.phoneNumber } : {}),
    country: initialLocalProfile.country,
    countryDialCode: initialLocalProfile.dialCode,
    phoneDiscoveryEnabled: Boolean(initialLocalProfile.phoneNumber),
    accountStatus: 'active',
  }));
  const [userAccountLoaded, setUserAccountLoaded] = useState(true);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(() => ({
    uid: initialLocalProfile.uid,
    fullName: initialLocalProfile.fullName,
    about: initialLocalProfile.about,
    bio: initialLocalProfile.bio,
    statusMessage: initialLocalProfile.statusMessage,
    avatarUrl: initialLocalProfile.avatarUrl,
    country: initialLocalProfile.country,
    countryCode: initialLocalProfile.countryCode,
    preferredLanguage: initialLocalProfile.preferredLanguage,
    preferredLanguageName: initialLocalProfile.preferredLanguageName,
    profileVisibility: 'everyone',
    profilePhotoVisibility: 'everyone',
    aboutVisibility: 'everyone',
    blockedUserIds: [],
    onlineStatus: 'online',
  }));
  const [profileMedia, setProfileMedia] = useState<ProfileMediaRecord | null>(null);
  const [profileMediaCache, setProfileMediaCache] = useState<Record<string, ProfileMediaRecord | null>>({});
  const [profileSyncLoading, setProfileSyncLoading] = useState(false);
  const [profileSyncError, setProfileSyncError] = useState<string | null>(null);
  const [directoryProfiles, setDirectoryProfiles] = useState<UserProfile[]>([]);
  const [languagePref, setLanguagePref] = useState<LanguagePreference | null>(() => ({
    userId: initialLocalProfile.uid,
    primaryLanguage: initialLocalProfile.preferredLanguage,
    primaryLanguageName: initialLocalProfile.preferredLanguageName,
    autoDetect: true,
    preserveOriginal: true,
    defaultViewMode: 'translated',
    voiceTranslationEnabled: true,
    ttsVoice: 'Kore',
  }));
  const [userSettings, setUserSettings] = useState<UserSettings | null>(() => ({
    userId: initialLocalProfile.uid,
    theme: 'light',
    bubbleColor: 'sky_glass',
    wallpaperId: 'wp_world_peace',
    pinLockEnabled: false,
    biometricEnabled: false,
    readReceipts: true,
    lastSeenVisible: true,
    notificationsEnabled: true,
    voiceSecurityAlertsEnabled: true,
    autoFestivalGreetEnabled: true,
    appLanguage: initialLocalProfile.preferredLanguage,
    appLanguageName: initialLocalProfile.preferredLanguageName,
  }));
  const [userDevices, setUserDevices] = useState<UserDevice[]>([]);
  const [contacts, setContacts] = useState<ContactRecord[]>(() =>
    loadLocalContacts(initialLocalProfile.uid)
  );
  const [directChats, setDirectChats] = useState<DirectChat[]>(() =>
    loadLocalDirectChats(initialLocalProfile.uid)
  );
  const directChatsRef = useRef<DirectChat[]>(directChats);
  directChatsRef.current = directChats;
  const [groupChats, setGroupChats] = useState<GroupChat[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    loadLocalMessages(initialLocalProfile.uid)
  );
  const messagesRef = useRef<ChatMessage[]>(messages);
  messagesRef.current = messages;
  const [translations, setTranslations] = useState<TranslatedMessage[]>(() =>
    loadLocalTranslations(initialLocalProfile.uid)
  );
  const translationsRef = useRef<TranslatedMessage[]>(translations);
  translationsRef.current = translations;
  const [voiceTranslationPendingKeys, setVoiceTranslationPendingKeys] = useState<
    Record<string, boolean>
  >({});
  const [voiceTranslationErrors, setVoiceTranslationErrors] = useState<Record<string, string>>({});
  const voiceTranslationInFlightRef = useRef<Map<string, Promise<TranslatedMessage | null>>>(
    new Map()
  );
  const [callRecords, setCallRecords] = useState<CallRecord[]>(() =>
    loadLocalCallRecords(initialLocalProfile.uid)
  );
  const [customWallpapers, setCustomWallpapers] = useState<WallpaperItem[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(() => ({
    userId: initialLocalProfile.uid,
    plan: 'free',
    status: 'active',
    monthlyPriceUsd: 0,
    autoRenew: false,
    paymentMode: 'test',
  }));
  const [paymentRecords, setPaymentRecords] = useState<PaymentRecord[]>([]);
  const [emergencyContacts, setEmergencyContacts] = useState<EmergencyContact[]>(() => {
    try {
      const storageKey = getEmergencyContactsStorageKey(initialLocalProfile.uid);
      if (!storageKey) return [];
      const raw = localStorage.getItem(storageKey);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? (parsed as EmergencyContact[]) : [];
    } catch {
      return [];
    }
  });
  const [locationConsent, setLocationConsent] = useState<LocationConsentRecord | null>(() => {
    try {
      const raw = localStorage.getItem('pk_location_consent_v1');
      return raw ? (JSON.parse(raw) as LocationConsentRecord) : null;
    } catch {
      return null;
    }
  });
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const autoCleanedCountryEmergencyUidRef = useRef<string | null>(null);
  const [worldLanguages, setWorldLanguages] = useState<LanguageOption[]>(WORLD_LANGUAGES_CATALOG);
  const [worldLanguagesVersion, setWorldLanguagesVersion] = useState<string>('v1-base');
  const [appLanguageLocal, setAppLanguageLocal] = useState<string | null>(() => {
    try {
      return localStorage.getItem('pk_app_language_v1');
    } catch {
      return null;
    }
  });
  const [appLanguageNameLocal, setAppLanguageNameLocal] = useState<string | null>(() => {
    try {
      return localStorage.getItem('pk_app_language_name_v1');
    } catch {
      return null;
    }
  });
  const lastTravelGeoAtRef = useRef<number>(0);
  const [sosAlerts, setSosAlerts] = useState<SosAlert[]>([]);
  const [publishedDisasters, setPublishedDisasters] = useState<DisasterAlert[]>([]);
  const [officialFeedDisasters, setOfficialFeedDisasters] = useState<DisasterAlert[]>([]);
  const [disasterFeedErrors, setDisasterFeedErrors] = useState<string[]>([]);
  const [disasterAlertsLastCheckedAt, setDisasterAlertsLastCheckedAt] = useState<string | null>(null);
  const [disasterAlertsRefreshing, setDisasterAlertsRefreshing] = useState<boolean>(false);
  const [disasterApiUnreachable, setDisasterApiUnreachable] = useState<boolean>(false);
  const [disasterCountryBriefing, setDisasterCountryBriefing] =
    useState<CountryWeatherBriefingPayload | null>(null);
  const [detectedNetworkCountry, setDetectedNetworkCountry] = useState<{
    countryName: string;
    countryCode: string;
    source: string;
  } | null>(null);
  const [alertCountrySelection, setAlertCountrySelectionState] = useState<string>('AUTO');
  const alertOfficeOverrideRef = useRef<{
    country?: string;
    countryCode?: string;
    global?: boolean;
  } | null>(null);
  const [securityLogs, setSecurityLogs] = useState<SecurityLogItem[]>([]);
  const [notifications, setNotifications] = useState<
    Array<{ id: string; category: string; title: string; body: string; read: boolean; createdAt?: unknown }>
  >([]);
  const [scheduledPosts, setScheduledPosts] = useState<ScheduledPost[]>([]);
  const [incomingContactRequests, setIncomingContactRequests] = useState<ContactRequest[]>([]);
  const [outgoingContactRequests, setOutgoingContactRequests] = useState<ContactRequest[]>([]);
  const [ownStatuses, setOwnStatuses] = useState<StatusUpdate[]>([]);
  const [sharedStatuses, setSharedStatuses] = useState<StatusUpdate[]>([]);
  const [statusNowMs, setStatusNowMs] = useState<number>(() => Date.now());
  const [msgNowMs, setMsgNowMs] = useState<number>(() => Date.now());
  const pendingStatusUploadsRef = useRef<
    Map<
      string,
      {
        statusId: string;
        uid: string;
        mediaType: 'text' | 'image' | 'video';
        fileOrBlob?: File | Blob;
        mimeTypeOverride?: string;
        thumbnailDataUrl?: string;
        localPreviewUrl?: string;
        statusSnapshot: StatusUpdate;
        abortController?: AbortController;
      }
    >
  >(new Map());
  const statusUploadQueueRef = useRef<string[]>([]);
  const statusUploadWorkerRunningRef = useRef(false);
  const [statusPrivacyDefault, setStatusPrivacyDefault] = useState<StatusPrivacyMode>(() => {
    try {
      const saved = localStorage.getItem('pk_status_privacy_mode');
      if (saved === 'contacts' || saved === 'contacts_except' || saved === 'only_share_with') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'contacts';
  });
  const [statusExcludedDefault, setStatusExcludedDefault] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('pk_status_excluded_uids');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [statusAllowedDefault, setStatusAllowedDefault] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('pk_status_allowed_uids');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [activeChatType, setActiveChatType] = useState<'direct' | 'group'>('direct');
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const callRecordsRef = useRef<CallRecord[]>([]);
  callRecordsRef.current = callRecords;
  const [isAppLocked, setIsAppLocked] = useState(false);
  const [adminMfaVerified, setAdminMfaVerified] = useState(false);

  // Global Security Lockdown & PKC Security Shield States (Gmail OAuth token kept STRICTLY in React memory)
  const [globalSecurityState, setGlobalSecurityState] = useState<GlobalSecurityState>(DEFAULT_SECURITY_STATE);
  const [securityIncidents, setSecurityIncidents] = useState<SecurityIncident[]>([]);
  const [securityAuditLogs, setSecurityAuditLogs] = useState<SecurityAuditLog[]>([]);
  const [gmailApprovals, setGmailApprovals] = useState<GmailApprovalRequest[]>([]);
  const [recheckCountdown, setRecheckCountdown] = useState(10);
  const [isVoiceSpeaking, setIsVoiceSpeaking] = useState(false);
  const [gmailAccessToken, setGmailAccessToken] = useState<string | null>(null);
  const lastAnnouncedSecurityRef = useRef<string>('NORMAL');

  // Instant Weather, Intentional Data-Off & Incoming Urgent SOS Siren Alert States
  const [intentionalDataOff, setIntentionalDataOffState] = useState<boolean>(() => isIntentionalDataOff());
  const [weatherSnapshot, setWeatherSnapshot] = useState<WeatherSnapshot>(() =>
    getInstantWeatherSnapshot({ countryCode: selectedCountry.code })
  );
  const [incomingSosSiren, setIncomingSosSiren] = useState<EmergencySirenAlertPayload | null>(null);
  const seenSirenIdsRef = useRef<Set<string>>(new Set());
  const unreadSosAlarmTimersRef = useRef<Map<string, number[]>>(new Map());
  const relayTimersRef = useRef<number[]>([]);
  const acknowledgedRelayAlertsRef = useRef<Set<string>>(new Set());
  const [sosRelayStatus, setSosRelayStatus] = useState<SosRelayChainState | null>(null);
  const [pendingSosQueueCount, setPendingSosQueueCount] = useState<number>(() => getPendingSosAlerts().length);
  const flushingSosQueueRef = useRef(false);
  const [userDob, setUserDob] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem('pk_user_dob') || '';
      return /^\d{4}-\d{2}-\d{2}$/.test(saved) ? saved : '';
    } catch {
      return '';
    }
  });
  const [offlineQueuedRecords, setOfflineQueuedRecords] = useState<OfflineQueuedMessageRecord[]>(() =>
    getOfflineOutbox()
  );
  const flushingOutboxRef = useRef(false);
  const [realtimeReconnectEpoch, setRealtimeReconnectEpoch] = useState(0);
  const lastReconnectBumpMsRef = useRef(0);
  const reconnectBackoffAttemptRef = useRef(0);
  const lastHiddenAtMsRef = useRef(0);
  const providerMountedRef = useRef(true);

  useEffect(() => {
    providerMountedRef.current = true;
    return () => {
      providerMountedRef.current = false;
    };
  }, []);

  const triggerRealtimeResync = useCallback((options?: { resetBackoff?: boolean }) => {
    if (!providerMountedRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const now = Date.now();
    const elapsed = now - lastReconnectBumpMsRef.current;
    if (options?.resetBackoff || elapsed > 45_000) {
      reconnectBackoffAttemptRef.current = 0;
    }
    const minWaitMs = Math.min(
      30_000,
      2_500 * Math.pow(2, reconnectBackoffAttemptRef.current)
    );
    if (!options?.resetBackoff && elapsed < minWaitMs) return;
    lastReconnectBumpMsRef.current = now;
    reconnectBackoffAttemptRef.current = Math.min(
      reconnectBackoffAttemptRef.current + 1,
      4
    );
    setRealtimeReconnectEpoch((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => triggerRealtimeResync({ resetBackoff: true });
    const onHeal = () => triggerRealtimeResync({ resetBackoff: true });
    const onRealtimeDrop = () => triggerRealtimeResync();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAtMsRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        const hiddenDuration = lastHiddenAtMsRef.current ? Date.now() - lastHiddenAtMsRef.current : 0;
        if (hiddenDuration >= 3000) {
          triggerRealtimeResync({ resetBackoff: true });
        }
      }
    };
    const navConn = (
      navigator as unknown as {
        connection?: {
          addEventListener?: (ev: string, fn: () => void) => void;
          removeEventListener?: (ev: string, fn: () => void) => void;
        };
      }
    )?.connection;
    let connHandoffTimer: number | null = null;
    const onConnectionChange = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (connHandoffTimer !== null) window.clearTimeout(connHandoffTimer);
      connHandoffTimer = window.setTimeout(() => {
        connHandoffTimer = null;
        triggerRealtimeResync();
      }, 450);
    };
    window.addEventListener('online', onOnline);
    navConn?.addEventListener?.('change', onConnectionChange);
    window.addEventListener(RUNTIME_HEAL_EVENT, onHeal);
    window.addEventListener(PKCHAT_REALTIME_RECONNECT_EVENT, onRealtimeDrop);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (connHandoffTimer !== null) window.clearTimeout(connHandoffTimer);
      window.removeEventListener('online', onOnline);
      navConn?.removeEventListener?.('change', onConnectionChange);
      window.removeEventListener(RUNTIME_HEAL_EVENT, onHeal);
      window.removeEventListener(PKCHAT_REALTIME_RECONNECT_EVENT, onRealtimeDrop);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [triggerRealtimeResync]);

  const isAdminUser = useMemo(() => {
    const email = (supabaseUser?.email || userAccount?.email || '').trim().toLowerCase();
    if (!email) return false;
    return OWNER_EMAILS.has(email);
  }, [supabaseUser?.email, userAccount?.email]);

  const setActiveScreen = useCallback((screen: ScreenId) => {
    setActiveScreenState(screen);
  }, []);

  const setActiveChat = useCallback((chatId: string | null, type: 'direct' | 'group' = 'direct') => {
    setActiveChatId(chatId);
    setActiveChatType(type);
  }, []);

  const clearNetworkError = useCallback(() => {
    setNetworkError(null);
  }, []);

  const knownMessageIdsRef = useRef<Set<string>>(new Set());
  const deliveredAckIdsRef = useRef<Set<string>>(new Set());
  const retryingMessageIdsRef = useRef<Set<string>>(new Set());
  const manualSignOutInProgressRef = useRef(false);
  const retryFailedMessageRef = useRef<((messageId: string) => Promise<boolean>) | null>(null);
  const lastAuthenticatedUidRef = useRef<string | null>(
    initialLocalProfile.uid !== 'pkchat_local_user' ? initialLocalProfile.uid : null
  );
  const messagesInitializedRef = useRef(false);
  const activeChatIdRef = useRef<string | null>(activeChatId);
  const activeScreenRef = useRef<ScreenId>(activeScreen);
  const [lastViewedCallsAtMs, setLastViewedCallsAtMs] = useState<number>(0);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [lastSeenByUid, setLastSeenByUid] = useState<Record<string, number>>({});
  const [chatActivities, setChatActivities] = useState<
    Record<string, { userId: string; userName?: string; activity: 'typing' | 'recording'; ts: number }>
  >({});
  const [ringingAckCallIds, setRingingAckCallIds] = useState<string[]>([]);

  const handleChatActivityEvent = useCallback((ev: ChatActivityEvent) => {
    const selfUid =
      supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
    if (!ev.chatId || !ev.userId || ev.userId === selfUid) return;
    setChatActivities((prev) => {
      if (ev.activity === 'idle') {
        const existing = prev[ev.chatId];
        if (!existing || existing.userId !== ev.userId) return prev;
        const next = { ...prev };
        delete next[ev.chatId];
        return next;
      }
      return {
        ...prev,
        [ev.chatId]: {
          userId: ev.userId,
          userName: ev.userName,
          activity: ev.activity,
          ts: ev.ts || Date.now(),
        },
      };
    });
  }, [supabaseUser?.id, userAccount?.uid, userProfile?.uid]);

  // Auto-clear stale typing / recording indicators after 5.5s of silence
  useEffect(() => {
    const keys = Object.keys(chatActivities);
    if (keys.length === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setChatActivities((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [cid, entry] of Object.entries(prev)) {
          if (now - entry.ts < 5500) {
            next[cid] = entry;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [chatActivities]);

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    activeScreenRef.current = activeScreen;
  }, [activeScreen]);

  const currentCallsSeenKey = useMemo(() => {
    const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || 'local';
    return `pkchat_calls_seen_at_${uid}`;
  }, [supabaseUser?.id, userAccount?.uid, userProfile?.uid]);

  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = Number(localStorage.getItem(currentCallsSeenKey) || '0');
        setLastViewedCallsAtMs(Number.isFinite(stored) && stored > 0 ? stored : 0);
      }
    } catch {
      setLastViewedCallsAtMs(0);
    }
  }, [currentCallsSeenKey]);

  const markMissedCallsSeen = useCallback(() => {
    const now = Date.now();
    setLastViewedCallsAtMs(now);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(currentCallsSeenKey, String(now));
      }
    } catch {
      // ignore storage errors
    }
  }, [currentCallsSeenKey]);

  useEffect(() => {
    if (activeScreen === 'audio_call' || activeScreen === 'video_call') {
      markMissedCallsSeen();
    }
  }, [activeScreen, markMissedCallsSeen]);

  const retryConnection = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSupabaseConnected(false);
      setNetworkError('Offline mode active. Queued messages will sync automatically when connected.');
      return;
    }
    try {
      await getSupabaseClient().auth.getSession();
      setSupabaseConnected(true);
      setNetworkError(null);
    } catch {
      setSupabaseConnected(false);
    }
  }, []);

  // Boot Supabase connectivity check, online auto-recovery & E2EE keypair initialization
  useEffect(() => {
    void retryConnection();
    const onOnline = () => {
      void retryConnection();
    };
    const onOffline = () => {
      setSupabaseConnected(false);
      setNetworkError('Offline mode active. Queued messages will sync automatically when connected.');
    };
    const navConn = (
      navigator as unknown as {
        connection?: {
          addEventListener?: (ev: string, fn: () => void) => void;
          removeEventListener?: (ev: string, fn: () => void) => void;
        };
      }
    )?.connection;
    let connRetryTimer: number | null = null;
    const onConnectionChange = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        onOffline();
        return;
      }
      if (connRetryTimer !== null) window.clearTimeout(connRetryTimer);
      connRetryTimer = window.setTimeout(() => {
        connRetryTimer = null;
        void retryConnection();
      }, 350);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    navConn?.addEventListener?.('change', onConnectionChange);
    getOrCreateE2eeKeyPair()
      .then(({ publicKeyBase64, fingerprint }) => {
        setE2eePubKey(publicKeyBase64);
        e2eePubKeyRef.current = publicKeyBase64;
        setE2eeFingerprint(fingerprint);
      })
      .catch(() => {});
    return () => {
      if (connRetryTimer !== null) window.clearTimeout(connRetryTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      navConn?.removeEventListener?.('change', onConnectionChange);
    };
  }, [retryConnection]);

  // Permanent Light-Blue Frosted-Glass Theme Lock (Dark mode disabled across all screens)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark');
  }, [userSettings?.theme]);

  // Pure Supabase + localStorage session hydration (zero Firebase Auth or Firestore calls)
  useEffect(() => {
    let cancelled = false;
    const savedLocal = loadLocalProfileSnapshot();
    setAuthReady(true);
    setIsLocalPreviewSession(true);
    setGmailAccessToken(null);
    setSupabaseConnected(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
    setUserAccount((prev) => ({
      uid: prev?.uid || savedLocal.uid,
      ...(prev?.phoneNumber || savedLocal.phoneNumber
        ? { phoneNumber: prev?.phoneNumber || savedLocal.phoneNumber }
        : {}),
      country: prev?.country || savedLocal.country,
      countryDialCode: prev?.countryDialCode || savedLocal.dialCode,
      phoneDiscoveryEnabled: Boolean(prev?.phoneNumber || savedLocal.phoneNumber),
      accountStatus: 'active',
    }));
    setUserAccountLoaded(true);
    setUserProfile((prev) =>
      prev || {
        uid: savedLocal.uid,
        fullName: savedLocal.fullName,
        about: savedLocal.about,
        bio: savedLocal.bio,
        statusMessage: savedLocal.statusMessage,
        avatarUrl: savedLocal.avatarUrl,
        country: savedLocal.country,
        countryCode: savedLocal.countryCode,
        preferredLanguage: savedLocal.preferredLanguage,
        preferredLanguageName: savedLocal.preferredLanguageName,
        profileVisibility: 'everyone',
        profilePhotoVisibility: 'everyone',
        aboutVisibility: 'everyone',
        blockedUserIds: [],
        onlineStatus: 'online',
      }
    );
    setContacts((prev) => (prev.length > 0 ? prev : loadLocalContacts(savedLocal.uid)));
    setDirectChats((prev) => (prev.length > 0 ? prev : loadLocalDirectChats(savedLocal.uid)));
    setMessages((prev) => (prev.length > 0 ? prev : loadLocalMessages(savedLocal.uid)));
    setCallRecords((prev) => (prev.length > 0 ? prev : loadLocalCallRecords(savedLocal.uid)));
    if (savedLocal.uid && savedLocal.uid !== 'pkchat_local_user') {
      setLocalVaultOwnerUid(savedLocal.uid);
    }
    setAdminMfaVerified(false);

    // Sync saved phone number bidirectionally with Supabase user_profiles only when authenticated
    void (async () => {
      try {
        if (!savedLocal.uid || savedLocal.uid === 'pkchat_local_user') return;
        const { data: sessionData } = await getSupabaseClient().auth.getSession();
        if (!sessionData?.session?.user?.id) return;
        const remote = await fetchPhoneProfileFromSupabase(savedLocal.uid);
        if (cancelled) return;
        if (remote?.phoneNumber && !savedLocal.phoneNumber) {
          saveLocalPhoneNumber(remote.phoneNumber);
          setUserAccount((prev) => ({
            uid: prev?.uid || savedLocal.uid,
            ...(prev || {}),
            phoneNumber: remote.phoneNumber,
            country: remote.country || prev?.country || savedLocal.country,
            countryDialCode: remote.dialCode || prev?.countryDialCode || savedLocal.dialCode,
            phoneDiscoveryEnabled: remote.discoverable !== false,
            accountStatus: 'active',
          }));
        } else if (savedLocal.phoneNumber) {
          await savePhoneProfileToSupabase({
            uid: savedLocal.uid,
            phoneNumber: savedLocal.phoneNumber,
            fullName: savedLocal.fullName,
            country: savedLocal.country,
            dialCode: savedLocal.dialCode,
            preferredLanguage: savedLocal.preferredLanguage,
            preferredLanguageName: savedLocal.preferredLanguageName,
            discoverable: true,
            updatedAtIso: new Date().toISOString(),
          });
        }
      } catch {
        // Keep localStorage profile active even if offline
      }
    })();

    // Hydrate Supabase Auth session (Email OTP or OAuth) with WhatsApp-style Session Locking
    const applySupabaseAuthUser = (sbUser: {
      id: string;
      email?: string | null;
      phone?: string | null;
      user_metadata?: Record<string, unknown>;
    } | null) => {
      if (cancelled || !sbUser) return;
      const accountSwitched =
        Boolean(lastAuthenticatedUidRef.current) && lastAuthenticatedUidRef.current !== sbUser.id;
      if (accountSwitched) {
        knownMessageIdsRef.current.clear();
        deliveredAckIdsRef.current.clear();
        clearServerIceCache();
        setMessages([]);
        setTranslations([]);
        setVoiceTranslationPendingKeys({});
        setVoiceTranslationErrors({});
        voiceTranslationInFlightRef.current.clear();
        setCallRecords([]);
        setDirectChats([]);
        setGroupChats([]);
        setContacts([]);
        setOwnStatuses([]);
        setSharedStatuses([]);
        setNotifications([]);
        setSecurityLogs([]);
        setIncomingContactRequests([]);
        setOutgoingContactRequests([]);
        setRingingAckCallIds([]);
        setActiveChatId(null);
        setActiveCallId(null);
      }
      lastAuthenticatedUidRef.current = sbUser.id;
      setLocalVaultOwnerUid(sbUser.id);
      setCryptoOwnerUid(sbUser.id);
      getOrCreateE2eeKeyPair()
        .then(({ publicKeyBase64, fingerprint }) => {
          if (cancelled) return;
          setE2eePubKey(publicKeyBase64);
          e2eePubKeyRef.current = publicKeyBase64;
          setE2eeFingerprint(fingerprint);
        })
        .catch(() => {});
      const latestLocal = loadLocalProfileSnapshot();
      const meta = sbUser.user_metadata || {};
      const cleanEmail = typeof sbUser.email === 'string' ? sbUser.email.trim().toLowerCase() : undefined;
      const resolvedPhone = latestLocal.phoneNumber || sbUser.phone || undefined;
      const hasLocalCustomName =
        Boolean(latestLocal.hasCustomName) && latestLocal.uid === sbUser.id;
      const resolvedDisplay = resolveWhatsAppStyleDisplayName({
        localName: latestLocal.uid === sbUser.id ? latestLocal.fullName : undefined,
        hasCustomName: hasLocalCustomName,
        phoneNumber: resolvedPhone,
        email: cleanEmail,
      });
      const displayName = resolvedDisplay.displayName;
      const rawAvatar = typeof meta.avatar_url === 'string'
        ? meta.avatar_url
        : typeof meta.picture === 'string'
        ? meta.picture
        : '';
      const safeAvatar =
        latestLocal.avatarUrl ||
        (rawAvatar.startsWith('https://') ? rawAvatar : '');

      // Lock session like WhatsApp so app restarts open directly into Chats until explicit Logout
      try {
        window.localStorage.setItem('pkchat_session_locked_v1', '1');
        window.localStorage.removeItem('pkchat_logged_out_v1');
      } catch {
        // Non-fatal storage restriction
      }
      setSupabaseUser({
        id: sbUser.id,
        email: cleanEmail || null,
        phone: resolvedPhone || null,
        user_metadata: sbUser.user_metadata,
      });
      setIsSessionLocked(true);
      setIsLocalPreviewSession(false);
      setAuthReady(true);

      saveLocalProfileSnapshot({
        uid: sbUser.id,
        fullName: displayName,
        hasCustomName: resolvedDisplay.hasCustomName,
        ...(resolvedPhone ? { phoneNumber: resolvedPhone } : {}),
        ...(safeAvatar ? { avatarUrl: safeAvatar } : {}),
      });

      setUserAccount((prev) => ({
        uid: sbUser.id,
        ...(prev || {}),
        ...(cleanEmail ? { email: cleanEmail, recoveryEmail: cleanEmail } : {}),
        ...(prev?.phoneNumber || resolvedPhone
          ? { phoneNumber: prev?.phoneNumber || resolvedPhone }
          : {}),
        country: prev?.country || latestLocal.country,
        countryDialCode: prev?.countryDialCode || latestLocal.dialCode,
        phoneDiscoveryEnabled: Boolean(prev?.phoneNumber || resolvedPhone),
        accountStatus: 'active',
      }));
      setUserProfile((prev) => ({
        ...(prev || {
          uid: sbUser.id,
          fullName: displayName,
          about: latestLocal.about,
          bio: latestLocal.bio,
          statusMessage: latestLocal.statusMessage,
          avatarUrl: safeAvatar,
          country: latestLocal.country,
          countryCode: latestLocal.countryCode,
          preferredLanguage: latestLocal.preferredLanguage,
          preferredLanguageName: latestLocal.preferredLanguageName,
          profileVisibility: 'everyone',
          profilePhotoVisibility: 'everyone',
          aboutVisibility: 'everyone',
          blockedUserIds: [],
          onlineStatus: 'online' as const,
        }),
        uid: sbUser.id,
        fullName: displayName,
        ...(safeAvatar ? { avatarUrl: safeAvatar } : {}),
      }));
      let seqDoneForSupabaseUser = false;
      let inActiveOnboardingFlow = false;
      try {
        seqDoneForSupabaseUser =
          window.localStorage.getItem(`pk_seq_onboarding_done_${sbUser.id}`) === '1';
        let otpFlowActive = false;
        const rawOtpFlow = window.sessionStorage.getItem('pkchat_email_otp_flow_v1');
        if (rawOtpFlow) {
          const parsedOtp = JSON.parse(rawOtpFlow) as { step?: string };
          otpFlowActive = parsedOtp?.step === 'otp' || parsedOtp?.step === 'verified';
        }
        inActiveOnboardingFlow =
          window.sessionStorage.getItem('pk_onboarding_3step_active') === '1' || otpFlowActive;
      } catch {
        // Non-fatal storage restriction
      }

      if (!inActiveOnboardingFlow && (seqDoneForSupabaseUser || Boolean(resolvedPhone))) {
        setActiveScreenState((prev) =>
          prev === 'splash' ||
          prev === 'welcome' ||
          prev === 'phone_register' ||
          prev === 'language_select'
            ? 'chat_list'
            : prev
        );
      }

      // Hydrate or auto-upsert `public.profiles` (NO email copied into profiles) on login
      void fetchProfileFromSupabase({ uid: sbUser.id, phoneNumber: resolvedPhone }).then((remote) => {
        if (cancelled) return;
        const nowIso = new Date().toISOString();
        if (!remote) {
          void saveProfileToSupabase({
            uid: sbUser.id,
            displayName,
            ...(resolvedPhone ? { phoneNumber: resolvedPhone } : {}),
            ...(safeAvatar ? { avatarUrl: safeAvatar } : {}),
            about: latestLocal.about,
            bio: latestLocal.bio,
            statusMessage: latestLocal.statusMessage,
            country: latestLocal.country,
            dialCode: latestLocal.dialCode,
            preferredLanguage: latestLocal.preferredLanguage,
            preferredLanguageName: latestLocal.preferredLanguageName,
            lastSeenIso: nowIso,
          });
          return;
        }
        const finalPhone = remote.phoneNumber || resolvedPhone;
        const finalResolvedDisplay = resolveWhatsAppStyleDisplayName({
          remoteName: remote.displayName,
          localName: latestLocal.uid === sbUser.id ? latestLocal.fullName : undefined,
          hasCustomName: hasLocalCustomName,
          phoneNumber: finalPhone,
          email: cleanEmail || remote.email,
        });
        const finalName = finalResolvedDisplay.displayName;
        const finalAvatar = remote.avatarUrl || safeAvatar;
        const finalCountry = remote.country || latestLocal.country;
        const finalLangCode = remote.preferredLanguage || latestLocal.preferredLanguage || 'en';
        const finalLangName =
          remote.preferredLanguageName || latestLocal.preferredLanguageName || 'English';
        saveLocalProfileSnapshot({
          uid: sbUser.id,
          fullName: finalName,
          hasCustomName: finalResolvedDisplay.hasCustomName,
          ...(finalPhone ? { phoneNumber: finalPhone } : {}),
          ...(finalAvatar ? { avatarUrl: finalAvatar } : {}),
          ...(remote.about !== undefined ? { about: remote.about } : {}),
          ...(remote.bio !== undefined ? { bio: remote.bio } : {}),
          ...(remote.statusMessage !== undefined ? { statusMessage: remote.statusMessage } : {}),
          ...(finalCountry ? { country: finalCountry } : {}),
          preferredLanguage: finalLangCode,
          preferredLanguageName: finalLangName,
        });
        setAppLanguageLocal(finalLangCode);
        setAppLanguageNameLocal(finalLangName);
        const hasExistingChats = messagesRef.current.some(
          (m) => !m.deleted && (m.senderId === sbUser.id || m.chatId?.includes(sbUser.id))
        );
        const isDeletedAccount =
          remote.accountDeleted === true ||
          isAccountPermanentlyDeleted({ uid: sbUser.id, email: cleanEmail || remote.email });
        const hasCompletedExistingAccount =
          !isDeletedAccount &&
          (remote.onboardingCompleted === true ||
            (Boolean(finalPhone) && Boolean(remote.displayName)) ||
            hasExistingChats);
        if (hasCompletedExistingAccount) {
          let otpFlowStillActive = false;
          try {
            const rawOtpFlow = window.sessionStorage.getItem('pkchat_email_otp_flow_v1');
            if (rawOtpFlow) {
              const parsedOtp = JSON.parse(rawOtpFlow) as { step?: string };
              otpFlowStillActive = parsedOtp?.step === 'otp' || parsedOtp?.step === 'verified';
            }
            window.localStorage.setItem(`pk_seq_onboarding_done_${sbUser.id}`, '1');
            window.sessionStorage.removeItem('pk_onboarding_3step_active');
            window.sessionStorage.removeItem('pk_old_user_iris_active');
          } catch {
            // Non-fatal storage restriction
          }
          if (!otpFlowStillActive) {
            setActiveScreenState((prev) =>
              prev === 'splash' ||
              prev === 'welcome' ||
              prev === 'phone_register' ||
              prev === 'language_select'
                ? 'chat_list'
                : prev
            );
          }
        }
        if (remote.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(remote.dateOfBirth)) {
          setUserDob(remote.dateOfBirth);
          try {
            window.localStorage.setItem('pk_user_dob', remote.dateOfBirth);
            window.localStorage.setItem('pk_user_dob_confirmed', 'true');
            window.dispatchEvent(new CustomEvent('pkchat-dob-updated', { detail: remote.dateOfBirth }));
          } catch {
            // Non-fatal
          }
        }
        setUserProfile((prev) =>
          prev
            ? {
                ...prev,
                fullName: finalName,
                ...(finalAvatar ? { avatarUrl: finalAvatar } : {}),
                ...(remote.about !== undefined ? { about: remote.about } : {}),
                ...(remote.bio !== undefined ? { bio: remote.bio } : {}),
                ...(remote.statusMessage !== undefined ? { statusMessage: remote.statusMessage } : {}),
                ...(finalCountry ? { country: finalCountry } : {}),
                preferredLanguage: finalLangCode,
                preferredLanguageName: finalLangName,
              }
            : prev
        );
        setLanguagePref((prev) =>
          prev
            ? {
                ...prev,
                primaryLanguage: finalLangCode,
                primaryLanguageName: finalLangName,
              }
            : {
                userId: sbUser.id,
                primaryLanguage: finalLangCode,
                primaryLanguageName: finalLangName,
                autoDetect: true,
                preserveOriginal: true,
                defaultViewMode: 'bilingual',
                voiceTranslationEnabled: true,
                ttsVoice: 'Kore',
              }
        );
        if (finalPhone || cleanEmail) {
          setUserAccount((prev) =>
            prev
              ? {
                  ...prev,
                  ...(cleanEmail ? { email: cleanEmail, recoveryEmail: cleanEmail } : {}),
                  ...(finalPhone ? { phoneNumber: finalPhone, phoneDiscoveryEnabled: true } : {}),
                }
              : prev
          );
        }
        // Always refresh `last_seen` and backfill phone/avatar (never email) into `public.profiles`
        void saveProfileToSupabase({
          uid: sbUser.id,
          displayName: finalName,
          ...(finalPhone ? { phoneNumber: finalPhone } : {}),
          ...(finalAvatar ? { avatarUrl: finalAvatar } : {}),
          ...(finalCountry ? { country: finalCountry } : {}),
          preferredLanguage: finalLangCode,
          preferredLanguageName: finalLangName,
          lastSeenIso: nowIso,
        });
      });
    };

    const sbClient = getSupabaseClient();
    const authBootFallback = window.setTimeout(() => {
      if (!cancelled) setAuthReady(true);
    }, 1200);

    void sbClient.auth
      .getSession()
      .then(({ data }) => {
        window.clearTimeout(authBootFallback);
        if (cancelled) return;
        if (data?.session?.user && isAccessTokenForCurrentProject(data.session.access_token)) {
          applySupabaseAuthUser(data.session.user);
        } else {
          if (data?.session?.access_token && !isAccessTokenForCurrentProject(data.session.access_token)) {
            console.warn('[PKCHAT Auth] Clearing cached session from a previous Supabase project.');
            void sbClient.auth.signOut({ scope: 'local' }).catch(() => {});
          }
          setAuthReady(true);
          try {
            const locked = window.localStorage.getItem('pkchat_session_locked_v1') === '1';
            const loggedOut = window.localStorage.getItem('pkchat_logged_out_v1') === '1';
            if (!locked || loggedOut) {
              setIsLocalPreviewSession(false);
              setActiveScreenState((prev) =>
                prev === 'disaster_alerts' || prev === 'help_support' ? prev : 'welcome'
              );
            }
          } catch {
            // keep current state
          }
        }
      })
      .catch(() => {
        window.clearTimeout(authBootFallback);
        if (!cancelled) setAuthReady(true);
      });

    if (typeof window !== 'undefined' && window.location) {
      const search = new URLSearchParams(window.location.search || '');
      const hash = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
      const cbError = search.get('error') || hash.get('error');
      const cbCode = search.get('error_code') || hash.get('error_code');
      const cbDesc = search.get('error_description') || hash.get('error_description');
      let inIframe = false;
      try {
        inIframe = window.self !== window.top;
      } catch {
        inIframe = true;
      }
      if (cbError || cbCode || cbDesc) {
        console.error('[PKCHAT Auth] auth/callback error:', {
          origin: window.location.origin,
          pathname: window.location.pathname,
          inIframe,
          error: cbError,
          errorCode: cbCode,
          errorDescription: cbDesc,
        });
      } else if (search.get('code') || hash.get('access_token')) {
        console.log('[PKCHAT Auth] auth/callback token/code received:', {
          origin: window.location.origin,
          pathname: window.location.pathname,
          inIframe,
        });
      }
    }

    const { data: authSub } = sbClient.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      console.log('[PKCHAT Auth] onAuthStateChange:', event, session?.user?.id || 'no-session');
      if (session?.user) {
        if (session.access_token && !isAccessTokenForCurrentProject(session.access_token)) {
          console.warn('[PKCHAT Auth] Ignoring session event from a different Supabase project.');
          void sbClient.auth.signOut({ scope: 'local' }).catch(() => {});
          return;
        }
        if (session.access_token) {
          try {
            sbClient.realtime.setAuth(session.access_token);
          } catch {
            // ignore realtime auth sync errors
          }
        }
        applySupabaseAuthUser(session.user);
        if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
          resetAuthLoopGuardsOnSignIn();
          triggerRealtimeResync();
          const flushedCount = flushPendingActionQueue();
          if (flushedCount === 0) {
            const authFailedIds = messagesRef.current
              .filter(
                (m) =>
                  !m.deleted &&
                  m.deliveryStatus === 'failed' &&
                  m.deliveryErrorCode === 'AUTH_REQUIRED'
              )
              .map((m) => m.messageId);
            if (authFailedIds.length > 0 && retryFailedMessageRef.current) {
              console.log('[PKCHAT Auth] Auto-retrying AUTH_REQUIRED messages after auth recovery:', authFailedIds);
              authFailedIds.forEach((id) => {
                void retryFailedMessageRef.current?.(id);
              });
            }
          }
        }
      } else if (event === 'SIGNED_OUT') {
        if (manualSignOutInProgressRef.current) {
          lastAuthenticatedUidRef.current = null;
          clearLocalVaultSessionOnSignOut();
          clearServerIceCache();
          setSupabaseUser(null);
          setIsSessionLocked(false);
          setIsLocalPreviewSession(false);
        } else {
          // Preserve local app state silently on unexpected token expiry (no modal).
        }
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(authBootFallback);
      try {
        authSub?.subscription?.unsubscribe();
      } catch {
        // ignore cleanup error
      }
    };
  }, []);

  // Keep Supabase `profiles.last_seen` continuously fresh AND track real-time global online Presence
  useEffect(() => {
    const activeUid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
    if (!activeUid || activeUid === 'pkchat_local_user') return;
    const showOnline = userSettings?.lastSeenVisible !== false;

    void updateUserLastSeenInSupabase(activeUid);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void updateUserLastSeenInSupabase(activeUid);
      }
    }, 60_000);
    const onVisibility = () => {
      void updateUserLastSeenInSupabase(activeUid);
    };
    document.addEventListener('visibilitychange', onVisibility);

    let cancelled = false;
    const unsubPresence = subscribeGlobalOnlinePresenceInSupabase(
      activeUid,
      showOnline,
      ({ onlineUids, lastSeenByUid: nextLastSeen }) => {
        if (cancelled || !providerMountedRef.current) return;
        setOnlineUserIds(Array.isArray(onlineUids) ? onlineUids : []);
        if (nextLastSeen && typeof nextLastSeen === 'object') {
          setLastSeenByUid((prev) => ({ ...prev, ...nextLastSeen }));
        }
      }
    );

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      try {
        unsubPresence();
      } catch {
        // ignore cleanup error
      }
    };
  }, [supabaseUser?.id, userAccount?.uid, userProfile?.uid, userSettings?.lastSeenVisible]);

  const activeOwnerUid = useMemo(() => {
    const candidate = supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
    return candidate && candidate !== 'pkchat_local_user' ? candidate : null;
  }, [supabaseUser?.id, userAccount?.uid, userProfile?.uid]);

  // Keep per-user localStorage synced whenever messages, chats, contacts, or call history change
  useEffect(() => {
    if (isLocalPreviewSession && activeOwnerUid) {
      saveLocalMessages(messages, activeOwnerUid);
    }
  }, [activeOwnerUid, isLocalPreviewSession, messages]);

  useEffect(() => {
    if (isLocalPreviewSession && activeOwnerUid && directChats.length > 0) {
      saveLocalDirectChats(directChats, activeOwnerUid);
    }
  }, [activeOwnerUid, directChats, isLocalPreviewSession]);

  useEffect(() => {
    if (activeOwnerUid && contacts.length > 0) {
      saveLocalContacts(contacts, activeOwnerUid);
    }
  }, [activeOwnerUid, contacts]);

  useEffect(() => {
    if (activeOwnerUid && translations.length > 0) {
      saveLocalTranslations(translations, activeOwnerUid);
    }
  }, [activeOwnerUid, translations]);

  // Hydrate user-scoped local-first IndexedDB + localStorage vault whenever authenticated UID becomes ready or switches
  useEffect(() => {
    if (!activeOwnerUid) {
      setLocalVaultOwnerUid(null);
      return;
    }
    let cancelled = false;
    setLocalVaultOwnerUid(activeOwnerUid);
    const normalizeHydratedMsgs = (items: ChatMessage[]): ChatMessage[] => {
      const now = Date.now();
      return items.map((m) => {
        if (m.deliveryStatus !== 'sending') return m;
        const ts = typeof m.createdAt === 'string' ? Date.parse(m.createdAt) || 0 : 0;
        if (ts > 0 && now - ts < 15_000) return m;
        return {
          ...m,
          deliveryStatus: 'failed',
          deliveryErrorCode: m.deliveryErrorCode || 'INTERRUPTED',
          deliveryError: m.deliveryError || 'Previous send was interrupted. Tap Retry.',
        };
      });
    };

    const localStoredMsgs = normalizeHydratedMsgs(loadLocalMessages(activeOwnerUid));
    if (localStoredMsgs.length > 0) {
      localStoredMsgs.forEach((m) => {
        if (m.messageId) knownMessageIdsRef.current.add(m.messageId);
      });
      setMessages((prev) => mergeMessageListsSafely(localStoredMsgs, prev));
    }
    const localStoredCalls = loadLocalCallRecords(activeOwnerUid);
    if (localStoredCalls.length > 0) {
      setCallRecords((prev) => mergeCallRecordLists(prev, localStoredCalls, 40));
    }
    const localStoredContacts = loadLocalContacts(activeOwnerUid);
    if (localStoredContacts.length > 0) {
      setContacts((prev) => (prev.length > 0 ? prev : localStoredContacts));
    }
    const localStoredChats = loadLocalDirectChats(activeOwnerUid);
    if (localStoredChats.length > 0) {
      setDirectChats((prev) => (prev.length > 0 ? prev : localStoredChats));
    }
    const localStoredTranslations = loadLocalTranslations(activeOwnerUid);
    if (localStoredTranslations.length > 0) {
      setTranslations((prev) => {
        if (prev.length === 0) return localStoredTranslations;
        const map = new Map<string, TranslatedMessage>();
        for (const item of localStoredTranslations) {
          map.set(getVoiceTranslationCacheKey(item.messageId, item.targetLanguage), item);
        }
        for (const item of prev) {
          map.set(getVoiceTranslationCacheKey(item.messageId, item.targetLanguage), item);
        }
        return Array.from(map.values());
      });
    }
    try {
      const emgKey = getEmergencyContactsStorageKey(activeOwnerUid);
      const emgRaw = emgKey ? localStorage.getItem(emgKey) : null;
      if (emgRaw) {
        const parsedEmg = JSON.parse(emgRaw) as unknown;
        if (Array.isArray(parsedEmg)) {
          setEmergencyContacts(parsedEmg as EmergencyContact[]);
        }
      }
    } catch {
      // ignore storage errors
    }

    void loadLocalFirstMessages(undefined, activeOwnerUid).then((localMsgs) => {
      if (cancelled || localMsgs.length === 0) return;
      const recovered = normalizeHydratedMsgs(localMsgs);
      recovered.forEach((m) => {
        if (m.messageId) knownMessageIdsRef.current.add(m.messageId);
      });
      setMessages((prev) => mergeMessageListsSafely(recovered, prev));
    });
    void loadLocalFirstCalls(activeOwnerUid).then((localCalls) => {
      if (cancelled || localCalls.length === 0) return;
      setCallRecords((prev) => mergeCallRecordLists(prev, localCalls, 40));
    });
    const onBackupRestored = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          ownerUid?: string;
          restoredMessages?: ChatMessage[];
          restoredCalls?: CallRecord[];
          unhiddenDeletedForMeIds?: string[];
        }>
      ).detail;
      if (!detail) return;
      if (detail.ownerUid && activeOwnerUid && detail.ownerUid !== activeOwnerUid) {
        return;
      }
      if (Array.isArray(detail.restoredMessages) && detail.restoredMessages.length > 0) {
        detail.restoredMessages.forEach((m) => {
          if (m?.messageId) knownMessageIdsRef.current.add(m.messageId);
        });
        setMessages((prev) => mergeMessageListsSafely(prev, detail.restoredMessages!));
      }
      if (Array.isArray(detail.restoredCalls) && detail.restoredCalls.length > 0) {
        setCallRecords((prev) => mergeCallRecordLists(prev, detail.restoredCalls!, 100));
      }
      if (Array.isArray(detail.unhiddenDeletedForMeIds) && detail.unhiddenDeletedForMeIds.length > 0) {
        const unhideSet = new Set(detail.unhiddenDeletedForMeIds);
        setDeletedForMeIds((prev) => prev.filter((id) => !unhideSet.has(id)));
      }
    };
    window.addEventListener(PK_BACKUP_RESTORED_EVENT, onBackupRestored);

    return () => {
      cancelled = true;
      window.removeEventListener(PK_BACKUP_RESTORED_EVENT, onBackupRestored);
    };
  }, [activeOwnerUid]);

  useEffect(() => {
    if (!activeOwnerUid) return;
    saveLocalCallRecords(callRecords, activeOwnerUid);
    // Persist every call record locally first; delete temporary server row ONLY for terminal calls after ACK
    callRecords.forEach((call) => {
      if (!call?.callId) return;
      if (call.status === 'ended' || call.status === 'declined' || call.status === 'missed') {
        void persistCallAndAckCleanup({
          call,
          cleanupServerCall: (callId, status, ackConfirmed) =>
            deleteTemporaryCompletedCallFromSupabase({ callId, status, ackConfirmed }),
        });
      } else {
        void saveLocalFirstCall(call);
      }
    });
  }, [activeOwnerUid, callRecords]);

  // Dedicated incoming & active call signaling listener over Supabase Realtime + `calls` table (zero Firebase calls)
  useEffect(() => {
    const authUid = supabaseUser?.id;
    if (!authUid || authUid === 'pkchat_local_user') return;
    const uid = authUid;
    const ownPhone = userAccount?.phoneNumber || pendingPhoneRef.current || undefined;
    let cancelled = false;

    void fetchRecentCallsFromSupabase(uid, ownPhone).then((remoteCalls) => {
      if (cancelled || remoteCalls.length === 0) return;
      remoteCalls.forEach((c) => {
        void saveLocalFirstCall(c);
      });
      setCallRecords((prev) => mergeCallRecordLists(prev, remoteCalls, 40));
    });

    const unsubSupabaseCalls = subscribeUserCallSignalsFromSupabase(
      uid,
      (event, payload, incomingCall) => {
        if (cancelled || !providerMountedRef.current) return;
        if (event === 'call-ringing-ack' && payload?.callId) {
          setRingingAckCallIds((prev) =>
            prev.includes(payload.callId) ? prev : [...prev.slice(-24), payload.callId]
          );
          return;
        }
        if (!incomingCall) return;
        void saveLocalFirstCall(incomingCall);
        setCallRecords((prev) => mergeCallRecordLists(prev, [incomingCall], 40));
        // Receiver device confirms receipt immediately so caller transitions from "Calling..." -> "Ringing..."
        if (
          (event === 'incoming-call' || incomingCall.status === 'ringing') &&
          incomingCall.callerId &&
          incomingCall.callerId !== uid &&
          uid !== 'pkchat_local_user'
        ) {
          void broadcastCallRingingAckWithRetry({
            callId: incomingCall.callId,
            senderId: uid,
            callerId: incomingCall.callerId,
            participantIds: incomingCall.participantIds,
            callType: incomingCall.callType,
          }).catch(() => {});
        }
      },
      { phoneNumber: ownPhone }
    );

    const sbClient = getSupabaseClient();
    const recordRingingAck = (callId: string) => {
      if (!callId) return;
      setRingingAckCallIds((prev) =>
        prev.includes(callId) ? prev : [...prev.slice(-24), callId]
      );
    };

    const handleRealtimeCallRow = (rawRow: Record<string, unknown> | null | undefined) => {
      if (cancelled || !providerMountedRef.current || !rawRow || typeof rawRow !== 'object') return;
      const callId = String(rawRow.call_id || rawRow.id || '').trim();
      if (!callId) return;
      if (rawRow.ringing_ack === true || rawRow.status === 'ringing_ack') {
        recordRingingAck(callId);
      }
      const mapped = mapSupabaseRowToCallRecord(
        rawRow as unknown as Parameters<typeof mapSupabaseRowToCallRecord>[0]
      );
      if (!mapped) return;
      void saveLocalFirstCall(mapped);
      setCallRecords((prev) => mergeCallRecordLists(prev, [mapped], 40));
      if (
        mapped.status === 'ringing' &&
        mapped.callerId &&
        mapped.callerId !== uid
      ) {
        void broadcastCallRingingAckWithRetry({
          callId: mapped.callId,
          senderId: uid,
          callerId: mapped.callerId,
          participantIds: mapped.participantIds,
          callType: mapped.callType,
        }).catch(() => {});
      }
    };

    // Dedicated postgres_changes subscription on public.calls (INSERT + UPDATE) with automatic resubscribe
    let dbCallsChannel: ReturnType<typeof sbClient.channel> | null = null;
    let resubscribeTimer: number | null = null;
    let resubscribeAttempt = 0;

    const mountDbCallsSubscription = () => {
      if (cancelled || !providerMountedRef.current) return;
      if (dbCallsChannel) {
        try {
          void sbClient.removeChannel(dbCallsChannel);
        } catch {
          // ignore cleanup error
        }
        dbCallsChannel = null;
      }
      const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_');
      const channel = sbClient
        .channel(`pkchat_calls_db_${safeUid}_${Date.now()}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'calls',
            filter: `callee_id=eq.${uid}`,
          },
          (payload) => handleRealtimeCallRow(payload.new as Record<string, unknown>)
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'calls',
            filter: `callee_id=eq.${uid}`,
          },
          (payload) => handleRealtimeCallRow(payload.new as Record<string, unknown>)
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'calls',
            filter: `caller_id=eq.${uid}`,
          },
          (payload) => handleRealtimeCallRow(payload.new as Record<string, unknown>)
        )
        .subscribe((status) => {
          if (cancelled || !providerMountedRef.current) return;
          if (status === 'SUBSCRIBED') {
            resubscribeAttempt = 0;
            return;
          }
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (resubscribeTimer !== null) return;
            resubscribeAttempt = Math.min(resubscribeAttempt + 1, 5);
            const delayMs = Math.min(5000, 1500 * resubscribeAttempt);
            resubscribeTimer = window.setTimeout(() => {
              resubscribeTimer = null;
              mountDbCallsSubscription();
            }, delayMs);
          }
        });
      dbCallsChannel = channel;
    };

    mountDbCallsSubscription();

    // 2-second polling fallback while the app/session is active so missed Realtime events still open the incoming call screen
    let pollInFlight = false;
    const pollRemoteCallsNow = (forceIgnoreVisibility = false) => {
      if (cancelled || !providerMountedRef.current || pollInFlight) return;
      if (
        !forceIgnoreVisibility &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      pollInFlight = true;
      void (async () => {
        try {
          const remoteCalls = await fetchRecentCallsFromSupabase(uid, ownPhone, 15);
          if (!cancelled && remoteCalls.length > 0) {
            remoteCalls.forEach((c) => {
              void saveLocalFirstCall(c);
            });
            setCallRecords((prev) => mergeCallRecordLists(prev, remoteCalls, 40));
          }
          // Also check ringing_ack flag for outgoing ringing calls (gracefully skipped if column doesn't exist)
          const { data: ackRows, error: ackErr } = await sbClient
            .from('calls')
            .select('call_id,status,ringing_ack')
            .eq('caller_id', uid)
            .eq('status', 'ringing')
            .eq('ringing_ack', true)
            .limit(5);
          if (!ackErr && Array.isArray(ackRows)) {
            ackRows.forEach((r) => {
              const cid = String((r as { call_id?: string }).call_id || '').trim();
              if (cid) recordRingingAck(cid);
            });
          }
        } catch {
          // Non-fatal: retry on next 2s interval
        } finally {
          pollInFlight = false;
        }
      })();
    };

    const pollCallsTimer = window.setInterval(() => {
      pollRemoteCallsNow(false);
    }, 2000);

    // Immediately re-verify incoming listener + poll when any call closes (hangup / decline / missed / remote end)
    // so a second call from phone to Chromebook opens immediately without waiting or hitting a stale channel.
    const onCallSessionClosed = (ev: Event) => {
      if (cancelled || !providerMountedRef.current) return;
      const detail = (
        ev as CustomEvent<{ callId?: string | null; reason?: string }>
      ).detail;
      const closedId = (detail?.callId || '').trim();
      const closedStatus: CallRecord['status'] =
        detail?.reason === 'declined'
          ? 'declined'
          : detail?.reason === 'missed'
            ? 'missed'
            : 'ended';
      if (closedId) {
        setActiveCallId((prev) => (prev === closedId ? null : prev));
        setCallRecords((prev) =>
          prev.map((rec) =>
            rec.callId === closedId && (rec.status === 'ringing' || rec.status === 'active')
              ? { ...rec, status: closedStatus, updatedAt: new Date().toISOString() }
              : rec
          )
        );
      } else {
        setActiveCallId(null);
      }
      const chState = (dbCallsChannel as { state?: string } | null)?.state;
      if (!dbCallsChannel || chState !== 'joined') {
        resubscribeAttempt = 0;
        mountDbCallsSubscription();
      }
      pollRemoteCallsNow(true);
    };
    window.addEventListener('pkchat-call-session-closed', onCallSessionClosed);

    return () => {
      cancelled = true;
      window.removeEventListener('pkchat-call-session-closed', onCallSessionClosed);
      window.clearInterval(pollCallsTimer);
      if (resubscribeTimer !== null) {
        window.clearTimeout(resubscribeTimer);
        resubscribeTimer = null;
      }
      if (dbCallsChannel) {
        try {
          void sbClient.removeChannel(dbCallsChannel);
        } catch {
          // ignore cleanup error
        }
        dbCallsChannel = null;
      }
      try {
        unsubSupabaseCalls();
      } catch {
        // ignore cleanup error
      }
    };
  }, [realtimeReconnectEpoch, supabaseUser?.id, userAccount?.phoneNumber, userAccount?.uid, userProfile?.uid]);

  // Step 4: Apply remote Edit & Delete-for-Everyone mutations across both sides using the exact same messageId
  // (works even if already read AND even if the temporary server row was pruned after Step 3 ACK).
  const handleRemoteMessageMutation = useCallback((ev: MessageMutationEvent) => {
    const cleanMsgId = String(ev?.messageId || '').trim();
    if (!cleanMsgId) return;

    if (ev.action === 'delete_for_everyone') {
      const deletedAtMs =
        typeof ev.deletedAtMs === 'number' && Number.isFinite(ev.deletedAtMs)
          ? ev.deletedAtMs
          : Date.now();
      setMessages((prev) =>
        prev.map((m) => {
          if (m.messageId !== cleanMsgId) return m;
          secureShredMediaObjectUrl(m.mediaPreviewData);
          return {
            ...m,
            deleted: true,
            deletedForEveryone: true,
            deletedAtMs,
            originalText: 'This message was deleted',
            encryptedPayload: '',
            mediaPreviewData: '',
            mediaName: '',
            updatedAt: new Date(deletedAtMs).toISOString(),
          };
        })
      );
      if (ev.chatId) {
        void deleteMessageForEveryoneInRtdb(ev.chatId, cleanMsgId);
      }
      void applyLocalDeleteForEveryone({
        messageId: cleanMsgId,
        chatId: ev.chatId,
        deletedAtMs,
      });
      return;
    }

    if (ev.action === 'edit') {
      const cleanText = String(ev.newText || '').trim().slice(0, 4000);
      if (!cleanText) return;
      const editedAtMs =
        typeof ev.editedAtMs === 'number' && Number.isFinite(ev.editedAtMs)
          ? ev.editedAtMs
          : Date.now();
      setMessages((prev) =>
        prev.map((m) => {
          if (m.messageId !== cleanMsgId || m.deleted || m.deletedForEveryone) return m;
          return {
            ...m,
            originalText: cleanText,
            edited: true,
            editedAtMs,
            updatedAt: new Date(editedAtMs).toISOString(),
          };
        })
      );
      if (ev.chatId) {
        void editMessageInRtdb(ev.chatId, cleanMsgId, cleanText);
      }
      void applyLocalMessageEdit({
        messageId: cleanMsgId,
        chatId: ev.chatId,
        newText: cleanText,
        editedAtMs,
      });
    }
  }, []);

  // Global Supabase Realtime message listener across ALL user chats (notifications + unread counts + delivery acks + live typing/recording + edit/delete sync)
  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
    if (!uid || uid === 'pkchat_local_user') return;
    let cancelled = false;

    const acknowledgeDeliveryIfNeeded = (msg: ChatMessage) => {
      if (!msg.messageId || msg.deleted || !msg.senderId || msg.senderId === uid) return;
      if (Array.isArray(msg.deliveredTo) && msg.deliveredTo.includes(uid)) {
        void saveLocalFirstMessage(msg);
        return;
      }
      if (deliveredAckIdsRef.current.has(msg.messageId)) return;
      deliveredAckIdsRef.current.add(msg.messageId);
      const nextDelivered = Array.from(new Set([...(msg.deliveredTo || []), uid])).slice(0, 50);
      // Keep the row in public.messages after saving locally so delivered_to and read_by
      // UPDATE receipts persist across two devices and page refreshes without triggering DELETE.
      void persistMessageAndAckCleanup({
        message: msg,
        receiverUid: uid,
        emitDeliveryAck: () =>
          markMessageDeliveredInSupabase({
            chatId: msg.chatId,
            messageId: msg.messageId,
            senderId: msg.senderId,
            deliveredTo: nextDelivered,
            readBy: msg.readBy || [],
          }),
        cleanupServerRecord: async () => false,
      });
    };

    const triggerIncomingMessageAlert = (incomingMsg: ChatMessage) => {
      if (!incomingMsg.messageId) return;
      if (knownMessageIdsRef.current.has(incomingMsg.messageId)) return;
      knownMessageIdsRef.current.add(incomingMsg.messageId);

      if (incomingMsg.deleted || !incomingMsg.senderId || incomingMsg.senderId === uid) return;

      const ackMeta = parseSosAcknowledgementChatMessage(incomingMsg.originalText || '');
      if (ackMeta && ackMeta.alertId) {
        acknowledgedRelayAlertsRef.current.add(ackMeta.alertId);
        relayTimersRef.current.forEach((tId) => window.clearTimeout(tId));
        relayTimersRef.current = [];
        setSosRelayStatus((prev) => {
          if (!prev || prev.alertId !== ackMeta.alertId) return prev;
          return {
            ...prev,
            acknowledgedBy: ackMeta.responderName,
            acknowledgedAt: Date.now(),
            steps: prev.steps.map((s) =>
              s.contactName.toLowerCase() === ackMeta.responderName.toLowerCase() ||
              s.status === 'delivered' ||
              s.status === 'sending'
                ? { ...s, status: 'acknowledged', acknowledgedAt: Date.now(), note: 'Acknowledged receipt' }
                : s
            ),
          };
        });
      }

      const isActivelyViewingThread =
        activeChatIdRef.current === incomingMsg.chatId &&
        (activeScreenRef.current === 'individual_chat' || activeScreenRef.current === 'group_chat') &&
        (typeof document === 'undefined' || !document.hidden);

      const emergencySosMeta = parseSosEmergencyChatMessage(incomingMsg.originalText || '');
      const sirenMeta = !emergencySosMeta ? parseSosSirenChatPayload(incomingMsg.originalText || '') : null;
      const incomingAlertId = emergencySosMeta?.alertId || sirenMeta?.alertId || '';

      if (incomingAlertId && !seenSirenIdsRef.current.has(incomingAlertId) && !isSosAlertAcknowledged(incomingAlertId)) {
        seenSirenIdsRef.current.add(incomingAlertId);
        const resolvedSenderName =
          emergencySosMeta?.senderName ||
          sirenMeta?.senderName ||
          incomingMsg.senderName ||
          'Emergency Contact';
        const resolvedPhone = emergencySosMeta?.senderPhone || sirenMeta?.senderPhone || '';
        const resolvedTs = emergencySosMeta?.timestampIso || sirenMeta?.timestampIso || new Date().toISOString();
        const resolvedLat = emergencySosMeta?.lat ?? sirenMeta?.latitude;
        const resolvedLng = emergencySosMeta?.lng ?? sirenMeta?.longitude;

        if (isActivelyViewingThread) {
          // Recipient is already viewing this exact SOS thread -> log receipt immediately, no unread alarm
          recordSosReceiptAcknowledgement({
            alertId: incomingAlertId,
            acknowledgedBy: userProfile?.fullName || uid,
            acknowledgedAt: Date.now(),
            chatId: incomingMsg.chatId,
            action: 'opened_message',
          });
          void updateSosAlertInSupabase(incomingAlertId, {
            acknowledgedBy: userProfile?.fullName || uid,
            acknowledgedAtIso: new Date().toISOString(),
          }).catch(() => {});
          return;
        }

        const payload: EmergencySirenAlertPayload = {
          alertId: incomingAlertId,
          senderUid: incomingMsg.senderId,
          senderName: resolvedSenderName,
          senderPhone: resolvedPhone || undefined,
          urgentMessage: SOS_URGENT_PROTECTION_MESSAGE,
          timestampIso: resolvedTs,
          chatId: incomingMsg.chatId,
          relayStep: emergencySosMeta?.relayStep,
          liveTrackingUrl: emergencySosMeta?.liveTrackingUrl,
          unreadAlarmPending: true,
          latitude: typeof resolvedLat === 'number' ? resolvedLat : undefined,
          longitude: typeof resolvedLng === 'number' ? resolvedLng : undefined,
          accuracyMeters: sirenMeta?.accuracyMeters,
          recipientUids: [uid],
          recipientPhones: resolvedPhone ? [resolvedPhone] : [],
          createdAtMs: Date.now(),
          mode: sirenMeta ? 'urgent_siren' : 'quick_tap',
        };
        setIncomingSosSiren(payload);

        // Emergency-only Unread Alarm (10s to 1 min): if recipient does not open within 10s,
        // trigger distinct emergency alarm inside PKCHAT (bypasses DND/muted notifications) and re-alert at 30s & 55s.
        const fireUnreadEmergencyAlarm = () => {
          const alreadyOpened =
            isSosAlertAcknowledged(incomingAlertId) ||
            (activeChatIdRef.current === incomingMsg.chatId &&
              (activeScreenRef.current === 'individual_chat' || activeScreenRef.current === 'group_chat') &&
              (typeof document === 'undefined' || !document.hidden));
          if (alreadyOpened) {
            const timers = unreadSosAlarmTimersRef.current.get(incomingAlertId) || [];
            timers.forEach((tId) => window.clearTimeout(tId));
            unreadSosAlarmTimersRef.current.delete(incomingAlertId);
            return;
          }
          startUrgentSosSiren();
          try {
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
              navigator.vibrate([450, 180, 450, 180, 600]);
            }
            if (
              typeof window !== 'undefined' &&
              'Notification' in window &&
              Notification.permission === 'granted'
            ) {
              const notif = new Notification(`🚨 SOS EMERGENCY: ${resolvedSenderName}`, {
                body: `${SOS_URGENT_PROTECTION_MESSAGE}${resolvedPhone ? ` · Call ${resolvedPhone}` : ''}`,
                icon: '/icon-192.png',
                badge: '/icon-192.png',
                tag: `pkchat-sos-${incomingAlertId}`,
                requireInteraction: true,
              });
              notif.onclick = () => {
                window.focus();
                stopUrgentSosSiren();
                setActiveChatId(incomingMsg.chatId);
                setActiveChatType('direct');
                setActiveScreenState('individual_chat');
              };
            }
          } catch {
            // Non-fatal within browser permission limits
          }
        };

        // Schedule unread alarm strictly within 10s to 1 min window (10s initial, 30s & 55s follow-ups if still unread)
        const existingTimers = unreadSosAlarmTimersRef.current.get(incomingAlertId) || [];
        existingTimers.forEach((tId) => window.clearTimeout(tId));
        const t10 = window.setTimeout(fireUnreadEmergencyAlarm, 10_000);
        const t30 = window.setTimeout(fireUnreadEmergencyAlarm, 30_000);
        const t55 = window.setTimeout(fireUnreadEmergencyAlarm, 55_000);
        unreadSosAlarmTimersRef.current.set(incomingAlertId, [t10, t30, t55]);
        if (sirenMeta) {
          startUrgentSosSiren();
        }
        return;
      }

      if (!isActivelyViewingThread) {
        playNotificationTone(incomingMsg.chatType === 'group' ? 'group_message' : 'direct_message');
        try {
          if (
            typeof window !== 'undefined' &&
            'Notification' in window &&
            Notification.permission === 'granted'
          ) {
            const previewBody =
              incomingMsg.messageType === 'voice'
                ? 'Voice message'
                : incomingMsg.messageType === 'image'
                ? 'Photo'
                : incomingMsg.messageType === 'video'
                ? 'Video'
                : incomingMsg.messageType === 'document'
                ? incomingMsg.mediaName || 'Document'
                : (incomingMsg.originalText || 'New message').slice(0, 120);
            const notif = new Notification(incomingMsg.senderName || 'PK Chat', {
              body: previewBody,
              icon: '/icon-192.png',
              badge: '/icon-192.png',
              tag: `pkchat-msg-${incomingMsg.chatId}`,
            });
            notif.onclick = () => {
              try {
                window.focus();
                setActiveChatId(incomingMsg.chatId);
                setActiveChatType(incomingMsg.chatType === 'group' ? 'group' : 'direct');
                setActiveScreenState(incomingMsg.chatType === 'group' ? 'group_chat' : 'individual_chat');
                notif.close();
              } catch {
                // ignore focus errors
              }
            };
          }
        } catch {
          // Non-fatal in environments restricting Notification constructor
        }
      }
    };

    // Silently publish ONLY our ECDH P-256 public key to public.user_keys (private key stays local).
    void publishIdentityPublicKeyToSupabase(uid);

    const pickFallbackPlainText = (m: ChatMessage): string => {
      const candidates = [m.decryptedText, m.content, m.text, m.body, m.message, m.originalText];
      for (const value of candidates) {
        const clean = sanitizeVisibleChatText(value);
        if (clean.trim().length > 0) return clean;
      }
      return '';
    };

    const pickCiphertextCandidate = (m: ChatMessage): string => {
      if (typeof m.encryptedPayload === 'string' && m.encryptedPayload.trim().length > 0) {
        return m.encryptedPayload.trim();
      }
      const candidates = [m.content, m.text, m.body, m.message, m.originalText];
      for (const value of candidates) {
        if (isEncryptedEnvelopeText(value)) return value!.trim();
      }
      return '';
    };

    const hasLocationPayload = (m: ChatMessage): boolean => {
      const meta = m.metadata && typeof m.metadata === 'object' ? m.metadata : undefined;
      return Boolean(
        m.messageType === 'location' ||
          m.msgType === 'location' ||
          (typeof m.lat === 'number' && Number.isFinite(m.lat) && typeof m.lng === 'number' && Number.isFinite(m.lng)) ||
          (meta && typeof meta.lat === 'number' && typeof meta.lng === 'number') ||
          (typeof m.originalText === 'string' && m.originalText.trim().startsWith('[PK_LOC|'))
      );
    };

    const decryptIncomingClientSide = async (rawMsg: ChatMessage): Promise<ChatMessage> => {
      const existingRawText = pickFallbackPlainText(rawMsg);
      if (hasLocationPayload(rawMsg)) {
        return {
          ...rawMsg,
          messageType: 'location',
          originalText: existingRawText,
          e2eeEnabled: false,
        };
      }
      const cipherText = pickCiphertextCandidate(rawMsg);
      if (!cipherText) {
        return existingRawText && rawMsg.originalText !== existingRawText
          ? { ...rawMsg, originalText: existingRawText }
          : rawMsg;
      }
      if (uid && uid !== 'pkchat_local_user') setCryptoOwnerUid(uid);
      const peerUid = (rawMsg.participantIds || []).find((p) => p && p !== uid);
      const dirPubKey = peerUid
        ? directoryProfiles.find((p) => p.uid === peerUid)?.e2eePublicKey
        : undefined;
      const failKey = `${rawMsg.messageId}|${peerUid || 'self'}|${dirPubKey ? 'd1' : 'd0'}`;
      if (
        isMessageDecryptUnrecoverable(rawMsg.chatId, rawMsg.messageId) ||
        shouldSkipFailedDecryptRetry(failKey)
      ) {
        const fallbackDisplay = existingRawText || ENCRYPTED_FALLBACK_PLACEHOLDER;
        return {
          ...rawMsg,
          originalText: fallbackDisplay,
          content: fallbackDisplay,
          text: fallbackDisplay,
          body: fallbackDisplay,
          message: fallbackDisplay,
          encryptedPayload: cipherText,
          e2eeEnabled: true,
        };
      }
      const attemptDecrypt = async (forceRefreshPeerKey: boolean) => {
        const remoteKey = peerUid
          ? await fetchPeerPublicKeyFromSupabase(peerUid, forceRefreshPeerKey)
          : null;
        const peerPubKey = remoteKey?.publicKeyBase64 || dirPubKey;
        return decryptE2eeMessageEnvelope({
          encryptedPayload: cipherText,
          iv: rawMsg.iv,
          chatId: rawMsg.chatId,
          peerPublicKeyBase64: peerPubKey,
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
        failedDecryptMessageKeys.delete(failKey);
        const decryptedSafe = sanitizeVisibleChatText(decrypted.text);
        const resolvedText =
          decryptedSafe.trim().length > 0 ? decryptedSafe : existingRawText;
        return {
          ...rawMsg,
          originalText: resolvedText,
          ...(resolvedText
            ? { content: resolvedText, text: resolvedText, body: resolvedText, message: resolvedText }
            : {}),
          ...(decryptedSafe.trim().length > 0 ? { decryptedText: decryptedSafe } : {}),
          ...(decrypted.mediaName ? { mediaName: decrypted.mediaName } : {}),
          ...(decrypted.mediaMimeType ? { mediaMimeType: decrypted.mediaMimeType } : {}),
          ...(typeof decrypted.mediaSize === 'number' ? { mediaSize: decrypted.mediaSize } : {}),
          ...(typeof decrypted.mediaDuration === 'number'
            ? { mediaDuration: decrypted.mediaDuration }
            : {}),
          ...(decrypted.thumbnailUrl ? { thumbnailUrl: decrypted.thumbnailUrl } : {}),
          ...(decrypted.replyToText ? { replyToText: decrypted.replyToText } : {}),
          encryptedPayload: cipherText,
          e2eeEnabled: true,
        };
      } catch (decErr) {
        const reason = getDecryptErrorReason(decErr);
        recordFailedDecrypt(failKey, 'Incoming decrypt failed', {
          messageId: rawMsg.messageId,
          chatId: rawMsg.chatId,
          reason,
          hasIv: Boolean(rawMsg.iv),
        });
        const fallbackDisplay = existingRawText || ENCRYPTED_FALLBACK_PLACEHOLDER;
        // Never fall back to raw ciphertext on decrypt failure
        return {
          ...rawMsg,
          originalText: fallbackDisplay,
          content: fallbackDisplay,
          text: fallbackDisplay,
          body: fallbackDisplay,
          message: fallbackDisplay,
          encryptedPayload: cipherText,
          e2eeEnabled: true,
        };
      }
    };

    void fetchRecentUserMessagesFromSupabase(uid, 150).then(async (remoteMsgs) => {
      if (cancelled || remoteMsgs.length === 0) return;
      const decryptedMsgs = await Promise.all(remoteMsgs.map((m) => decryptIncomingClientSide(m)));
      if (cancelled) return;
      decryptedMsgs.forEach((m) => {
        if (m.messageId) knownMessageIdsRef.current.add(m.messageId);
        acknowledgeDeliveryIfNeeded(m);
      });
      setMessages((prev) => mergeMessageListsSafely(prev, decryptedMsgs));
    });

    const unsubAllChats = subscribeAllUserMessagesFromSupabase(
      uid,
      (incomingMsg) => {
        if (cancelled || !providerMountedRef.current || !incomingMsg) return;
        acknowledgeDeliveryIfNeeded(incomingMsg);
        void decryptIncomingClientSide(incomingMsg).then((resolvedIncoming) => {
          if (cancelled || !providerMountedRef.current) return;
          triggerIncomingMessageAlert(resolvedIncoming);
          const incomingDelivered = Array.isArray(resolvedIncoming.deliveredTo)
            ? resolvedIncoming.deliveredTo
            : [];
          const normalizedIncoming: ChatMessage =
            resolvedIncoming.senderId && resolvedIncoming.senderId !== uid && !incomingDelivered.includes(uid)
              ? {
                  ...resolvedIncoming,
                  deliveredTo: Array.from(new Set([...incomingDelivered, uid])),
                }
              : resolvedIncoming;
          setMessages((prev) =>
            prev.some((m) => m && m.messageId === normalizedIncoming.messageId)
              ? prev.map((m) =>
                  m && m.messageId === normalizedIncoming.messageId
                    ? mergeMessageRecord(m, normalizedIncoming)
                    : m
                )
              : [...prev, normalizedIncoming]
          );
          const resolvedPreview = sanitizeVisibleChatText(normalizedIncoming.originalText);
          if (normalizedIncoming.chatType === 'direct' && normalizedIncoming.chatId && resolvedPreview.trim()) {
            setDirectChats((prev) =>
              prev.map((chat) =>
                chat && chat.chatId === normalizedIncoming.chatId
                  ? {
                      ...chat,
                      lastMessage: resolvedPreview.slice(0, 120),
                      lastSenderId: normalizedIncoming.senderId,
                      updatedAt: normalizedIncoming.createdAt,
                    }
                  : chat
              )
            );
          }
        });
        const incomingDelivered = Array.isArray(incomingMsg.deliveredTo)
          ? incomingMsg.deliveredTo
          : [];
        const normalizedIncoming: ChatMessage =
          incomingMsg.senderId && incomingMsg.senderId !== uid && !incomingDelivered.includes(uid)
            ? {
                ...incomingMsg,
                deliveredTo: Array.from(new Set([...incomingDelivered, uid])),
              }
            : incomingMsg;
        if (normalizedIncoming.chatType === 'direct' && normalizedIncoming.chatId) {
          const cleanPreview = sanitizeVisibleChatText(normalizedIncoming.originalText);
          const isIncomingLoc = hasLocationPayload(normalizedIncoming);
          const previewBody = (
            isIncomingLoc
              ? 'Location'
              : cleanPreview ||
                (normalizedIncoming.messageType === 'voice'
                  ? 'Voice message'
                  : normalizedIncoming.messageType === 'image'
                    ? 'Photo'
                    : normalizedIncoming.messageType === 'video'
                      ? 'Video'
                      : normalizedIncoming.mediaName
                        ? normalizedIncoming.mediaName
                        : normalizedIncoming.encryptedPayload || normalizedIncoming.e2eeEnabled
                          ? 'Encrypted message'
                          : 'Message')
          ).slice(0, 120);
          setDirectChats((prev) => {
            const exists = prev.some((chat) => chat && chat.chatId === normalizedIncoming.chatId);
            const safeParticipants = Array.isArray(normalizedIncoming.participantIds)
              ? normalizedIncoming.participantIds
              : [];
            const nextChats = exists
              ? prev.map((chat) =>
                  chat && chat.chatId === normalizedIncoming.chatId
                    ? {
                        ...chat,
                        lastMessage: previewBody,
                        lastSenderId: normalizedIncoming.senderId,
                        updatedAt: normalizedIncoming.createdAt,
                      }
                    : chat
                )
              : [
                  {
                    chatId: normalizedIncoming.chatId,
                    participantIds:
                      safeParticipants.length > 0
                        ? safeParticipants
                        : [uid, normalizedIncoming.senderId].filter(Boolean),
                    createdBy: normalizedIncoming.senderId || uid,
                    title: normalizedIncoming.senderName || 'Direct Chat',
                    lastMessage: previewBody,
                    lastSenderId: normalizedIncoming.senderId,
                    e2eeEnabled: true,
                    updatedAt: normalizedIncoming.createdAt,
                  },
                  ...prev,
                ];
            saveLocalDirectChats(nextChats, uid);
            return nextChats;
          });
        }
      },
      (receipt) => {
        if (cancelled || !providerMountedRef.current || !receipt?.messageId) return;
        const receiptDelivered = Array.isArray(receipt.deliveredTo) ? receipt.deliveredTo : [];
        const receiptRead = Array.isArray(receipt.readBy) ? receipt.readBy : [];
        setMessages((prev) =>
          prev.map((m) => {
            if (!m || m.messageId !== receipt.messageId) return m;
            const prevDelivered = Array.isArray(m.deliveredTo) ? m.deliveredTo : [];
            const prevRead = Array.isArray(m.readBy) ? m.readBy : [];
            const nextDelivered = Array.from(
              new Set([...prevDelivered, ...receiptDelivered, ...receiptRead])
            );
            const nextRead = Array.from(new Set([...prevRead, ...receiptRead]));
            const isPeerDelivered =
              nextDelivered.some((id) => Boolean(id) && id !== m.senderId) ||
              nextRead.some((id) => Boolean(id) && id !== m.senderId);
            const nextStatus: ChatMessage['deliveryStatus'] = isPeerDelivered
              ? 'delivered'
              : m.deliveryStatus;
            const updated: ChatMessage = {
              ...m,
              deliveredTo: nextDelivered,
              readBy: nextRead,
              deliveryStatus: nextStatus,
            };
            if (
              nextStatus !== m.deliveryStatus ||
              nextDelivered.length !== prevDelivered.length ||
              nextRead.length !== prevRead.length
            ) {
              void saveLocalFirstMessage(updated);
            }
            return updated;
          })
        );
      },
      handleChatActivityEvent,
      handleRemoteMessageMutation
    );

    return () => {
      cancelled = true;
      try {
        unsubAllChats();
      } catch {
        // ignore cleanup error
      }
    };
  }, [
    handleChatActivityEvent,
    handleRemoteMessageMutation,
    realtimeReconnectEpoch,
    supabaseUser?.id,
    userAccount?.uid,
    userProfile?.fullName,
    userProfile?.uid,
  ]);

  // Active chat Supabase Realtime + DB message sync (merged cleanly with localStorage — never loses local messages on server pruning)
  useEffect(() => {
    if (!activeChatId) return;
    const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
    let cancelled = false;

    // Auto-ensure local ECDH identity key (and publish when user_keys exists) whenever a chat opens.
    if (uid && uid !== 'pkchat_local_user') {
      void publishIdentityPublicKeyToSupabase(uid);
    }

    void loadLocalFirstMessages(activeChatId, uid || null).then((localChatMsgs) => {
      if (cancelled || localChatMsgs.length === 0) return;
      setMessages((prev) => mergeMessageListsSafely(localChatMsgs, prev));
    });

    const sanitizeChatMsgText = (m: ChatMessage): string => {
      const candidates = [m.decryptedText, m.content, m.text, m.body, m.message, m.originalText];
      for (const value of candidates) {
        const clean = sanitizeVisibleChatText(value);
        if (clean.trim().length > 0) return clean;
      }
      return '';
    };

    const getMsgCiphertext = (m: ChatMessage): string => {
      if (typeof m.encryptedPayload === 'string' && m.encryptedPayload.trim().length > 0) {
        return m.encryptedPayload.trim();
      }
      const candidates = [m.content, m.text, m.body, m.message, m.originalText];
      for (const value of candidates) {
        if (isEncryptedEnvelopeText(value)) return value!.trim();
      }
      return '';
    };

    const isLocationChatMsg = (m: ChatMessage): boolean => {
      const meta = m.metadata && typeof m.metadata === 'object' ? m.metadata : undefined;
      return Boolean(
        m.messageType === 'location' ||
          m.msgType === 'location' ||
          (typeof m.lat === 'number' && Number.isFinite(m.lat) && typeof m.lng === 'number' && Number.isFinite(m.lng)) ||
          (meta && typeof meta.lat === 'number' && typeof meta.lng === 'number') ||
          (typeof m.originalText === 'string' && m.originalText.trim().startsWith('[PK_LOC|'))
      );
    };

    const decryptActiveChatMessage = async (m: ChatMessage): Promise<ChatMessage> => {
      const safePlain = sanitizeChatMsgText(m);
      if (isLocationChatMsg(m)) {
        return {
          ...m,
          messageType: 'location',
          originalText: safePlain,
          e2eeEnabled: false,
        };
      }
      const cipherText = getMsgCiphertext(m);
      if (!cipherText) {
        return safePlain && m.originalText !== safePlain ? { ...m, originalText: safePlain } : m;
      }
      if (uid && uid !== 'pkchat_local_user') setCryptoOwnerUid(uid);
      const peerUid = (m.participantIds || []).find((p) => p && p !== uid);
      const dirPubKey = peerUid
        ? directoryProfiles.find((p) => p.uid === peerUid)?.e2eePublicKey
        : undefined;
      const failKey = `${m.messageId}|${peerUid || 'self'}|${dirPubKey ? 'd1' : 'd0'}`;
      if (
        isMessageDecryptUnrecoverable(m.chatId, m.messageId) ||
        shouldSkipFailedDecryptRetry(failKey)
      ) {
        const fallbackDisplay = safePlain || ENCRYPTED_FALLBACK_PLACEHOLDER;
        return {
          ...m,
          originalText: fallbackDisplay,
          content: fallbackDisplay,
          text: fallbackDisplay,
          body: fallbackDisplay,
          message: fallbackDisplay,
          encryptedPayload: cipherText,
          e2eeEnabled: true,
        };
      }
      const attemptDecrypt = async (forceRefreshPeerKey: boolean) => {
        const remoteKey = peerUid
          ? await fetchPeerPublicKeyFromSupabase(peerUid, forceRefreshPeerKey)
          : null;
        return decryptE2eeMessageEnvelope({
          encryptedPayload: cipherText,
          iv: m.iv,
          chatId: m.chatId,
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
        failedDecryptMessageKeys.delete(failKey);
        const decryptedSafe = sanitizeVisibleChatText(decrypted.text);
        const nextText = decryptedSafe.trim().length > 0 ? decryptedSafe : safePlain;
        return {
          ...m,
          originalText: nextText,
          ...(nextText
            ? { content: nextText, text: nextText, body: nextText, message: nextText }
            : {}),
          ...(decryptedSafe.trim().length > 0 ? { decryptedText: decryptedSafe } : {}),
          encryptedPayload: cipherText,
          e2eeEnabled: true,
        };
      } catch (decErr) {
        const reason = getDecryptErrorReason(decErr);
        recordFailedDecrypt(failKey, 'Active chat decrypt failed', {
          messageId: m.messageId,
          chatId: m.chatId,
          reason,
          hasIv: Boolean(m.iv),
        });
        const fallbackDisplay = safePlain || ENCRYPTED_FALLBACK_PLACEHOLDER;
        // Never fall back to raw ciphertext on decrypt failure
        return {
          ...m,
          originalText: fallbackDisplay,
          content: fallbackDisplay,
          text: fallbackDisplay,
          body: fallbackDisplay,
          message: fallbackDisplay,
          encryptedPayload: cipherText,
          e2eeEnabled: true,
        };
      }
    };

    void fetchChatMessagesFromSupabase(activeChatId, 100).then(async (remoteMsgs) => {
      if (cancelled || remoteMsgs.length === 0) return;
      const decryptedRemote = await Promise.all(remoteMsgs.map((m) => decryptActiveChatMessage(m)));
      if (cancelled) return;
      decryptedRemote.forEach((m) => {
        if (m.messageId) knownMessageIdsRef.current.add(m.messageId);
        // Flip sender from Single Tick -> Double Tick for messages received while this device was offline
        if (
          uid &&
          uid !== 'pkchat_local_user' &&
          m.senderId &&
          m.senderId !== uid &&
          !m.deleted &&
          !(Array.isArray(m.deliveredTo) && m.deliveredTo.includes(uid)) &&
          !deliveredAckIdsRef.current.has(m.messageId)
        ) {
          deliveredAckIdsRef.current.add(m.messageId);
          void markMessageDeliveredInSupabase({
            chatId: m.chatId,
            messageId: m.messageId,
            senderId: m.senderId,
            deliveredTo: Array.from(new Set([...(m.deliveredTo || []), uid])).slice(0, 50),
            readBy: m.readBy || [],
          });
        }
      });
      void saveLocalFirstMessagesBatch(decryptedRemote);
      setMessages((prev) => mergeMessageListsSafely(prev, decryptedRemote));
    });

    const unsubChat = subscribeChatMessagesFromSupabase(
      activeChatId,
      (incomingMsg) => {
        if (cancelled || !providerMountedRef.current || !incomingMsg) return;
        const incomingDelivered = Array.isArray(incomingMsg.deliveredTo)
          ? incomingMsg.deliveredTo
          : [];
        const incomingRead = Array.isArray(incomingMsg.readBy) ? incomingMsg.readBy : [];
        if (incomingMsg.messageId) {
          knownMessageIdsRef.current.add(incomingMsg.messageId);
        }
        const safeIncomingText = sanitizeChatMsgText(incomingMsg);
        const isLocIncoming = isLocationChatMsg(incomingMsg);
        const cipherText = isLocIncoming ? '' : getMsgCiphertext(incomingMsg);
        const normalizedIncoming: ChatMessage = {
          ...incomingMsg,
          ...(isLocIncoming ? { messageType: 'location', e2eeEnabled: false } : {}),
          originalText: safeIncomingText,
          ...(cipherText ? { encryptedPayload: cipherText, e2eeEnabled: true } : {}),
          ...(uid &&
          uid !== 'pkchat_local_user' &&
          incomingMsg.senderId &&
          incomingMsg.senderId !== uid &&
          !incomingDelivered.includes(uid)
            ? { deliveredTo: Array.from(new Set([...incomingDelivered, uid])) }
            : {}),
        };
        if (
          uid &&
          uid !== 'pkchat_local_user' &&
          incomingMsg.senderId &&
          incomingMsg.senderId !== uid &&
          !incomingMsg.deleted &&
          !incomingDelivered.includes(uid) &&
          !deliveredAckIdsRef.current.has(incomingMsg.messageId)
        ) {
          deliveredAckIdsRef.current.add(incomingMsg.messageId);
          void persistMessageAndAckCleanup({
            message: normalizedIncoming,
            receiverUid: uid,
            emitDeliveryAck: () =>
              markMessageDeliveredInSupabase({
                chatId: incomingMsg.chatId,
                messageId: incomingMsg.messageId,
                senderId: incomingMsg.senderId,
                deliveredTo: Array.from(new Set([...incomingDelivered, uid])),
                readBy: incomingRead,
              }),
            cleanupServerRecord: async () => false,
          });
        } else {
          void saveLocalFirstMessage(normalizedIncoming);
        }
        setMessages((prev) =>
          prev.some((m) => m && m.messageId === normalizedIncoming.messageId)
            ? prev.map((m) =>
                m && m.messageId === normalizedIncoming.messageId
                  ? mergeMessageRecord(m, normalizedIncoming)
                  : m
              )
            : [...prev, normalizedIncoming]
        );
        if (cipherText) {
          void decryptActiveChatMessage(normalizedIncoming).then((resolved) => {
            if (cancelled || !providerMountedRef.current) return;
            const nextText = sanitizeChatMsgText(resolved);
            if (!nextText) return;
            void saveLocalFirstMessage(resolved);
            setMessages((prev) =>
              prev.map((m) =>
                m && m.messageId === normalizedIncoming.messageId
                  ? {
                      ...m,
                      originalText: nextText,
                      content: nextText,
                      text: nextText,
                      body: nextText,
                      message: nextText,
                      decryptedText: resolved.decryptedText || nextText,
                    }
                  : m
              )
            );
            if (normalizedIncoming.chatType === 'direct' && normalizedIncoming.chatId) {
              setDirectChats((prev) =>
                prev.map((chat) =>
                  chat && chat.chatId === normalizedIncoming.chatId
                    ? {
                        ...chat,
                        lastMessage: nextText.slice(0, 120),
                        lastSenderId: normalizedIncoming.senderId,
                        updatedAt: normalizedIncoming.createdAt,
                      }
                    : chat
                )
              );
            }
          });
        }
        if (normalizedIncoming.chatType === 'direct' && normalizedIncoming.chatId) {
          const previewBody = (
            isLocIncoming
              ? 'Location'
              : safeIncomingText ||
                (normalizedIncoming.messageType === 'voice'
                  ? 'Voice message'
                  : normalizedIncoming.messageType === 'image'
                    ? 'Photo'
                    : normalizedIncoming.messageType === 'video'
                      ? 'Video'
                      : normalizedIncoming.mediaName
                        ? normalizedIncoming.mediaName
                        : cipherText || normalizedIncoming.e2eeEnabled
                          ? 'Encrypted message'
                          : 'Message')
          ).slice(0, 120);
          setDirectChats((prev) =>
            prev.map((chat) =>
              chat && chat.chatId === normalizedIncoming.chatId
                ? {
                    ...chat,
                    lastMessage: previewBody,
                    lastSenderId: normalizedIncoming.senderId,
                    updatedAt: normalizedIncoming.createdAt,
                  }
                : chat
            )
          );
        }
      },
      (receipt) => {
        if (cancelled || !providerMountedRef.current || !receipt?.messageId) return;
        const receiptDelivered = Array.isArray(receipt.deliveredTo) ? receipt.deliveredTo : [];
        const receiptRead = Array.isArray(receipt.readBy) ? receipt.readBy : [];
        setMessages((prev) =>
          prev.map((m) => {
            if (!m || m.messageId !== receipt.messageId) return m;
            const prevDelivered = Array.isArray(m.deliveredTo) ? m.deliveredTo : [];
            const prevRead = Array.isArray(m.readBy) ? m.readBy : [];
            const nextDelivered = Array.from(
              new Set([...prevDelivered, ...receiptDelivered, ...receiptRead])
            );
            const nextRead = Array.from(new Set([...prevRead, ...receiptRead]));
            const isPeerDelivered =
              nextDelivered.some((id) => Boolean(id) && id !== m.senderId) ||
              nextRead.some((id) => Boolean(id) && id !== m.senderId);
            const nextStatus: ChatMessage['deliveryStatus'] = isPeerDelivered
              ? 'delivered'
              : m.deliveryStatus;
            const updated: ChatMessage = {
              ...m,
              deliveredTo: nextDelivered,
              readBy: nextRead,
              deliveryStatus: nextStatus,
            };
            if (
              nextStatus !== m.deliveryStatus ||
              nextDelivered.length !== prevDelivered.length ||
              nextRead.length !== prevRead.length
            ) {
              void saveLocalFirstMessage(updated);
            }
            return updated;
          })
        );
      },
      handleChatActivityEvent,
      handleRemoteMessageMutation,
      uid
    );

    return () => {
      cancelled = true;
      try {
        unsubChat();
      } catch {
        // ignore cleanup error
      }
    };
  }, [
    activeChatId,
    handleChatActivityEvent,
    handleRemoteMessageMutation,
    realtimeReconnectEpoch,
    supabaseUser?.id,
    userAccount?.uid,
    userProfile?.uid,
  ]);

  // Supabase Statuses hydration + Realtime subscription (merged cleanly with localStorage)
  useEffect(() => {
    const myUid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
    let cancelled = false;

    const applyStatusList = (incoming: StatusUpdate[]) => {
      const now = Date.now();
      const active = incoming.filter((s) => isStatusActive(s, now));
      const mine = active.filter((s) => s.userId === myUid);
      const others = active.filter((s) => s.userId !== myUid);
      const mergeStatusPreservingThumb = (
        prevItem: StatusUpdate | undefined,
        nextItem: StatusUpdate
      ): StatusUpdate => {
        const keepLocalState =
          prevItem?.uploadState === 'uploading' || prevItem?.uploadState === 'failed';
        return {
          ...nextItem,
          mediaUrl: keepLocalState ? prevItem?.mediaUrl : nextItem.mediaUrl || prevItem?.mediaUrl,
          thumbnailUrl: nextItem.thumbnailUrl || prevItem?.thumbnailUrl,
          localPreviewUrl: prevItem?.localPreviewUrl,
          uploadState: keepLocalState ? prevItem?.uploadState : nextItem.uploadState ?? prevItem?.uploadState,
          uploadProgress: keepLocalState ? prevItem?.uploadProgress : undefined,
          uploadError: keepLocalState ? prevItem?.uploadError : undefined,
          trimStartSec: nextItem.trimStartSec ?? prevItem?.trimStartSec,
          trimEndSec: nextItem.trimEndSec ?? prevItem?.trimEndSec,
          originalFileSizeBytes: nextItem.originalFileSizeBytes ?? prevItem?.originalFileSizeBytes,
          originalDurationSec: nextItem.originalDurationSec ?? prevItem?.originalDurationSec,
        };
      };
      setOwnStatuses((prev) => {
        const byId = new Map<string, StatusUpdate>();
        prev.filter((s) => isStatusActive(s, now)).forEach((s) => byId.set(s.statusId, s));
        mine.forEach((s) => byId.set(s.statusId, mergeStatusPreservingThumb(byId.get(s.statusId), s)));
        const merged = Array.from(byId.values()).sort(
          (a, b) => toEpochMs(a.createdAt) - toEpochMs(b.createdAt)
        );
        return merged;
      });
      setSharedStatuses((prev) => {
        const byId = new Map<string, StatusUpdate>();
        prev.filter((s) => isStatusActive(s, now)).forEach((s) => byId.set(s.statusId, s));
        others.forEach((s) => byId.set(s.statusId, mergeStatusPreservingThumb(byId.get(s.statusId), s)));
        return Array.from(byId.values()).sort(
          (a, b) => toEpochMs(a.createdAt) - toEpochMs(b.createdAt)
        );
      });
    };

    const cached =
      myUid && myUid !== 'pkchat_local_user' ? loadLocalStatuses(myUid) : [];
    if (cached.length > 0) {
      applyStatusList(cached);
    } else if (!myUid || myUid === 'pkchat_local_user') {
      setOwnStatuses([]);
      setSharedStatuses([]);
    }

    const mergeStatusLikeIntoList = (like: {
      statusId: string;
      userId: string;
      userName: string;
      emoji: string;
      createdAt: string;
    }) => {
      const mergeInto = (prev: StatusUpdate[]) =>
        prev.map((st) => {
          if (st.statusId !== like.statusId) return st;
          const nextReactions = [
            ...(st.reactions || []).filter((r) => !(r.userId === like.userId && r.emoji === like.emoji)),
            {
              userId: like.userId,
              userName: like.userName,
              emoji: like.emoji,
              reactedAt: like.createdAt,
            },
          ].slice(0, 200);
          return { ...st, reactions: nextReactions };
        });
      setOwnStatuses(mergeInto);
      setSharedStatuses(mergeInto);
    };

    if (!supabaseUser?.id || supabaseUser.id === 'pkchat_local_user') {
      return () => {
        cancelled = true;
      };
    }

    void fetchActiveStatusesFromSupabase().then((remote) => {
      if (cancelled || remote.length === 0) return;
      applyStatusList(remote);
      void fetchStatusLikesFromSupabase(remote.map((s) => s.statusId)).then((likes) => {
        if (cancelled || likes.length === 0) return;
        likes.forEach((lk) => mergeStatusLikeIntoList(lk));
      });
    });

    const unsubStatuses = subscribeStatusesFromSupabase({
      viewerUid: supabaseUser.id,
      onUpsert: (st) => {
        if (cancelled || !isStatusActive(st)) return;
        applyStatusList([st]);
      },
      onDelete: (statusId) => {
        if (cancelled) return;
        setOwnStatuses((prev) => prev.filter((s) => s.statusId !== statusId));
        setSharedStatuses((prev) => prev.filter((s) => s.statusId !== statusId));
      },
    });

    const unsubStatusLikes = subscribeStatusLikesFromSupabase((like) => {
      if (cancelled) return;
      mergeStatusLikeIntoList(like);
    });

    return () => {
      cancelled = true;
      try {
        unsubStatuses();
      } catch {
        // ignore cleanup error
      }
      try {
        unsubStatusLikes();
      } catch {
        // ignore cleanup error
      }
    };
  }, [supabaseUser?.id, userAccount?.uid, userProfile?.uid]);

  useEffect(() => {
    if (!activeOwnerUid) return;
    saveLocalStatuses([...ownStatuses, ...sharedStatuses], activeOwnerUid);
  }, [activeOwnerUid, ownStatuses, sharedStatuses]);

  // Native push notification registration & legacy country emergency cleanup (Supabase-only)
  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid || '';
    if (!authReady || !uid || uid === 'pkchat_local_user') return;

    if (autoCleanedCountryEmergencyUidRef.current !== uid) {
      autoCleanedCountryEmergencyUidRef.current = uid;
      autoDeleteCountryEmergencyData(uid).catch((err) => {
        console.warn('Legacy country emergency auto-delete skipped:', err);
      });
    }

    let pushCleanup: (() => Promise<void>) | null = null;
    let pushCancelled = false;
    void initNativePushNotifications({
      uid,
      deviceId: currentDeviceId,
      onIncomingCallPush: (payload) => {
        if (uid && uid !== 'pkchat_local_user') {
          void publishIdentityPublicKeyToSupabase(uid);
        }
        setActiveCallId(payload.callId);
        setActiveScreenState(payload.callType === 'video' ? 'video_call' : 'audio_call');
      },
    }).then((cleanup) => {
      if (pushCancelled) {
        void cleanup();
      } else {
        pushCleanup = cleanup;
      }
    });

    return () => {
      pushCancelled = true;
      if (pushCleanup) {
        void pushCleanup();
      }
    };
  }, [authReady, currentDeviceId, supabaseUser?.id, userProfile?.uid]);

  // Global Security Status Listener (Express /api/security/status + visibility/low-data-aware poll with backoff)
  const pollSecurityStatusOnce = useCallback(async (): Promise<boolean> => {
    if (isIntentionalDataOff()) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    try {
      const payload = await fetchSecurityStatus();
      setGlobalSecurityState(payload.state);
      setSecurityIncidents(payload.incidents || []);
      setSecurityAuditLogs(payload.auditLogs || []);
      setGmailApprovals(payload.approvals || []);
      return true;
    } catch {
      // Retain last known security state on transient offline glitch
      return false;
    }
  }, []);

  const refreshSecurityStatus = useCallback(async (): Promise<void> => {
    await pollSecurityStatusOnce();
  }, [pollSecurityStatusOnce]);

  useEffect(() => {
    let cancelled = false;
    let pollTimer: number | null = null;
    let consecutiveErrors = 0;
    let lastAttemptAtMs = 0;

    const clearPoll = () => {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const computeNextDelayMs = () => {
      const baseMs = isLowDataPackageActive() ? 180_000 : 105_000;
      const backoffFactor = Math.pow(2, Math.min(consecutiveErrors, 3));
      const jitterMs = Math.floor(Math.random() * 5_000);
      return Math.min(10 * 60_000, baseMs * backoffFactor) + jitterMs;
    };

    const scheduleNext = (overrideMs?: number) => {
      if (cancelled) return;
      clearPoll();
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      pollTimer = window.setTimeout(() => {
        pollTimer = null;
        void runPoll();
      }, overrideMs ?? computeNextDelayMs());
    };

    const runPoll = async () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      if (isIntentionalDataOff() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        consecutiveErrors = Math.min(consecutiveErrors + 1, 3);
        scheduleNext();
        return;
      }
      lastAttemptAtMs = Date.now();
      const ok = await pollSecurityStatusOnce();
      if (cancelled) return;
      consecutiveErrors = ok ? 0 : Math.min(consecutiveErrors + 1, 3);
      scheduleNext();
    };

    const handleResume = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        clearPoll();
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const elapsed = Date.now() - lastAttemptAtMs;
      if (elapsed >= 60_000) {
        consecutiveErrors = 0;
        void runPoll();
      } else if (pollTimer === null) {
        scheduleNext(Math.max(5_000, computeNextDelayMs() - elapsed));
      }
    };

    void runPoll();
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('online', handleResume);

    return () => {
      cancelled = true;
      clearPoll();
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('online', handleResume);
    };
  }, [pollSecurityStatusOnce]);

  const effectivePreferredLangCode =
    languagePref?.primaryLanguage || userProfile?.preferredLanguage || 'en';

  const playCurrentSecurityVoiceAlert = useCallback(async () => {
    const copy = getSecurityCopyForLanguage(effectivePreferredLangCode);
    const script =
      globalSecurityState.status === 'LOCKDOWN'
        ? copy.lockdownVoiceScript
        : globalSecurityState.status === 'RECOVERING'
          ? copy.recoveringVoiceScript
          : copy.restoredVoiceScript;
    setIsVoiceSpeaking(true);
    try {
      await announceSecurityStatusVoice({
        text: script,
        preferredLanguageCode: effectivePreferredLangCode,
        voiceName: languagePref?.ttsVoice || 'Kore',
        voiceAlertsEnabled: userSettings?.voiceSecurityAlertsEnabled !== false,
      });
    } finally {
      setIsVoiceSpeaking(false);
    }
  }, [
    effectivePreferredLangCode,
    globalSecurityState.status,
    languagePref?.ttsVoice,
    userSettings?.voiceSecurityAlertsEnabled,
  ]);

  // Trigger localized voice alert cleanly on status transition
  useEffect(() => {
    const prev = lastAnnouncedSecurityRef.current;
    const next = globalSecurityState.status;
    if (prev === next) return;
    lastAnnouncedSecurityRef.current = next;

    if (userSettings?.voiceSecurityAlertsEnabled === false) return;
    const copy = getSecurityCopyForLanguage(effectivePreferredLangCode);
    const script =
      next === 'LOCKDOWN'
        ? copy.lockdownVoiceScript
        : next === 'RECOVERING'
          ? copy.recoveringVoiceScript
          : copy.restoredVoiceScript;
    setIsVoiceSpeaking(true);
    announceSecurityStatusVoice({
      text: script,
      preferredLanguageCode: effectivePreferredLangCode,
      voiceName: languagePref?.ttsVoice || 'Kore',
      voiceAlertsEnabled: true,
    }).finally(() => setIsVoiceSpeaking(false));
  }, [
    effectivePreferredLangCode,
    globalSecurityState.status,
    languagePref?.ttsVoice,
    userSettings?.voiceSecurityAlertsEnabled,
  ]);

  // Automatic 10-second Recheck Loop during LOCKDOWN or RECOVERING
  useEffect(() => {
    if (globalSecurityState.status === 'NORMAL') {
      setRecheckCountdown(10);
      return;
    }

    let secondsLeft = 10;
    setRecheckCountdown(secondsLeft);

    const ticker = window.setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft <= 0) {
        secondsLeft = 10;
        recheckSecurityStatus()
          .then((res) => {
            setGlobalSecurityState(res.state);
            refreshSecurityStatus();
          })
          .catch(() => {});
      }
      setRecheckCountdown(secondsLeft);
    }, 1000);

    return () => window.clearInterval(ticker);
  }, [globalSecurityState.status, refreshSecurityStatus]);

  // Load dynamic world language catalog on mount
  useEffect(() => {
    fetchWorldLanguagesCatalog({ includeUnsupported: true })
      .then((res) => {
        if (Array.isArray(res.languages) && res.languages.length > 0) {
          setWorldLanguages(res.languages);
          setWorldLanguagesVersion(res.version || 'v1-live');
        }
      })
      .catch(() => {
        // Resilient fallback to bundled WORLD_LANGUAGES_CATALOG
      });
  }, []);

  const refreshLanguageCatalog = useCallback(async () => {
    await refreshWorldLanguagesCatalog();
    const res = await fetchWorldLanguagesCatalog({ includeUnsupported: true });
    if (Array.isArray(res.languages) && res.languages.length > 0) {
      setWorldLanguages(res.languages);
      setWorldLanguagesVersion(res.version || 'v1-refreshed');
    }
  }, []);

  const appLanguage = useMemo(() => {
    return (
      userSettings?.appLanguage ||
      appLanguageLocal ||
      userProfile?.preferredLanguage ||
      PK_APP_EXPERIENCE.defaultLanguage
    );
  }, [appLanguageLocal, userProfile?.preferredLanguage, userSettings?.appLanguage]);

  const appLanguageName = useMemo(() => {
    if (userSettings?.appLanguageName) return userSettings.appLanguageName;
    if (appLanguageNameLocal) return appLanguageNameLocal;
    const match = worldLanguages.find((l) => l.code.toLowerCase() === appLanguage.toLowerCase());
    return match?.name || userProfile?.preferredLanguageName || 'English';
  }, [appLanguage, appLanguageNameLocal, userProfile?.preferredLanguageName, userSettings?.appLanguageName, worldLanguages]);

  const updateAppLanguage = useCallback(
    async (code: string, name: string) => {
      const cleanCode = code.trim().slice(0, 16) || 'en';
      const cleanName = name.trim().slice(0, 64) || 'English';
      setAppLanguageLocal(cleanCode);
      setAppLanguageNameLocal(cleanName);
      try {
        localStorage.setItem('pk_app_language_v1', cleanCode);
        localStorage.setItem('pk_app_language_name_v1', cleanName);
      } catch {
        // ignore storage errors
      }

      const uid = supabaseUser?.id || userProfile?.uid || 'pkchat_local_user';
      setUserSettings((prev) => ({
        ...(prev || {
          userId: uid,
          theme: 'light',
          bubbleColor: 'sky_glass',
          wallpaperId: 'wp_world_peace',
          pinLockEnabled: false,
          biometricEnabled: false,
          readReceipts: true,
          lastSeenVisible: true,
          notificationsEnabled: true,
          voiceSecurityAlertsEnabled: true,
        }),
        userId: uid,
        appLanguage: cleanCode,
        appLanguageName: cleanName,
      }));
      if (supabaseUser?.id) {
        await saveProfileToSupabase({
          uid: supabaseUser.id,
          displayName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber),
          preferredLanguage: cleanCode,
          preferredLanguageName: cleanName,
        }).catch(() => {});
      }
    },
    [supabaseUser?.id, userAccount?.phoneNumber, userProfile?.fullName, userProfile?.uid]
  );

  const consentedLocation: ConsentedLocation | null = useMemo(() => {
    if (!locationConsent || !locationConsent.sharingActive || locationConsent.locationSource === 'none') {
      return null;
    }
    return {
      latitude: locationConsent.latitude,
      longitude: locationConsent.longitude,
      accuracyMeters: locationConsent.accuracyMeters,
      country: locationConsent.country,
      countryCode: locationConsent.countryCode,
      province: locationConsent.province,
      district: locationConsent.district,
      city: locationConsent.city,
      source: locationConsent.locationSource === 'gps' ? 'gps' : 'manual',
      consentedAt: new Date().toISOString(),
    };
  }, [locationConsent]);

  const persistLocationConsentDoc = useCallback(
    async (nextRecord: Omit<LocationConsentRecord, 'userId' | 'updatedAt'>) => {
      const uid = supabaseUser?.id || userProfile?.uid || 'local_preview';
      const optimistic: LocationConsentRecord = {
        userId: uid,
        ...nextRecord,
        updatedAt: new Date().toISOString(),
      };
      setLocationConsent(optimistic);
      try {
        localStorage.setItem('pk_location_consent_v1', JSON.stringify(optimistic));
      } catch {
        // Ignore storage quota errors
      }
    },
    [supabaseUser?.id, userProfile?.uid]
  );

  const grantGpsLocation = useCallback(
    async (autoTravelUpdate = false): Promise<ConsentedLocation | null> => {
      setLocationLoading(true);
      setLocationError(null);
      try {
        const safeLoc = await getCurrentLocationSafe();
        if (!safeLoc.ok || typeof safeLoc.lat !== 'number' || typeof safeLoc.lng !== 'number') {
          setLocationError(
            safeLoc.errorMessage ||
              'Unable to acquire GPS fix. You can select your country/province/city manually below.'
          );
          return null;
        }
        const lat = Number(safeLoc.lat.toFixed(5));
        const lng = Number(safeLoc.lng.toFixed(5));
        const acc = Math.round(safeLoc.accuracy || 0);
        const geo = await reverseGeocodeConsentedCoords(lat, lng).catch(() => ({
          country: userProfile?.country || selectedCountryRef.current.name,
          countryCode: userProfile?.countryCode || selectedCountryRef.current.code,
          province: '',
          district: '',
          city: '',
        }));

        await persistLocationConsentDoc({
          gpsConsentGranted: true,
          autoTravelUpdateEnabled: autoTravelUpdate,
          sharingActive: true,
          locationSource: 'gps',
          country: geo.country || userProfile?.country || selectedCountryRef.current.name,
          countryCode: geo.countryCode || userProfile?.countryCode || selectedCountryRef.current.code,
          province: geo.province || '',
          district: geo.district || '',
          city: geo.city || '',
          latitude: lat,
          longitude: lng,
          accuracyMeters: acc,
        });

        if (safeLoc.errorMessage) {
          setLocationError(safeLoc.errorMessage);
        }

        return {
          latitude: lat,
          longitude: lng,
          accuracyMeters: acc,
          country: geo.country,
          countryCode: geo.countryCode,
          province: geo.province,
          district: geo.district,
          city: geo.city,
          source: 'gps',
          consentedAt: new Date().toISOString(),
        };
      } catch (err) {
        setLocationError(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to acquire GPS fix. Use manual location selection.'
        );
        return null;
      } finally {
        setLocationLoading(false);
      }
    },
    [persistLocationConsentDoc, userProfile?.country, userProfile?.countryCode]
  );

  const setManualConsentedLocation = useCallback(
    async (loc: {
      country: string;
      countryCode: string;
      province?: string;
      district?: string;
      city?: string;
      latitude?: number;
      longitude?: number;
    }): Promise<ConsentedLocation> => {
      setLocationError(null);
      const payload: Omit<LocationConsentRecord, 'userId' | 'updatedAt'> = {
        gpsConsentGranted: false,
        autoTravelUpdateEnabled: false,
        sharingActive: true,
        locationSource: 'manual',
        country: loc.country.slice(0, 80),
        countryCode: loc.countryCode.slice(0, 8),
        province: (loc.province || '').slice(0, 120),
        district: (loc.district || '').slice(0, 120),
        city: (loc.city || '').slice(0, 120),
        ...(typeof loc.latitude === 'number' ? { latitude: loc.latitude } : {}),
        ...(typeof loc.longitude === 'number' ? { longitude: loc.longitude } : {}),
      };
      await persistLocationConsentDoc(payload);
      return {
        ...payload,
        source: 'manual',
        consentedAt: new Date().toISOString(),
      };
    },
    [persistLocationConsentDoc]
  );

  const stopLocationSharing = useCallback(async () => {
    setLocationError(null);
    await persistLocationConsentDoc({
      gpsConsentGranted: false,
      autoTravelUpdateEnabled: false,
      sharingActive: false,
      locationSource: 'none',
    });
  }, [persistLocationConsentDoc]);

  const toggleAutoTravelUpdate = useCallback(
    async (enabled: boolean) => {
      if (!locationConsent) return;
      await persistLocationConsentDoc({
        gpsConsentGranted: locationConsent.gpsConsentGranted,
        autoTravelUpdateEnabled: enabled && locationConsent.gpsConsentGranted,
        sharingActive: locationConsent.sharingActive,
        locationSource: locationConsent.locationSource,
        ...(locationConsent.country ? { country: locationConsent.country } : {}),
        ...(locationConsent.countryCode ? { countryCode: locationConsent.countryCode } : {}),
        ...(locationConsent.province ? { province: locationConsent.province } : {}),
        ...(locationConsent.district ? { district: locationConsent.district } : {}),
        ...(locationConsent.city ? { city: locationConsent.city } : {}),
        ...(typeof locationConsent.latitude === 'number' ? { latitude: locationConsent.latitude } : {}),
        ...(typeof locationConsent.longitude === 'number' ? { longitude: locationConsent.longitude } : {}),
        ...(typeof locationConsent.accuracyMeters === 'number' ? { accuracyMeters: locationConsent.accuracyMeters } : {}),
      });
    },
    [locationConsent, persistLocationConsentDoc]
  );

  // Consented Travel Watcher: ONLY active while user consented to GPS AND auto-travel updates
  useEffect(() => {
    if (
      !locationConsent?.gpsConsentGranted ||
      !locationConsent?.autoTravelUpdateEnabled ||
      !locationConsent?.sharingActive ||
      typeof navigator === 'undefined' ||
      !navigator.geolocation
    ) {
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        if (now - lastTravelGeoAtRef.current < 120_000) return;
        lastTravelGeoAtRef.current = now;
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lng = Number(pos.coords.longitude.toFixed(5));
        const acc = Math.round(pos.coords.accuracy || 0);
        reverseGeocodeConsentedCoords(lat, lng)
          .then((geo) =>
            persistLocationConsentDoc({
              gpsConsentGranted: true,
              autoTravelUpdateEnabled: true,
              sharingActive: true,
              locationSource: 'gps',
              country: geo.country || locationConsent.country || '',
              countryCode: geo.countryCode || locationConsent.countryCode || '',
              province: geo.province || '',
              district: geo.district || '',
              city: geo.city || '',
              latitude: lat,
              longitude: lng,
              accuracyMeters: acc,
            })
          )
          .catch(() => {});
      },
      () => {
        // Do not overwrite user's consented location on transient travel watch error
      },
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: 15_000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [
    locationConsent?.autoTravelUpdateEnabled,
    locationConsent?.country,
    locationConsent?.countryCode,
    locationConsent?.gpsConsentGranted,
    locationConsent?.sharingActive,
    persistLocationConsentDoc,
  ]);

  const refreshDisasterAlerts = useCallback(
    async (
      forceRefresh = false,
      overrideCountry?: { country?: string; countryCode?: string; global?: boolean } | null
    ) => {
      if (overrideCountry !== undefined) {
        alertOfficeOverrideRef.current = overrideCountry;
        if (overrideCountry === null) {
          setAlertCountrySelectionState('AUTO');
        } else if (overrideCountry.global) {
          setAlertCountrySelectionState('GLOBAL');
        } else if (overrideCountry.countryCode) {
          setAlertCountrySelectionState(overrideCountry.countryCode.toUpperCase());
        }
      }
      if (!forceRefresh && isIntentionalDataOff()) {
        return;
      }
      setDisasterAlertsRefreshing(true);
      try {
        const activeOverride = alertOfficeOverrideRef.current;

        let networkCountryName = detectedNetworkCountry?.countryName || '';
        let networkCountryCode = detectedNetworkCountry?.countryCode || '';

        if (!activeOverride && !consentedLocation?.countryCode && !networkCountryCode) {
          const geo = await fetchDetectedNetworkCountry();
          if (geo?.ok && geo.countryCode) {
            networkCountryCode = geo.countryCode.toUpperCase();
            networkCountryName = geo.countryName || networkCountryCode;
            setDetectedNetworkCountry({
              countryName: networkCountryName,
              countryCode: networkCountryCode,
              source: geo.source || 'network',
            });
          }
        }

        const resolvedQueryGlobal = Boolean(activeOverride?.global);
        const resolvedQueryCountry = activeOverride?.global
          ? undefined
          : activeOverride?.country ||
            consentedLocation?.country ||
            networkCountryName ||
            userProfile?.country ||
            selectedCountryRef.current.name;
        const resolvedQueryCode = activeOverride?.global
          ? undefined
          : activeOverride?.countryCode ||
            consentedLocation?.countryCode ||
            networkCountryCode ||
            userProfile?.countryCode ||
            selectedCountryRef.current.code;

        const data = await fetchOfficialDisasters({
          lat: activeOverride ? undefined : consentedLocation?.latitude,
          lng: activeOverride ? undefined : consentedLocation?.longitude,
          country: resolvedQueryCountry,
          countryCode: resolvedQueryCode,
          district: activeOverride
            ? undefined
            : consentedLocation?.district || consentedLocation?.city || consentedLocation?.province || '',
          refresh: forceRefresh,
          global: resolvedQueryGlobal,
        });
        const verifiedOnly = (data.alerts || []).filter(
          (a) =>
            a.verifiedOfficial === true &&
            a.status !== 'resolved' &&
            isAuthenticOfficialBulletin({
              title: a.title,
              description: a.evacuationInstructions || a.shelterAdvice || '',
              officialSource: a.officialSource,
              sourceUrl: a.sourceUrl,
            }).authentic
        );
        setOfficialFeedDisasters(verifiedOnly);
        setDisasterFeedErrors(data.feedErrors || []);
        setDisasterAlertsLastCheckedAt(data.fetchedAt || new Date().toISOString());
        setDisasterCountryBriefing(data.countryBriefing || null);
        if (!detectedNetworkCountry && data.resolvedCountryCode && data.resolvedCountryCode !== 'GLOBAL') {
          setDetectedNetworkCountry({
            countryName: data.resolvedCountry || data.resolvedCountryCode,
            countryCode: data.resolvedCountryCode,
            source: data.countryDetectionSource || 'server',
          });
        }
        setDisasterApiUnreachable(false);
      } catch (err) {
        setDisasterApiUnreachable(true);
        setDisasterFeedErrors([
          err instanceof Error ? err.message : 'Unable to reach official alert server',
        ]);
      } finally {
        setDisasterAlertsRefreshing(false);
      }
    },
    [
      consentedLocation?.city,
      consentedLocation?.country,
      consentedLocation?.countryCode,
      consentedLocation?.district,
      consentedLocation?.latitude,
      consentedLocation?.longitude,
      consentedLocation?.province,
      detectedNetworkCountry,
      userProfile?.country,
      userProfile?.countryCode,
    ]
  );

  const setAlertCountrySelection = useCallback(
    (nextSelection: string) => {
      const clean = (nextSelection || 'AUTO').trim() || 'AUTO';
      setAlertCountrySelectionState(clean);
      if (clean === 'AUTO') {
        alertOfficeOverrideRef.current = null;
      } else if (clean === 'GLOBAL') {
        alertOfficeOverrideRef.current = { global: true };
      } else {
        const picked = COUNTRIES.find((c) => c.code === clean.toUpperCase());
        alertOfficeOverrideRef.current = {
          country: picked?.name || clean,
          countryCode: picked?.code || clean.toUpperCase(),
          global: false,
        };
      }
    },
    []
  );

  const activeAlertScope = useMemo(() => {
    const isGlobalMode = alertCountrySelection === 'GLOBAL';
    if (isGlobalMode) {
      return {
        selection: 'GLOBAL',
        isGlobalMode: true,
        countryName: 'Worldwide (All Countries)',
        countryCode: 'GLOBAL',
        sourceLabel: 'All Countries',
      };
    }
    if (alertCountrySelection !== 'AUTO') {
      const picked = COUNTRIES.find((c) => c.code === alertCountrySelection.toUpperCase());
      return {
        selection: alertCountrySelection,
        isGlobalMode: false,
        countryName: picked?.name || alertCountrySelection,
        countryCode: picked?.code || alertCountrySelection.toUpperCase(),
        sourceLabel: 'Manual Selection',
      };
    }
    const countryName =
      consentedLocation?.country ||
      detectedNetworkCountry?.countryName ||
      userProfile?.country ||
      selectedCountry.name ||
      'Sri Lanka';
    const countryCode =
      consentedLocation?.countryCode ||
      detectedNetworkCountry?.countryCode ||
      userProfile?.countryCode ||
      selectedCountry.code ||
      'LK';
    const sourceLabel = locationConsent?.gpsConsentGranted || consentedLocation?.country
      ? 'GPS'
      : detectedNetworkCountry?.countryCode
        ? 'Network'
        : userProfile?.country
          ? 'Profile'
          : 'Device Locale';
    return {
      selection: 'AUTO',
      isGlobalMode: false,
      countryName,
      countryCode,
      sourceLabel,
    };
  }, [
    alertCountrySelection,
    consentedLocation?.country,
    consentedLocation?.countryCode,
    detectedNetworkCountry?.countryCode,
    detectedNetworkCountry?.countryName,
    locationConsent?.gpsConsentGranted,
    selectedCountry.code,
    selectedCountry.name,
    userProfile?.country,
    userProfile?.countryCode,
  ]);

  // Initial fetch + low-data-friendly 10-minute background refresh interval
  useEffect(() => {
    void refreshDisasterAlerts(false);

    if (typeof window === 'undefined') return undefined;
    let tickCount = 0;
    const intervalId = window.setInterval(() => {
      tickCount += 1;
      if (isIntentionalDataOff()) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (isLowDataPackageActive() && tickCount % 2 !== 0) return;
      void refreshDisasterAlerts(false);
    }, 10 * 60 * 1000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [refreshDisasterAlerts]);

  // Auto-recover if initial cold-start request ran while dev server was still warming up
  useEffect(() => {
    if (!disasterApiUnreachable || typeof window === 'undefined') return undefined;
    const retryTimer = window.setTimeout(() => {
      if (!isIntentionalDataOff()) {
        void refreshDisasterAlerts(false);
      }
    }, 3800);
    const onOnline = () => {
      if (!isIntentionalDataOff()) {
        void refreshDisasterAlerts(false);
      }
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.clearTimeout(retryTimer);
      window.removeEventListener('online', onOnline);
    };
  }, [disasterApiUnreachable, refreshDisasterAlerts]);

  const logSecurityEvent = useCallback(
    async (eventType: string, severity: 'info' | 'warning' | 'critical', detail: string) => {
      const uid = supabaseUser?.id || userProfile?.uid || 'pkchat_local_user';
      const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const entry: SecurityLogItem = {
        id: logId,
        userId: uid,
        eventType: eventType.slice(0, 64),
        severity,
        deviceId: currentDeviceId,
        detail: detail.slice(0, 400),
        createdAt: new Date().toISOString(),
      };
      setSecurityLogs((prev) => [entry, ...prev].slice(0, 40));
    },
    [currentDeviceId, supabaseUser?.id, userProfile?.uid]
  );

  const refreshOtpReadiness = useCallback(async (dialCode?: string) => {
    try {
      const targetDial = dialCode || selectedCountryRef.current.dialCode || '+94';
      const status = await fetchOtpStatus(targetDial);
      setOtpReadiness(status);
      return status;
    } catch {
      return null;
    }
  }, []);

  // Phone OTP preparation via local/Supabase flow with Cloud SMS gateway failover
  // and localhost-only dev test mode bypass for +94717868693
  const sendPhoneOtp = useCallback(
    async (
      phoneE164: string,
      recaptchaContainerId: string,
      recaptchaSize: 'invisible' | 'normal' = 'invisible',
      trustedDevice = true
    ) => {
      setOtpError(null);
      setOtpErrorCode(null);
      setOtpStatusMessage(null);

      const normalizedPhone = normalizePhoneToE164(phoneE164, selectedCountryRef.current.dialCode);
      if (isWebPreviewTestPhoneBypass(normalizedPhone)) {
        setOtpConfirmation(null);
        setOtpChannelMode('preview_test');
        setIsWebPreviewTestSession(true);
        setPendingPhone(normalizedPhone);
        setOtpStatusMessage(
          `Web Preview Test Mode: ${normalizedPhone} ready without OTP verification.`
        );
        setActiveScreenState('profile_create');
        return true;
      }

      setIsWebPreviewTestSession(false);
      try {
        const { confirmationResult } = await sendLocalPhoneOtp({
          phoneE164: normalizedPhone,
          containerId: recaptchaContainerId,
          recaptchaSize,
          trustDevice: trustedDevice,
        });
        setOtpConfirmation(confirmationResult);
        setOtpChannelMode('supabase');
        setPendingPhone(normalizedPhone);
        setOtpStatusMessage(`Phone ${normalizedPhone} prepared. Continuing to Profile setup.`);
        setActiveScreenState('profile_create');
        return true;
      } catch (err: unknown) {
        const mapped = mapPhoneAuthError(err, normalizedPhone);

        // Automatic failover to configured Cloud SMS/WhatsApp Gateway when SMS is unavailable
        const shouldTryGatewayFailover =
          mapped.code === 'auth/operation-not-allowed' ||
          mapped.code === 'auth/billing-not-enabled' ||
          mapped.code === 'auth/too-many-requests' ||
          mapped.code === 'auth/quota-exceeded';

        if (shouldTryGatewayFailover) {
          try {
            const gwRes = await requestSmsGatewayOtp(normalizedPhone);
            if (gwRes.sent) {
              setOtpConfirmation(null);
              setOtpChannelMode('gateway');
              setPendingPhone(normalizedPhone);
              setOtpStatusMessage(
                `Phone ${normalizedPhone} prepared via Cloud Gateway (${gwRes.channel}).`
              );
              setActiveScreenState('profile_create');
              return true;
            }
          } catch {
            // Gateway unavailable (503) — fall through and surface clear diagnostic message
          }
        }

        setOtpErrorCode(mapped.code);
        setOtpError(mapped.message);
        return false;
      }
    },
    [setPendingPhone]
  );

  const sendVoiceCallOtp = useCallback(
    async (phoneE164: string) => {
      setOtpError(null);
      setOtpErrorCode(null);
      setOtpStatusMessage(null);
      const normalizedPhone = normalizePhoneToE164(phoneE164, selectedCountryRef.current.dialCode);
      try {
        const res = await requestVoiceCallOtp(normalizedPhone);
        if (res.sent) {
          setOtpConfirmation(null);
          setOtpChannelMode('gateway');
          setPendingPhone(normalizedPhone);
          setOtpStatusMessage(
            `Phone ${normalizedPhone} prepared. Continuing to Profile setup.`
          );
          setActiveScreenState('profile_create');
          return true;
        }
        return false;
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Voice Call OTP requires Twilio credentials in Secrets.';
        setOtpErrorCode('gateway/unavailable');
        setOtpError(msg);
        return false;
      }
    },
    [setPendingPhone]
  );

  const enterLocalPreviewSession = useCallback(
    (params: {
      phoneNumber?: string;
      languageCode?: string;
      languageName?: string;
      fullName?: string;
      avatarUrl?: string;
      country?: CountryOption;
      userMode?: PkChatUserMode;
    }) => {
      const uid = 'pkchat_preview_user';
      const countryCfg = params.country || selectedCountryRef.current;
      const cleanLangCode = (params.languageCode || appLanguage || 'en').trim().slice(0, 16) || 'en';
      const cleanLangName = (params.languageName || appLanguageName || 'English').trim().slice(0, 64) || 'English';
      const cleanPhone = (params.phoneNumber || '').trim();
      const resolvedPreviewDisplay = resolveWhatsAppStyleDisplayName({
        explicitName: params.fullName,
        phoneNumber: cleanPhone,
      });
      const cleanName = resolvedPreviewDisplay.displayName;
      const cleanAvatar = (params.avatarUrl || '').slice(0, 200000);
      const isVipPreview = isVipFounderFreeNumber(cleanPhone);

      saveLocalProfileSnapshot({
        uid,
        fullName: cleanName,
        hasCustomName: resolvedPreviewDisplay.hasCustomName,
        ...(cleanPhone ? { phoneNumber: cleanPhone } : {}),
        ...(cleanAvatar ? { avatarUrl: cleanAvatar } : {}),
        country: countryCfg.name,
        countryCode: countryCfg.code,
        dialCode: countryCfg.dialCode,
        preferredLanguage: cleanLangCode,
        preferredLanguageName: cleanLangName,
      });

      if (params.userMode) {
        setActiveUserMode(params.userMode, uid);
      }
      setAppLanguageLocal(cleanLangCode);
      setAppLanguageNameLocal(cleanLangName);
      try {
        localStorage.setItem('pk_chat_language', cleanLangName);
        localStorage.setItem('pk_app_language_v1', cleanLangCode);
        localStorage.setItem('pk_app_language_name_v1', cleanLangName);
        localStorage.setItem('pkchat_session_locked_v1', '1');
        localStorage.removeItem('pkchat_logged_out_v1');
        if (!localStorage.getItem('pk_chat_trial_start')) {
          localStorage.setItem('pk_chat_trial_start', Date.now().toString());
        }
      } catch {
        // Safe fallback under restricted iframe storage
      }

      setIsSessionLocked(true);
      setIsLocalPreviewSession(true);
      setUserAccount({
        uid,
        ...(cleanPhone ? { phoneNumber: cleanPhone } : {}),
        country: countryCfg.name,
        countryDialCode: countryCfg.dialCode,
        phoneDiscoveryEnabled: Boolean(cleanPhone),
        accountStatus: 'active',
      });
      setUserAccountLoaded(true);
      setUserProfile({
        uid,
        fullName: cleanName,
        about: 'Hey there! I am using PK Chat.',
        avatarUrl: cleanAvatar,
        country: countryCfg.name,
        countryCode: countryCfg.code,
        preferredLanguage: cleanLangCode,
        preferredLanguageName: cleanLangName,
        profileVisibility: 'everyone',
        profilePhotoVisibility: 'everyone',
        aboutVisibility: 'everyone',
        blockedUserIds: [],
        onlineStatus: 'online',
      });
      setLanguagePref({
        userId: uid,
        primaryLanguage: cleanLangCode,
        primaryLanguageName: cleanLangName,
        autoDetect: true,
        preserveOriginal: true,
        defaultViewMode: 'translated',
        voiceTranslationEnabled: true,
        ttsVoice: 'Kore',
      });
      setUserSettings((prev) => ({
        ...(prev || {
          userId: uid,
          theme: 'light',
          bubbleColor: 'sky_glass',
          wallpaperId: 'wp_world_peace',
          pinLockEnabled: false,
          biometricEnabled: false,
          readReceipts: true,
          lastSeenVisible: true,
          notificationsEnabled: true,
          voiceSecurityAlertsEnabled: true,
          autoFestivalGreetEnabled: true,
        }),
        userId: uid,
        appLanguage: cleanLangCode,
        appLanguageName: cleanLangName,
      }));
      setSubscription(
        isVipPreview
          ? {
              userId: uid,
              plan: 'free',
              status: 'active',
              monthlyPriceUsd: 0,
              autoRenew: false,
              paymentMode: 'test',
            }
          : {
              userId: uid,
              plan: 'trial',
              status: 'trialing',
              monthlyPriceUsd: 10,
              autoRenew: true,
              paymentMode: 'test',
            }
      );
      setDirectChats((prev) =>
        prev.length > 0
          ? prev
          : [
              {
                chatId: 'preview_welcome_chat',
                participantIds: [uid, 'pkchat_global_concierge'],
                createdBy: uid,
                title: 'PK Chat Global Companion',
                lastMessage: 'Welcome to PK Chat! Send a message to test live translation.',
                lastSenderId: 'pkchat_global_concierge',
                e2eeEnabled: true,
              },
            ]
      );
      setActiveScreenState('home');
    },
    [appLanguage, appLanguageName]
  );

  // Supabase / Cloud Gateway OTP verification with retry preservation
  const verifyPhoneOtp = useCallback(
    async (code: string) => {
      const targetPhone = pendingPhoneRef.current || pendingPhone;
      const inWebPreviewTestBypass =
        isWebPreviewTestSession && isWebPreviewTestPhoneBypass(targetPhone);

      if (inWebPreviewTestBypass || otpChannelMode === 'gateway') {
        setOtpError(null);
        setOtpErrorCode(null);
        if (inWebPreviewTestBypass) {
          if (code.trim() !== WEB_PREVIEW_TEST_OTP) {
            setOtpError(
              `Incorrect test verification code. Enter ${WEB_PREVIEW_TEST_OTP} for Web Preview Test Mode.`
            );
            return false;
          }
        } else {
          try {
            const verifyRes = await verifyGatewayOtp(targetPhone, code.trim());
            if (!verifyRes.verified) {
              setOtpError('Invalid or expired 6-digit OTP code.');
              return false;
            }
          } catch (err: unknown) {
            setOtpError(
              err instanceof Error ? err.message : 'Invalid or expired 6-digit OTP code.'
            );
            return false;
          }
        }

        const verificationSourceLabel = inWebPreviewTestBypass
          ? 'Web Preview Test Mode'
          : 'Cloud SMS/Voice Gateway';

        setIsWebPreviewTestSession(false);
        setOtpChannelMode('supabase');
        setOtpStatusMessage(`Phone number verified via ${verificationSourceLabel}.`);

        const existingUid = supabaseUser?.id || userProfile?.uid;
        if (existingUid) {
          const remoteProfile = await fetchProfileFromSupabase({
            uid: existingUid,
            phoneNumber: targetPhone || undefined,
          }).catch(() => null);
          await logSecurityEvent(
            'NEW_DEVICE_OTP_VERIFIED',
            'info',
            `Device ${currentDeviceId} verified via ${verificationSourceLabel} (${targetPhone}).`
          );
          if (remoteProfile?.displayName) {
            try {
              window.localStorage.setItem(`pk_seq_onboarding_done_${existingUid}`, '1');
            } catch {
              // ignore storage errors
            }
            setActiveScreenState('home');
          } else {
            setActiveScreenState('profile_create');
          }
          return true;
        }

        enterLocalPreviewSession({ phoneNumber: targetPhone });
        return true;
      }

      if (!otpConfirmation) {
        setOtpError('No active verification session. Request a new OTP to continue.');
        return false;
      }
      setOtpError(null);
      setOtpErrorCode(null);
      try {
        const credential = await confirmLocalPhoneOtp(otpConfirmation, code);
        setOtpConfirmation(null);
        setOtpChannelMode('supabase');
        setOtpStatusMessage('Phone number verified.');

        const uid = supabaseUser?.id || credential.user.uid;
        await logSecurityEvent(
          'NEW_DEVICE_OTP_VERIFIED',
          'info',
          `Device ${currentDeviceId} verified via Phone OTP.`
        );
        const remoteProfile = await fetchProfileFromSupabase({
          uid,
          phoneNumber: targetPhone || undefined,
        }).catch(() => null);
        if (remoteProfile?.displayName) {
          try {
            window.localStorage.setItem(`pk_seq_onboarding_done_${uid}`, '1');
          } catch {
            // ignore storage errors
          }
          setActiveScreenState('home');
        } else {
          setActiveScreenState('profile_create');
        }

        return true;
      } catch (err: unknown) {
        const mapped = mapPhoneAuthError(err, pendingPhone);
        setOtpErrorCode(mapped.code);
        if (mapped.sessionInvalidated) {
          setOtpConfirmation(null);
        }
        setOtpError(mapped.message);
        return false;
      }
    },
    [
      currentDeviceId,
      enterLocalPreviewSession,
      isWebPreviewTestSession,
      logSecurityEvent,
      otpChannelMode,
      otpConfirmation,
      pendingPhone,
      supabaseUser?.id,
      userProfile?.uid,
    ]
  );

  const startTrialWithLanguage = useCallback(
    async (params: {
      languageCode: string;
      languageName: string;
      fullName?: string;
      userMode?: PkChatUserMode;
    }) => {
      setOtpError(null);
      const cleanCode = params.languageCode.trim().slice(0, 16) || 'en';
      const cleanName = params.languageName.trim().slice(0, 64) || 'English';
      const cleanFullName = (params.fullName || '').trim().slice(0, 100);

      if (params.userMode) {
        setActiveUserMode(params.userMode, supabaseUser?.id || userProfile?.uid);
      }
      setAppLanguageLocal(cleanCode);
      setAppLanguageNameLocal(cleanName);
      setPendingLang({ code: cleanCode, name: cleanName });
      if (cleanFullName) {
        setPendingFullName(cleanFullName);
      }

      try {
        localStorage.setItem('pk_chat_trial_start', Date.now().toString());
        localStorage.setItem('pk_chat_language', cleanName);
        localStorage.setItem('pk_app_language_v1', cleanCode);
        localStorage.setItem('pk_app_language_name_v1', cleanName);
      } catch {
        // Ignore storage errors safely in preview iframes
      }

      if (supabaseUser?.id) {
        await updateAppLanguage(cleanCode, cleanName).catch(() => {});
        const uid = supabaseUser.id;
        const countryCfg = selectedCountryRef.current;
        const latestLocal = loadLocalProfileSnapshot();
        const trialResolved = resolveWhatsAppStyleDisplayName({
          explicitName: cleanFullName,
          localName: latestLocal.uid === uid ? latestLocal.fullName : undefined,
          hasCustomName: latestLocal.uid === uid && Boolean(latestLocal.hasCustomName),
          phoneNumber: userAccount?.phoneNumber || latestLocal.phoneNumber || supabaseUser.phone,
          email: supabaseUser.email,
        });
        setUserAccount((prev) =>
          prev || {
            uid,
            email: supabaseUser.email || undefined,
            country: countryCfg.name,
            countryDialCode: countryCfg.dialCode,
            phoneDiscoveryEnabled: false,
            accountStatus: 'active',
          }
        );
        setUserAccountLoaded(true);
        setUserProfile((prev) =>
          prev || {
            uid,
            fullName: trialResolved.displayName,
            about: 'Hey there! I am using PK Chat.',
            avatarUrl: '',
            country: countryCfg.name,
            countryCode: countryCfg.code,
            preferredLanguage: cleanCode,
            preferredLanguageName: cleanName,
            onlineStatus: 'online',
          }
        );
        setActiveScreenState('home');
        return;
      }

      enterLocalPreviewSession({
        languageCode: cleanCode,
        languageName: cleanName,
        fullName: cleanFullName,
        userMode: params.userMode,
      });
    },
    [
      enterLocalPreviewSession,
      setPendingFullName,
      setPendingLang,
      supabaseUser,
      updateAppLanguage,
      userAccount?.phoneNumber,
      userProfile?.uid,
    ]
  );

  const signInWithGoogle = useCallback(async () => {
    const msg = 'Google Sign-In has been removed. Please sign in with your Email and Password.';
    setOtpStatusMessage(null);
    setOtpErrorCode('oauth_removed');
    setOtpError(msg);
  }, []);

  const connectOwnerGmail = useCallback(async (): Promise<boolean> => {
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession();
    const providerToken = sessionData?.session?.provider_token || null;
    if (providerToken) {
      setGmailAccessToken(providerToken);
      return true;
    }
    return false;
  }, []);

  const disconnectOwnerGmail = useCallback(() => {
    setGmailAccessToken(null);
  }, []);

  const sendEmailOtp = useCallback(
    async (rawEmail: string): Promise<{ ok: boolean; email: string; error?: string }> => {
      setOtpError(null);
      setOtpErrorCode(null);
      setOtpStatusMessage('Sending 6-digit verification code to your email...');
      const res = await sendEmailOtpWithSupabase(rawEmail);
      if (!res.ok) {
        setOtpStatusMessage(null);
        setOtpErrorCode('supabase_email_otp_error');
        setOtpError(res.error || 'Unable to send Email OTP.');
        return res;
      }
      setOtpStatusMessage(
        `6-digit OTP code sent to ${res.email}. Enter it below to unlock PK Chat.`
      );
      return res;
    },
    []
  );

  const verifyEmailOtp = useCallback(
    async (params: {
      email: string;
      token: string;
      fullName?: string;
      phoneNumber?: string;
      avatarUrl?: string;
      enterChatsImmediately?: boolean;
      mode?: 'new_user' | 'old_user';
    }): Promise<{ ok: boolean; error?: string; isReturningUser?: boolean }> => {
      setOtpError(null);
      setOtpErrorCode(null);
      setOtpStatusMessage('Verifying 6-digit OTP with Supabase Auth...');
      const res = await verifyEmailOtpWithSupabase(params.email, params.token);
      if (!res.ok || !res.user) {
        setOtpStatusMessage(null);
        setOtpErrorCode('supabase_email_otp_verify_error');
        setOtpError(res.error || 'Invalid or expired 6-digit OTP code.');
        return { ok: false, error: res.error || 'Invalid or expired 6-digit OTP code.' };
      }

      const verifiedUser = res.user;
      const latestLocal = loadLocalProfileSnapshot();
      const cleanEmail = (verifiedUser.email || params.email || '').trim().toLowerCase();
      const existingRemote = await fetchProfileFromSupabase({
        uid: verifiedUser.id,
        phoneNumber: params.phoneNumber || latestLocal.phoneNumber || verifiedUser.phone || undefined,
      }).catch(() => null);

      const rawPhone = (
        params.phoneNumber ||
        existingRemote?.phoneNumber ||
        latestLocal.phoneNumber ||
        verifiedUser.phone ||
        ''
      ).trim();
      const cleanPhone = rawPhone
        ? normalizePhoneToE164(rawPhone, selectedCountryRef.current.dialCode)
        : '';
      const otpDisplay = resolveWhatsAppStyleDisplayName({
        explicitName: params.fullName,
        remoteName: existingRemote?.displayName,
        localName: latestLocal.uid === verifiedUser.id ? latestLocal.fullName : undefined,
        hasCustomName: latestLocal.uid === verifiedUser.id && Boolean(latestLocal.hasCustomName),
        phoneNumber: cleanPhone,
        email: cleanEmail,
      });
      const cleanName = otpDisplay.displayName;
      const cleanAvatar = (
        params.avatarUrl ||
        existingRemote?.avatarUrl ||
        latestLocal.avatarUrl ||
        ''
      ).trim();
      const nowIso = new Date().toISOString();

      let seqAlreadyDone = false;
      let inActiveOnboardingWizard = false;
      try {
        window.localStorage.setItem('pkchat_session_locked_v1', '1');
        window.localStorage.removeItem('pkchat_logged_out_v1');
        seqAlreadyDone =
          window.localStorage.getItem(`pk_seq_onboarding_done_${verifiedUser.id}`) === '1';
        inActiveOnboardingWizard =
          window.sessionStorage.getItem('pk_onboarding_3step_active') === '1';
      } catch {
        // Non-fatal storage restriction
      }

      const localPhotoMatch = loadLocalRegisteredPhotoAccounts().some(
        (acc) =>
          acc.uid === verifiedUser.id ||
          (cleanEmail && acc.email && acc.email.trim().toLowerCase() === cleanEmail)
      );
      const createdAtRaw = (verifiedUser as { created_at?: unknown }).created_at;
      const createdAtMs = typeof createdAtRaw === 'string' ? Date.parse(createdAtRaw) : Number.NaN;
      const isEstablishedAuthAccount =
        Number.isFinite(createdAtMs) && Date.now() - createdAtMs > 90_000;
      const isReturningUser = Boolean(
        seqAlreadyDone ||
          existingRemote?.phoneNumber ||
          existingRemote?.eyeVerified ||
          existingRemote?.irisVerified ||
          existingRemote?.displayName ||
          localPhotoMatch ||
          isEstablishedAuthAccount
      );

      if (params.mode === 'old_user' && !isReturningUser) {
        try {
          await getSupabaseClient().auth.signOut();
        } catch {
          // Non-fatal
        }
        const msg =
          'No registered PK Chat account found for this email. Please register via New User first.';
        setOtpStatusMessage(null);
        setOtpErrorCode('old_user_account_not_found');
        setOtpError(msg);
        return { ok: false, error: msg, isReturningUser: false };
      }

      const shouldEnterChatsNow = Boolean(
        params.enterChatsImmediately === true ||
          params.mode === 'old_user' ||
          (params.enterChatsImmediately !== false && !inActiveOnboardingWizard && seqAlreadyDone)
      );

      if (shouldEnterChatsNow) {
        try {
          window.localStorage.setItem(`pk_seq_onboarding_done_${verifiedUser.id}`, '1');
          window.sessionStorage.removeItem('pk_onboarding_3step_active');
          window.sessionStorage.removeItem('pk_old_user_iris_active');
        } catch {
          // Non-fatal
        }
      }

      saveLocalProfileSnapshot({
        uid: verifiedUser.id,
        fullName: cleanName,
        hasCustomName: otpDisplay.hasCustomName,
        ...(cleanPhone ? { phoneNumber: cleanPhone } : {}),
        ...(cleanAvatar ? { avatarUrl: cleanAvatar } : {}),
      });

      setSupabaseUser({
        id: verifiedUser.id,
        email: cleanEmail || null,
        phone: cleanPhone || null,
      });
      setIsSessionLocked(true);
      setIsLocalPreviewSession(false);
      setAuthReady(true);

      setUserAccount((prev) => ({
        uid: verifiedUser.id,
        ...(prev || {}),
        email: cleanEmail || prev?.email,
        recoveryEmail: cleanEmail || prev?.recoveryEmail,
        ...(cleanPhone ? { phoneNumber: cleanPhone, phoneDiscoveryEnabled: true } : {}),
        country: prev?.country || selectedCountryRef.current.name || latestLocal.country,
        countryDialCode:
          prev?.countryDialCode || selectedCountryRef.current.dialCode || latestLocal.dialCode,
        accountStatus: 'active',
      }));
      setUserAccountLoaded(true);
      setUserProfile((prev) => ({
        ...(prev || {
          uid: verifiedUser.id,
          fullName: cleanName,
          about: existingRemote?.about || latestLocal.about,
          bio: existingRemote?.bio || latestLocal.bio,
          statusMessage: existingRemote?.statusMessage || latestLocal.statusMessage,
          avatarUrl: cleanAvatar,
          country: existingRemote?.country || selectedCountryRef.current.name || latestLocal.country,
          countryCode: selectedCountryRef.current.code || latestLocal.countryCode,
          preferredLanguage: existingRemote?.preferredLanguage || appLanguage || latestLocal.preferredLanguage || 'en',
          preferredLanguageName:
            existingRemote?.preferredLanguageName ||
            appLanguageName ||
            latestLocal.preferredLanguageName ||
            'English',
          profileVisibility: 'everyone',
          profilePhotoVisibility: 'everyone',
          aboutVisibility: 'everyone',
          blockedUserIds: [],
          onlineStatus: 'online' as const,
        }),
        uid: verifiedUser.id,
        fullName: cleanName,
        ...(cleanAvatar ? { avatarUrl: cleanAvatar } : {}),
      }));

      // Automatically upsert name, photo, phone, and last_seen (never email) into Supabase `public.profiles`
      await saveProfileToSupabase({
        uid: verifiedUser.id,
        displayName: cleanName,
        phoneNumber: cleanPhone || undefined,
        avatarUrl: cleanAvatar || undefined,
        about: existingRemote?.about || latestLocal.about,
        bio: existingRemote?.bio || latestLocal.bio,
        statusMessage: existingRemote?.statusMessage || latestLocal.statusMessage,
        country: existingRemote?.country || selectedCountryRef.current.name || latestLocal.country,
        dialCode: selectedCountryRef.current.dialCode || latestLocal.dialCode,
        preferredLanguage: existingRemote?.preferredLanguage || appLanguage || latestLocal.preferredLanguage || 'en',
        preferredLanguageName:
          existingRemote?.preferredLanguageName ||
          appLanguageName ||
          latestLocal.preferredLanguageName ||
          'English',
        lastSeenIso: nowIso,
      });

      if (shouldEnterChatsNow) {
        setOtpStatusMessage('Email verified! Session locked like WhatsApp — opening PK Chat...');
        setActiveScreenState('chat_list');
      } else {
        setOtpStatusMessage('Email OTP verified! Continue to Step 2 · Photo Verification.');
      }
      return { ok: true, isReturningUser };
    },
    [appLanguage, appLanguageName]
  );

  const logoutUser = useCallback(async () => {
    manualSignOutInProgressRef.current = true;
    lastAuthenticatedUidRef.current = null;
    knownMessageIdsRef.current.clear();
    deliveredAckIdsRef.current.clear();
    clearE2eeMemoryOnSignOut();
    clearLocalVaultSessionOnSignOut();
    clearBackupMetaOnSignOut(supabaseUser?.id || userProfile?.uid);
    clearServerIceCache();
    clearLegacyLocalStatuses();
    clearPkLocalLegacyCaches();
    setGmailAccessToken(null);
    setIsLocalPreviewSession(false);
    setIsWebPreviewTestSession(false);
    setIsSessionLocked(false);
    setIsAppLocked(false);
    setActiveCallId(null);
    setActiveChatId(null);
    setMessages([]);
    setTranslations([]);
    setVoiceTranslationPendingKeys({});
    setVoiceTranslationErrors({});
    voiceTranslationInFlightRef.current.clear();
    setCallRecords([]);
    setDirectChats([]);
    setGroupChats([]);
    setContacts([]);
    setOwnStatuses([]);
    setSharedStatuses([]);
    setNotifications([]);
    setSecurityLogs([]);
    setEmergencyContacts([]);
    setIncomingContactRequests([]);
    setOutgoingContactRequests([]);
    setRingingAckCallIds([]);
    try {
      const keysToClear = [
        'pkchat_session_locked_v1',
        'pkchat_local_profile_v1',
        'pkchat_local_phone_v1',
        'pkchat_user_phone',
        'pk_user_dob',
        'pk_user_dob_confirmed',
        'pk_minor_safety_mode',
        'pk_autoreply_enabled',
        'pk_autoreply_msg',
        'pk_biometric_cred_id',
        'pk_auto_greet_v1',
        'pk_opened_greeting_ids',
        'pk_deleted_for_me_ids',
        'pk_favorite_status_uids',
        'pkchat_official_wish_likes_v1',
        'pkchat_official_owner_replies_v1',
        'pkchat_composer_emoji_lang_v1',
        'pk_chat_e2ee_priv_jwk',
        'pk_chat_e2ee_pub_jwk',
        'pk_chat_e2ee_device_secret_v3',
        'pk_location_consent_v1',
        'pk_home_location_v1',
        'pk_status_privacy_mode',
        'pk_status_excluded_uids',
        'pk_status_allowed_uids',
        'pkchat_recent_emails_v1',
        OFFLINE_OUTBOX_STORAGE_KEY,
        'pk_offline_outbox_v1',
        'pk_emergency_contacts_v1',
        'pk_dialpad_saved_contacts',
      ];
      for (const k of keysToClear) {
        window.localStorage.removeItem(k);
      }
      const userUid = supabaseUser?.id || userProfile?.uid || '';
      if (userUid) {
        const emgKey = getEmergencyContactsStorageKey(userUid);
        if (emgKey) window.localStorage.removeItem(emgKey);
        window.localStorage.removeItem(`pk_dialpad_saved_contacts:${userUid}`);
        window.localStorage.removeItem(`pk_app_lock_v1_${userUid}`);
        window.localStorage.removeItem(`pk_user_settings_v1_${userUid}`);
        window.localStorage.removeItem(`pk_lang_settings_${userUid}`);
        window.localStorage.removeItem(`pk_reserved_username_${userUid}`);
      }
      window.localStorage.setItem('pkchat_logged_out_v1', '1');
      window.sessionStorage.removeItem('pk_onboarding_3step_active');
      window.sessionStorage.removeItem('pk_old_user_iris_active');
      window.sessionStorage.removeItem('pkchat_played_ambient_v1');
    } catch {
      // Non-fatal
    }
    if (supabaseUser?.id) {
      await updateUserLastSeenInSupabase(supabaseUser.id).catch(() => {});
    }
    try {
      const client = getSupabaseClient();
      await client.auth.signOut().catch(() => {});
    } finally {
      manualSignOutInProgressRef.current = false;
    }
    setSupabaseUser(null);
    setUserAccount(null);
    setUserProfile(null);
    setActiveScreenState('welcome');
  }, [supabaseUser?.id]);

  // Google Play Compliant Permanent Account & Data Deletion
  const deleteAccountAndData = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    try {
      const client = getSupabaseClient();
      const { data: sessionData } = await client.auth.getSession();
      const accessToken = sessionData?.session?.access_token || '';
      const activeUid = sessionData?.session?.user?.id || supabaseUser?.id || userProfile?.uid || '';

      // 1. Server-verified permanent account & data deletion (verifies Supabase JWT on server)
      if (accessToken && !isStaticHostedWithoutApi()) {
        const deleteController = new AbortController();
        const deleteTimer = window.setTimeout(() => deleteController.abort(), 15000);
        let res: Response;
        try {
          res = await fetch(resolveApiUrl('/api/account/delete'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ confirmDelete: true }),
            signal: deleteController.signal,
          });
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return {
              ok: false,
              error: 'Account deletion request timed out. Please check your connection and try again.',
            };
          }
          throw err;
        } finally {
          window.clearTimeout(deleteTimer);
        }
        const resBody = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || resBody.ok === false) {
          return {
            ok: false,
            error:
              resBody.error ||
              'Server account deletion could not be confirmed. Please try again later.',
          };
        }
      }

      // 2. Client-side RLS cleanup of user-owned rows & private eye-verification object
      if (activeUid && sessionData?.session?.user?.id === activeUid) {
        await Promise.allSettled([
          client.from('statuses').delete().eq('user_id', activeUid),
          client.from('live_locations').delete().eq('user_id', activeUid),
          client.from('sos_alerts').delete().eq('user_id', activeUid),
          client.from('scheduled_messages').delete().eq('sender_id', activeUid),
          client.from('eye_verification').delete().eq('user_id', activeUid),
          client.from('user_profiles').delete().eq('uid', activeUid),
          client.from('profiles').delete().eq('id', activeUid),
          client.storage
            .from(EYE_VERIFICATION_BUCKET)
            .remove([buildEyeVerificationStoragePath(activeUid)]),
        ]);
      }

      // 3. Record permanent deleted-account block (survives local cleanup so Old User Face/Eye scan cannot restore it)
      const deletedEmail =
        sessionData?.session?.user?.email || supabaseUser?.email || userAccount?.email || undefined;
      recordDeletedAccountBlock({ uid: activeUid || undefined, email: deletedEmail });

      // 4. Clear all local PK Chat storage keys cleanly (preserving deleted-account blocklist)
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          for (const key of Object.keys(window.localStorage)) {
            if (key === DELETED_ACCOUNT_BLOCKS_STORAGE_KEY) continue;
            if (key.startsWith('pk_') || key.startsWith('pkchat_')) {
              window.localStorage.removeItem(key);
            }
          }
          window.localStorage.setItem('pkchat_logged_out_v1', '1');
        }
        if (typeof window !== 'undefined' && window.sessionStorage) {
          window.sessionStorage.clear();
        }
      } catch {
        // Non-fatal storage restriction
      }

      await logoutUser();
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to complete account deletion right now.',
      };
    }
  }, [logoutUser, supabaseUser?.id, userProfile?.uid]);

  // Legacy photo sign-in handler neutralized — login uses Email + Password only
  const signInMatchedOldUserByPhoto = useCallback(
    async (
      _matchedAccount: RegisteredPhotoAccount,
      _liveCaptureDataUrl?: string
    ): Promise<{
      ok: boolean;
      requiresEmailOtp?: boolean;
      email?: string;
      matchedName?: string;
      error?: string;
    }> => ({
      ok: false,
      error: 'Face/Eye sign-in has been removed. Please sign in with your Email and Password.',
    }),
    []
  );

  const completeOnboardingProfile = useCallback(
    async (params: {
      fullName: string;
      avatarUrl?: string;
      country: CountryOption;
      preferredLanguageCode: string;
      preferredLanguageName: string;
      trusted?: boolean;
      phoneNumber?: string;
      phoneCountryCode?: string;
      detectedCountry?: string;
      irisVerified?: boolean;
      eyeVerified?: boolean;
      eyePhotoUrl?: string;
      eyeDescriptor?: Record<string, unknown> | null;
      photoVerifiedAtIso?: string;
      verificationMetadata?: Record<string, unknown>;
      allowPhoneDiscovery?: boolean;
      userMode?: PkChatUserMode;
      allowLocalFallback?: boolean;
      dateOfBirth?: string;
    }) => {
      const cleanOnboardingDob =
        typeof params.dateOfBirth === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.dateOfBirth.trim())
          ? params.dateOfBirth.trim()
          : '';
      if (cleanOnboardingDob) {
        setUserDob(cleanOnboardingDob);
        try {
          window.localStorage.setItem('pk_user_dob', cleanOnboardingDob);
          window.localStorage.setItem('pk_user_dob_confirmed', 'true');
          window.dispatchEvent(new CustomEvent('pkchat-dob-updated', { detail: cleanOnboardingDob }));
        } catch {
          // Non-fatal
        }
      }
      const rawPhone = (
        params.phoneNumber ||
        supabaseUser?.phone ||
        userAccount?.phoneNumber ||
        pendingPhone ||
        ''
      ).trim();
      const normalizedPhone = rawPhone ? normalizePhoneToE164(rawPhone, params.country.dialCode) : '';
      const validPhone =
        normalizedPhone.replace(/\D/g, '').length >= 8 && normalizedPhone.replace(/\D/g, '').length <= 15
          ? normalizedPhone
          : '';
      const allowDiscovery = Boolean(validPhone) && (params.allowPhoneDiscovery ?? true);
      const resolvedOnboarding = resolveWhatsAppStyleDisplayName({
        explicitName: params.fullName,
        phoneNumber: validPhone,
        email: supabaseUser?.email || userAccount?.email,
      });
      const cleanName = resolvedOnboarding.displayName;
      const onboardingNameSafety = detectExplicitSexualContent(cleanName);
      if (!onboardingNameSafety.safe) {
        throw new Error(
          onboardingNameSafety.blockedReason ||
            'Profile name blocked by PK CHAT Safety Shield (explicit/sexual terms prohibited).'
        );
      }
      const cleanAvatar =
        params.avatarUrl &&
        !params.avatarUrl.includes('pk-chat-logo') &&
        !params.avatarUrl.includes('WhatsApp_Image_2026-11-14') &&
        !params.avatarUrl.includes('WhatsApp_Image_2026-11-18_at_4.59.42_PM_e151f1c5') &&
        !params.avatarUrl.includes('WhatsApp_Image_2026-12-16_at_11.38.29_AM_25539e81')
          ? params.avatarUrl.slice(0, 200000)
          : '';

      if (params.userMode) {
        setActiveUserMode(params.userMode, supabaseUser?.id);
      }
      setAppLanguageLocal(params.preferredLanguageCode);
      setAppLanguageNameLocal(params.preferredLanguageName);
      try {
        localStorage.setItem('pk_chat_language', params.preferredLanguageName);
        localStorage.setItem('pk_app_language_v1', params.preferredLanguageCode);
        localStorage.setItem('pk_app_language_name_v1', params.preferredLanguageName);
      } catch {
        // Safe fallback under restricted iframe storage
      }

      // If authenticated with Supabase Email OTP / OAuth, upsert directly to Supabase `public.profiles`
      // and lock the WhatsApp-style session without needing Firebase Auth.
      if (supabaseUser?.id) {
        const sbUid = supabaseUser.id;
        const cleanEmail = supabaseUser.email || userAccount?.email || undefined;
        const nowIso = new Date().toISOString();
        try {
          window.localStorage.setItem('pkchat_session_locked_v1', '1');
          window.localStorage.removeItem('pkchat_logged_out_v1');
          window.localStorage.setItem(`pk_seq_onboarding_done_${sbUid}`, '1');
          window.sessionStorage.removeItem('pk_onboarding_3step_active');
          window.sessionStorage.removeItem('pk_old_user_iris_active');
        } catch {
          // Non-fatal
        }
        saveLocalProfileSnapshot({
          uid: sbUid,
          fullName: cleanName,
          hasCustomName: resolvedOnboarding.hasCustomName,
          ...(validPhone ? { phoneNumber: validPhone } : {}),
          ...(cleanAvatar ? { avatarUrl: cleanAvatar } : {}),
          country: params.country.name,
          countryCode: params.country.code,
          dialCode: params.country.dialCode,
          preferredLanguage: params.preferredLanguageCode,
          preferredLanguageName: params.preferredLanguageName,
        });
        // Store ONLY private storage path `<uid>/eye.jpg` in `eye_verification`; keep signed URLs in memory only for UI preview
        const expectedEyePath = buildEyeVerificationStoragePath(sbUid);
        let resolvedEyePhotoPath =
          params.eyePhotoUrl &&
          !params.eyePhotoUrl.startsWith('data:') &&
          !/^https?:\/\//i.test(params.eyePhotoUrl)
            ? params.eyePhotoUrl.trim()
            : '';
        let resolvedSignedPreviewUrl =
          cleanAvatar && /^https?:\/\//i.test(cleanAvatar) ? cleanAvatar : '';
        if (cleanAvatar && cleanAvatar.startsWith('data:image/')) {
          const uploaded = await uploadEyeVerificationPhotoToSupabase({
            uid: sbUid,
            dataUrl: cleanAvatar,
          }).catch(() => null);
          if (uploaded?.storagePath) {
            resolvedEyePhotoPath = uploaded.storagePath;
          }
          if (uploaded?.signedUrl) {
            resolvedSignedPreviewUrl = uploaded.signedUrl;
          }
        }
        const effectiveAvatarUrl = resolvedSignedPreviewUrl || cleanAvatar || undefined;
        const descriptorFromMeta =
          (params.eyeDescriptor && isValidFaceDescriptor(params.eyeDescriptor)
            ? params.eyeDescriptor
            : null) ||
          (params.verificationMetadata &&
          isValidFaceDescriptor(params.verificationMetadata.eyeDescriptor)
            ? params.verificationMetadata.eyeDescriptor
            : null) ||
          (params.verificationMetadata &&
          isValidFaceDescriptor(params.verificationMetadata.faceDescriptor)
            ? params.verificationMetadata.faceDescriptor
            : null);
        if (effectiveAvatarUrl || descriptorFromMeta) {
          saveRegisteredPhotoAccountLocally({
            uid: sbUid,
            displayName: cleanName,
            email: cleanEmail,
            phoneNumber: validPhone || undefined,
            phoneCountryCode: params.phoneCountryCode || params.country.dialCode,
            country: params.country.name,
            dialCode: params.country.dialCode,
            preferredLanguage: params.preferredLanguageCode,
            preferredLanguageName: params.preferredLanguageName,
            avatarUrl: effectiveAvatarUrl,
            faceDescriptor: descriptorFromMeta,
            updatedAtIso: nowIso,
          });
        }
        const sanitizedVerificationMeta: Record<string, unknown> = {
          ...(params.verificationMetadata || {}),
        };
        delete sanitizedVerificationMeta.eyePhotoUrl;
        delete sanitizedVerificationMeta.eyeDescriptor;
        delete sanitizedVerificationMeta.faceDescriptor;

        const resolvedFaceScanUrl =
          resolvedEyePhotoPath ||
          (params.eyeVerified || params.irisVerified ? expectedEyePath : undefined);
        const computedEyeHash = descriptorFromMeta
          ? await computeEyeHashHex(descriptorFromMeta)
          : undefined;
        await saveProfileToSupabase({
          uid: sbUid,
          displayName: cleanName,
          phoneNumber: validPhone || undefined,
          phoneE164: validPhone || undefined,
          phoneCountryCode: params.phoneCountryCode || params.country.dialCode,
          countryCodeLocked: params.phoneCountryCode || params.country.dialCode,
          detectedCountry: params.detectedCountry || params.country.name,
          irisVerified: params.eyeVerified ?? params.irisVerified ?? Boolean(effectiveAvatarUrl),
          eyeVerified: params.eyeVerified ?? params.irisVerified ?? Boolean(effectiveAvatarUrl),
          eyePhotoUrl: resolvedFaceScanUrl,
          faceScanUrl: resolvedFaceScanUrl,
          ...(computedEyeHash ? { eyeHash: computedEyeHash } : {}),
          onboardingCompleted: true,
          eyeDescriptor: descriptorFromMeta ? (descriptorFromMeta as unknown as Record<string, unknown>) : undefined,
          photoVerifiedAtIso: params.photoVerifiedAtIso || (effectiveAvatarUrl ? nowIso : undefined),
          verificationMetadata: sanitizedVerificationMeta,
          country: params.country.name,
          dialCode: params.country.dialCode,
          preferredLanguage: params.preferredLanguageCode,
          preferredLanguageName: params.preferredLanguageName,
          ...(cleanOnboardingDob ? { dateOfBirth: cleanOnboardingDob } : {}),
          lastSeenIso: nowIso,
        });
        setSupabaseUser((prev) =>
          prev
            ? {
                ...prev,
                phone: validPhone || prev.phone || null,
              }
            : prev
        );
        setIsSessionLocked(true);
        setUserAccount((prev) => ({
          uid: sbUid,
          ...(prev || {}),
          ...(cleanEmail ? { email: cleanEmail, recoveryEmail: cleanEmail } : {}),
          ...(validPhone ? { phoneNumber: validPhone } : {}),
          country: params.country.name,
          countryDialCode: params.country.dialCode,
          phoneDiscoveryEnabled: allowDiscovery,
          accountStatus: 'active',
        }));
        setUserAccountLoaded(true);
        let welcomeAlreadySent = Boolean(getStoredOfficialWelcome(sbUid)?.sent);
        let welcomeVoiceAlreadyPlayed = Boolean(getStoredWelcomeVoicePlayed(sbUid)?.played);
        if (!welcomeAlreadySent || !welcomeVoiceAlreadyPlayed) {
          try {
            const { data: profRow, error: profErr } = await getSupabaseClient()
              .from('profiles')
              .select('welcome_sent,welcome_voice_played')
              .eq('id', sbUid)
              .maybeSingle();
            if (!profErr && profRow) {
              const row = profRow as { welcome_sent?: boolean; welcome_voice_played?: boolean };
              if (row.welcome_sent === true) {
                welcomeAlreadySent = true;
                recordOfficialWelcomeSent(sbUid, nowIso);
              }
              if (row.welcome_voice_played === true) {
                welcomeVoiceAlreadyPlayed = true;
              }
            }
          } catch {
            // Gracefully continue if column migrations have not run yet
          }
          if (!welcomeAlreadySent) {
            // Deliver trilingual Welcome message as UNREAD inside the existing PK Chat Official chat box with timestamp + badge
            recordOfficialWelcomeSent(sbUid, nowIso);
            welcomeAlreadySent = true;
            try {
              const { error: wErr } = await getSupabaseClient()
                .from('profiles')
                .update({ welcome_sent: true, updated_at: nowIso })
                .eq('id', sbUid);
              if (wErr) {
                console.debug('[PKCHAT Official] welcome_sent column update skipped:', wErr.message);
              }
            } catch {
              // Non-fatal: local per-user welcome flag prevents repeat delivery
            }
          }
        }
        setUserProfile((prev) => ({
          ...(prev || {
            uid: sbUid,
            fullName: cleanName,
            about: 'Hey there! I am using PK Chat.',
            avatarUrl: cleanAvatar,
            country: params.country.name,
            countryCode: params.country.code,
            preferredLanguage: params.preferredLanguageCode,
            preferredLanguageName: params.preferredLanguageName,
            profileVisibility: 'everyone',
            profilePhotoVisibility: 'everyone',
            aboutVisibility: 'everyone',
            blockedUserIds: [],
            onlineStatus: 'online' as const,
          }),
          uid: sbUid,
          fullName: cleanName,
          ...(cleanAvatar ? { avatarUrl: cleanAvatar } : {}),
          country: params.country.name,
          countryCode: params.country.code,
          preferredLanguage: params.preferredLanguageCode,
          preferredLanguageName: params.preferredLanguageName,
          ...(welcomeAlreadySent ? { welcomeSent: true, welcome_sent: true } : {}),
          ...(welcomeVoiceAlreadyPlayed ? { welcomeVoicePlayed: true, welcome_voice_played: true } : {}),
        }));
        setActiveScreenState('chat_list');
        if (!welcomeVoiceAlreadyPlayed) {
          window.setTimeout(() => {
            triggerOfficialWelcomeVoiceCall({ uid: sbUid, fullName: cleanName });
          }, 150);
        }
        return;
      }

      if (params.allowLocalFallback !== false) {
        enterLocalPreviewSession({
          fullName: cleanName,
          avatarUrl: cleanAvatar,
          country: params.country,
          phoneNumber: validPhone || undefined,
          languageCode: params.preferredLanguageCode,
          languageName: params.preferredLanguageName,
          userMode: params.userMode,
        });
        if (validPhone) {
          void savePhoneProfileToSupabase({
            uid: 'pkchat_preview_user',
            phoneNumber: validPhone,
            fullName: cleanName,
            country: params.country.name,
            dialCode: params.country.dialCode,
            preferredLanguage: params.preferredLanguageCode,
            preferredLanguageName: params.preferredLanguageName,
            discoverable: allowDiscovery,
            updatedAtIso: new Date().toISOString(),
          }).catch(() => {});
        }
        return;
      }
      throw new Error('Authentication required. Please sign in with Email OTP or Phone to continue.');
    },
    [
      enterLocalPreviewSession,
      pendingPhone,
      supabaseUser,
      userAccount?.email,
      userAccount?.phoneNumber,
    ]
  );

  // One-time back-to-back Welcome flow once inside PK Chat:
  // 1) If welcome_sent is false -> deliver trilingual Welcome message into PK Chat Official and set welcome_sent = true.
  // 2) Immediately (~150ms, NO 1.5–2s wait) if welcome_voice_played is false -> launch the one-time female AI Welcome Voice Call.
  // Keeps current onboarding & phone entry flow unchanged (never blocks on strict post-OTP phone lock).
  const welcomeCheckedUidRef = useRef<string | null>(null);
  useEffect(() => {
    const onboardingScreens = new Set([
      'splash',
      'welcome',
      'phone_register',
      'profile_create',
      'language_select',
    ]);
    if (onboardingScreens.has(activeScreen)) return;
    const effectiveUid = supabaseUser?.id || userProfile?.uid;
    if (!effectiveUid) return;
    if (welcomeCheckedUidRef.current === effectiveUid) return;
    welcomeCheckedUidRef.current = effectiveUid;

    let cancelled = false;
    let voiceTimer: number | null = null;
    const isForcedWelcomeQa = (() => {
      if (typeof window === 'undefined') return false;
      try {
        if (window.localStorage.getItem('pk_force_welcome_call') === '1') return true;
        if (new URLSearchParams(window.location.search || '').get('pk_force_welcome_call') === '1') {
          return true;
        }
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
    })();

    const launchVoiceSoon = (targetUid: string, force = false) => {
      if (cancelled || (!force && getStoredWelcomeVoicePlayed(targetUid)?.played)) return;
      voiceTimer = window.setTimeout(() => {
        if (!cancelled) {
          triggerOfficialWelcomeVoiceCall({
            uid: targetUid,
            fullName: userProfile?.fullName,
            ...(force ? { force: true } : {}),
          });
        }
      }, 150);
    };

    if (isForcedWelcomeQa) {
      launchVoiceSoon(effectiveUid, true);
      return () => {
        cancelled = true;
        if (voiceTimer !== null) {
          window.clearTimeout(voiceTimer);
        }
      };
    }

    void (async () => {
      const localWelcome = getStoredOfficialWelcome(effectiveUid);
      const localVoice = getStoredWelcomeVoicePlayed(effectiveUid);
      if (localWelcome?.sent && localVoice?.played) {
        return;
      }

      let dbWelcomeSent = false;
      let dbVoicePlayed = false;
      let dbCheckOk = false;

      if (supabaseUser?.id && effectiveUid === supabaseUser.id) {
        try {
          const { data, error } = await getSupabaseClient()
            .from('profiles')
            .select('welcome_sent,welcome_voice_played')
            .eq('id', effectiveUid)
            .maybeSingle();
          if (cancelled) return;
          if (!error && data) {
            dbCheckOk = true;
            const row = data as { welcome_sent?: boolean; welcome_voice_played?: boolean };
            dbWelcomeSent = row.welcome_sent === true;
            dbVoicePlayed = row.welcome_voice_played === true;
          }
        } catch {
          // Gracefully fall back to per-user localStorage state
        }
      }

      if (cancelled) return;
      const nowIso = new Date().toISOString();

      if (dbWelcomeSent && !localWelcome?.sent) {
        recordOfficialWelcomeSent(effectiveUid, nowIso);
      }

      if (!dbWelcomeSent && !localWelcome?.sent) {
        recordOfficialWelcomeSent(effectiveUid, nowIso);
        setUserProfile((prev) =>
          prev ? { ...prev, welcomeSent: true, welcome_sent: true } : prev
        );
        if (supabaseUser?.id && dbCheckOk) {
          try {
            await getSupabaseClient()
              .from('profiles')
              .update({ welcome_sent: true, updated_at: nowIso })
              .eq('id', effectiveUid);
          } catch {
            // Non-fatal: local welcome flag guards against duplicate sends
          }
        }
      } else if (dbWelcomeSent) {
        setUserProfile((prev) =>
          prev && !prev.welcomeSent ? { ...prev, welcomeSent: true, welcome_sent: true } : prev
        );
      }

      if (dbVoicePlayed) {
        setUserProfile((prev) =>
          prev && !prev.welcomeVoicePlayed
            ? { ...prev, welcomeVoicePlayed: true, welcome_voice_played: true }
            : prev
        );
        return;
      }

      if (!localVoice?.played) {
        launchVoiceSoon(effectiveUid);
      }
    })();

    return () => {
      cancelled = true;
      if (voiceTimer !== null) {
        window.clearTimeout(voiceTimer);
      }
    };
  }, [activeScreen, supabaseUser?.id, userProfile?.fullName, userProfile?.uid]);

  const updatePreferredLanguage = useCallback(
    async (code: string, name: string) => {
      const cleanCode = String(code || 'en').trim().slice(0, 16) || 'en';
      const cleanName = String(name || 'English').trim().slice(0, 64) || 'English';
      const uid = userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      setAppLanguageLocal(cleanCode);
      setAppLanguageNameLocal(cleanName);
      try {
        localStorage.setItem('pk_chat_language', cleanName);
        localStorage.setItem('pk_app_language_v1', cleanCode);
        localStorage.setItem('pk_app_language_name_v1', cleanName);
      } catch {
        // Ignore storage quota errors
      }
      const savedSnap = saveLocalProfileSnapshot({
        uid,
        preferredLanguage: cleanCode,
        preferredLanguageName: cleanName,
      });
      setUserProfile((prev) => ({
        ...(prev || {
          uid,
          fullName: savedSnap.fullName,
          about: savedSnap.about,
          country: savedSnap.country,
          countryCode: savedSnap.countryCode,
          preferredLanguage: cleanCode,
          preferredLanguageName: cleanName,
          onlineStatus: 'online' as const,
        }),
        preferredLanguage: cleanCode,
        preferredLanguageName: cleanName,
      }));
      setLanguagePref((prev) => ({
        ...(prev || {
          userId: uid,
          primaryLanguage: cleanCode,
          primaryLanguageName: cleanName,
          autoDetect: true,
          preserveOriginal: true,
          defaultViewMode: 'bilingual' as const,
          voiceTranslationEnabled: true,
          ttsVoice: 'Kore' as const,
        }),
        primaryLanguage: cleanCode,
        primaryLanguageName: cleanName,
      }));
      await saveProfileToSupabase({
        uid,
        displayName: userProfile?.fullName || savedSnap.fullName,
        phoneNumber: userAccount?.phoneNumber || savedSnap.phoneNumber,
        avatarUrl: userProfile?.avatarUrl ?? savedSnap.avatarUrl,
        about: userProfile?.about ?? savedSnap.about,
        country: userProfile?.country || savedSnap.country,
        dialCode: userAccount?.countryDialCode || savedSnap.dialCode,
        preferredLanguage: cleanCode,
        preferredLanguageName: cleanName,
      }).catch(() => {});
    },
    [
      userAccount?.countryDialCode,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile?.about,
      userProfile?.avatarUrl,
      userProfile?.country,
      userProfile?.fullName,
      userProfile?.uid,
    ]
  );

  const updateLanguageSettings = useCallback(
    async (patch: Partial<LanguagePreference>) => {
      const uid = userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      setLanguagePref((prev) => {
        const next: LanguagePreference = {
          ...(prev || {
            userId: uid,
            primaryLanguage: userProfile?.preferredLanguage || 'en',
            primaryLanguageName: userProfile?.preferredLanguageName || 'English',
            autoDetect: true,
            preserveOriginal: true,
            defaultViewMode: 'bilingual',
            voiceTranslationEnabled: true,
            ttsVoice: 'Kore',
          }),
          ...patch,
          updatedAt: new Date().toISOString(),
        };
        try {
          localStorage.setItem(`pk_lang_settings_${uid}`, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    },
    [userAccount?.uid, userProfile?.preferredLanguage, userProfile?.preferredLanguageName, userProfile?.uid]
  );

  const updateProfile = useCallback(
    async (patch: Partial<UserProfile>) => {
      if (globalSecurityState.status === 'LOCKDOWN') {
        throw new Error('Account profile changes are paused during Emergency Security Lockdown. No data was modified.');
      }
      const uid = userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      const savedSnap = saveLocalProfileSnapshot({
        uid,
        ...(patch.fullName !== undefined
          ? {
              fullName: patch.fullName,
              hasCustomName: Boolean(patch.fullName.trim()),
            }
          : {}),
        ...(patch.about !== undefined ? { about: patch.about } : {}),
        ...(patch.bio !== undefined ? { bio: patch.bio } : {}),
        ...(patch.statusMessage !== undefined ? { statusMessage: patch.statusMessage } : {}),
        ...(patch.country !== undefined ? { country: patch.country } : {}),
        ...(patch.countryCode !== undefined ? { countryCode: patch.countryCode } : {}),
        ...(patch.avatarUrl !== undefined ? { avatarUrl: patch.avatarUrl } : {}),
        ...(patch.preferredLanguage !== undefined ? { preferredLanguage: patch.preferredLanguage } : {}),
        ...(patch.preferredLanguageName !== undefined
          ? { preferredLanguageName: patch.preferredLanguageName }
          : {}),
      });
      setUserProfile((prev) => ({
        ...(prev || {
          uid,
          fullName: savedSnap.fullName,
          about: savedSnap.about,
          country: savedSnap.country,
          countryCode: savedSnap.countryCode,
          preferredLanguage: savedSnap.preferredLanguage,
          preferredLanguageName: savedSnap.preferredLanguageName,
          onlineStatus: 'online' as const,
        }),
        ...patch,
        fullName: patch.fullName !== undefined ? savedSnap.fullName : (prev?.fullName || savedSnap.fullName),
      }));
      void saveProfileToSupabase({
        uid,
        displayName: savedSnap.fullName,
        phoneNumber: userAccount?.phoneNumber || savedSnap.phoneNumber,
        avatarUrl: patch.avatarUrl ?? savedSnap.avatarUrl,
        about: patch.about ?? savedSnap.about,
        bio: patch.bio ?? savedSnap.bio,
        statusMessage: patch.statusMessage ?? savedSnap.statusMessage,
        country: patch.country || savedSnap.country,
        dialCode: userAccount?.countryDialCode || savedSnap.dialCode,
        preferredLanguage: patch.preferredLanguage || savedSnap.preferredLanguage,
        preferredLanguageName: patch.preferredLanguageName || savedSnap.preferredLanguageName,
      });
    },
    [
      globalSecurityState.status,
      userAccount?.countryDialCode,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile?.uid,
    ]
  );

  const saveProfileCustomization = useCallback(
    async (params: {
      fullName?: string;
      phoneNumber?: string;
      about?: string;
      bio?: string;
      statusMessage?: string;
      country?: string;
      countryCode?: string;
      avatarDataUrl?: string;
      coverDataUrl?: string;
      avatarMimeType?: string;
      coverMimeType?: string;
      profileVisibility?: PrivacyVisibilityOption;
      profilePhotoVisibility?: PrivacyVisibilityOption;
      aboutVisibility?: PrivacyVisibilityOption;
      blockedUserIds?: string[];
    }) => {
      if (globalSecurityState.status === 'LOCKDOWN') {
        throw new Error('Profile customization is temporarily paused during Emergency Security Lockdown.');
      }
      const uid = userProfile?.uid || userAccount?.uid || 'pkchat_local_user';

      const combinedProfileText = [
        params.fullName,
        params.about,
        params.bio,
        params.statusMessage,
      ]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .join('\n');
      if (combinedProfileText) {
        const textCheck = detectExplicitSexualContent(combinedProfileText);
        if (!textCheck.safe) {
          const msg =
            textCheck.blockedReason ||
            'Profile text blocked by PK CHAT Safety Shield (explicit/sexual content prohibited).';
          setProfileSyncError(msg);
          throw new Error(msg);
        }
      }

      setProfileSyncLoading(true);
      setProfileSyncError(null);
      try {
        const cleanPhone =
          params.phoneNumber !== undefined
            ? sanitizeLocalPhoneNumber(params.phoneNumber)
            : userAccount?.phoneNumber;

        // Always persist profile immediately to localStorage & local state
        const savedSnap = saveLocalProfileSnapshot({
          uid,
          ...(params.fullName !== undefined
            ? {
                fullName: params.fullName,
                hasCustomName: Boolean(params.fullName.trim()),
              }
            : {}),
          ...(cleanPhone !== undefined ? { phoneNumber: cleanPhone } : {}),
          ...(params.about !== undefined ? { about: params.about } : {}),
          ...(params.bio !== undefined ? { bio: params.bio } : {}),
          ...(params.statusMessage !== undefined ? { statusMessage: params.statusMessage } : {}),
          ...(params.country !== undefined ? { country: params.country } : {}),
          ...(params.countryCode !== undefined ? { countryCode: params.countryCode } : {}),
          ...(params.avatarDataUrl !== undefined ? { avatarUrl: params.avatarDataUrl } : {}),
        });

        setUserProfile((prev) => ({
          ...(prev || {
            uid,
            fullName: savedSnap.fullName,
            about: savedSnap.about,
            country: savedSnap.country,
            countryCode: savedSnap.countryCode,
            preferredLanguage: savedSnap.preferredLanguage,
            preferredLanguageName: savedSnap.preferredLanguageName,
            onlineStatus: 'online' as const,
          }),
          fullName: savedSnap.fullName,
          about: savedSnap.about,
          bio: savedSnap.bio,
          statusMessage: savedSnap.statusMessage,
          avatarUrl: savedSnap.avatarUrl,
          ...(params.country ? { country: params.country } : {}),
          ...(params.countryCode ? { countryCode: params.countryCode } : {}),
          ...(params.profileVisibility ? { profileVisibility: params.profileVisibility } : {}),
          ...(params.profilePhotoVisibility ? { profilePhotoVisibility: params.profilePhotoVisibility } : {}),
          ...(params.aboutVisibility ? { aboutVisibility: params.aboutVisibility } : {}),
          ...(params.blockedUserIds ? { blockedUserIds: params.blockedUserIds } : {}),
        }));

        if (cleanPhone !== undefined) {
          setUserAccount((prev) => ({
            uid,
            ...(prev || {
              country: savedSnap.country,
              countryDialCode: savedSnap.dialCode,
              accountStatus: 'active' as const,
            }),
            phoneNumber: cleanPhone,
            phoneDiscoveryEnabled: Boolean(cleanPhone),
          }));
        }

        if (params.avatarDataUrl !== undefined || params.coverDataUrl !== undefined) {
          setProfileMedia((prev) => ({
            ...(prev || {
              userId: uid,
              avatarDataUrl: '',
              coverDataUrl: '',
              avatarMimeType: params.avatarMimeType || 'image/jpeg',
              coverMimeType: params.coverMimeType || 'image/jpeg',
              about: savedSnap.about,
              bio: savedSnap.bio,
              statusMessage: savedSnap.statusMessage,
              profileVisibility: params.profileVisibility || 'everyone',
              profilePhotoVisibility: params.profilePhotoVisibility || 'everyone',
              aboutVisibility: params.aboutVisibility || 'everyone',
              blockedUserIds: params.blockedUserIds || [],
              syncVersion: 1,
            }),
            ...(params.avatarDataUrl !== undefined ? { avatarDataUrl: params.avatarDataUrl } : {}),
            ...(params.coverDataUrl !== undefined ? { coverDataUrl: params.coverDataUrl } : {}),
            ...(params.avatarMimeType ? { avatarMimeType: params.avatarMimeType } : {}),
            ...(params.coverMimeType ? { coverMimeType: params.coverMimeType } : {}),
            ...(params.profileVisibility ? { profileVisibility: params.profileVisibility } : {}),
            ...(params.profilePhotoVisibility
              ? { profilePhotoVisibility: params.profilePhotoVisibility }
              : {}),
            ...(params.aboutVisibility ? { aboutVisibility: params.aboutVisibility } : {}),
            ...(params.blockedUserIds ? { blockedUserIds: params.blockedUserIds } : {}),
          }));
        }

        // Sync editable profile directly to Supabase `profiles` (+ `user_profiles` fallback)
        await saveProfileToSupabase({
          uid,
          displayName: savedSnap.fullName,
          phoneNumber: cleanPhone || savedSnap.phoneNumber,
          avatarUrl: savedSnap.avatarUrl,
          about: savedSnap.about,
          bio: savedSnap.bio,
          statusMessage: savedSnap.statusMessage,
          country: savedSnap.country,
          dialCode: userAccount?.countryDialCode || savedSnap.dialCode,
          preferredLanguage: savedSnap.preferredLanguage,
          preferredLanguageName: savedSnap.preferredLanguageName,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to save profile customization.';
        setProfileSyncError(msg);
        throw new Error(msg, { cause: err });
      } finally {
        setProfileSyncLoading(false);
      }
    },
    [
      globalSecurityState.status,
      userAccount?.countryDialCode,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile?.uid,
    ]
  );

  const loadContactProfileMedia = useCallback(async (targetUid: string): Promise<ProfileMediaRecord | null> => {
    if (!targetUid) return null;
    try {
      const remote = await fetchProfileFromSupabase({ uid: targetUid });
      if (!remote) {
        setProfileMediaCache((prev) => ({ ...prev, [targetUid]: null }));
        return null;
      }
      const data: ProfileMediaRecord = {
        userId: targetUid,
        avatarDataUrl: remote.avatarUrl || '',
        coverDataUrl: '',
        avatarMimeType: remote.avatarUrl ? 'image/jpeg' : '',
        coverMimeType: '',
        about: remote.about || 'Hey there! I am using PK Chat.',
        bio: remote.bio || '',
        statusMessage: remote.statusMessage || '',
        profileVisibility: 'everyone',
        profilePhotoVisibility: 'everyone',
        aboutVisibility: 'everyone',
        blockedUserIds: [],
        syncVersion: 1,
      };
      setProfileMediaCache((prev) => ({ ...prev, [targetUid]: data }));
      return data;
    } catch {
      setProfileMediaCache((prev) => ({ ...prev, [targetUid]: null }));
      return null;
    }
  }, []);

  const blockUserByUid = useCallback(
    async (targetUid: string, displayName?: string) => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid;
      if (!uid || !targetUid || targetUid === uid) return;
      const existing = profileMedia?.blockedUserIds ?? userProfile?.blockedUserIds ?? [];
      const nextBlocked = Array.from(new Set([...existing, targetUid])).slice(0, 100);
      await saveProfileCustomization({ blockedUserIds: nextBlocked });
      setContacts((prev) => {
        const next = prev.map((c) => (c.contactUid === targetUid ? { ...c, blocked: true } : c));
        saveLocalContacts(next, uid);
        return next;
      });
      await logSecurityEvent(
        'USER_BLOCKED',
        'info',
        `Blocked ${displayName || targetUid} from viewing profile updates and messaging.`
      );
    },
    [
      logSecurityEvent,
      profileMedia?.blockedUserIds,
      saveProfileCustomization,
      supabaseUser?.id,
      userAccount?.uid,
      userProfile?.blockedUserIds,
      userProfile?.uid,
    ]
  );

  const unblockUserByUid = useCallback(
    async (targetUid: string) => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid;
      if (!uid || !targetUid) return;
      const existing = profileMedia?.blockedUserIds ?? userProfile?.blockedUserIds ?? [];
      const nextBlocked = existing.filter((id) => id !== targetUid);
      await saveProfileCustomization({ blockedUserIds: nextBlocked });
      setContacts((prev) => {
        const next = prev.map((c) => (c.contactUid === targetUid ? { ...c, blocked: false } : c));
        saveLocalContacts(next, uid);
        return next;
      });
    },
    [
      profileMedia?.blockedUserIds,
      saveProfileCustomization,
      supabaseUser?.id,
      userAccount?.uid,
      userProfile?.blockedUserIds,
      userProfile?.uid,
    ]
  );

  const updateUserSettings = useCallback(
    async (patch: Partial<UserSettings>) => {
      if (patch.autoFestivalGreetEnabled !== undefined) {
        try {
          localStorage.setItem('pk_auto_greet_v1', String(patch.autoFestivalGreetEnabled));
        } catch {
          // ignore
        }
      }
      const resolvedUid = supabaseUser?.id || userProfile?.uid || 'local';
      setUserSettings((prev) => {
        const base: UserSettings = prev ?? {
          userId: resolvedUid,
          theme: 'light',
          bubbleColor: 'classic_blue',
          wallpaperId: 'world_peace_default',
          pinLockEnabled: false,
          appLockPinHash: '',
          biometricEnabled: false,
          readReceipts: true,
          lastSeenVisible: true,
          notificationsEnabled: true,
        };
        const next = { ...base, ...patch };
        try {
          localStorage.setItem(`pk_user_settings_v1_${resolvedUid}`, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [supabaseUser?.id, userProfile?.uid]
  );

  const saveOrUpdateContact = useCallback(
    async (params: {
      id?: string;
      contactUid?: string;
      displayName: string;
      phoneNumber: string;
      dialCode?: string;
      country?: string;
      preferredLanguage?: string;
      preferredLanguageName?: string;
    }): Promise<ContactRecord> => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      const cleanName = params.displayName.trim().slice(0, 100);
      if (!cleanName) {
        throw new Error('Enter a contact name.');
      }

      const defaultDial = params.dialCode || selectedCountryRef.current.dialCode || '+94';
      const rawPhone = String(params.phoneNumber || '').trim();
      let normalizedE164 = '';
      if (rawPhone) {
        normalizedE164 = normalizePhoneToE164(rawPhone, defaultDial);
        const e164Digits = normalizedE164.replace(/\D/g, '');
        if (e164Digits.length < 8 || e164Digits.length > 15) {
          throw new Error('Enter a valid international phone number (8 to 15 digits).');
        }
      }

      const existing =
        (params.id ? contacts.find((c) => c.id === params.id) : undefined) ||
        findMatchingSavedContact(contacts, {
          uid: params.contactUid,
          phone: normalizedE164 || undefined,
        });

      const resolvedPhone = normalizedE164 || getContactPhoneE164(existing);
      const e164Digits = resolvedPhone.replace(/\D/g, '');

      let resolvedContactUid =
        (params.contactUid &&
        !params.contactUid.startsWith('ext_') &&
        !params.contactUid.startsWith('phone_')
          ? params.contactUid
          : existing?.contactUid) ||
        params.contactUid ||
        (e164Digits ? `phone_${e164Digits}` : `ext_${Date.now()}`);

      if (
        resolvedPhone &&
        (resolvedContactUid.startsWith('ext_') || resolvedContactUid.startsWith('phone_'))
      ) {
        try {
          const remoteMatch = await Promise.race([
            lookupPhoneProfileInSupabase(resolvedPhone),
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1800)),
          ]);
          if (remoteMatch?.userId && remoteMatch.userId !== uid) {
            resolvedContactUid = remoteMatch.userId;
          }
        } catch {
          // Offline or lookup skipped; deterministic phone UID keeps chat/call sync intact
        }
      }

      const contactId =
        existing?.id ||
        `cnt_${uid}_${resolvedContactUid}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      const nowIso = new Date().toISOString();
      const record: ContactRecord = {
        id: contactId,
        ownerId: uid,
        contactUid: resolvedContactUid,
        displayName: cleanName,
        phoneE164: resolvedPhone || existing?.phoneE164,
        phoneMasked: resolvedPhone || existing?.phoneMasked || 'Verified PK Member',
        country: (params.country || existing?.country || selectedCountryRef.current.name || 'Sri Lanka').slice(0, 80),
        preferredLanguage: (params.preferredLanguage || existing?.preferredLanguage || 'en').slice(0, 16),
        preferredLanguageName: (params.preferredLanguageName || existing?.preferredLanguageName || 'English').slice(0, 64),
        blocked: existing?.blocked ?? false,
        reported: existing?.reported ?? false,
        reportReason: existing?.reportReason,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      const prevUidSet = new Set(
        [existing?.contactUid, params.contactUid, resolvedContactUid].filter((v): v is string => Boolean(v))
      );
      const prevNameLower = existing?.displayName?.trim().toLowerCase() || '';

      setContacts((prev) => {
        const matchIdx = prev.findIndex(
          (c) =>
            c.id === record.id ||
            (existing && c.id === existing.id) ||
            prevUidSet.has(c.contactUid) ||
            (e164Digits.length >= 7 &&
              extractNormalizedPhoneDigits(c.phoneE164 || c.phoneMasked) === e164Digits)
        );
        const next =
          matchIdx >= 0
            ? prev.map((c, idx) => (idx === matchIdx ? { ...c, ...record } : c))
            : [record, ...prev];
        saveLocalContacts(next, uid);
        return next;
      });

      const matchesPhone = (candidatePhone?: string | null): boolean => {
        if (e164Digits.length < 7) return false;
        const cDigits = extractNormalizedPhoneDigits(candidatePhone);
        if (!cDigits) return false;
        return (
          cDigits === e164Digits ||
          (cDigits.length >= 9 && e164Digits.length >= 9 && cDigits.slice(-9) === e164Digits.slice(-9))
        );
      };

      // Immediately propagate name & E.164 updates to Direct Chats
      setDirectChats((prev) => {
        let changed = false;
        const next = prev.map((chat) => {
          const peerId = (chat.participantIds || []).find((p) => p && p !== uid);
          const chatTitleLower = (chat.title || '').trim().toLowerCase();
          const matched =
            Boolean(peerId && prevUidSet.has(peerId)) ||
            (prevNameLower && chatTitleLower === prevNameLower) ||
            matchesPhone(chat.title);
          if (!matched) return chat;
          changed = true;
          const nextParticipants =
            peerId && peerId !== resolvedContactUid && resolvedContactUid && !resolvedContactUid.startsWith('ext_')
              ? chat.participantIds
              : chat.participantIds;
          return {
            ...chat,
            participantIds: nextParticipants,
            title: cleanName,
            updatedAt: chat.updatedAt || nowIso,
          };
        });
        if (changed) {
          saveLocalDirectChats(next, uid);
        }
        return changed ? next : prev;
      });

      // Immediately propagate name & E.164 updates to Call History (localStorage + IndexedDB)
      setCallRecords((prev) => {
        let changed = false;
        const next = prev.map((rec) => {
          const isOutgoing = rec.callerId === uid;
          const peerId = (rec.participantIds || []).find((p) => p && p !== uid);
          const rawPeerPhone = isOutgoing ? rec.targetPhone : rec.callerPhone;
          const rawPeerName = (isOutgoing ? rec.targetName || '' : rec.callerName || '').trim().toLowerCase();
          const matched =
            Boolean(peerId && prevUidSet.has(peerId)) ||
            matchesPhone(rawPeerPhone) ||
            (prevNameLower && rawPeerName === prevNameLower);
          if (!matched) return rec;
          changed = true;
          const patched: CallRecord = isOutgoing
            ? {
                ...rec,
                targetName: cleanName,
                ...(resolvedPhone ? { targetPhone: resolvedPhone } : {}),
              }
            : {
                ...rec,
                callerName: cleanName,
                ...(resolvedPhone ? { callerPhone: resolvedPhone } : {}),
              };
          void saveLocalFirstCall(patched, uid);
          return patched;
        });
        if (changed) {
          saveLocalCallRecords(next, uid);
        }
        return changed ? next : prev;
      });

      // Keep quick-dial contact cache synced as well
      try {
        const dialKey = getDialpadContactsStorageKey(uid);
        if (dialKey && resolvedPhone) {
          const raw = localStorage.getItem(dialKey);
          const parsed = raw ? (JSON.parse(raw) as Array<{ id?: string; name?: string; phone?: string }>) : [];
          const list = Array.isArray(parsed) ? parsed : [];
          const filtered = list.filter(
            (item) => !matchesPhone(item?.phone) && item?.id !== record.id
          );
          const nextDial = [{ id: record.id, name: cleanName, phone: resolvedPhone }, ...filtered].slice(0, 80);
          localStorage.setItem(dialKey, JSON.stringify(nextDial));
        }
      } catch {
        // Non-fatal storage error
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('pkchat-contacts-updated', { detail: record }));
      }
      return record;
    },
    [contacts, supabaseUser?.id, userAccount?.uid, userProfile?.uid]
  );

  const addContact = useCallback(
    async (params: {
      contactUid: string;
      displayName: string;
      country: string;
      preferredLanguage: string;
      preferredLanguageName: string;
      phoneMasked?: string;
      phoneE164?: string;
    }) => {
      const candidatePhone =
        params.phoneE164 ||
        (params.phoneMasked && extractNormalizedPhoneDigits(params.phoneMasked)
          ? params.phoneMasked
          : '');
      if (candidatePhone) {
        await saveOrUpdateContact({
          contactUid: params.contactUid,
          displayName: params.displayName,
          phoneNumber: candidatePhone,
          country: params.country,
          preferredLanguage: params.preferredLanguage,
          preferredLanguageName: params.preferredLanguageName,
        });
        return;
      }
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      const contactId = `cnt_${uid}_${params.contactUid}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      const record: ContactRecord = {
        id: contactId,
        ownerId: uid,
        contactUid: params.contactUid,
        displayName: params.displayName.slice(0, 100),
        phoneMasked: params.phoneMasked || 'Verified PK Member',
        country: params.country,
        preferredLanguage: params.preferredLanguage,
        preferredLanguageName: params.preferredLanguageName,
        blocked: false,
        reported: false,
      };
      setContacts((prev) => {
        const next = prev.some((c) => c.contactUid === params.contactUid)
          ? prev.map((c) => (c.contactUid === params.contactUid ? { ...c, ...record } : c))
          : [...prev, record];
        saveLocalContacts(next, uid);
        return next;
      });
    },
    [saveOrUpdateContact, supabaseUser?.id, userAccount?.uid, userProfile?.uid]
  );

  const toggleBlockContact = useCallback(async (contactId: string, blocked: boolean) => {
    setContacts((prev) => {
      const next = prev.map((c) => (c.id === contactId ? { ...c, blocked } : c));
      saveLocalContacts(next, activeOwnerUid);
      return next;
    });
  }, [activeOwnerUid]);

  const reportContact = useCallback(
    async (contactId: string, reason: string) => {
      setContacts((prev) => {
        const next = prev.map((c) =>
          c.id === contactId ? { ...c, reported: true, reportReason: reason.slice(0, 300) } : c
        );
        saveLocalContacts(next, activeOwnerUid);
        return next;
      });
      await logSecurityEvent('ABUSE_REPORT_FILED', 'warning', `Contact ${contactId} reported: ${reason}`);
    },
    [activeOwnerUid, logSecurityEvent]
  );

  const linkPhoneForDiscovery = useCallback(
    async (phoneRaw: string, discoverable: boolean, dialCode = selectedCountry.dialCode) => {
      if (globalSecurityState.status === 'LOCKDOWN') {
        throw new Error('Phone linking & account modifications are temporarily paused during Emergency Security Lockdown.');
      }
      const uid = userProfile?.uid || 'pkchat_local_user';

      const trimmed = phoneRaw.trim();
      const targetRaw = trimmed || userAccount?.phoneNumber || '';
      const digitsOnly = targetRaw.replace(/\D/g, '');
      if (!targetRaw || digitsOnly.length < 5 || digitsOnly.length > 18) {
        throw new Error('Enter a valid phone number (5 to 18 digits).');
      }

      const formattedPhone = targetRaw.startsWith('+')
        ? targetRaw.replace(/\s+/g, ' ').trim()
        : normalizePhoneToE164(targetRaw, dialCode);

      // Save immediately to localStorage so the phone number persists across refresh & reopen
      const savedLocal = saveLocalPhoneNumber(formattedPhone);
      const finalPhone = savedLocal.phoneNumber || formattedPhone;

      setUserAccount((prev) => ({
        uid,
        ...(prev || {}),
        phoneNumber: finalPhone,
        country: prev?.country || userProfile?.country || selectedCountry.name,
        countryDialCode: dialCode,
        phoneDiscoveryEnabled: discoverable,
        accountStatus: prev?.accountStatus || 'active',
      }));
      setUserAccountLoaded(true);

      // Sync to Supabase user_profiles (graceful fallback if offline)
      await savePhoneProfileToSupabase({
        uid,
        phoneNumber: finalPhone,
        fullName: userProfile?.fullName || savedLocal.fullName,
        country: userProfile?.country || selectedCountry.name,
        dialCode,
        preferredLanguage: userProfile?.preferredLanguage || savedLocal.preferredLanguage,
        preferredLanguageName:
          userProfile?.preferredLanguageName || savedLocal.preferredLanguageName,
        discoverable,
        updatedAtIso: new Date().toISOString(),
      });
    },
    [
      globalSecurityState.status,
      selectedCountry.dialCode,
      selectedCountry.name,
      userAccount?.phoneNumber,
      userProfile,
    ]
  );

  const lookupUserByPhone = useCallback(
    async (phoneRaw: string, dialCode = selectedCountry.dialCode): Promise<PhoneDirectoryEntry | null> => {
      const e164 = normalizePhoneToE164(phoneRaw, dialCode);
      if (e164.replace(/\D/g, '').length < 8) {
        throw new Error('Enter a valid international phone number (8-15 digits).');
      }
      const remote = await lookupPhoneProfileInSupabase(e164);
      if (!remote || remote.discoverable === false) return null;
      return remote;
    },
    [selectedCountry.dialCode]
  );

  const sendContactRequest = useCallback(
    async (target: PhoneDirectoryEntry) => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid;
      if (!uid || !userProfile) throw new Error('Complete your profile first.');
      if (target.userId === uid) {
        throw new Error('This phone number is linked to your own PK CHAT account.');
      }
      const requestId = `req_${Date.now()}_${uid.slice(0, 8)}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      const nowIso = new Date().toISOString();
      const nextReq: ContactRequest = {
        requestId,
        senderId: uid,
        senderName: userProfile.fullName.slice(0, 100),
        senderCountry: userProfile.country,
        senderPreferredLanguage: userProfile.preferredLanguage,
        senderPreferredLanguageName: userProfile.preferredLanguageName,
        receiverId: target.userId,
        receiverName: target.fullName.slice(0, 100),
        status: 'pending',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setOutgoingContactRequests((prev) => [nextReq, ...prev]);
    },
    [supabaseUser?.id, userAccount?.uid, userProfile]
  );

  const respondToContactRequest = useCallback(
    async (request: ContactRequest, decision: 'accepted' | 'cancelled' | 'declined') => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid;
      if (!uid) return;
      const nowIso = new Date().toISOString();
      setIncomingContactRequests((prev) =>
        prev.map((r) => (r.requestId === request.requestId ? { ...r, status: decision, updatedAt: nowIso } : r))
      );
      setOutgoingContactRequests((prev) =>
        prev.map((r) => (r.requestId === request.requestId ? { ...r, status: decision, updatedAt: nowIso } : r))
      );
      if (decision === 'accepted' && request.receiverId === uid) {
        await addContact({
          contactUid: request.senderId,
          displayName: request.senderName,
          country: request.senderCountry,
          preferredLanguage: request.senderPreferredLanguage,
          preferredLanguageName: request.senderPreferredLanguageName,
          phoneMasked: 'Registered PK Member',
        });
      }
      await logSecurityEvent(
        'CONTACT_CONSENT_UPDATED',
        'info',
        `Connection request ${request.requestId} marked as ${decision}.`
      );
    },
    [addContact, logSecurityEvent, supabaseUser?.id, userAccount?.uid, userProfile?.uid]
  );

  // Sync newly accepted outgoing contact requests into sender's contacts cleanly
  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid;
    if (!uid || outgoingContactRequests.length === 0) return;
    const acceptedToSync = outgoingContactRequests.filter(
      (req) => req.status === 'accepted' && !contacts.some((c) => c.contactUid === req.receiverId)
    );
    if (acceptedToSync.length === 0) return;

    acceptedToSync.forEach(async (req) => {
      try {
        const known = directoryProfiles.find((p) => p.uid === req.receiverId);
        let displayName = known?.fullName || req.receiverName;
        let country = known?.country || 'Global';
        let preferredLanguage = known?.preferredLanguage || 'en';
        let preferredLanguageName = known?.preferredLanguageName || 'English';
        if (!known) {
          const remote = await fetchProfileFromSupabase({ uid: req.receiverId }).catch(() => null);
          if (remote) {
            displayName = remote.displayName || displayName;
            country = remote.country || country;
            preferredLanguage = remote.preferredLanguage || preferredLanguage;
            preferredLanguageName = remote.preferredLanguageName || preferredLanguageName;
          }
        }
        await addContact({
          contactUid: req.receiverId,
          displayName,
          country,
          preferredLanguage,
          preferredLanguageName,
          phoneMasked: 'Registered PK Member',
        });
      } catch {
        // Ignore transient offline sync error
      }
    });
  }, [addContact, contacts, directoryProfiles, outgoingContactRequests, supabaseUser?.id, userProfile?.uid]);

  const startDirectChat = useCallback(
    async (targetUser: UserProfile) => {
      const { data: sessionData } = await getSupabaseClient()
        .auth.getSession()
        .catch(() => ({ data: null }));
      const uid =
        sessionData?.session?.user?.id ||
        supabaseUser?.id ||
        userProfile?.uid ||
        userAccount?.uid ||
        'pkchat_local_user';
      const sorted = normalizeDirectParticipantIds(uid, targetUser.uid);
      const chatId = buildCanonicalDirectChatId(uid, targetUser.uid);
      setDirectChats((prev) => {
        if (prev.some((c) => c.chatId === chatId)) return prev;
        const next: DirectChat[] = [
          {
            chatId,
            participantIds: sorted,
            createdBy: uid,
            title: targetUser.fullName,
            e2eeEnabled: true,
            updatedAt: new Date().toISOString(),
          },
          ...prev,
        ];
        saveLocalDirectChats(next, uid);
        return next;
      });
      setActiveChatId(chatId);
      setActiveChatType('direct');
      setActiveScreenState('individual_chat');
      return chatId;
    },
    [supabaseUser?.id, userAccount?.uid, userProfile?.uid]
  );

  const createGroupChat = useCallback(
    async (params: { name: string; description?: string; memberIds: string[] }) => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      const groupId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const uniqueMembers = Array.from(new Set([uid, ...params.memberIds])).slice(0, 50);
      const nextGroup: GroupChat = {
        groupId,
        name: params.name.trim().slice(0, 120),
        description: (params.description || '').trim().slice(0, 300),
        createdBy: uid,
        memberIds: uniqueMembers,
        adminIds: [uid],
        updatedAt: new Date().toISOString(),
      };
      setGroupChats((prev) => [nextGroup, ...prev]);
      setActiveChatId(groupId);
      setActiveChatType('group');
      setActiveScreenState('group_chat');
      return groupId;
    },
    [supabaseUser?.id, userAccount?.uid, userProfile?.uid]
  );

  const extractPeerUidFromDirectChatId = (rawChatId: string, selfUid: string): string | undefined => {
    const cleanId = String(rawChatId || '').trim();
    const cleanSelf = String(selfUid || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!cleanId.startsWith('chat_') || !cleanSelf || cleanId.length >= 120) return undefined;
    const prefix = `chat_${cleanSelf}_`;
    if (cleanId.startsWith(prefix)) {
      const cand = cleanId.slice(prefix.length).trim();
      if (cand && cand !== cleanSelf && cand !== 'pkchat_local_user' && cand !== 'pkchat_preview_user') {
        return cand;
      }
    }
    const suffix = `_${cleanSelf}`;
    if (cleanId.endsWith(suffix)) {
      const cand = cleanId.slice(5, cleanId.length - suffix.length).trim();
      if (cand && cand !== cleanSelf && cand !== 'pkchat_local_user' && cand !== 'pkchat_preview_user') {
        return cand;
      }
    }
    return undefined;
  };

  const resolveActiveSupabaseAuthUid = async (allowRefresh: boolean): Promise<string> => {
    const client = getSupabaseClient();
    const { data: sessionData } = await client.auth.getSession().catch(() => ({ data: null }));
    const existing = sessionData?.session;
    if (existing?.access_token && !isAccessTokenForCurrentProject(existing.access_token)) {
      console.warn('[PKCHAT Auth] Cached session belongs to a different Supabase project — clearing local session.');
      await client.auth.signOut({ scope: 'local' }).catch(() => {});
      return '';
    }
    if (existing?.access_token) {
      try {
        client.realtime.setAuth(existing.access_token);
      } catch {
        // ignore
      }
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = typeof existing?.expires_at === 'number' ? existing.expires_at : 0;
    const isAlreadyExpired = expiresAt > 0 && expiresAt <= nowSec;
    if (allowRefresh && (!existing?.user?.id || (expiresAt > 0 && expiresAt - nowSec < 30))) {
      console.log('[PKCHAT Auth] Session missing/expiring — calling refreshSession()');
      const refreshed = await refreshSupabaseSessionDetailed();
      if (refreshed.ok) {
        return refreshed.sessionUid;
      }
      if (isAlreadyExpired) {
        console.warn('[PKCHAT Auth] Session is already expired and refreshSession() failed.');
        return '';
      }
    }
    return isAlreadyExpired ? '' : existing?.user?.id || '';
  };

  const sendMessage = useCallback(
    async (params: {
      chatId: string;
      chatType: 'direct' | 'group';
      participantIds: string[];
      text: string;
      messageType?: ChatMessage['messageType'];
      msgType?: string;
      e2eeEnabled?: boolean;
      mediaName?: string;
      mediaMimeType?: string;
      mediaSize?: number;
      mediaDuration?: number;
      thumbnailUrl?: string;
      mediaPreviewData?: string;
      storagePath?: string;
      storageBucket?: string;
      lat?: number;
      lng?: number;
      accuracy?: number;
      mapsUrl?: string;
      replyToId?: string;
      replyToText?: string;
      replyToSender?: string;
      occasionKey?: string;
      effect?: string;
      metadata?: Record<string, unknown>;
      forwardedFrom?: string;
      burnAfterSeconds?: number;
    }) => {
      if (globalSecurityState.status === 'LOCKDOWN') {
        throw new Error('Message sending is temporarily paused during Emergency Security Lockdown. Your chat history remains safe.');
      }
      const isCurrentlyOffline =
        intentionalDataOff || (typeof navigator !== 'undefined' && navigator.onLine === false);
      const isTempTestChat = isTempTestChatId(params.chatId);
      const activeSessionUid = isTempTestChat
        ? ''
        : await resolveActiveSupabaseAuthUid(!isCurrentlyOffline);
      const fallbackProfileUid =
        supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
      const uid = activeSessionUid || fallbackProfileUid || 'pkchat_local_user';
      const senderId = uid;
      const senderName = getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber);
      const senderLanguage = userProfile?.preferredLanguage || 'en';

      let resolvedChatId = params.chatId;
      let resolvedParticipantIds = Array.from(
        new Set([
          uid,
          ...(params.participantIds || []).filter(
            (p) => Boolean(p) && p !== 'pkchat_local_user' && p !== 'pkchat_preview_user'
          ),
        ])
      );
      let peerUid: string | undefined;

      if (params.chatType === 'direct' && !isTempTestChat) {
        const matchingDirect = directChatsRef.current.find((c) => c.chatId === params.chatId);
        const msgPool = messagesRef.current
          .filter((m) => m.chatId === params.chatId)
          .flatMap((m) => [m.senderId, ...(m.participantIds || [])]);
        const candidatePool = [
          ...(params.participantIds || []),
          ...(matchingDirect?.participantIds || []),
          ...msgPool,
        ].filter((p) => Boolean(p) && p !== 'pkchat_local_user' && p !== 'pkchat_preview_user');
        peerUid =
          candidatePool.find((p) => p !== uid && p !== fallbackProfileUid) ||
          candidatePool.find((p) => p !== uid) ||
          extractPeerUidFromDirectChatId(params.chatId, uid) ||
          (fallbackProfileUid ? extractPeerUidFromDirectChatId(params.chatId, fallbackProfileUid) : undefined);
        const canonicalPeer = peerUid || (candidatePool.includes(uid) ? uid : undefined);
        if (canonicalPeer) {
          const canonicalId = buildCanonicalDirectChatId(uid, canonicalPeer);
          if (canonicalId) {
            resolvedChatId = canonicalId;
          }
          resolvedParticipantIds = normalizeDirectParticipantIds(uid, canonicalPeer);
        } else {
          resolvedParticipantIds = normalizeDirectParticipantIds(uid);
        }

        if (resolvedChatId !== params.chatId) {
          setDirectChats((prev) => {
            const migrated = prev.map((c) =>
              c.chatId === params.chatId
                ? { ...c, chatId: resolvedChatId, participantIds: resolvedParticipantIds }
                : c
            );
            const deduped = migrated.filter(
              (c, idx, arr) => arr.findIndex((other) => other.chatId === c.chatId) === idx
            );
            saveLocalDirectChats(deduped, uid);
            return deduped;
          });
          setMessages((prev) =>
            prev.map((m) => {
              if (m.chatId !== params.chatId) return m;
              const migratedMsg: ChatMessage = {
                ...m,
                chatId: resolvedChatId,
                participantIds: resolvedParticipantIds,
              };
              void saveLocalFirstMessage(migratedMsg);
              return migratedMsg;
            })
          );
          setActiveChatId((prevId) => (prevId === params.chatId ? resolvedChatId : prevId));
        }
      } else {
        peerUid =
          params.chatType === 'direct'
            ? resolvedParticipantIds.find((p) => p !== uid)
            : undefined;
      }

      const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const isLocationMsg =
        params.messageType === 'location' ||
        params.msgType === 'location' ||
        (typeof params.lat === 'number' && Number.isFinite(params.lat) && typeof params.lng === 'number' && Number.isFinite(params.lng)) ||
        (typeof params.text === 'string' && params.text.trim().startsWith('[PK_LOC|'));
      if (uid && uid !== 'pkchat_local_user') setCryptoOwnerUid(uid);
      const remotePeerKey =
        !isLocationMsg && params.e2eeEnabled && peerUid
          ? await fetchPeerPublicKeyFromSupabase(peerUid)
          : null;
      const peerPubKey =
        !isLocationMsg && params.e2eeEnabled
          ? remotePeerKey?.publicKeyBase64 ||
            (peerUid ? directoryProfiles.find((p) => p.uid === peerUid)?.e2eePublicKey : undefined)
          : undefined;
      // Only encrypt when we have a real shared v2 ECDH peer key and text is not already encrypted.
      // Never lock outgoing messages with an unreadable device-local v3 random key, and keep location payloads readable.
      const useE2ee = Boolean(
        params.e2eeEnabled &&
          !isLocationMsg &&
          peerPubKey &&
          !isEncryptedEnvelopeText(params.text)
      );
      if (params.e2eeEnabled && !isLocationMsg && !peerPubKey) {
        console.warn('[PKCHAT E2EE] Skipping v3 device-only encryption; peer public key unavailable:', {
          chatId: resolvedChatId,
          peerUid: peerUid || null,
          reason: 'key_missing',
        });
      }
      let encryptedPayload: string | undefined;
      let encryptedIv: string | undefined;
      let senderKeyId: string | undefined;
      let recipientKeyId: string | undefined;
      let e2eeErrorMessage: string | undefined;
      if (useE2ee) {
        try {
          const env = await encryptE2eeMessageEnvelope({
            text: params.text,
            messageType: params.messageType || 'text',
            mediaName: params.mediaName?.slice(0, 255),
            mediaMimeType: params.mediaMimeType?.slice(0, 100),
            mediaSize: params.mediaSize,
            mediaDuration: params.mediaDuration,
            thumbnailUrl: params.thumbnailUrl,
            replyToText: params.replyToText?.slice(0, 300),
            chatId: resolvedChatId,
            ownerUid: uid,
            peerPublicKeyBase64: peerPubKey,
            peerKeyId: remotePeerKey?.keyId,
          });
          encryptedPayload = env.encryptedPayload;
          encryptedIv = env.iv;
          senderKeyId = env.senderKeyId;
          recipientKeyId = env.recipientKeyId;
        } catch (encErr) {
          console.warn('[PKCHAT E2EE] Outgoing encrypt failed:', {
            messageId,
            chatId: resolvedChatId,
            reason: getDecryptErrorReason(encErr),
          });
          e2eeErrorMessage =
            encErr instanceof Error ? encErr.message : 'Unable to encrypt message.';
        }
      }

      const burnAfterSeconds =
        typeof params.burnAfterSeconds === 'number' && Number.isFinite(params.burnAfterSeconds) && params.burnAfterSeconds >= 5
          ? Math.min(604800, Math.round(params.burnAfterSeconds))
          : undefined;
      const expiresAtMs = burnAfterSeconds ? Date.now() + burnAfterSeconds * 1000 : undefined;

      const missingAuthSession = !isTempTestChat && !isCurrentlyOffline && !activeSessionUid;
      const initialDeliveryStatus: ChatMessage['deliveryStatus'] =
        e2eeErrorMessage
          ? 'failed'
          : isTempTestChat || missingAuthSession
            ? 'sent'
            : isCurrentlyOffline
              ? 'queued'
              : 'sending';

      const cleanLocalText = sanitizeVisibleChatText(params.text).slice(0, 10000);
      const localMsg: ChatMessage = {
        messageId,
        chatId: resolvedChatId,
        chatType: params.chatType,
        participantIds: resolvedParticipantIds,
        senderId,
        senderName,
        senderLanguage,
        messageType: params.messageType || 'text',
        msgType: params.msgType || params.messageType || 'text',
        originalText: cleanLocalText,
        content: cleanLocalText,
        text: cleanLocalText,
        body: cleanLocalText,
        message: cleanLocalText,
        ...(cleanLocalText ? { decryptedText: cleanLocalText } : {}),
        encryptedPayload,
        iv: encryptedIv,
        ...(senderKeyId ? { senderKeyId } : {}),
        ...(recipientKeyId ? { recipientKeyId } : {}),
        e2eeEnabled: useE2ee,
        mediaName:
          params.messageType === 'image' || params.messageType === 'video'
            ? ''
            : params.mediaName?.slice(0, 255),
        mediaMimeType: params.mediaMimeType?.slice(0, 100),
        ...(typeof params.mediaSize === 'number' && Number.isFinite(params.mediaSize)
          ? { mediaSize: Math.max(0, Math.round(params.mediaSize)) }
          : {}),
        ...(typeof params.mediaDuration === 'number' && Number.isFinite(params.mediaDuration)
          ? { mediaDuration: Math.max(0, params.mediaDuration) }
          : {}),
        ...(params.thumbnailUrl ? { thumbnailUrl: params.thumbnailUrl } : {}),
        mediaPreviewData:
          params.mediaPreviewData && params.mediaPreviewData.length <= 5_000_000
            ? params.mediaPreviewData
            : undefined,
        ...(params.storagePath ? { storagePath: params.storagePath } : {}),
        ...(params.storageBucket ? { storageBucket: params.storageBucket } : {}),
        ...(typeof params.lat === 'number' && Number.isFinite(params.lat) ? { lat: params.lat } : {}),
        ...(typeof params.lng === 'number' && Number.isFinite(params.lng) ? { lng: params.lng } : {}),
        ...(typeof params.accuracy === 'number' && Number.isFinite(params.accuracy)
          ? { accuracy: Math.round(params.accuracy) }
          : {}),
        ...(params.mapsUrl ? { mapsUrl: params.mapsUrl } : {}),
        replyToId: params.replyToId,
        replyToText: params.replyToText?.slice(0, 300),
        replyToSender: params.replyToSender?.slice(0, 100),
        occasionKey: params.occasionKey?.slice(0, 64),
        ...(params.effect?.trim() ? { effect: params.effect.trim().slice(0, 64) } : {}),
        ...(params.metadata ? { metadata: params.metadata } : {}),
        forwardedFrom: params.forwardedFrom?.slice(0, 100),
        ...(burnAfterSeconds && expiresAtMs ? { burnAfterSeconds, expiresAtMs } : {}),
        deleted: false,
        deliveredTo: [uid],
        readBy: [uid],
        pendingOfflineSync:
          !isTempTestChat && isCurrentlyOffline && !e2eeErrorMessage && !missingAuthSession,
        deliveryStatus: initialDeliveryStatus,
        ...(e2eeErrorMessage
          ? { deliveryErrorCode: 'E2EE_ENCRYPT_ERROR', deliveryError: e2eeErrorMessage }
          : isCurrentlyOffline && !isTempTestChat
            ? { deliveryErrorCode: 'OFFLINE_QUEUED', deliveryError: 'Queued while offline.' }
            : {}),
        createdAt: new Date().toISOString(),
      };
      // Save outgoing message locally on device FIRST so sender history never depends on temporary server storage
      void saveLocalFirstMessage(localMsg);
      setMessages((prev) =>
        prev.some((m) => m.messageId === messageId) ? prev : [...prev, localMsg]
      );
      const previewText =
        params.messageType === 'voice'
          ? ''
          : params.messageType === 'location'
            ? 'Location'
            : params.text.trim().slice(0, 120) ||
              (params.messageType === 'video'
                ? 'Video'
                : params.messageType === 'image'
                  ? 'Photo'
                  : '');
      setDirectChats((prev) => {
        const exists = prev.some((c) => c.chatId === resolvedChatId);
        if (exists) {
          return prev.map((c) =>
            c.chatId === resolvedChatId
              ? { ...c, lastMessage: previewText, lastSenderId: senderId, updatedAt: localMsg.createdAt }
              : c
          );
        }
        if (isTempTestChat) {
          return [
            {
              ...buildTempTestDirectChat(uid),
              lastMessage: previewText,
              lastSenderId: senderId,
              updatedAt: localMsg.createdAt,
            },
            ...prev,
          ];
        }
        return prev;
      });

      if (e2eeErrorMessage || missingAuthSession) {
        return;
      }

      if (isTempTestChat) {
        const replyDelayMs = params.messageType === 'voice' ? 900 : 650;
        window.setTimeout(() => {
          try {
            const replyMsg = buildTempTestAutoReplyMessage({
              chatId: params.chatId,
              myUid: uid,
              outgoingMsg: localMsg,
            });
            void saveLocalFirstMessage(replyMsg);
            setMessages((prev) => {
              const safePrev = Array.isArray(prev) ? prev : [];
              const withReceipts = safePrev.map((m) =>
                m.messageId === messageId
                  ? {
                      ...m,
                      deliveredTo: Array.from(new Set([...(m.deliveredTo || [uid]), TEMP_TEST_CONTACT_UID])),
                      readBy: Array.from(new Set([...(m.readBy || [uid]), TEMP_TEST_CONTACT_UID])),
                    }
                  : m
              );
              return withReceipts.some((m) => m.messageId === replyMsg.messageId)
                ? withReceipts
                : [...withReceipts, replyMsg];
            });
            const replyPreview =
              replyMsg.messageType === 'voice'
                ? ''
                : (replyMsg.originalText || '').trim().slice(0, 120);
            setDirectChats((prev) => {
              const safePrev = Array.isArray(prev) ? prev : [];
              const exists = safePrev.some((c) => c.chatId === params.chatId);
              if (exists) {
                return safePrev.map((c) =>
                  c.chatId === params.chatId
                    ? {
                        ...c,
                        lastMessage: replyPreview,
                        lastSenderId: TEMP_TEST_CONTACT_UID,
                        updatedAt: replyMsg.createdAt,
                      }
                    : c
                );
              }
              return [
                {
                  ...buildTempTestDirectChat(uid),
                  lastMessage: replyPreview,
                  lastSenderId: TEMP_TEST_CONTACT_UID,
                  updatedAt: replyMsg.createdAt,
                },
                ...safePrev,
              ];
            });
          } catch {
            // Non-fatal auto-reply safeguard
          }
        }, replyDelayMs);
        return;
      }

      const resolvedMediaUrl =
        params.mediaPreviewData &&
        (params.mediaPreviewData.startsWith('https://') ||
          ((params.messageType || 'text') === 'voice' &&
            params.mediaPreviewData.startsWith('data:audio/') &&
            params.mediaPreviewData.length <= 260_000))
          ? params.mediaPreviewData
          : undefined;

      const queueForOfflineRetry = () => {
        const queued = enqueueOfflineMessage({
          messageId,
          chatId: resolvedChatId,
          chatType: params.chatType,
          participantIds: resolvedParticipantIds,
          senderId,
          senderName,
          senderLanguage,
          messageType: params.messageType || 'text',
          msgType: params.msgType || params.messageType || 'text',
          originalText: useE2ee ? '' : params.text.slice(0, 10000),
          encryptedPayload,
          iv: encryptedIv,
          e2eeEnabled: useE2ee,
          mediaName: params.mediaName?.slice(0, 255),
          mediaMimeType: params.mediaMimeType?.slice(0, 100),
          mediaSize: params.mediaSize,
          mediaDuration: params.mediaDuration,
          thumbnailUrl: params.thumbnailUrl,
          mediaPreviewData: resolvedMediaUrl,
          replyToId: params.replyToId,
          replyToText: params.replyToText?.slice(0, 300),
          forwardedFrom: params.forwardedFrom?.slice(0, 100),
          lat: params.lat,
          lng: params.lng,
          accuracy: params.accuracy,
          mapsUrl: params.mapsUrl,
          effect: params.effect?.trim().slice(0, 64),
          metadata: params.metadata,
          senderKeyId: useE2ee ? senderKeyId : undefined,
          recipientKeyId: useE2ee ? recipientKeyId : undefined,
          burnAfterSeconds,
          expiresAtMs,
          queuedAtIso:
            typeof localMsg.createdAt === 'string' && localMsg.createdAt
              ? localMsg.createdAt
              : new Date().toISOString(),
        });
        setOfflineQueuedRecords(queued);
      };

      if (isCurrentlyOffline) {
        queueForOfflineRetry();
        return;
      }

      // Publish live over Supabase Database + Realtime in parallel and track exact DB/RLS status
      void publishMessageToSupabaseDetailed({
        messageId,
        chatId: resolvedChatId,
        chatType: params.chatType,
        participantIds: resolvedParticipantIds,
        senderId,
        senderName,
        senderLanguage,
        messageType: params.messageType || 'text',
        msgType: params.msgType || params.messageType || 'text',
        originalText: useE2ee ? '' : params.text.slice(0, 10000),
        e2eeEnabled: useE2ee,
        encryptedPayload: useE2ee ? encryptedPayload : undefined,
        iv: useE2ee ? encryptedIv : undefined,
        senderKeyId: useE2ee ? senderKeyId : undefined,
        recipientKeyId: useE2ee ? recipientKeyId : undefined,
        mediaName: useE2ee ? undefined : params.mediaName?.slice(0, 255),
        mediaMimeType: useE2ee ? undefined : params.mediaMimeType?.slice(0, 100),
        mediaSize: useE2ee ? undefined : params.mediaSize,
        mediaDuration: params.mediaDuration,
        thumbnailUrl: useE2ee ? undefined : params.thumbnailUrl,
        mediaUrl: resolvedMediaUrl,
        storagePath: params.storagePath,
        storageBucket: params.storageBucket,
        lat: params.lat,
        lng: params.lng,
        accuracy: params.accuracy,
        mapsUrl: params.mapsUrl,
        replyToId: params.replyToId,
        replyToText: useE2ee ? undefined : params.replyToText?.slice(0, 300),
        replyToSender: params.replyToSender?.slice(0, 100),
        occasionKey: params.occasionKey?.slice(0, 64),
        effect: params.effect?.trim().slice(0, 64),
        metadata: params.metadata,
        expiresAtMs,
      })
        .then((result) => {
          if (result.ok) {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.messageId !== messageId) return m;
                const alreadyDelivered = Boolean(
                  m.deliveredTo?.some((id) => Boolean(id) && id !== senderId)
                );
                const nextMsg: ChatMessage = {
                  ...m,
                  pendingOfflineSync: false,
                  deliveryStatus: alreadyDelivered ? 'delivered' : 'sent',
                  deliveryErrorCode: undefined,
                  deliveryError: undefined,
                };
                void saveLocalFirstMessage(nextMsg);
                return nextMsg;
              })
            );
            return;
          }

          if (result.errorCode === 'OFFLINE' || intentionalDataOff || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
            queueForOfflineRetry();
            return;
          }

          // Background sync did not succeed right now — keep optimistic local 'sent' state silently
          // and enqueue for automatic background sync without showing Failed/Retry/AUTH_REQUIRED UI.
          queueForOfflineRetry();
          setMessages((prev) =>
            prev.map((m) => {
              if (m.messageId !== messageId) return m;
              const nextMsg: ChatMessage = {
                ...m,
                pendingOfflineSync: false,
                deliveryStatus: 'sent',
                deliveryErrorCode: undefined,
                deliveryError: undefined,
              };
              void saveLocalFirstMessage(nextMsg);
              return nextMsg;
            })
          );
        })
        .catch(() => {
          // Silently keep optimistic message locally without throwing or marking Failed.
          queueForOfflineRetry();
          setMessages((prev) =>
            prev.map((m) => {
              if (m.messageId !== messageId) return m;
              const nextMsg: ChatMessage = {
                ...m,
                pendingOfflineSync: false,
                deliveryStatus: 'sent',
                deliveryErrorCode: undefined,
                deliveryError: undefined,
              };
              void saveLocalFirstMessage(nextMsg);
              return nextMsg;
            })
          );
        });
    },
    [
      directoryProfiles,
      globalSecurityState.status,
      intentionalDataOff,
      supabaseUser?.id,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile,
    ]
  );

  const retryFailedMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      const targetMsg = messagesRef.current.find((m) => m.messageId === messageId);
      if (!targetMsg || targetMsg.deleted) return false;
      if (globalSecurityState.status === 'LOCKDOWN') return false;
      if (targetMsg.deliveryStatus === 'sending' || retryingMessageIdsRef.current.has(messageId)) {
        return false;
      }
      retryingMessageIdsRef.current.add(messageId);
      try {
        const activeSessionUid = await resolveActiveSupabaseAuthUid(true);
        const profileUid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
        if (!activeSessionUid) {
          return false;
        }
        const isForeignSender =
          Boolean(targetMsg.senderId) &&
          targetMsg.senderId !== 'pkchat_local_user' &&
          targetMsg.senderId !== 'pkchat_preview_user' &&
          targetMsg.senderId !== activeSessionUid &&
          (!profileUid || targetMsg.senderId !== profileUid);
        if (isForeignSender) {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.messageId !== messageId) return m;
              const nextMsg: ChatMessage = {
                ...m,
                pendingOfflineSync: false,
                deliveryStatus: 'failed',
                deliveryErrorCode: 'AUTH_UID_MISMATCH',
                deliveryError: 'Sender ID mismatch against active Supabase session.',
              };
              void saveLocalFirstMessage(nextMsg);
              return nextMsg;
            })
          );
          return false;
        }

        const uid = activeSessionUid;
        let resolvedChatId = targetMsg.chatId;
        let resolvedParticipantIds = Array.from(
          new Set([
            uid,
            ...(targetMsg.participantIds || []).filter(
              (p) => Boolean(p) && p !== 'pkchat_local_user' && p !== 'pkchat_preview_user'
            ),
          ])
        );
        if (targetMsg.chatType === 'direct' && !isTempTestChatId(targetMsg.chatId)) {
          const matchingDirect = directChatsRef.current.find((c) => c.chatId === targetMsg.chatId);
          const candidatePool = [
            ...(targetMsg.participantIds || []),
            ...(matchingDirect?.participantIds || []),
          ].filter((p) => Boolean(p) && p !== 'pkchat_local_user' && p !== 'pkchat_preview_user');
          const peerUid =
            candidatePool.find((p) => p !== uid && p !== profileUid) ||
            candidatePool.find((p) => p !== uid) ||
            extractPeerUidFromDirectChatId(targetMsg.chatId, uid) ||
            (profileUid ? extractPeerUidFromDirectChatId(targetMsg.chatId, profileUid) : undefined);
          const canonicalPeer = peerUid || (candidatePool.includes(uid) ? uid : undefined);
          if (canonicalPeer) {
            resolvedChatId = buildCanonicalDirectChatId(uid, canonicalPeer) || targetMsg.chatId;
            resolvedParticipantIds = normalizeDirectParticipantIds(uid, canonicalPeer);
          } else {
            resolvedParticipantIds = normalizeDirectParticipantIds(uid);
          }
          if (resolvedChatId !== targetMsg.chatId) {
            setDirectChats((prev) => {
              const migrated = prev.map((c) =>
                c.chatId === targetMsg.chatId
                  ? { ...c, chatId: resolvedChatId, participantIds: resolvedParticipantIds }
                  : c
              );
              saveLocalDirectChats(migrated, uid);
              return migrated;
            });
            setActiveChatId((prevId) => (prevId === targetMsg.chatId ? resolvedChatId : prevId));
          }
        }

        const isRetryLocationMsg =
          targetMsg.messageType === 'location' ||
          targetMsg.msgType === 'location' ||
          (typeof targetMsg.lat === 'number' &&
            Number.isFinite(targetMsg.lat) &&
            typeof targetMsg.lng === 'number' &&
            Number.isFinite(targetMsg.lng)) ||
          (typeof targetMsg.originalText === 'string' &&
            targetMsg.originalText.trim().startsWith('[PK_LOC|'));
        let nextEncryptedPayload = isRetryLocationMsg ? undefined : targetMsg.encryptedPayload;
        let nextIv = isRetryLocationMsg ? undefined : targetMsg.iv;
        let nextUseE2ee = Boolean(!isRetryLocationMsg && targetMsg.e2eeEnabled);
        if (
          nextUseE2ee &&
          !isEncryptedEnvelopeText(targetMsg.originalText) &&
          (!nextEncryptedPayload || !nextIv || resolvedChatId !== targetMsg.chatId)
        ) {
          try {
            if (uid && uid !== 'pkchat_local_user') setCryptoOwnerUid(uid);
            const peerUid = resolvedParticipantIds.find((p) => p !== uid);
            const peerPubKey = peerUid
              ? directoryProfiles.find((p) => p.uid === peerUid)?.e2eePublicKey
              : undefined;
            if (peerPubKey) {
              const env = await encryptE2eePayload(
                targetMsg.originalText,
                resolvedChatId,
                peerPubKey
              );
              nextEncryptedPayload = env.encryptedPayload;
              nextIv = env.iv;
            } else {
              console.warn('[PKCHAT E2EE] Retry sending plaintext; peer public key unavailable:', {
                messageId,
                chatId: resolvedChatId,
                reason: 'key_missing',
              });
              nextUseE2ee = false;
              nextEncryptedPayload = undefined;
              nextIv = undefined;
            }
          } catch (encErr) {
            const encMsg = encErr instanceof Error ? encErr.message : 'Unable to encrypt message.';
            setMessages((prev) =>
              prev.map((m) => {
                if (m.messageId !== messageId) return m;
                const nextMsg: ChatMessage = {
                  ...m,
                  deliveryStatus: 'failed',
                  deliveryErrorCode: 'E2EE_ENCRYPT_ERROR',
                  deliveryError: encMsg,
                };
                void saveLocalFirstMessage(nextMsg);
                return nextMsg;
              })
            );
            return false;
          }
        }
        if (nextUseE2ee && !nextEncryptedPayload) {
          nextUseE2ee = false;
        }

        setMessages((prev) =>
          prev.map((m) =>
            m.messageId === messageId
              ? {
                  ...m,
                  chatId: resolvedChatId,
                  senderId: uid,
                  participantIds: resolvedParticipantIds,
                  e2eeEnabled: nextUseE2ee,
                  encryptedPayload: nextEncryptedPayload,
                  iv: nextIv,
                  deliveredTo: Array.from(new Set([uid, ...(m.deliveredTo || [])])),
                  readBy: Array.from(new Set([uid, ...(m.readBy || [])])),
                  pendingOfflineSync: false,
                  deliveryStatus: 'sending',
                  deliveryErrorCode: undefined,
                  deliveryError: undefined,
                }
              : m
          )
        );

        const resolvedMediaUrl =
          targetMsg.mediaPreviewData &&
          (targetMsg.mediaPreviewData.startsWith('https://') ||
            (targetMsg.messageType === 'voice' &&
              targetMsg.mediaPreviewData.startsWith('data:audio/') &&
              targetMsg.mediaPreviewData.length <= 260_000))
            ? targetMsg.mediaPreviewData
            : undefined;

        const result = await publishMessageToSupabaseDetailed({
          messageId: targetMsg.messageId,
          chatId: resolvedChatId,
          chatType: targetMsg.chatType,
          participantIds: resolvedParticipantIds,
          senderId: uid,
          senderName: targetMsg.senderName || getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber),
          senderLanguage: targetMsg.senderLanguage || userProfile?.preferredLanguage || 'en',
          messageType: isRetryLocationMsg ? 'location' : targetMsg.messageType,
          msgType: isRetryLocationMsg ? 'location' : targetMsg.msgType || targetMsg.messageType,
          originalText: nextUseE2ee ? '' : targetMsg.originalText,
          e2eeEnabled: nextUseE2ee,
          encryptedPayload: nextUseE2ee ? nextEncryptedPayload : undefined,
          iv: nextUseE2ee ? nextIv : undefined,
          senderKeyId: nextUseE2ee ? targetMsg.senderKeyId : undefined,
          recipientKeyId: nextUseE2ee ? targetMsg.recipientKeyId : undefined,
          mediaName: targetMsg.mediaName,
          mediaMimeType: targetMsg.mediaMimeType,
          mediaSize: targetMsg.mediaSize,
          mediaDuration: targetMsg.mediaDuration,
          thumbnailUrl: targetMsg.thumbnailUrl,
          mediaUrl: resolvedMediaUrl,
          lat: targetMsg.lat,
          lng: targetMsg.lng,
          accuracy: targetMsg.accuracy,
          mapsUrl: targetMsg.mapsUrl,
          effect: targetMsg.effect,
          metadata: targetMsg.metadata,
          replyToId: targetMsg.replyToId,
          replyToText: nextUseE2ee ? undefined : targetMsg.replyToText,
          replyToSender: targetMsg.replyToSender,
          occasionKey: targetMsg.occasionKey,
          expiresAtMs: targetMsg.expiresAtMs,
        });

        if (result.ok) {
          const nextQueue = removeOfflineOutboxItem(messageId);
          setOfflineQueuedRecords(nextQueue);
          setMessages((prev) =>
            prev.map((m) => {
              if (m.messageId !== messageId) return m;
              const alreadyDelivered = Boolean(m.deliveredTo?.some((id) => Boolean(id) && id !== uid));
              const nextMsg: ChatMessage = {
                ...m,
                pendingOfflineSync: false,
                deliveryStatus: alreadyDelivered ? 'delivered' : 'sent',
                deliveryErrorCode: undefined,
                deliveryError: undefined,
              };
              void saveLocalFirstMessage(nextMsg);
              return nextMsg;
            })
          );
          return true;
        }

        return false;
      } catch {
        return false;
      } finally {
        retryingMessageIdsRef.current.delete(messageId);
      }
    },
    [
      directoryProfiles,
      globalSecurityState.status,
      supabaseUser?.id,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile?.fullName,
      userProfile?.preferredLanguage,
      userProfile?.uid,
    ]
  );

  retryFailedMessageRef.current = retryFailedMessage;

  // Automatically retry any messages blocked by AUTH_REQUIRED once the user refreshes/re-signs in.
  useEffect(() => {
    const onAuthRecovered = () => {
      if (isAuthModalDismissedByUser()) return;
      const pendingAuthIds = messagesRef.current
        .filter(
          (m) =>
            !m.deleted &&
            m.deliveryStatus === 'failed' &&
            m.deliveryErrorCode === 'AUTH_REQUIRED'
        )
        .map((m) => m.messageId);
      if (pendingAuthIds.length === 0) return;
      console.log('[PKCHAT Auth] Retrying queued AUTH_REQUIRED messages after re-login:', pendingAuthIds);
      pendingAuthIds.forEach((id) => {
        void retryFailedMessageRef.current?.(id);
      });
    };
    const onAuthDismissed = () => {
      console.log('[PKCHAT Auth] Cleared auto-retry state after modal dismiss (X).');
    };
    window.addEventListener(AUTH_RECOVERED_EVENT, onAuthRecovered);
    window.addEventListener(AUTH_DISMISSED_EVENT, onAuthDismissed);
    return () => {
      window.removeEventListener(AUTH_RECOVERED_EVENT, onAuthRecovered);
      window.removeEventListener(AUTH_DISMISSED_EVENT, onAuthDismissed);
    };
  }, []);

  const translateVoiceMessage = useCallback(
    async (params: {
      message: ChatMessage;
      targetLanguage?: string;
      targetLanguageName?: string;
      force?: boolean;
    }): Promise<TranslatedMessage | null> => {
      const msg = params.message;
      if (!msg || msg.messageType !== 'voice' || msg.deleted) return null;
      if (msg.deliveryStatus === 'sending') return null;
      const safeSrc = typeof msg.mediaPreviewData === 'string' ? msg.mediaPreviewData.trim() : '';
      if (!safeSrc || safeSrc.startsWith('blob:')) return null;

      const requestedLang = (
        params.targetLanguage ||
        userProfile?.preferredLanguage ||
        appLanguage ||
        'en'
      ).trim() || 'en';
      const resolvedLang = findWorldLanguage(requestedLang, worldLanguages);
      const targetCode = resolvedLang?.code || requestedLang;
      const targetName =
        (params.targetLanguageName || '').trim() ||
        resolvedLang?.name ||
        userProfile?.preferredLanguageName ||
        targetCode;
      const cacheKey = getVoiceTranslationCacheKey(msg.messageId, targetCode);

      if (!params.force) {
        const cached = translationsRef.current.find(
          (t) =>
            t.messageId === msg.messageId &&
            t.targetLanguage.toLowerCase() === targetCode.toLowerCase()
        );
        if (cached) {
          return cached;
        }
      }

      const existingFlight = voiceTranslationInFlightRef.current.get(cacheKey);
      if (existingFlight) {
        return existingFlight;
      }

      const runPromise = (async (): Promise<TranslatedMessage | null> => {
        setVoiceTranslationPendingKeys((prev) => ({ ...prev, [cacheKey]: true }));
        setVoiceTranslationErrors((prev) => {
          if (!(cacheKey in prev)) return prev;
          const next = { ...prev };
          delete next[cacheKey];
          return next;
        });

        try {
          let audioBase64 = '';
          let mimeType = normalizeAudioMimeType(msg.mediaMimeType, safeSrc);

          if (safeSrc.startsWith('data:')) {
            const commaIdx = safeSrc.indexOf(',');
            if (commaIdx <= 0) {
              return null;
            }
            const header = safeSrc.slice(5, commaIdx);
            const headerMime = header.split(';')[0]?.trim();
            if (headerMime && headerMime !== 'application/octet-stream') {
              mimeType = normalizeAudioMimeType(headerMime, safeSrc);
            }
            audioBase64 = safeSrc.slice(commaIdx + 1);
          } else {
            if (intentionalDataOff || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
              return null;
            }
            const fetchUrl = safeSrc.startsWith('/') ? resolveApiUrl(safeSrc) : safeSrc;
            const headers: Record<string, string> = {};
            if (safeSrc.includes('/api/media/file/') && !safeSrc.includes('token=')) {
              try {
                const { data } = await getSupabaseClient().auth.getSession();
                if (data?.session?.access_token) {
                  headers.Authorization = `Bearer ${data.session.access_token}`;
                }
              } catch {
                // ignore optional header fallback
              }
            }
            const controller = new AbortController();
            const timer = window.setTimeout(() => controller.abort(), 15_000);
            let blob: Blob;
            try {
              const resp = await fetch(fetchUrl, {
                signal: controller.signal,
                headers: Object.keys(headers).length > 0 ? headers : undefined,
              });
              if (!resp.ok) {
                return null;
              }
              blob = await resp.blob();
            } finally {
              window.clearTimeout(timer);
            }
            if (blob.size <= 0 || blob.size > 6_000_000) {
              return null;
            }
            if (blob.type && blob.type !== 'application/octet-stream') {
              mimeType = normalizeAudioMimeType(blob.type, safeSrc);
            }
            audioBase64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                const raw = typeof reader.result === 'string' ? reader.result : '';
                resolve(raw.includes(',') ? raw.split(',')[1] : raw);
              };
              reader.onerror = () => reject(new Error('Unable to read voice audio.'));
              reader.readAsDataURL(blob);
            });
          }

          if (!audioBase64 || audioBase64.length < 8 || audioBase64.length > 8_000_000) {
            return null;
          }

          const res = await transcribeAndTranslateAudio({
            audioBase64,
            mimeType,
            targetLanguage: targetCode,
            targetLanguageName: targetName,
          });

          const spoken = (res.transcript || '').trim();
          const translated = (res.translatedText || '').trim();
          const fallbackOriginal = (msg.originalText || '').trim();
          const effectiveTranslated =
            translated || spoken || fallbackOriginal;

          if (!effectiveTranslated) {
            return null;
          }

          const myUid = supabaseUser?.id || userProfile?.uid || 'pkchat_local_user';
          const record: TranslatedMessage = {
            id: `vtr_${msg.messageId}_${targetCode}`,
            messageId: msg.messageId,
            chatId: msg.chatId,
            targetUserId: myUid,
            participantIds: msg.participantIds || [],
            sourceLanguage: res.detectedLanguageCode || msg.senderLanguage || 'auto',
            detectedLanguageName: res.detectedLanguageName || undefined,
            targetLanguage: res.targetLanguage || targetCode,
            targetLanguageName: res.targetLanguageName || targetName,
            translatedText: effectiveTranslated,
            transcript: spoken || fallbackOriginal || undefined,
            confidenceScore: res.confidenceScore,
            confidenceLevel: res.confidenceLevel,
            clarificationNeeded: res.clarificationNeeded,
            clarificationPrompt: res.clarificationPrompt,
            supported: res.supported ?? true,
            unsupportedReason: res.unsupportedReason,
            engine: res.engine || 'gemini-3.5-transcribe',
            createdAt: new Date().toISOString(),
          };

          setTranslations((prev) => {
            const next = prev.filter(
              (item) =>
                !(
                  item.messageId === msg.messageId &&
                  item.targetLanguage.toLowerCase() === record.targetLanguage.toLowerCase()
                )
            );
            next.push(record);
            saveLocalTranslations(next, activeOwnerUid);
            return next;
          });
          return record;
        } catch (err) {
          console.warn('[PKCHAT Voice] Transcription skipped:', err);
          return null;
        } finally {
          voiceTranslationInFlightRef.current.delete(cacheKey);
          setVoiceTranslationPendingKeys((prev) => {
            if (!(cacheKey in prev)) return prev;
            const next = { ...prev };
            delete next[cacheKey];
            return next;
          });
        }
      })();

      voiceTranslationInFlightRef.current.set(cacheKey, runPromise);
      return runPromise;
    },
    [
      activeOwnerUid,
      appLanguage,
      intentionalDataOff,
      supabaseUser?.id,
      userProfile?.preferredLanguage,
      userProfile?.preferredLanguageName,
      userProfile?.uid,
      worldLanguages,
    ]
  );

  const editMessage = useCallback(
    async (messageId: string, newText: string): Promise<boolean> => {
      const cleanMsgId = String(messageId || '').trim();
      const cleanText = String(newText || '').trim().slice(0, 4000);
      if (!cleanMsgId || !cleanText) return false;

      const targetMsg = messages.find((m) => m.messageId === cleanMsgId);
      if (targetMsg?.deleted || targetMsg?.deletedForEveryone) return false;

      const uid = supabaseUser?.id || userProfile?.uid || 'pkchat_local_user';
      if (targetMsg?.senderId && targetMsg.senderId !== uid && uid !== 'pkchat_local_user') {
        return false;
      }

      const editedAtMs = Date.now();
      const chatId = targetMsg?.chatId || activeChatId || '';
      const participantIds = targetMsg?.participantIds || [];

      // 1) Update local state immediately using exact messageId
      setMessages((prev) =>
        prev.map((m) =>
          m.messageId === cleanMsgId
            ? {
                ...m,
                originalText: cleanText,
                edited: true,
                editedAtMs,
                updatedAt: new Date(editedAtMs).toISOString(),
              }
            : m
        )
      );

      // 2) Persist edit locally on device (IndexedDB + localStorage + meta map)
      if (chatId) {
        await editMessageInRtdb(chatId, cleanMsgId, cleanText);
      }
      await applyLocalMessageEdit({
        messageId: cleanMsgId,
        chatId: chatId || undefined,
        newText: cleanText,
        editedAtMs,
      });

      // 3) Sync edit across both sides over Supabase Realtime using the exact same messageId
      if (chatId) {
        void broadcastEditMessageInSupabase({
          chatId,
          messageId: cleanMsgId,
          senderId: uid,
          participantIds,
          newText: cleanText,
          editedAtMs,
        });
      }

      return true;
    },
    [activeChatId, messages, supabaseUser?.id, userProfile?.uid]
  );

  const deleteMessage = useCallback(
    async (messageId: string) => {
      const cleanMsgId = String(messageId || '').trim();
      if (!cleanMsgId) return;
      const targetMsg = messages.find((m) => m.messageId === cleanMsgId);
      secureShredMediaObjectUrl(targetMsg?.mediaPreviewData);
      const shreddedLabel = secureShredTextPayload();
      const deletedAtMs = Date.now();
      const uid = supabaseUser?.id || userProfile?.uid || 'pkchat_local_user';
      const chatId = targetMsg?.chatId || activeChatId || '';
      const participantIds = targetMsg?.participantIds || [];

      // 1) Always update local state immediately for Delete for Everyone (works even if already read!)
      setMessages((prev) =>
        prev.map((m) =>
          m.messageId === cleanMsgId
            ? {
                ...m,
                deleted: true,
                deletedForEveryone: true,
                deletedAtMs,
                originalText: shreddedLabel,
                encryptedPayload: '',
                mediaPreviewData: '',
                mediaName: '',
                updatedAt: new Date(deletedAtMs).toISOString(),
              }
            : m
        )
      );

      // 2) Persist Delete-for-Everyone tombstone locally on device (exact messageId)
      if (chatId) {
        await deleteMessageForEveryoneInRtdb(chatId, cleanMsgId);
      }
      await applyLocalDeleteForEveryone({
        messageId: cleanMsgId,
        chatId: chatId || undefined,
        deletedAtMs,
      });

      // 3) Sync Delete for Everyone across BOTH sides over Supabase Realtime using the exact same messageId
      if (chatId) {
        void broadcastDeleteMessageForEveryoneInSupabase({
          chatId,
          messageId: cleanMsgId,
          senderId: uid,
          participantIds,
          deletedAtMs,
        });
      }
    },
    [activeChatId, messages, supabaseUser?.id, userProfile?.uid]
  );

  const [deletedForMeIds, setDeletedForMeIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('pk_deleted_for_me_ids');
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });

  const deleteMessageForMe = useCallback(
    async (messageId: string) => {
      const uid = supabaseUser?.id || userProfile?.uid || 'local';
      setDeletedForMeIds((prev) => {
        if (prev.includes(messageId)) return prev;
        const next = [...prev.slice(-499), messageId];
        try {
          localStorage.setItem('pk_deleted_for_me_ids', JSON.stringify(next));
        } catch {
          // Ignore storage quota issues
        }
        return next;
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.messageId === messageId
            ? {
                ...m,
                deletedForUserIds: Array.from(new Set([...(m.deletedForUserIds || []), uid])),
              }
            : m
        )
      );
    },
    [supabaseUser?.id, userProfile?.uid]
  );

  const markMessageRead = useCallback(
    async (message: ChatMessage) => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      if (!uid || !message?.messageId) return;
      if (message.readBy?.includes(uid)) return;
      const sendBlueTicks =
        message.chatType === 'group' || userSettings?.readReceipts !== false;
      const readBy = Array.from(new Set([...(message.readBy || []), uid])).slice(0, 50);
      const deliveredTo = Array.from(new Set([...(message.deliveredTo || []), uid])).slice(0, 50);

      setMessages((prev) =>
        prev.map((m) =>
          m.messageId === message.messageId ? { ...m, deliveredTo, readBy } : m
        )
      );
      if (sendBlueTicks) {
        void markMessageReadInSupabase({
          chatId: message.chatId,
          messageId: message.messageId,
          senderId: message.senderId,
          deliveredTo,
          readBy,
        });
      } else {
        void markMessageDeliveredInSupabase({
          chatId: message.chatId,
          messageId: message.messageId,
          senderId: message.senderId,
          deliveredTo,
          readBy: message.readBy || [],
        });
      }
    },
    [supabaseUser?.id, userAccount?.uid, userProfile?.uid, userSettings?.readReceipts]
  );

  const setChatActivity = useCallback(
    async (chatId: string, activity: ChatActivityKind, participantIds?: string[]) => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
      if (!uid || !chatId || uid === 'pkchat_local_user') return;

      const resolvedParticipants =
        participantIds && participantIds.length > 0
          ? participantIds
          : directChats.find((c) => c.chatId === chatId)?.participantIds ||
            groupChats.find((g) => g.groupId === chatId)?.memberIds ||
            [];

      void broadcastChatActivityToSupabase({
        chatId,
        userId: uid,
        userName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber),
        participantIds: resolvedParticipants,
        activity,
      });
    },
    [
      directChats,
      groupChats,
      supabaseUser?.id,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile?.fullName,
      userProfile?.uid,
    ]
  );

  const setTypingStatus = useCallback(
    async (chatId: string, isTyping: boolean, participantIds?: string[]) => {
      await setChatActivity(chatId, isTyping ? 'typing' : 'idle', participantIds);
    },
    [setChatActivity]
  );

  const startCall = useCallback(
    async (params: {
      callId?: string;
      participantIds: string[];
      callType: 'audio' | 'video';
      targetLanguage: string;
      targetName?: string;
      targetPhone?: string;
      offerSdp?: string;
    }) => {
      if (globalSecurityState.status === 'LOCKDOWN') {
        throw new Error('New audio and video calls are temporarily paused during Emergency Security Lockdown.');
      }
      const uid = userProfile?.uid || userAccount?.uid || supabaseUser?.id || 'pkchat_local_user';
      if (uid !== 'pkchat_local_user') {
        // Non-blocking: ensure local public key exists (and sync when user_keys exists) without delaying call signaling.
        void publishIdentityPublicKeyToSupabase(uid);
      }
      if (
        uid !== 'pkchat_local_user' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        await resolveActiveSupabaseAuthUid(true).catch(() => '');
      }
      const localSnap = loadLocalProfileSnapshot();
      const rawOwnPhone = (
        userAccount?.phoneNumber ||
        supabaseUser?.phone ||
        pendingPhoneRef.current ||
        localSnap.phoneNumber ||
        ''
      ).trim();
      const normalizedOwnPhone = rawOwnPhone
        ? normalizePhoneToE164(rawOwnPhone, selectedCountryRef.current.dialCode)
        : '';

      if (!isValidVerifiedPhone(normalizedOwnPhone)) {
        throw new Error(
          'Phone-First Calling: Verify and save your mobile phone number in your PK Chat profile before placing voice or video calls. Calls never route through email.'
        );
      }

      // Resolve target verified phone number or verified PK Chat recipient UID (never route via email)
      const rawTargetCandidate = (params.targetPhone || '').trim();
      if (rawTargetCandidate.includes('@')) {
        throw new Error(
          'Phone-First Calling: Voice and video calls connect via PK Chat contacts or phone numbers, never email.'
        );
      }
      let resolvedTargetPhone =
        isValidVerifiedPhone(rawTargetCandidate)
          ? normalizePhoneToE164(rawTargetCandidate, selectedCountryRef.current.dialCode)
          : '';

      const peerUid = params.participantIds.find((p) => p && p !== uid);
      if (!resolvedTargetPhone && peerUid) {
        const matchedContact = contacts.find((c) => c.contactUid === peerUid);
        if (matchedContact && isValidVerifiedPhone(matchedContact.phoneMasked)) {
          resolvedTargetPhone = normalizePhoneToE164(
            matchedContact.phoneMasked || '',
            selectedCountryRef.current.dialCode
          );
        }
        if (!resolvedTargetPhone) {
          const pastCall = callRecordsRef.current.find(
            (c) =>
              c.callerId === peerUid ||
              (Array.isArray(c.participantIds) && c.participantIds.includes(peerUid))
          );
          const pastPhone =
            pastCall?.callerId === peerUid ? pastCall.callerPhone : pastCall?.targetPhone;
          if (pastPhone && isValidVerifiedPhone(pastPhone)) {
            resolvedTargetPhone = normalizePhoneToE164(
              pastPhone,
              selectedCountryRef.current.dialCode
            );
          }
        }
      }

      const hasVerifiedMemberUid = Boolean(
        peerUid &&
          peerUid !== 'pkchat_local_user' &&
          !peerUid.startsWith('phone_') &&
          !peerUid.includes('@')
      );

      if (!isValidVerifiedPhone(resolvedTargetPhone) && !hasVerifiedMemberUid) {
        throw new Error(
          'Phone-First Calling: This recipient does not have a verified phone number on PK Chat. Voice and video calls only connect via verified phone numbers, never email.'
        );
      }

      const callId =
        params.callId?.trim() ||
        `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const safeOwnName = (
        userProfile?.fullName && !userProfile.fullName.includes('@')
          ? userProfile.fullName.trim()
          : normalizedOwnPhone
      ).slice(0, 100) || normalizedOwnPhone;
      const safeTargetName =
        params.targetName && !params.targetName.includes('@')
          ? params.targetName.trim().slice(0, 100)
          : resolvedTargetPhone || 'PK Chat Contact';
      const safeSourceLang = (userProfile?.preferredLanguage?.trim() || 'en').slice(0, 16);
      const safeTargetLang = (params.targetLanguage?.trim() || 'en').slice(0, 16);
      const callParticipants = Array.from(new Set([uid, ...params.participantIds.filter(Boolean)])).slice(0, 20);
      const nowIso = new Date().toISOString();
      const optimisticRecord: CallRecord = {
        callId,
        callerId: uid,
        callerName: safeOwnName,
        callerPhone: normalizedOwnPhone.slice(0, 32),
        targetName: safeTargetName,
        ...(resolvedTargetPhone ? { targetPhone: resolvedTargetPhone.slice(0, 32) } : {}),
        participantIds: callParticipants,
        callType: params.callType,
        status: 'ringing',
        sourceLanguage: safeSourceLang.length >= 2 ? safeSourceLang : 'en',
        targetLanguage: safeTargetLang.length >= 2 ? safeTargetLang : 'en',
        durationSeconds: 0,
        offerSdp: params.offerSdp?.slice(0, 32000),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setCallRecords((prev) => mergeCallRecordLists(prev, [optimisticRecord], 40));
      setActiveCallId(callId);

      // Broadcast call signaling over Supabase Realtime using verified phone numbers / member UIDs
      await publishCallToRtdb({
        callId,
        callerId: uid,
        callerName: safeOwnName,
        callerPhone: normalizedOwnPhone.slice(0, 32),
        targetName: safeTargetName,
        ...(resolvedTargetPhone ? { targetPhone: resolvedTargetPhone.slice(0, 32) } : {}),
        participantIds: callParticipants,
        callType: params.callType,
        status: 'ringing',
        sourceLanguage: safeSourceLang.length >= 2 ? safeSourceLang : 'en',
        targetLanguage: safeTargetLang.length >= 2 ? safeTargetLang : 'en',
        durationSeconds: 0,
        offerSdp: params.offerSdp?.slice(0, 32000),
      });
      return optimisticRecord;
    },
    [
      contacts,
      globalSecurityState.status,
      supabaseUser?.id,
      supabaseUser?.phone,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile,
    ]
  );

  const updateCallStatus = useCallback(
    async (
      callId: string,
      status: CallRecord['status'],
      durationSeconds = 0,
      answerSdp?: string,
      renegotiation?: {
        callType?: 'audio' | 'video';
        offerSdp?: string;
        sourceLanguage?: string;
        targetLanguage?: string;
      },
      participantIdsOverride?: string[]
    ) => {
      if (!callId) return;
      const uid = userProfile?.uid || 'pkchat_local_user';
      const safeDuration = Math.max(
        0,
        Math.min(86400, Math.floor(Number.isFinite(durationSeconds) ? durationSeconds : 0))
      );
      const cleanAnswerSdp =
        typeof answerSdp === 'string' && answerSdp.trim().length > 0
          ? answerSdp.slice(0, 32000)
          : undefined;
      const cleanOfferSdp =
        typeof renegotiation?.offerSdp === 'string' && renegotiation.offerSdp.trim().length > 0
          ? renegotiation.offerSdp.slice(0, 32000)
          : undefined;
      const cleanSourceLang =
        typeof renegotiation?.sourceLanguage === 'string' && renegotiation.sourceLanguage.trim().length >= 2
          ? renegotiation.sourceLanguage.trim().slice(0, 16)
          : undefined;
      const cleanTargetLang =
        typeof renegotiation?.targetLanguage === 'string' && renegotiation.targetLanguage.trim().length >= 2
          ? renegotiation.targetLanguage.trim().slice(0, 16)
          : undefined;
      const existingCall = callRecordsRef.current.find((c) => c.callId === callId);
      const participantIds = Array.from(
        new Set(
          [
            ...(existingCall?.participantIds || []),
            ...(participantIdsOverride || []),
            uid,
          ].filter(Boolean)
        )
      ).slice(0, 20);

      // Optimistically update local callRecords so UI & activeCall reflect state immediately
      if (existingCall) {
        const optimisticPatch: CallRecord = {
          ...existingCall,
          status,
          durationSeconds: Math.max(existingCall.durationSeconds || 0, safeDuration),
          ...(cleanAnswerSdp ? { answerSdp: cleanAnswerSdp } : {}),
          ...(cleanOfferSdp ? { offerSdp: cleanOfferSdp } : {}),
          ...(renegotiation?.callType ? { callType: renegotiation.callType } : {}),
          ...(cleanSourceLang ? { sourceLanguage: cleanSourceLang } : {}),
          ...(cleanTargetLang ? { targetLanguage: cleanTargetLang } : {}),
          participantIds,
          updatedAt: new Date().toISOString(),
        };
        setCallRecords((prev) => mergeCallRecordLists(prev, [optimisticPatch], 40));
      }

      // Broadcast call status, languages & WebRTC SDP over Supabase Realtime + `calls` table (zero Firebase calls)
      try {
        await updateCallInRtdb({
          callId,
          senderId: uid,
          participantIds,
          status,
          durationSeconds: safeDuration,
          answerSdp: cleanAnswerSdp,
          offerSdp: cleanOfferSdp,
          callType: renegotiation?.callType,
          sourceLanguage: cleanSourceLang,
          targetLanguage: cleanTargetLang,
        });
      } catch (rtdbErr) {
        console.info(
          '[PKCHAT Call Signal] updateCallInRtdb deferred — keeping local call state active:',
          rtdbErr instanceof Error ? rtdbErr.message : String(rtdbErr)
        );
      }
    },
    [userProfile?.uid]
  );

  const uploadCustomWallpaper = useCallback(
    async (title: string, dataUrl: string) => {
      const uid = supabaseUser?.id || userProfile?.uid || 'pkchat_local_user';
      const wallpaperId = `wp_custom_${Date.now()}`;
      const cleanUrl = dataUrl.slice(0, 340000);
      const nextWp: WallpaperItem = {
        wallpaperId,
        title: title.slice(0, 80),
        category: 'custom',
        imageUrl: cleanUrl,
        isBuiltIn: false,
        ownerId: uid,
      };
      setCustomWallpapers((prev) => [nextWp, ...prev]);
      await updateUserSettings({ wallpaperId, customWallpaperData: cleanUrl });
      return wallpaperId;
    },
    [supabaseUser?.id, updateUserSettings, userProfile?.uid]
  );

  const addEmergencyContact = useCallback(
    async (contact: Omit<EmergencyContact, 'id' | 'userId' | 'createdAt'>) => {
      if (isPreseededNonUserSosNumber(contact.phone)) {
        throw new Error(
          'PK Chat Personal SOS only notifies your own 3 personal contacts (public emergency hotlines like 119 or 1998 are not added).'
        );
      }
      if (emergencyContacts.length >= 3) {
        throw new Error('Maximum 3 personal SOS contacts allowed.');
      }
      const uid = supabaseUser?.id || userProfile?.uid || 'pkchat_local_user';
      const id = `emc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const entry: EmergencyContact = {
        ...contact,
        id,
        userId: uid,
        createdAt: new Date().toISOString(),
      };
      setEmergencyContacts((prev) => {
        if (prev.length >= 3) return prev;
        const next = [...prev, entry];
        try {
          const storageKey = getEmergencyContactsStorageKey(uid);
          if (storageKey) {
            localStorage.setItem(storageKey, JSON.stringify(next));
          }
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [emergencyContacts.length, supabaseUser?.id, userProfile?.uid]
  );

  const removeEmergencyContact = useCallback(async (id: string) => {
    setEmergencyContacts((prev) => {
      const next = prev.filter((ec) => ec.id !== id);
      try {
        const storageKey = getEmergencyContactsStorageKey(activeOwnerUid);
        if (storageKey) {
          localStorage.setItem(storageKey, JSON.stringify(next));
        }
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, [activeOwnerUid]);

  const clearAllEmergencyContacts = useCallback(async (): Promise<number> => {
    clearLegacySosPreseedCaches();
    const deletedCount = emergencyContacts.length;
    setEmergencyContacts([]);
    try {
      localStorage.removeItem('pk_emergency_contacts_v1');
      const storageKey = getEmergencyContactsStorageKey(activeOwnerUid);
      if (storageKey) {
        localStorage.removeItem(storageKey);
      }
    } catch {
      // ignore storage errors
    }
    return deletedCount;
  }, [activeOwnerUid, emergencyContacts.length]);

  const replaceEmergencyContacts = useCallback(
    async (
      nextContacts: Array<Omit<EmergencyContact, 'id' | 'userId' | 'createdAt'>>
    ): Promise<EmergencyContact[]> => {
      if (nextContacts.length > 3) {
        throw new Error('Maximum 3 personal SOS contacts allowed.');
      }
      const uid = supabaseUser?.id || userProfile?.uid || 'pkchat_local_user';
      const nowIso = new Date().toISOString();
      const seenPhones = new Set<string>();
      const built: EmergencyContact[] = [];
      for (let i = 0; i < nextContacts.length; i += 1) {
        const item = nextContacts[i];
        const cleanName = item.name.trim();
        const cleanPhone = item.phone.trim();
        const digits = cleanPhone.replace(/\D/g, '');
        if (!cleanName || digits.length < 8) {
          throw new Error(`Emergency Contact ${i + 1} needs a valid name and phone number.`);
        }
        if (isVipFounderFreeNumber(cleanPhone) || isPreseededNonUserSosNumber(cleanPhone)) {
          throw new Error(
            'PK Chat Personal SOS only notifies your own 3 personal contacts (VIP founder and public emergency hotlines like 119 or 1998 are excluded).'
          );
        }
        const dedupeKey = digits.slice(-10);
        if (seenPhones.has(dedupeKey)) {
          throw new Error('Each of the 3 emergency SOS contacts must use a different phone number.');
        }
        seenPhones.add(dedupeKey);
        built.push({
          ...item,
          name: cleanName,
          phone: cleanPhone,
          id: `emc_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          userId: uid,
          createdAt: nowIso,
        });
      }
      setEmergencyContacts(built);
      try {
        const storageKey = getEmergencyContactsStorageKey(uid);
        if (storageKey) {
          localStorage.setItem(storageKey, JSON.stringify(built));
        }
      } catch {
        // ignore storage quota errors
      }
      return built;
    },
    [supabaseUser?.id, userProfile?.uid]
  );

  // Standard 1-year (365-day) free usage followed by $5/year via Google Play Billing applies to all accounts.

  const triggerSosAlert = useCallback(
    async (params: {
      alertId?: string;
      shareLiveLocation: boolean;
      latitude?: number;
      longitude?: number;
      note?: string;
      initiateEmergencyCall?: boolean;
      preferredCallNumber?: string;
      skipSupabaseWrite?: boolean;
    }) => {
      const uid =
        supabaseUser?.id ||
        userProfile?.uid ||
        userAccount?.uid ||
        (isLocalPreviewSession ? 'pkchat_preview_user' : '');
      if (!uid) return;

      const alertId =
        params.alertId?.trim() ||
        `sos_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const hasValidCoords = isValidHardenedGpsFix(params.latitude, params.longitude);
      const lat = hasValidCoords ? Number(params.latitude!.toFixed(5)) : undefined;
      const lng = hasValidCoords ? Number(params.longitude!.toFixed(5)) : undefined;
      const safeNote = (params.note || 'User-triggered emergency SOS alert').slice(0, 300);
      const locationLabel = [
        consentedLocation?.city,
        consentedLocation?.district,
        consentedLocation?.country,
      ]
        .filter(Boolean)
        .join(', ');

      // Resolve non-VIP emergency call number (strictly NEVER forces VIP founder numbers)
      const dialNumber = params.initiateEmergencyCall
        ? resolveSosEmergencyDialNumber(
            emergencyContacts,
            consentedLocation?.countryCode || userProfile?.countryCode || selectedCountry.code,
            params.preferredCallNumber
          )
        : null;

      const nowIso = new Date().toISOString();
      // Always persist SOS location into Supabase `public.sos_alerts` unless caller already saved it
      if (!params.skipSupabaseWrite) {
        void saveSosAlertToSupabase({
          alertId,
          userId: uid,
          userName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber),
          latitude: lat,
          longitude: lng,
          accuracyMeters: consentedLocation?.accuracyMeters,
          locationLabel: locationLabel || undefined,
          note: safeNote,
          status: 'active',
          shareLiveLocation: params.shareLiveLocation,
          emergencyNumberDialed: dialNumber,
          expiresAtMs: Date.now() + 8 * 60 * 60 * 1000,
        });
      }

      if (params.initiateEmergencyCall && dialNumber) {
        initiateSosPhoneDial(dialNumber);
      }

      const nextAlert: SosAlert = {
        alertId,
        userId: uid,
        userName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber),
        status: 'active',
        alertOrigin: 'user_generated',
        emergencyServicesNotified: false,
        shareLiveLocation: params.shareLiveLocation,
        note: safeNote,
        ...(lat !== undefined && lng !== undefined ? { latitude: lat, longitude: lng } : {}),
        createdAt: nowIso,
      };
      setSosAlerts((prev) => [nextAlert, ...prev.filter((a) => a.alertId !== alertId)]);
      setNotifications((prev) => [
        {
          id: `notif_${alertId}`,
          category: 'sos',
          title: 'User SOS Alert Activated',
          body: `Trusted contacts notified (${emergencyContacts.length} configured). SOS location recorded in Supabase sos_alerts.`,
          read: false,
          createdAt: nowIso,
        },
        ...prev,
      ]);
    },
    [
      consentedLocation?.accuracyMeters,
      consentedLocation?.city,
      consentedLocation?.country,
      consentedLocation?.countryCode,
      consentedLocation?.district,
      emergencyContacts,
      isLocalPreviewSession,
      selectedCountry.code,
      supabaseUser?.id,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile?.countryCode,
      userProfile?.fullName,
      userProfile?.uid,
    ]
  );

  const [sosTrackingExpiresAtMs, setSosTrackingExpiresAtMs] = useState<number | null>(null);
  const [sosLastTrackSyncAtMs, setSosLastTrackSyncAtMs] = useState<number | null>(null);
  const [homeLocation, setHomeLocation] = useState<HomeLocationCoords | null>(() => readStoredHomeLocation());
  const lastSosGpsWriteRef = useRef<number>(0);
  const lastSosCoordRef = useRef<{ lat: number; lng: number; atMs: number } | null>(null);
  const homeAutoSafeTriggeredRef = useRef<Set<string>>(new Set());
  const resolveSosAlertRef = useRef<
    ((alertId: string, status: 'resolved' | 'cancelled', sendSafeAlert?: boolean) => Promise<{ safeNotifiedCount: number }>) | null
  >(null);

  const saveHomeLocation = useCallback(
    (coords: { latitude: number; longitude: number; label?: string }): HomeLocationCoords | null => {
      if (!isValidHardenedGpsFix(coords.latitude, coords.longitude)) return null;
      const saved: HomeLocationCoords = {
        latitude: Number(coords.latitude.toFixed(5)),
        longitude: Number(coords.longitude.toFixed(5)),
        label: coords.label?.trim().slice(0, 80) || 'Home',
        savedAtIso: new Date().toISOString(),
      };
      setHomeLocation(saved);
      try {
        localStorage.setItem(HOME_LOCATION_STORAGE_KEY, JSON.stringify(saved));
      } catch {
        // ignore storage quota limits
      }
      return saved;
    },
    []
  );

  const clearHomeLocation = useCallback(() => {
    setHomeLocation(null);
    try {
      localStorage.removeItem(HOME_LOCATION_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  // 8-Hour Live GPS Tracking in Supabase while an active SOS alert has shareLiveLocation enabled
  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid;
    if (!uid || typeof navigator === 'undefined' || !navigator.geolocation) {
      setSosTrackingExpiresAtMs(null);
      return;
    }
    const activeTrackedAlert = sosAlerts.find(
      (a) => a.userId === uid && a.status === 'active' && a.shareLiveLocation
    );
    if (!activeTrackedAlert) {
      setSosTrackingExpiresAtMs(null);
      lastSosCoordRef.current = null;
      return;
    }

    const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;
    const createdMs = toEpochMs(activeTrackedAlert.createdAt) || Date.now();
    const expiresAtMs = createdMs + EIGHT_HOURS_MS;
    if (Date.now() >= expiresAtMs) {
      setSosTrackingExpiresAtMs(null);
      return;
    }

    setSosTrackingExpiresAtMs(expiresAtMs);
    const alertId = activeTrackedAlert.alertId;
    let stopped = false;

    const pushGpsUpdate = async (pos: GeolocationPosition) => {
      if (stopped || Date.now() >= expiresAtMs) return;
      const now = Date.now();
      if (now - lastSosGpsWriteRef.current < 45_000) return;

      const rawLat = pos.coords.latitude;
      const rawLng = pos.coords.longitude;
      if (!isValidHardenedGpsFix(rawLat, rawLng, pos.coords.accuracy)) {
        return;
      }
      const lat = Number(rawLat.toFixed(5));
      const lng = Number(rawLng.toFixed(5));

      // Reject physically impossible GPS teleport/spoof jumps (> 1200 km/h)
      if (lastSosCoordRef.current) {
        const elapsedHours = Math.max(0.001, (now - lastSosCoordRef.current.atMs) / 3_600_000);
        const distKm = haversineDistanceKm(lastSosCoordRef.current.lat, lastSosCoordRef.current.lng, lat, lng);
        if (distKm / elapsedHours > 1200 && distKm > 25) {
          return;
        }
      }

      lastSosGpsWriteRef.current = now;
      lastSosCoordRef.current = { lat, lng, atMs: now };
      try {
        await updateSosAlertInSupabase(alertId, {
          latitude: lat,
          longitude: lng,
          accuracyMeters: pos.coords.accuracy ? Math.round(pos.coords.accuracy) : undefined,
        });
        setSosAlerts((prev) =>
          prev.map((a) => (a.alertId === alertId ? { ...a, latitude: lat, longitude: lng } : a))
        );
        setSosLastTrackSyncAtMs(now);
      } catch {
        // Transient network issues handled silently; next fix retries
      }

      // Auto-dispatch "OK I AM SAFE" upon safe arrival within 150m of configured Home geofence (after >=30s active SOS)
      if (
        homeLocation &&
        now - createdMs >= 30_000 &&
        !homeAutoSafeTriggeredRef.current.has(alertId) &&
        haversineDistanceKm(lat, lng, homeLocation.latitude, homeLocation.longitude) <= 0.15
      ) {
        homeAutoSafeTriggeredRef.current.add(alertId);
        void resolveSosAlertRef.current?.(alertId, 'resolved', true);
      }
    };

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        void pushGpsUpdate(pos);
      },
      () => {
        // Permission denied or temporary unavailable; avoid crash
      },
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 15_000 }
    );

    const expireTimer = window.setTimeout(() => {
      stopped = true;
      navigator.geolocation.clearWatch(watchId);
      setSosTrackingExpiresAtMs(null);
    }, Math.max(1000, expiresAtMs - Date.now()));

    return () => {
      stopped = true;
      window.clearTimeout(expireTimer);
      navigator.geolocation.clearWatch(watchId);
    };
  }, [homeLocation, sosAlerts, supabaseUser?.id, userProfile?.uid]);

  const resolveSosAlert = useCallback(
    async (
      alertId: string,
      status: 'resolved' | 'cancelled',
      sendSafeAlert = status === 'resolved'
    ): Promise<{ safeNotifiedCount: number }> => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid;
      void updateSosAlertInSupabase(alertId, {
        status,
        note: status === 'resolved' ? 'OK I AM SAFE — Emergency cleared by user.' : undefined,
      });
      setSosAlerts((prev) =>
        prev.map((a) =>
          a.alertId === alertId
            ? {
                ...a,
                status,
                ...(status === 'resolved' ? { note: 'OK I AM SAFE — Emergency cleared by user.' } : {}),
              }
            : a
        )
      );

      let safeNotifiedCount = 0;
      if (sendSafeAlert && uid) {
        const senderName = getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber);
        const safeText = `OK I AM SAFE ✅ — ${senderName} has resolved the active SOS alert and confirmed they are safe.`;

        // Notify up to 10 active direct chats / trusted contacts on PK CHAT
        const targetChats = directChats.slice(0, 10);
        for (const chat of targetChats) {
          if (!Array.isArray(chat?.participantIds) || chat.participantIds.length < 2) continue;
          try {
            await sendMessage({
              chatId: chat.chatId,
              chatType: 'direct',
              participantIds: chat.participantIds,
              text: safeText,
              e2eeEnabled: true,
            });
            safeNotifiedCount += 1;
          } catch {
            // Best-effort delivery per contact
          }
        }

        setNotifications((prev) => [
          {
            id: `safe_${alertId}_${Date.now()}`,
            category: 'sos',
            title: 'OK I AM SAFE Alert Sent',
            body:
              safeNotifiedCount > 0
                ? `Safety confirmation delivered to ${safeNotifiedCount} active PK CHAT contact(s) (${emergencyContacts.length} emergency contact(s) listed).`
                : `SOS marked safe (${emergencyContacts.length} emergency contact(s) on file).`,
            read: false,
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      return { safeNotifiedCount };
    },
    [
      directChats,
      emergencyContacts.length,
      sendMessage,
      supabaseUser?.id,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile?.fullName,
      userProfile?.uid,
    ]
  );
  resolveSosAlertRef.current = resolveSosAlert;

  // Instant + cached weather updates (respects Data Off & Data Package Saver)
  const refreshWeatherNow = useCallback(async () => {
    const snap = await refreshWeatherSnapshotIfNeeded({
      latitude: consentedLocation?.latitude,
      longitude: consentedLocation?.longitude,
      countryCode: consentedLocation?.countryCode || userProfile?.countryCode || selectedCountry.code,
      cityName: consentedLocation?.city || userProfile?.country,
      force: true,
    });
    setWeatherSnapshot(snap);
  }, [
    consentedLocation?.city,
    consentedLocation?.countryCode,
    consentedLocation?.latitude,
    consentedLocation?.longitude,
    selectedCountry.code,
    userProfile?.country,
    userProfile?.countryCode,
  ]);

  useEffect(() => {
    setWeatherSnapshot(
      getInstantWeatherSnapshot({
        countryCode: consentedLocation?.countryCode || userProfile?.countryCode || selectedCountry.code,
        cityName: consentedLocation?.city || userProfile?.country,
      })
    );
    void refreshWeatherSnapshotIfNeeded({
      latitude: consentedLocation?.latitude,
      longitude: consentedLocation?.longitude,
      countryCode: consentedLocation?.countryCode || userProfile?.countryCode || selectedCountry.code,
      cityName: consentedLocation?.city || userProfile?.country,
    }).then((snap) => setWeatherSnapshot(snap));

    const handleWeatherUpdate = (e: Event) => {
      const detail = (e as CustomEvent<WeatherSnapshot>).detail;
      if (detail) setWeatherSnapshot(detail);
    };
    window.addEventListener(WEATHER_UPDATED_EVENT, handleWeatherUpdate);
    return () => window.removeEventListener(WEATHER_UPDATED_EVENT, handleWeatherUpdate);
  }, [
    consentedLocation?.city,
    consentedLocation?.countryCode,
    consentedLocation?.latitude,
    consentedLocation?.longitude,
    selectedCountry.code,
    userProfile?.country,
    userProfile?.countryCode,
  ]);

  const toggleIntentionalDataOff = useCallback(
    async (next: boolean) => {
      setIntentionalDataOff(next);
      setIntentionalDataOffState(next);
      const uid = supabaseUser?.id || userProfile?.uid;
      if (!uid) return;
      setUserProfile((prev) => (prev ? { ...prev, onlineStatus: next ? 'offline' : 'online' } : prev));
      void setUserOnlinePresenceInRtdb(uid, !next);
      if (supabaseUser?.id) {
        void updateUserLastSeenInSupabase(supabaseUser.id).catch(() => {});
      }
    },
    [supabaseUser?.id, userProfile?.uid]
  );

  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid;
    if (!uid) return;
    void setUserOnlinePresenceInRtdb(uid, !intentionalDataOff);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void setUserOnlinePresenceInRtdb(uid, !intentionalDataOff);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [intentionalDataOff, supabaseUser?.id, userProfile?.uid]);

  // Listen for cross-tab / local emergency SOS urgent siren alerts (bypasses both DND modes)
  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid || 'pkchat_preview_user';
    const acceptIncomingSiren = (payload: EmergencySirenAlertPayload | undefined, allowOwnSender = false) => {
      if (!payload || !payload.alertId) return;
      if (!allowOwnSender && payload.senderUid === uid) return;
      if (seenSirenIdsRef.current.has(payload.alertId)) return;
      seenSirenIdsRef.current.add(payload.alertId);
      setIncomingSosSiren(payload);
      startUrgentSosSiren();
    };

    const onLocalEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<EmergencySirenAlertPayload & { demoLocalPreview?: boolean }>).detail;
      acceptIncomingSiren(detail, Boolean(detail?.demoLocalPreview));
    };
    window.addEventListener(EMERGENCY_SIREN_EVENT, onLocalEvent);

    let channel: BroadcastChannel | null = null;
    if ('BroadcastChannel' in window) {
      try {
        channel = new BroadcastChannel(EMERGENCY_SIREN_CHANNEL);
        channel.onmessage = (ev) => {
          acceptIncomingSiren(ev.data as EmergencySirenAlertPayload, false);
        };
      } catch {
        // ignore BroadcastChannel failures
      }
    }

    return () => {
      window.removeEventListener(EMERGENCY_SIREN_EVENT, onLocalEvent);
      channel?.close();
    };
  }, [supabaseUser?.id, userProfile?.uid]);

  const saveDateOfBirth = useCallback(
    async (rawDob: string) => {
      const cleaned = rawDob.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return;
      setUserDob(cleaned);
      try {
        window.localStorage.setItem('pk_user_dob', cleaned);
        window.localStorage.setItem('pk_user_dob_confirmed', 'true');
        window.dispatchEvent(new CustomEvent('pkchat-dob-updated', { detail: cleaned }));
      } catch {
        // Non-fatal
      }
      const uid = supabaseUser?.id || userProfile?.uid;
      if (uid) {
        await saveProfileToSupabase({
          uid,
          displayName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber),
          phoneNumber: userAccount?.phoneNumber || supabaseUser?.phone || undefined,
          country: userProfile?.country || selectedCountry.name,
          dialCode: userAccount?.countryDialCode || selectedCountry.dialCode,
          preferredLanguage: userProfile?.preferredLanguage || appLanguage || 'en',
          preferredLanguageName: userProfile?.preferredLanguageName || appLanguageName || 'English',
          dateOfBirth: cleaned,
          lastSeenIso: new Date().toISOString(),
        }).catch(() => {});
      }
    },
    [
      appLanguage,
      appLanguageName,
      selectedCountry.dialCode,
      selectedCountry.name,
      supabaseUser?.email,
      supabaseUser?.id,
      supabaseUser?.phone,
      userAccount?.countryDialCode,
      userAccount?.email,
      userAccount?.phoneNumber,
      userProfile?.country,
      userProfile?.fullName,
      userProfile?.preferredLanguage,
      userProfile?.preferredLanguageName,
      userProfile?.uid,
    ]
  );

  const clearUnreadSosAlarmTimers = useCallback((alertId?: string) => {
    if (alertId) {
      const timers = unreadSosAlarmTimersRef.current.get(alertId) || [];
      timers.forEach((tId) => window.clearTimeout(tId));
      unreadSosAlarmTimersRef.current.delete(alertId);
      return;
    }
    unreadSosAlarmTimersRef.current.forEach((timers) => {
      timers.forEach((tId) => window.clearTimeout(tId));
    });
    unreadSosAlarmTimersRef.current.clear();
  }, []);

  const acknowledgeSosEmergencyMessage = useCallback(
    async (params: {
      alertId: string;
      senderUid?: string;
      chatId?: string;
      action?: 'opened_message' | 'tap_stop_alarm' | 'on_the_way' | 'direct_call';
    }) => {
      const { alertId, senderUid, chatId, action = 'opened_message' } = params;
      stopUrgentSosSiren();
      clearUnreadSosAlarmTimers(alertId);
      setIncomingSosSiren((prev) => (prev && prev.alertId === alertId ? null : prev));

      if (!alertId || isSosAlertAcknowledged(alertId)) return;
      const responderName = getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber);
      const uid = supabaseUser?.id || userProfile?.uid || (isLocalPreviewSession ? 'pkchat_preview_user' : '');
      const nowIso = new Date().toISOString();

      recordSosReceiptAcknowledgement({
        alertId,
        acknowledgedBy: responderName,
        acknowledgedAt: Date.now(),
        chatId,
        action,
      });

      void updateSosAlertInSupabase(alertId, {
        acknowledgedBy: responderName,
        acknowledgedAtIso: nowIso,
      }).catch(() => {});

      if (!uid) return;
      const ackMessage =
        action === 'on_the_way'
          ? formatSosOnTheWayMessage(responderName)
          : buildSosAcknowledgementChatMessage({
              alertId,
              responderName,
              action,
            });

      const targetChat =
        (chatId ? directChats.find((c) => c.chatId === chatId) : undefined) ||
        (senderUid
          ? directChats.find(
              (c) =>
                Array.isArray(c?.participantIds) &&
                c.participantIds.includes(senderUid) &&
                c.participantIds.includes(uid)
            )
          : undefined);

      if (targetChat) {
        await sendMessage({
          chatId: targetChat.chatId,
          chatType: 'direct',
          participantIds: targetChat.participantIds,
          text: ackMessage,
          e2eeEnabled: true,
        }).catch(() => {});
        return;
      }

      if (senderUid) {
        const targetProfile = directoryProfiles.find((p) => p.uid === senderUid);
        if (targetProfile) {
          try {
            const newChatId = await startDirectChat(targetProfile);
            await sendMessage({
              chatId: newChatId,
              chatType: 'direct',
              participantIds: [uid, targetProfile.uid].sort(),
              text: ackMessage,
              e2eeEnabled: true,
            });
          } catch {
            // non-fatal
          }
        }
      }
    },
    [
      clearUnreadSosAlarmTimers,
      directChats,
      directoryProfiles,
      isLocalPreviewSession,
      sendMessage,
      startDirectChat,
      supabaseUser?.id,
      userAccount?.phoneNumber,
      userProfile?.fullName,
      userProfile?.uid,
    ]
  );

  // Stop any active SOS unread alarm the instant the recipient opens the SOS emergency chat thread
  useEffect(() => {
    if (!incomingSosSiren) return;
    if (
      incomingSosSiren.chatId &&
      activeChatId === incomingSosSiren.chatId &&
      (activeScreen === 'individual_chat' || activeScreen === 'group_chat')
    ) {
      void acknowledgeSosEmergencyMessage({
        alertId: incomingSosSiren.alertId,
        senderUid: incomingSosSiren.senderUid,
        chatId: incomingSosSiren.chatId,
        action: 'opened_message',
      });
    }
  }, [acknowledgeSosEmergencyMessage, activeChatId, activeScreen, incomingSosSiren]);

  const dismissIncomingSosSiren = useCallback(() => {
    const current = incomingSosSiren;
    stopUrgentSosSiren();
    if (current?.alertId) {
      clearUnreadSosAlarmTimers(current.alertId);
      recordSosReceiptAcknowledgement({
        alertId: current.alertId,
        acknowledgedBy: userProfile?.fullName || supabaseUser?.id || 'recipient',
        acknowledgedAt: Date.now(),
        chatId: current.chatId,
        action: 'tap_stop_alarm',
      });
    }
    setIncomingSosSiren(null);
  }, [clearUnreadSosAlarmTimers, incomingSosSiren, supabaseUser?.id, userProfile?.fullName]);

  const acknowledgeOnTheWaySosSiren = useCallback(async () => {
    const current = incomingSosSiren;
    stopUrgentSosSiren();
    if (!current) {
      setIncomingSosSiren(null);
      return;
    }
    await acknowledgeSosEmergencyMessage({
      alertId: current.alertId,
      senderUid: current.senderUid,
      chatId: current.chatId,
      action: 'on_the_way',
    });
    if (current.chatId) {
      setActiveChatId(current.chatId);
      setActiveChatType('direct');
      setActiveScreenState('individual_chat');
    }
  }, [acknowledgeSosEmergencyMessage, incomingSosSiren]);

  const matchEmergencyContactsToProfiles = useCallback(() => {
    const uid = supabaseUser?.id || userProfile?.uid || (isLocalPreviewSession ? 'pkchat_preview_user' : '');
    const selectedContacts = emergencyContacts
      .filter((ec) => !isVipFounderFreeNumber(ec.phone))
      .slice(0, 3);
    const matchedUids = new Set<string>();
    const phoneDigits = (raw?: string) => (raw || '').replace(/\D/g, '').slice(-8);

    selectedContacts.forEach((ec) => {
      const ecName = ec.name.trim().toLowerCase();
      const ecDigits = phoneDigits(ec.phone);
      const profileMatch = directoryProfiles.find((p) => {
        if (p.uid === uid) return false;
        const nameMatch = ecName && p.fullName.trim().toLowerCase() === ecName;
        const contactMatch = contacts.find((c) => c.contactUid === p.uid);
        const phoneMatch = ecDigits && contactMatch?.phoneMasked && phoneDigits(contactMatch.phoneMasked) === ecDigits;
        return Boolean(nameMatch || phoneMatch);
      });
      if (profileMatch) matchedUids.add(profileMatch.uid);
    });

    // If emergency contacts exist without exact phone/name directory match, fallback to top recent direct chat peers (up to 3)
    const fallbackPeers =
      matchedUids.size > 0
        ? Array.from(matchedUids)
        : directChats
            .map((dc) => (Array.isArray(dc?.participantIds) ? dc.participantIds : []).find((p) => p !== uid))
            .filter((p): p is string => Boolean(p))
            .slice(0, Math.max(1, selectedContacts.length || 3));

    return {
      selectedContacts,
      targetPeerUids: fallbackPeers.slice(0, 3),
      phones: selectedContacts.map((c) => c.phone).filter(Boolean),
    };
  }, [contacts, directChats, directoryProfiles, emergencyContacts, isLocalPreviewSession, supabaseUser?.id, userProfile?.uid]);

  const dispatchSosToPeerUid = useCallback(
    async (params: {
      uid: string;
      peerUid: string;
      alertId: string;
      senderName: string;
      senderPhone: string;
      lat: number | null;
      lng: number | null;
      timestampIso: string;
      liveTrackingUrl?: string;
      relayStep: number;
      relayNote?: string;
    }): Promise<boolean> => {
      try {
        const sorted = [params.uid, params.peerUid].sort();
        const existing = directChats.find(
          (c) =>
            Array.isArray(c?.participantIds) &&
            c.participantIds.includes(params.peerUid) &&
            c.participantIds.includes(params.uid)
        );
        const chatId =
          existing?.chatId ||
          `chat_${sorted[0]}_${sorted[1]}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        if (!existing) {
          const peerProf = directoryProfiles.find((p) => p.uid === params.peerUid);
          setDirectChats((prev) =>
            prev.some((c) => c.chatId === chatId)
              ? prev
              : [
                  {
                    chatId,
                    participantIds: sorted,
                    createdBy: params.uid,
                    title: peerProf?.fullName || 'Emergency Contact',
                    e2eeEnabled: true,
                  },
                  ...prev,
                ]
          );
        }
        const sosMessageText = buildSosEmergencyChatMessage({
          alertId: params.alertId,
          senderName: params.senderName,
          senderPhone: params.senderPhone,
          lat: params.lat,
          lng: params.lng,
          timestampIso: params.timestampIso,
          liveTrackingUrl: params.liveTrackingUrl,
          relayStep: params.relayStep,
          relayNote: params.relayNote,
        });
        await sendMessage({
          chatId,
          chatType: 'direct',
          participantIds: sorted,
          text: sosMessageText,
          e2eeEnabled: true,
        });
        return true;
      } catch {
        return false;
      }
    },
    [directChats, directoryProfiles, sendMessage]
  );

  const runSosRelayChain = useCallback(
    async (params: {
      alertId: string;
      uid: string;
      senderName: string;
      senderPhone: string;
      lat: number | null;
      lng: number | null;
      accuracyMeters?: number;
      timestampIso: string;
      liveTrackingUrl?: string;
      expiresAtMs: number;
    }) => {
      // Clear any previous relay timers
      relayTimersRef.current.forEach((tId) => window.clearTimeout(tId));
      relayTimersRef.current = [];

      const { selectedContacts, targetPeerUids, phones } = matchEmergencyContactsToProfiles();
      const onlineSet = new Set(onlineUserIds);
      const phoneDigits = (raw?: string) => (raw || '').replace(/\D/g, '').slice(-8);

      const steps: SosRelayContactStep[] = selectedContacts.slice(0, 3).map((ec, idx) => {
        const ecName = ec.name.trim().toLowerCase();
        const ecDigits = phoneDigits(ec.phone);
        const matchedProfile = directoryProfiles.find((p) => {
          if (p.uid === params.uid) return false;
          const nameMatch = ecName && p.fullName.trim().toLowerCase() === ecName;
          const contactMatch = contacts.find((c) => c.contactUid === p.uid);
          const phoneMatch =
            ecDigits && contactMatch?.phoneMasked && phoneDigits(contactMatch.phoneMasked) === ecDigits;
          return Boolean(nameMatch || phoneMatch);
        });
        const linkedUserId = matchedProfile?.uid || targetPeerUids[idx] || undefined;
        return {
          order: (idx + 1) as 1 | 2 | 3,
          contactId: ec.id,
          contactName: ec.name,
          phoneNumber: ec.phone,
          linkedUserId,
          status: 'pending',
        };
      });

      const mapsUrl =
        params.lat !== null && params.lng !== null
          ? `https://www.google.com/maps?q=${params.lat.toFixed(6)},${params.lng.toFixed(6)}`
          : undefined;

      const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;

      if (isOfflineNow) {
        const queuedSteps: SosRelayContactStep[] = steps.map((s) => ({
          ...s,
          status: 'queued_offline',
          note: 'Queued locally — will send automatically when data returns',
        }));
        const queuedItem: PendingSosQueueItem = {
          alertId: params.alertId,
          createdAt: Date.now(),
          senderUid: params.uid,
          senderName: params.senderName,
          senderPhone: params.senderPhone,
          urgentMessage: SOS_URGENT_PROTECTION_MESSAGE,
          lat: params.lat,
          lng: params.lng,
          accuracyMeters: params.accuracyMeters,
          mapsUrl,
          liveTrackingUrl: params.liveTrackingUrl,
          contactIds: selectedContacts.map((c) => c.id),
          contactSummary: steps.map((s) => ({
            order: s.order,
            id: s.contactId,
            name: s.contactName,
            phone: s.phoneNumber,
          })),
        };
        const updatedQueue = enqueuePendingSosAlert(queuedItem);
        setPendingSosQueueCount(updatedQueue.length);
        setSosRelayStatus({
          alertId: params.alertId,
          startedAt: Date.now(),
          senderPhone: params.senderPhone,
          urgentMessage: SOS_URGENT_PROTECTION_MESSAGE,
          lat: params.lat,
          lng: params.lng,
          accuracyMeters: params.accuracyMeters,
          mapsUrl,
          liveTrackingUrl: params.liveTrackingUrl,
          steps: queuedSteps,
          activeStepOrder: 1,
          escalatedToCenter: false,
          queuedOffline: true,
        });

        let offlineSmsDispatched = false;
        if (!isIntentionalDataOff() && phones.length > 0) {
          const smsRes = triggerOfflineSimSmsSos({
            senderName: params.senderName,
            recipients: phones,
            latitude: params.lat ?? undefined,
            longitude: params.lng ?? undefined,
            accuracyMeters: params.accuracyMeters,
            note: `${SOS_URGENT_PROTECTION_MESSAGE} Call ${params.senderPhone || 'sender'}.`,
          });
          offlineSmsDispatched = smsRes.dispatchedVia !== 'none';
        }

        return {
          sentContacts: 0,
          offlineSmsDispatched,
          queuedOffline: true,
        };
      }

      const workingSteps: SosRelayContactStep[] = [...steps];
      const syncRelayState = (activeOrder: 1 | 2 | 3 | 4, escalated = false, escalationNote?: string) => {
        const snapshot: SosRelayChainState = {
          alertId: params.alertId,
          startedAt: Date.now(),
          senderPhone: params.senderPhone,
          urgentMessage: SOS_URGENT_PROTECTION_MESSAGE,
          lat: params.lat,
          lng: params.lng,
          accuracyMeters: params.accuracyMeters,
          mapsUrl,
          liveTrackingUrl: params.liveTrackingUrl,
          steps: workingSteps.map((s) => ({ ...s })),
          activeStepOrder: activeOrder,
          escalatedToCenter: escalated,
          escalationNote,
          queuedOffline: false,
        };
        setSosRelayStatus(snapshot);
        void updateSosAlertInSupabase(params.alertId, {
          relayChain: snapshot.steps,
          escalatedToCenter: escalated,
        }).catch(() => {});
      };

      const escalateToInnerEmergencyChain = async () => {
        if (acknowledgedRelayAlertsRef.current.has(params.alertId)) return;
        const primaryUids = new Set(workingSteps.map((s) => s.linkedUserId).filter(Boolean));
        const innerPeers = directChats
          .map((dc) => (Array.isArray(dc?.participantIds) ? dc.participantIds : []).find((p) => p !== params.uid))
          .filter((p): p is string => Boolean(p) && !primaryUids.has(p))
          .slice(0, 3);

        for (const innerPeerUid of innerPeers) {
          await dispatchSosToPeerUid({
            uid: params.uid,
            peerUid: innerPeerUid,
            alertId: params.alertId,
            senderName: params.senderName,
            senderPhone: params.senderPhone,
            lat: params.lat,
            lng: params.lng,
            timestampIso: params.timestampIso,
            liveTrackingUrl: params.liveTrackingUrl,
            relayStep: 4,
            relayNote:
              'Inner Emergency Chain Escalation: All 3 primary SOS contacts were offline or unanswered. Please call immediately.',
          });
        }

        if (!isIntentionalDataOff() && phones.length > 0) {
          triggerOfflineSimSmsSos({
            senderName: params.senderName,
            recipients: phones,
            latitude: params.lat ?? undefined,
            longitude: params.lng ?? undefined,
            accuracyMeters: params.accuracyMeters,
            note: `${SOS_URGENT_PROTECTION_MESSAGE} Direct Call: ${params.senderPhone || 'PK Chat'}`,
          });
        }

        syncRelayState(
          4,
          true,
          innerPeers.length > 0
            ? `Escalated to Inner Emergency Chain (${innerPeers.length} connected peer(s)) + Supabase Emergency Alert Center.`
            : 'Escalated to Supabase Emergency Alert Center & SIM SMS fallback so alert never hits a dead end.'
        );
      };

      let totalDelivered = 0;

      const attemptStep = async (idx: number): Promise<void> => {
        if (acknowledgedRelayAlertsRef.current.has(params.alertId)) return;
        if (idx >= workingSteps.length) {
          await escalateToInnerEmergencyChain();
          return;
        }

        const step = workingSteps[idx];
        step.status = 'sending';
        step.attemptedAt = Date.now();
        syncRelayState(step.order, false);

        const peerUid = step.linkedUserId;
        const peerProfile = peerUid ? directoryProfiles.find((p) => p.uid === peerUid) : undefined;
        const isPeerKnownOnline = Boolean(
          peerUid && (onlineSet.has(peerUid) || peerProfile?.onlineStatus === 'online')
        );

        let delivered = false;
        if (peerUid) {
          delivered = await dispatchSosToPeerUid({
            uid: params.uid,
            peerUid,
            alertId: params.alertId,
            senderName: params.senderName,
            senderPhone: params.senderPhone,
            lat: params.lat,
            lng: params.lng,
            timestampIso: params.timestampIso,
            liveTrackingUrl: params.liveTrackingUrl,
            relayStep: step.order,
            relayNote:
              step.order > 1
                ? `Auto-Relayed (Step #${step.order}): Previous SOS contact was offline or unresponsive.`
                : 'Priority Contact #1 SOS Dispatch.',
          });
        }

        if (!delivered || (!isPeerKnownOnline && idx < workingSteps.length - 1)) {
          // If unreachable/offline, mark immediately and auto-relay to next contact right away
          step.status = delivered ? 'delivered' : 'offline_unreachable';
          if (delivered) {
            step.deliveredAt = Date.now();
            totalDelivered += 1;
            step.note = 'Sent (contact appears offline — auto-relaying to next contact)';
          } else {
            step.note = 'Offline / unreachable on PKCHAT — auto-relayed to next contact';
          }
          syncRelayState(step.order, false);
          await attemptStep(idx + 1);
          return;
        }

        step.status = 'delivered';
        step.deliveredAt = Date.now();
        step.note = 'Delivered — awaiting receipt (auto-relays if unanswered in 20s)';
        totalDelivered += 1;
        syncRelayState(step.order, false);

        // If still unanswered after 20s, automatically relay to the next contact in chain
        const nextTimer = window.setTimeout(() => {
          if (acknowledgedRelayAlertsRef.current.has(params.alertId)) return;
          workingSteps[idx].status = 'unanswered_relayed';
          workingSteps[idx].note = 'Unanswered within 20s — auto-relayed';
          void attemptStep(idx + 1);
        }, 20_000);
        relayTimersRef.current.push(nextTimer);
      };

      await attemptStep(0);

      let offlineSmsDispatched = false;
      if ((!supabaseConnected || totalDelivered === 0) && !isIntentionalDataOff() && phones.length > 0) {
        const smsRes = triggerOfflineSimSmsSos({
          senderName: params.senderName,
          recipients: phones,
          latitude: params.lat ?? undefined,
          longitude: params.lng ?? undefined,
          accuracyMeters: params.accuracyMeters,
          note: `${SOS_URGENT_PROTECTION_MESSAGE} Direct Call: ${params.senderPhone || 'PK Chat'}`,
        });
        offlineSmsDispatched = smsRes.dispatchedVia !== 'none';
      }

      return {
        sentContacts: Math.max(totalDelivered, selectedContacts.length),
        offlineSmsDispatched,
        queuedOffline: false,
      };
    },
    [
      contacts,
      directChats,
      directoryProfiles,
      dispatchSosToPeerUid,
      matchEmergencyContactsToProfiles,
      onlineUserIds,
      supabaseConnected,
    ]
  );

  const triggerQuickSosOneTap = useCallback(async () => {
    const safeLoc = await getCurrentLocationSafe();
    const gpsFix =
      safeLoc.ok && typeof safeLoc.lat === 'number' && typeof safeLoc.lng === 'number'
        ? {
            latitude: safeLoc.lat,
            longitude: safeLoc.lng,
            accuracyMeters: safeLoc.accuracy,
          }
        : typeof consentedLocation?.latitude === 'number' &&
            typeof consentedLocation?.longitude === 'number'
          ? {
              latitude: consentedLocation.latitude,
              longitude: consentedLocation.longitude,
              accuracyMeters: consentedLocation.accuracyMeters,
            }
          : null;
    const locationError = !safeLoc.ok ? safeLoc.errorMessage : safeLoc.errorMessage;
    const senderName = getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber);
    const senderPhone =
      sanitizePhoneForTel(userAccount?.phoneNumber || supabaseUser?.phone || initialLocalProfile.phoneNumber) ||
      userAccount?.phoneNumber ||
      supabaseUser?.phone ||
      '';
    const uid = supabaseUser?.id || userProfile?.uid || (isLocalPreviewSession ? 'pkchat_preview_user' : '');
    const alertId = `sos_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const timestampIso = new Date().toISOString();
    const expiresAtMs = Date.now() + 8 * 60 * 60 * 1000;
    const { targetPeerUids } = matchEmergencyContactsToProfiles();
    const mapsUrl = gpsFix
      ? buildStandardGoogleMapsUrl(gpsFix.latitude, gpsFix.longitude)
      : '';

    const noteLine = `${SOS_URGENT_PROTECTION_MESSAGE} From ${senderName}${senderPhone ? ` (${senderPhone})` : ''}. ${
      mapsUrl ? `Live GPS: ${mapsUrl}` : 'Live GPS unavailable.'
    }`;

    await triggerSosAlert({
      alertId,
      shareLiveLocation: true,
      latitude: gpsFix?.latitude,
      longitude: gpsFix?.longitude,
      note: noteLine,
      initiateEmergencyCall: false,
    }).catch(() => {});

    if (uid) {
      void saveSosAlertToSupabase({
        alertId,
        userId: uid,
        userName: senderName,
        senderPhone: senderPhone || undefined,
        latitude: gpsFix?.latitude,
        longitude: gpsFix?.longitude,
        accuracyMeters: gpsFix?.accuracyMeters,
        note: noteLine,
        status: 'active',
        shareLiveLocation: true,
        expiresAtMs,
      }).catch(() => {});
    }

    if (uid && gpsFix) {
      void upsertLiveLocationToSupabase({
        id: `sos_live_${uid}`,
        chatId: `sos_${uid}`,
        userId: uid,
        userName: senderName,
        latitude: gpsFix.latitude,
        longitude: gpsFix.longitude,
        label: `URGENT SOS 8h Live Location (${senderName})`,
        expiresAtMs,
        sharedWith: targetPeerUids,
      }).catch(() => {});
    }

    const relayResult = await runSosRelayChain({
      alertId,
      uid: uid || 'pkchat_sender',
      senderName,
      senderPhone,
      lat: gpsFix?.latitude ?? null,
      lng: gpsFix?.longitude ?? null,
      accuracyMeters: gpsFix?.accuracyMeters,
      timestampIso,
      liveTrackingUrl: mapsUrl || undefined,
      expiresAtMs,
    });

    return {
      sentContacts: relayResult.sentContacts,
      hasGps: Boolean(gpsFix),
      offlineSmsDispatched: relayResult.offlineSmsDispatched,
      queuedOffline: relayResult.queuedOffline,
      alertId,
      ...(locationError ? { locationError } : {}),
    };
  }, [
    consentedLocation?.latitude,
    consentedLocation?.longitude,
    initialLocalProfile.phoneNumber,
    isLocalPreviewSession,
    matchEmergencyContactsToProfiles,
    runSosRelayChain,
    supabaseUser?.id,
    supabaseUser?.phone,
    triggerSosAlert,
    userAccount?.phoneNumber,
    userProfile?.fullName,
    userProfile?.uid,
  ]);

  const flushPendingSosQueue = useCallback(async (): Promise<number> => {
    if (flushingSosQueueRef.current) return 0;
    const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOfflineNow) return 0;
    const queued = getPendingSosAlerts();
    if (queued.length === 0) {
      setPendingSosQueueCount(0);
      return 0;
    }
    flushingSosQueueRef.current = true;
    let flushed = 0;
    try {
      for (const item of queued) {
        const res = await runSosRelayChain({
          alertId: item.alertId,
          uid: item.senderUid,
          senderName: item.senderName,
          senderPhone: item.senderPhone,
          lat: item.lat,
          lng: item.lng,
          accuracyMeters: item.accuracyMeters,
          timestampIso: new Date(item.createdAt).toISOString(),
          liveTrackingUrl: item.liveTrackingUrl,
          expiresAtMs: item.createdAt + 8 * 60 * 60 * 1000,
        });
        if (!res.queuedOffline) {
          removePendingSosAlert(item.alertId);
          flushed += 1;
        }
      }
      setPendingSosQueueCount(getPendingSosAlerts().length);
    } finally {
      flushingSosQueueRef.current = false;
    }
    return flushed;
  }, [runSosRelayChain]);

  // Automatically flush queued offline SOS alerts immediately when connectivity returns or network switches
  useEffect(() => {
    const handleOnline = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void flushPendingSosQueue();
    };
    const navConn = (
      navigator as unknown as {
        connection?: {
          addEventListener?: (ev: string, fn: () => void) => void;
          removeEventListener?: (ev: string, fn: () => void) => void;
        };
      }
    )?.connection;
    window.addEventListener('online', handleOnline);
    navConn?.addEventListener?.('change', handleOnline);
    if (supabaseConnected && getPendingSosAlerts().length > 0) {
      void flushPendingSosQueue();
    }
    return () => {
      window.removeEventListener('online', handleOnline);
      navConn?.removeEventListener?.('change', handleOnline);
    };
  }, [flushPendingSosQueue, supabaseConnected]);

  const triggerLongPressSosSiren = useCallback(
    async (options?: { demoLocalPreview?: boolean }) => {
      const gpsFix = await getFastAccurateGps({
        latitude: consentedLocation?.latitude,
        longitude: consentedLocation?.longitude,
      });
      const uid = supabaseUser?.id || userProfile?.uid || (isLocalPreviewSession ? 'pkchat_preview_user' : '');
      const senderName = getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber);
      const senderPhone =
        sanitizePhoneForTel(userAccount?.phoneNumber || supabaseUser?.phone || initialLocalProfile.phoneNumber) ||
        userAccount?.phoneNumber ||
        supabaseUser?.phone ||
        '';
      const alertId = `sos_siren_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const timestampIso = new Date().toISOString();
      const { targetPeerUids, phones } = matchEmergencyContactsToProfiles();
      const mapsUrl = gpsFix
        ? `https://www.google.com/maps?q=${gpsFix.latitude.toFixed(6)},${gpsFix.longitude.toFixed(6)}`
        : undefined;

      await triggerSosAlert({
        alertId,
        shareLiveLocation: true,
        latitude: gpsFix?.latitude,
        longitude: gpsFix?.longitude,
        note: `[PK_SOS_SIREN] ${SOS_URGENT_PROTECTION_MESSAGE} From ${senderName}${senderPhone ? ` (${senderPhone})` : ''}`,
        initiateEmergencyCall: false,
      }).catch(() => {});

      const relayRes = await runSosRelayChain({
        alertId,
        uid: uid || 'pkchat_sender',
        senderName,
        senderPhone,
        lat: gpsFix?.latitude ?? null,
        lng: gpsFix?.longitude ?? null,
        accuracyMeters: gpsFix?.accuracyMeters,
        timestampIso,
        liveTrackingUrl: mapsUrl,
        expiresAtMs: Date.now() + 8 * 60 * 60 * 1000,
      });

      const sirenChatPayload = formatSosSirenChatPayload({
        alertId,
        senderName,
        senderPhone,
        timestampIso,
        latitude: gpsFix?.latitude,
        longitude: gpsFix?.longitude,
        accuracyMeters: gpsFix?.accuracyMeters,
      });
      void sirenChatPayload;

      const broadcastPayload: EmergencySirenAlertPayload & { demoLocalPreview?: boolean } = {
        alertId,
        senderUid: uid || 'pkchat_sender',
        senderName,
        senderPhone: senderPhone || undefined,
        urgentMessage: SOS_URGENT_PROTECTION_MESSAGE,
        timestampIso,
        liveTrackingUrl: mapsUrl,
        latitude: gpsFix?.latitude,
        longitude: gpsFix?.longitude,
        accuracyMeters: gpsFix?.accuracyMeters,
        recipientUids: targetPeerUids,
        recipientPhones: phones,
        createdAtMs: Date.now(),
        mode: 'urgent_siren',
        demoLocalPreview: options?.demoLocalPreview,
      };
      dispatchLocalEmergencySirenBroadcast(broadcastPayload);
      if (options?.demoLocalPreview) {
        seenSirenIdsRef.current.add(alertId);
        setIncomingSosSiren(broadcastPayload);
        startUrgentSosSiren();
      }

      return {
        sentContacts: relayRes.sentContacts,
        hasGps: Boolean(gpsFix),
        offlineSmsDispatched: relayRes.offlineSmsDispatched,
        alertId,
      };
    },
    [
      consentedLocation?.latitude,
      consentedLocation?.longitude,
      initialLocalProfile.phoneNumber,
      isLocalPreviewSession,
      matchEmergencyContactsToProfiles,
      runSosRelayChain,
      supabaseUser?.id,
      supabaseUser?.phone,
      triggerSosAlert,
      userAccount?.phoneNumber,
      userProfile?.fullName,
      userProfile?.uid,
    ]
  );



  const sharePhotoToManyContacts = useCallback(
    async (params: {
      recipients: Array<{
        uid: string;
        fullName?: string;
        preferredLanguage?: string;
        preferredLanguageName?: string;
      }>;
      photoDataUrl: string;
      mediaName?: string;
      mediaType?: 'image' | 'photo' | 'video';
      caption?: string;
    }): Promise<{ deliveredCount: number; failedCount: number }> => {
      const uid =
        supabaseUser?.id ||
        userProfile?.uid ||
        userAccount?.uid ||
        (isLocalPreviewSession ? 'pkchat_preview_user' : 'pkchat_local_user');
      if (!uid) throw new Error('Sign in required to share media.');
      const cleanMediaSrc = String(params.photoDataUrl || '').trim();
      if (!cleanMediaSrc) throw new Error('Selected media is unavailable.');

      const uniqueRecipients = Array.from(
        new Map(params.recipients.filter((r) => r.uid && r.uid !== uid).map((r) => [r.uid, r])).values()
      );
      if (uniqueRecipients.length === 0) {
        return { deliveredCount: 0, failedCount: 0 };
      }

      let deliveredCount = 0;
      let failedCount = 0;
      const chunkSize = 12;

      for (let i = 0; i < uniqueRecipients.length; i += chunkSize) {
        const batch = uniqueRecipients.slice(i, i + chunkSize);
        await Promise.all(
          batch.map(async (recipient) => {
            try {
              const sorted = [uid, recipient.uid].sort();
              const existing = directChats.find(
                (c) =>
                  Array.isArray(c?.participantIds) &&
                  c.participantIds.includes(recipient.uid) &&
                  c.participantIds.includes(uid)
              );
              const chatId =
                existing?.chatId ||
                `chat_${sorted[0]}_${sorted[1]}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);

              if (!existing) {
                setDirectChats((prev) =>
                  prev.some((c) => c.chatId === chatId)
                    ? prev
                    : [
                        ...prev,
                        {
                          chatId,
                          participantIds: sorted,
                          createdBy: uid,
                          title: recipient.fullName || 'PK Contact',
                          e2eeEnabled: true,
                        },
                      ]
                );
              }

              const isVideoShare = params.mediaType === 'video';
              await sendMessage({
                chatId,
                chatType: 'direct',
                participantIds: sorted,
                text: (params.caption || '').trim(),
                messageType: isVideoShare ? 'video' : 'image',
                e2eeEnabled: false,
                mediaName: '',
                mediaMimeType: isVideoShare ? 'video/mp4' : 'image/jpeg',
                mediaPreviewData: cleanMediaSrc,
              });
              deliveredCount += 1;
            } catch {
              failedCount += 1;
            }
          })
        );
      }

      return { deliveredCount, failedCount };
    },
    [
      directChats,
      isLocalPreviewSession,
      sendMessage,
      supabaseUser?.id,
      userAccount?.uid,
      userProfile?.uid,
    ]
  );

  const publishOfficialDisasterAlert = useCallback(
    async (alert: Omit<DisasterAlert, 'alertId' | 'verifiedOfficial'>) => {
      const alertId = `dis_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const record: DisasterAlert = {
        ...alert,
        alertId,
        issuedAt: new Date().toISOString(),
        verifiedOfficial: true,
      };
      setPublishedDisasters((prev) => [record, ...prev]);
    },
    []
  );

  const performSubscriptionAction = useCallback(
    async (
      action: 'start_trial' | 'subscribe_monthly' | 'subscribe_annual' | 'cancel' | 'verify_vip_founder',
      provider = 'google_play_test',
      playBillingPurchaseToken?: string
    ) => {
      const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid;
      if (!uid) return;
      const phoneCandidate = userAccount?.phoneNumber || supabaseUser?.phone || '';
      const fallbackTrialEnd = new Date(
        Date.now() + STANDARD_FREE_TRIAL_DAYS * 24 * 60 * 60 * 1000
      ).toISOString();
      const fallbackAnnualEnd = new Date(
        Date.now() + 365 * 24 * 60 * 60 * 1000
      ).toISOString();
      let result: {
        vipFounderBypass?: boolean;
        plan?: string;
        status: string;
        monthlyPriceUsd?: number;
        annualPriceUsd?: number;
        autoRenew: boolean;
        provider?: string;
        trialStartAt?: string;
        trialEndAt?: string;
        currentPeriodEnd?: string;
        amountChargedUsd?: number;
        description: string;
      } = {
        vipFounderBypass: false,
        plan: action === 'start_trial' ? 'trial' : 'pro_monthly',
        status:
          action === 'cancel'
            ? 'cancelled'
            : action === 'start_trial'
              ? 'trialing'
              : 'active',
        monthlyPriceUsd: 5,
        annualPriceUsd: 5,
        autoRenew: action !== 'cancel',
        provider,
        trialStartAt: action === 'start_trial' ? new Date().toISOString() : undefined,
        trialEndAt: action === 'start_trial' ? fallbackTrialEnd : undefined,
        currentPeriodEnd:
          action === 'start_trial' ? fallbackTrialEnd : fallbackAnnualEnd,
        amountChargedUsd: action === 'start_trial' || action === 'cancel' ? 0 : 5,
        description:
          action === 'start_trial'
            ? 'PK CHAT 1-Year (365-Day) Free Usage Window'
            : action === 'cancel'
              ? 'Subscription auto-renewal cancelled'
              : 'PK CHAT Annual Subscription ($5.00/year via Google Play Billing)',
      };
      try {
        result = await validateSubscriptionAction({
          action,
          provider,
          phoneNumber: phoneCandidate || undefined,
          playBillingPurchaseToken,
        });
      } catch {
        // Static / offline fallback uses deterministic 1-year -> $5/year schedule above
      }
      const nextSub: SubscriptionRecord = {
        userId: uid,
        plan: (result.plan || subscription?.plan || 'pro_monthly') as SubscriptionRecord['plan'],
        status: result.status as SubscriptionRecord['status'],
        monthlyPriceUsd: result.annualPriceUsd ?? result.monthlyPriceUsd ?? 5,
        autoRenew: result.autoRenew,
        paymentMode: 'test',
        ...(result.trialStartAt ? { trialStartAt: result.trialStartAt } : {}),
        ...(result.trialEndAt ? { trialEndAt: result.trialEndAt } : {}),
        ...(result.currentPeriodEnd ? { currentPeriodEnd: result.currentPeriodEnd } : {}),
      };
      setSubscription(nextSub);
      const paymentId = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setPaymentRecords((prev) => [
        {
          paymentId,
          userId: uid,
          amountUsd: result.amountChargedUsd ?? 0,
          currency: 'USD',
          status: 'succeeded_test',
          provider: (result.provider || 'google_play_test') as PaymentRecord['provider'],
          description: result.description,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    },
    [subscription?.plan, supabaseUser?.id, supabaseUser?.phone, userAccount?.phoneNumber, userAccount?.uid, userProfile?.uid]
  );

  const revokeDevice = useCallback(
    async (deviceId: string) => {
      setUserDevices((prev) => prev.filter((d) => d.deviceId !== deviceId));
      await logSecurityEvent('DEVICE_REVOKED', 'warning', `Trusted device ${deviceId} was revoked.`);
    },
    [logSecurityEvent]
  );

  // Hydrate locally persisted App Lock settings for Supabase / browser sessions
  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid;
    if (!uid) return;
    try {
      const raw = localStorage.getItem(`pk_app_lock_v1_${uid}`);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        pinLockEnabled?: boolean;
        appLockPinHash?: string;
        biometricEnabled?: boolean;
      };
      if (parsed.pinLockEnabled && parsed.appLockPinHash) {
        setUserSettings((prev) => {
          if (prev?.pinLockEnabled && prev?.appLockPinHash) return prev;
          const base: UserSettings = prev ?? {
            userId: uid,
            theme: 'light',
            bubbleColor: 'classic_blue',
            wallpaperId: 'world_peace_default',
            pinLockEnabled: false,
            appLockPinHash: '',
            biometricEnabled: false,
            readReceipts: true,
            lastSeenVisible: true,
            notificationsEnabled: true,
          };
          return {
            ...base,
            pinLockEnabled: true,
            appLockPinHash: parsed.appLockPinHash,
            biometricEnabled: parsed.biometricEnabled ?? base.biometricEnabled,
          };
        });
        if (!sessionStorage.getItem(`pk_unlocked_${uid}`)) {
          setIsAppLocked(true);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, [supabaseUser?.id, userProfile?.uid]);

  const setPinLock = useCallback(
    async (pin: string | null) => {
      const uid = supabaseUser?.id || userProfile?.uid;
      if (!uid) return;
      if (!pin) {
        try {
          localStorage.removeItem(`pk_app_lock_v1_${uid}`);
        } catch {
          // Ignore storage errors
        }
        await updateUserSettings({ pinLockEnabled: false, appLockPinHash: '' });
        sessionStorage.removeItem(`pk_unlocked_${uid}`);
        setIsAppLocked(false);
        return;
      }
      const hashed = await hashPin(pin, uid);
      try {
        localStorage.setItem(
          `pk_app_lock_v1_${uid}`,
          JSON.stringify({
            pinLockEnabled: true,
            appLockPinHash: hashed,
            biometricEnabled: Boolean(userSettings?.biometricEnabled),
          })
        );
      } catch {
        // Ignore storage errors
      }
      await updateUserSettings({ pinLockEnabled: true, appLockPinHash: hashed });
      sessionStorage.setItem(`pk_unlocked_${uid}`, '1');
      await logSecurityEvent('APP_LOCK_PIN_UPDATED', 'info', 'PIN lock enabled on user account.');
    },
    [logSecurityEvent, supabaseUser?.id, updateUserSettings, userProfile?.uid, userSettings?.biometricEnabled]
  );

  const unlockWithPin = useCallback(
    async (pin: string) => {
      const uid = supabaseUser?.id || userProfile?.uid;
      if (!uid) {
        setIsAppLocked(false);
        return true;
      }
      let effectiveEnabled = Boolean(userSettings?.pinLockEnabled);
      let effectiveHash = userSettings?.appLockPinHash || '';
      if (!effectiveEnabled || !effectiveHash) {
        try {
          const raw = localStorage.getItem(`pk_app_lock_v1_${uid}`);
          if (raw) {
            const parsed = JSON.parse(raw) as { pinLockEnabled?: boolean; appLockPinHash?: string };
            effectiveEnabled = Boolean(parsed.pinLockEnabled);
            effectiveHash = parsed.appLockPinHash || '';
          }
        } catch {
          // Ignore storage errors
        }
      }
      if (!effectiveEnabled || !effectiveHash) {
        sessionStorage.setItem(`pk_unlocked_${uid}`, '1');
        setIsAppLocked(false);
        return true;
      }
      if (!pin.trim()) return false;
      const ok = await verifyPin(pin, uid, effectiveHash);
      if (ok) {
        sessionStorage.setItem(`pk_unlocked_${uid}`, '1');
        setIsAppLocked(false);
      }
      return ok;
    },
    [supabaseUser?.id, userProfile?.uid, userSettings?.appLockPinHash, userSettings?.pinLockEnabled]
  );

  const unlockWithBiometric = useCallback(
    async (credentialIdBase64?: string) => {
      const uid = supabaseUser?.id || userProfile?.uid;
      if (!uid) return false;
      if (!userSettings?.biometricEnabled) return false;
      try {
        const storedCredId = localStorage.getItem('pk_biometric_cred_id');
        if (storedCredId && credentialIdBase64 && storedCredId !== credentialIdBase64) {
          return false;
        }
        if (!storedCredId && credentialIdBase64) {
          localStorage.setItem('pk_biometric_cred_id', credentialIdBase64);
        }
      } catch {
        // Ignore storage restrictions
      }
      sessionStorage.setItem(`pk_unlocked_${uid}`, '1');
      setIsAppLocked(false);
      void logSecurityEvent('APP_LOCK_BIOMETRIC_UNLOCK', 'info', 'Unlocked via device platform authenticator.');
      return true;
    },
    [logSecurityEvent, supabaseUser?.id, userProfile?.uid, userSettings?.biometricEnabled]
  );

  const lockAppNow = useCallback(() => {
    const uid = supabaseUser?.id || userProfile?.uid;
    if (uid) sessionStorage.removeItem(`pk_unlocked_${uid}`);
    setIsAppLocked(true);
  }, [supabaseUser?.id, userProfile?.uid]);

  const markNotificationRead = useCallback(
    async (id: string) => {
      const uid = supabaseUser?.id || userProfile?.uid;
      markOfficialIdsRead(uid, [id]);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    },
    [supabaseUser?.id, userProfile?.uid]
  );

  const schedulePKPost = useCallback(
    async (params: {
      postType: 'chat_wish' | 'status';
      receiverId: string;
      chatId: string;
      message: string;
      emojiKey: string;
      mediaUrl: string;
      wishTime: Date;
    }) => {
      const uid = supabaseUser?.id || userProfile?.uid;
      if (!uid) {
        throw new Error('Sign in with Gmail or Phone first so PK Chat can schedule cloud posts.');
      }
      if (params.postType !== 'chat_wish' && params.postType !== 'status') {
        throw new Error('Invalid post type');
      }
      if (params.wishTime.getTime() <= Date.now()) {
        throw new Error('Select a future date and time');
      }
      if (params.postType === 'chat_wish' && (!params.receiverId.trim() || !params.chatId.trim())) {
        throw new Error('Select a receiver and chat');
      }
      const postId = `sched_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const cleanMessage = params.message.trim().slice(0, 2000);
      const cleanEmoji = params.emojiKey.trim().slice(0, 64);
      const cleanMedia = params.mediaUrl.trim().slice(0, 2048);

      const optimisticPost: ScheduledPost = {
        id: postId,
        senderId: uid,
        postType: params.postType,
        receiverId: params.receiverId.trim(),
        chatId: params.chatId.trim(),
        message: cleanMessage,
        emojiKey: cleanEmoji,
        mediaUrl: cleanMedia,
        wishTime: params.wishTime.toISOString(),
        createdAt: new Date().toISOString(),
        status: 'pending',
      };
      setScheduledPosts((prev) =>
        prev.some((p) => p.id === postId) ? prev : [optimisticPost, ...prev]
      );

      void saveScheduledMessageToSupabase({
        id: postId,
        senderId: uid,
        receiverId: params.receiverId.trim(),
        chatId: params.chatId.trim(),
        postType: params.postType,
        message: cleanMessage,
        emojiKey: cleanEmoji,
        mediaUrl: cleanMedia,
        scheduledFor: params.wishTime,
      });
    },
    [supabaseUser?.id, userProfile?.uid]
  );

  const cancelScheduledPost = useCallback(async (postId: string) => {
    setScheduledPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, status: 'cancelled' } : p))
    );
    void updateScheduledMessageStatusInSupabase(postId, 'cancelled');
  }, []);

  // Hydrate pending Supabase `scheduled_messages` on session start so timed greetings survive reloads
  useEffect(() => {
    const uid = supabaseUser?.id;
    if (!uid || uid === 'pkchat_local_user') return;
    let active = true;
    void fetchPendingScheduledMessagesFromSupabase(uid).then((rows) => {
      if (!active || rows.length === 0) return;
      setScheduledPosts((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const additions: ScheduledPost[] = rows
          .filter((r) => r.id && !existingIds.has(r.id))
          .map((r) => ({
            id: r.id,
            senderId: r.senderId,
            postType: r.postType,
            receiverId: r.receiverId,
            chatId: r.chatId,
            message: r.message,
            emojiKey: r.emojiKey,
            mediaUrl: r.mediaUrl,
            wishTime: r.scheduledForIso,
            status: 'pending',
          }));
        return additions.length > 0 ? [...additions, ...prev] : prev;
      });
    });
    return () => {
      active = false;
    };
  }, [supabaseUser?.id, userProfile?.uid]);

  // Scheduled Greetings & Timed Messages Delivery Timer (preserves PK Chat Official independently)
  const dispatchedScheduledIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid;
    if (!uid || scheduledPosts.length === 0) return;

    const dispatchDueScheduledMessages = async () => {
      const now = Date.now();
      const dueItems = scheduledPosts.filter((sp) => {
        if (sp.status !== 'pending' || sp.senderId !== uid) return false;
        if (dispatchedScheduledIdsRef.current.has(sp.id)) return false;
        const dueMs = toEpochMs(sp.wishTime);
        return dueMs > 0 && dueMs <= now;
      });

      for (const item of dueItems) {
        dispatchedScheduledIdsRef.current.add(item.id);
        try {
          if (item.postType === 'chat_wish' && item.chatId) {
            const targetChat = directChats.find((c) => c.chatId === item.chatId);
            const participantIds = targetChat?.participantIds?.length
              ? targetChat.participantIds
              : Array.from(new Set([uid, item.receiverId].filter(Boolean)));
            const textBody = [item.emojiKey, item.message].filter(Boolean).join(' ').trim();
            if (textBody) {
              await sendMessage({
                chatId: item.chatId,
                chatType: 'direct',
                participantIds,
                text: textBody,
                e2eeEnabled: Boolean(targetChat?.e2eeEnabled),
                mediaPreviewData: item.mediaUrl || undefined,
              });
            }
          }
          const sentIso = new Date().toISOString();
          setScheduledPosts((prev) =>
            prev.map((p) => (p.id === item.id ? { ...p, status: 'sent' } : p))
          );
          void updateScheduledMessageStatusInSupabase(item.id, 'sent', sentIso);
        } catch {
          dispatchedScheduledIdsRef.current.delete(item.id);
        }
      }
    };

    void dispatchDueScheduledMessages();
    const timer = window.setInterval(() => {
      void dispatchDueScheduledMessages();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [directChats, scheduledPosts, sendMessage, supabaseUser?.id, userProfile?.uid]);

  // Periodic 30s ticker so 24-hour expired statuses disappear promptly in UI
  useEffect(() => {
    const id = window.setInterval(() => setStatusNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const saveStatusPrivacyPreferences = useCallback(
    (prefs: {
      privacyMode: StatusPrivacyMode;
      excludedViewerIds: string[];
      allowedViewerIds: string[];
    }) => {
      setStatusPrivacyDefault(prefs.privacyMode);
      setStatusExcludedDefault(prefs.excludedViewerIds);
      setStatusAllowedDefault(prefs.allowedViewerIds);
      try {
        localStorage.setItem('pk_status_privacy_mode', prefs.privacyMode);
        localStorage.setItem('pk_status_excluded_uids', JSON.stringify(prefs.excludedViewerIds));
        localStorage.setItem('pk_status_allowed_uids', JSON.stringify(prefs.allowedViewerIds));
      } catch {
        // Ignore storage restrictions
      }
    },
    []
  );

  const buildKnownContactUids = useCallback(() => {
    const uid = supabaseUser?.id || userProfile?.uid;
    const set = new Set<string>();
    contacts.forEach((c) => {
      if (!c.blocked && c.contactUid && c.contactUid !== uid) set.add(c.contactUid);
    });
    directChats.forEach((dc) => {
      (Array.isArray(dc?.participantIds) ? dc.participantIds : []).forEach((pid) => {
        if (pid && pid !== uid) set.add(pid);
      });
    });
    return Array.from(set);
  }, [contacts, directChats, supabaseUser?.id, userProfile?.uid]);

  const createStatusUpdate = useCallback(
    async (params: {
      mediaType: 'text' | 'image' | 'video';
      fileOrBlob?: File | Blob;
      directMediaUrl?: string;
      mimeTypeOverride?: string;
      thumbnailDataUrl?: string;
      textContent?: string;
      backgroundColor?: string;
      fontStyle?: 'sans' | 'serif' | 'mono';
      caption?: string;
      privacyMode?: StatusPrivacyMode;
      excludedViewerIds?: string[];
      allowedViewerIds?: string[];
      onProgress?: (pct: number) => void;
      onProgressDetail?: (detail: { pct: number; loadedBytes: number; totalBytes: number }) => void;
      onStageChange?: (stage: string) => void;
      signal?: AbortSignal;
    }): Promise<StatusUpdate> => {
      if (globalSecurityState.status === 'LOCKDOWN') {
        throw new Error('Posting Status updates is paused during Emergency Security Lockdown.');
      }
      const uid =
        supabaseUser?.id ||
        userProfile?.uid ||
        userAccount?.uid ||
        'pkchat_local_user';
      const statusId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const privacyMode = params.privacyMode || statusPrivacyDefault;
      const excludedViewerIds = params.excludedViewerIds ?? statusExcludedDefault;
      const allowedViewerIds = params.allowedViewerIds ?? statusAllowedDefault;

      const authorizedViewerIds = computeAuthorizedViewerIds({
        ownerUid: uid,
        privacyMode,
        contactUids: buildKnownContactUids(),
        excludedIds: excludedViewerIds,
        allowedIds: allowedViewerIds,
        blockedUserIds: profileMedia?.blockedUserIds || userProfile?.blockedUserIds || [],
      });

      const statusTextSafety = detectExplicitSexualContent(
        `${params.textContent || ''}\n${params.caption || ''}`
      );
      if (!statusTextSafety.safe) {
        throw new Error(
          statusTextSafety.blockedReason ||
            'Status update blocked: explicit or sexual content is strictly prohibited on PK CHAT.'
        );
      }

      let mediaUrl = '';
      let thumbnailUrl =
        params.thumbnailDataUrl && params.thumbnailDataUrl.startsWith('data:image/')
          ? params.thumbnailDataUrl
          : '';
      let mediaMimeType = '';
      let storagePath = '';
      if (params.mediaType !== 'text') {
        const cleanDirectUrl = String(params.directMediaUrl || '').trim();
        const canUseDirectUrl =
          cleanDirectUrl.startsWith('https://') ||
          cleanDirectUrl.startsWith('http://') ||
          cleanDirectUrl.startsWith('data:') ||
          cleanDirectUrl.startsWith('blob:');

        if (params.fileOrBlob) {
          if (params.mediaType === 'image' && typeof FileReader !== 'undefined') {
            const previewDataUrl = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
              reader.onerror = () => resolve('');
              reader.readAsDataURL(params.fileOrBlob!);
            });
            if (previewDataUrl) {
              const imgSafety = await analyzeImageDataUrlForExplicitContent(
                previewDataUrl,
                params.fileOrBlob instanceof File ? params.fileOrBlob.name : 'status_image'
              );
              if (!imgSafety.safe) {
                throw new Error(
                  imgSafety.blockedReason ||
                    'Photo Status blocked by PK CHAT Visual Explicit Content Shield.'
                );
              }
            }
          }
          try {
            const uploaded = await uploadStatusMedia({
              uid,
              mediaType: params.mediaType,
              fileOrBlob: params.fileOrBlob,
              mimeTypeOverride: params.mimeTypeOverride,
              thumbnailDataUrl: thumbnailUrl || undefined,
              onProgress: params.onProgress,
              onProgressDetail: params.onProgressDetail,
              onStageChange: params.onStageChange,
              signal: params.signal,
            });
            mediaUrl = uploaded.mediaUrl;
            mediaMimeType = uploaded.mediaMimeType;
            storagePath = uploaded.storagePath;
            if (uploaded.thumbnailUrl) {
              thumbnailUrl = uploaded.thumbnailUrl;
            }
          } catch (uploadErr) {
            if (canUseDirectUrl) {
              mediaUrl = cleanDirectUrl;
              mediaMimeType =
                params.mimeTypeOverride ||
                (params.mediaType === 'video' ? 'video/mp4' : 'image/jpeg');
            } else {
              throw uploadErr;
            }
          }
        } else if (canUseDirectUrl) {
          mediaUrl = cleanDirectUrl;
          mediaMimeType =
            params.mimeTypeOverride ||
            (params.mediaType === 'video' ? 'video/mp4' : 'image/jpeg');
        } else {
          throw new Error('Select a photo or record/select a video to post a media Status.');
        }

        if (params.mediaType === 'video' && !thumbnailUrl) {
          if (params.fileOrBlob) {
            const extracted = await extractVideoThumbnailDataUrl(params.fileOrBlob, { timeoutMs: 2500 });
            if (extracted.thumbnailDataUrl) thumbnailUrl = extracted.thumbnailDataUrl;
          } else if (mediaUrl) {
            const extracted = await extractVideoThumbnailDataUrl(mediaUrl, { timeoutMs: 2500 });
            if (extracted.thumbnailDataUrl) thumbnailUrl = extracted.thumbnailDataUrl;
          }
        }
      } else {
        const cleanText = (params.textContent || '').trim();
        if (!cleanText) {
          throw new Error('Enter status text before sharing.');
        }
      }

      const nowIso = new Date().toISOString();
      const expiresAtIso = new Date(Date.now() + STATUS_TTL_MS).toISOString();
      const createdStatus: StatusUpdate = {
        statusId,
        userId: uid,
        authorName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber).slice(0, 100),
        authorAvatar: profileMedia?.avatarDataUrl || userProfile?.avatarUrl || '',
        mediaType: params.mediaType,
        ...(params.mediaType === 'text'
          ? {
              textContent: (params.textContent || '').trim().slice(0, 700),
              backgroundColor: (params.backgroundColor || '#0284c7').slice(0, 32),
              fontStyle: params.fontStyle || 'sans',
            }
          : {
              mediaUrl,
              ...(thumbnailUrl ? { thumbnailUrl } : {}),
              mediaMimeType,
              storagePath,
              ...(params.caption?.trim() ? { caption: params.caption.trim().slice(0, 500) } : {}),
            }),
        privacyMode,
        authorizedViewerIds,
        excludedViewerIds,
        allowedViewerIds,
        viewedByUids: [],
        viewers: [],
        reactions: [],
        createdAt: nowIso,
        expiresAt: expiresAtIso,
      };

      // Optimistically display immediately in Updates & persist locally
      setOwnStatuses((prev) => [
        ...prev.filter((s) => s.statusId !== statusId && isStatusActive(s)),
        createdStatus,
      ]);

      // Sync to Supabase `statuses` + Realtime broadcast
      void publishStatusToSupabase(createdStatus);

      return createdStatus;
    },
    [
      buildKnownContactUids,
      globalSecurityState.status,
      profileMedia?.avatarDataUrl,
      profileMedia?.blockedUserIds,
      statusAllowedDefault,
      statusExcludedDefault,
      statusPrivacyDefault,
      supabaseUser?.id,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile,
    ]
  );

  const drainStatusUploadQueue = useCallback(async () => {
    if (statusUploadWorkerRunningRef.current) return;
    statusUploadWorkerRunningRef.current = true;
    try {
      while (statusUploadQueueRef.current.length > 0) {
        const nextId = statusUploadQueueRef.current.shift();
        if (!nextId) continue;
        const job = pendingStatusUploadsRef.current.get(nextId);
        if (!job) continue;

        const controller = new AbortController();
        job.abortController = controller;

        let lastReportedPct = -1;
        const updateProgress = (pct: number) => {
          const rounded = Math.max(0, Math.min(100, Math.round(pct)));
          if (rounded === lastReportedPct || (rounded < 100 && rounded - lastReportedPct < 5)) {
            return;
          }
          lastReportedPct = rounded;
          if (!pendingStatusUploadsRef.current.has(nextId)) return;
          setOwnStatuses((prev) =>
            prev.map((s) =>
              s.statusId === nextId && s.uploadState === 'uploading'
                ? { ...s, uploadProgress: rounded }
                : s
            )
          );
        };

        try {
          let finalStatus: StatusUpdate = {
            ...job.statusSnapshot,
            uploadState: 'uploaded',
            uploadProgress: 100,
            uploadError: undefined,
          };

          if (job.mediaType !== 'text' && job.fileOrBlob) {
            const uploaded = await uploadOriginalStatusMedia({
              uid: job.uid,
              mediaType: job.mediaType,
              fileOrBlob: job.fileOrBlob,
              mimeTypeOverride: job.mimeTypeOverride,
              thumbnailDataUrl: job.thumbnailDataUrl,
              onProgress: updateProgress,
              signal: controller.signal,
            });
            if (!pendingStatusUploadsRef.current.has(nextId)) {
              // Deleted by user while uploading; clean up orphaned uploaded object
              if (uploaded.storagePath) {
                void deleteStatusMediaFromStorage(uploaded.storagePath).catch(() => {});
              }
              continue;
            }
            finalStatus = {
              ...finalStatus,
              mediaUrl: uploaded.mediaUrl,
              mediaMimeType: uploaded.mediaMimeType,
              storagePath: uploaded.storagePath,
              ...(uploaded.thumbnailUrl ? { thumbnailUrl: uploaded.thumbnailUrl } : {}),
              localPreviewUrl: job.localPreviewUrl,
            };
          }

          // Persist to Supabase `statuses` + broadcast (without localPreviewUrl)
          const { localPreviewUrl: _dropPreview, uploadProgress: _dropProg, uploadError: _dropErr, ...remotePayload } =
            finalStatus;
          const published = await publishStatusToSupabase(remotePayload);
          if (!published && job.mediaType !== 'text') {
            throw new Error('Status uploaded, but could not sync right now. Tap Retry.');
          }

          if (pendingStatusUploadsRef.current.has(nextId)) {
            setOwnStatuses((prev) =>
              prev.map((s) => (s.statusId === nextId ? { ...s, ...finalStatus } : s))
            );
            // Keep job removed on success; localPreviewUrl stays valid until deleted/unmounted
            pendingStatusUploadsRef.current.delete(nextId);
          }
        } catch (err) {
          if (controller.signal.aborted || !pendingStatusUploadsRef.current.has(nextId)) {
            continue;
          }
          const message =
            err instanceof Error
              ? err.message
              : `Unable to upload ${job.mediaType} status. Tap Retry.`;
          setOwnStatuses((prev) =>
            prev.map((s) =>
              s.statusId === nextId
                ? { ...s, uploadState: 'failed', uploadError: message }
                : s
            )
          );
        } finally {
          job.abortController = undefined;
        }
      }
    } finally {
      statusUploadWorkerRunningRef.current = false;
      // If items were added right as the loop exited, re-run immediately
      if (statusUploadQueueRef.current.length > 0) {
        void drainStatusUploadQueue();
      }
    }
  }, []);

  const enqueueStatusUpdates = useCallback(
    (
      items: Array<{
        mediaType: 'text' | 'image' | 'video';
        fileOrBlob?: File | Blob;
        mimeTypeOverride?: string;
        thumbnailDataUrl?: string;
        textContent?: string;
        backgroundColor?: string;
        fontStyle?: 'sans' | 'serif' | 'mono';
        caption?: string;
        trimStartSec?: number;
        trimEndSec?: number;
        originalFileSizeBytes?: number;
        originalDurationSec?: number;
        privacyMode?: StatusPrivacyMode;
        excludedViewerIds?: string[];
        allowedViewerIds?: string[];
      }>
    ): StatusUpdate[] => {
      if (globalSecurityState.status === 'LOCKDOWN') {
        throw new Error('Posting Status updates is paused during Emergency Security Lockdown.');
      }
      if (!Array.isArray(items) || items.length === 0) return [];

      const uid =
        supabaseUser?.id ||
        userProfile?.uid ||
        userAccount?.uid ||
        'pkchat_local_user';
      const baseNowMs = Date.now();
      const authorName = getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber).slice(0, 100);
      const authorAvatar = profileMedia?.avatarDataUrl || userProfile?.avatarUrl || '';
      const contactUids = buildKnownContactUids();
      const blockedUserIds = profileMedia?.blockedUserIds || userProfile?.blockedUserIds || [];

      const createdItems: StatusUpdate[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const statusTextSafety = detectExplicitSexualContent(
          `${item.textContent || ''}\n${item.caption || ''}`
        );
        if (!statusTextSafety.safe) {
          throw new Error(
            statusTextSafety.blockedReason ||
              'Status update blocked: explicit or sexual content is strictly prohibited on PK CHAT.'
          );
        }

        const statusId = `st_${baseNowMs + i}_${Math.random().toString(36).slice(2, 7)}`;
        const privacyMode = item.privacyMode || statusPrivacyDefault;
        const excludedViewerIds = item.excludedViewerIds ?? statusExcludedDefault;
        const allowedViewerIds = item.allowedViewerIds ?? statusAllowedDefault;
        const authorizedViewerIds = computeAuthorizedViewerIds({
          ownerUid: uid,
          privacyMode,
          contactUids,
          excludedIds: excludedViewerIds,
          allowedIds: allowedViewerIds,
          blockedUserIds,
        });

        const localPreviewUrl =
          item.mediaType !== 'text' && item.fileOrBlob
            ? URL.createObjectURL(item.fileOrBlob)
            : undefined;
        const createdIso = new Date(baseNowMs + i).toISOString();
        const expiresAtIso = new Date(baseNowMs + i + STATUS_TTL_MS).toISOString();

        const optimisticStatus: StatusUpdate = {
          statusId,
          userId: uid,
          authorName,
          authorAvatar,
          mediaType: item.mediaType,
          ...(item.mediaType === 'text'
            ? {
                textContent: (item.textContent || '').trim().slice(0, 700),
                backgroundColor: (item.backgroundColor || '#0284c7').slice(0, 32),
                fontStyle: item.fontStyle || 'sans',
              }
            : {
                mediaUrl: localPreviewUrl,
                localPreviewUrl,
                ...(item.thumbnailDataUrl && item.thumbnailDataUrl.startsWith('data:image/')
                  ? { thumbnailUrl: item.thumbnailDataUrl }
                  : {}),
                mediaMimeType:
                  item.mimeTypeOverride ||
                  item.fileOrBlob?.type ||
                  (item.mediaType === 'video' ? 'video/mp4' : 'image/jpeg'),
                ...(item.caption?.trim() ? { caption: item.caption.trim().slice(0, 500) } : {}),
                ...(typeof item.trimStartSec === 'number' ? { trimStartSec: item.trimStartSec } : {}),
                ...(typeof item.trimEndSec === 'number' ? { trimEndSec: item.trimEndSec } : {}),
                ...(typeof item.originalFileSizeBytes === 'number'
                  ? { originalFileSizeBytes: item.originalFileSizeBytes }
                  : item.fileOrBlob
                    ? { originalFileSizeBytes: item.fileOrBlob.size }
                    : {}),
                ...(typeof item.originalDurationSec === 'number'
                  ? { originalDurationSec: item.originalDurationSec }
                  : {}),
              }),
          privacyMode,
          authorizedViewerIds,
          excludedViewerIds,
          allowedViewerIds,
          viewedByUids: [],
          viewers: [],
          reactions: [],
          createdAt: createdIso,
          expiresAt: expiresAtIso,
          uploadState: item.mediaType === 'text' ? 'uploaded' : 'uploading',
          uploadProgress: item.mediaType === 'text' ? 100 : 2,
        };

        createdItems.push(optimisticStatus);
        pendingStatusUploadsRef.current.set(statusId, {
          statusId,
          uid,
          mediaType: item.mediaType,
          fileOrBlob: item.fileOrBlob,
          mimeTypeOverride: item.mimeTypeOverride,
          thumbnailDataUrl: item.thumbnailDataUrl,
          localPreviewUrl,
          statusSnapshot: optimisticStatus,
        });
        statusUploadQueueRef.current.push(statusId);
      }

      // 0ms optimistic render in My status — never wait for network upload
      setOwnStatuses((prev) => [
        ...prev.filter((s) => isStatusActive(s)),
        ...createdItems,
      ]);

      // Start detached sequential background queue
      void drainStatusUploadQueue();

      return createdItems;
    },
    [
      buildKnownContactUids,
      drainStatusUploadQueue,
      globalSecurityState.status,
      profileMedia?.avatarDataUrl,
      profileMedia?.blockedUserIds,
      statusAllowedDefault,
      statusExcludedDefault,
      statusPrivacyDefault,
      supabaseUser?.id,
      userAccount?.phoneNumber,
      userAccount?.uid,
      userProfile,
    ]
  );

  const retryStatusUpload = useCallback(
    (statusId: string) => {
      const job = pendingStatusUploadsRef.current.get(statusId);
      if (!job) return;
      if (!statusUploadQueueRef.current.includes(statusId)) {
        statusUploadQueueRef.current.push(statusId);
      }
      setOwnStatuses((prev) =>
        prev.map((s) =>
          s.statusId === statusId
            ? { ...s, uploadState: 'uploading', uploadProgress: 4, uploadError: undefined }
            : s
        )
      );
      void drainStatusUploadQueue();
    },
    [drainStatusUploadQueue]
  );

  const markStatusViewed = useCallback(
    async (statusId: string) => {
      const uid = userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      if (!uid) return;
      const target = [...ownStatuses, ...sharedStatuses].find((s) => s.statusId === statusId);
      if (!target || target.userId === uid) return;
      if (target.viewedByUids?.includes(uid)) return;

      const record: StatusViewerRecord = {
        viewerId: uid,
        viewerName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber).slice(0, 100),
        viewerAvatar: profileMedia?.avatarDataUrl || userProfile?.avatarUrl || '',
        viewedAt: new Date().toISOString(),
      };
      const updated: StatusUpdate = {
        ...target,
        viewedByUids: Array.from(new Set([...(target.viewedByUids || []), uid])).slice(0, 200),
        viewers: [...(target.viewers || []).filter((v) => v.viewerId !== uid), record].slice(0, 200),
      };
      setSharedStatuses((prev) => prev.map((s) => (s.statusId === statusId ? updated : s)));
      void updateStatusInSupabase(updated);
    },
    [ownStatuses, profileMedia?.avatarDataUrl, sharedStatuses, userAccount?.phoneNumber, userAccount?.uid, userProfile]
  );

  const reactToStatus = useCallback(
    async (statusId: string, emoji: string) => {
      const uid = userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      const cleanEmoji = emoji.trim().slice(0, 8);
      if (!uid || !cleanEmoji) return;

      const target = [...ownStatuses, ...sharedStatuses].find((s) => s.statusId === statusId);
      if (!target) return;

      const isHeartEmoji = (val: string) => val === '❤️' || val === '🩵' || val === '💙';
      const existingReaction = (target.reactions || []).find((r) => r.userId === uid);
      const shouldUnlike =
        Boolean(existingReaction) &&
        ((isHeartEmoji(cleanEmoji) && isHeartEmoji(existingReaction!.emoji)) ||
          existingReaction!.emoji === cleanEmoji);

      const existingUids = Array.isArray(target.viewedByUids) ? target.viewedByUids : [];
      const nextUids = existingUids.includes(uid) ? existingUids : [...existingUids, uid];
      const existingViewers = Array.isArray(target.viewers) ? target.viewers : [];
      const nextViewers = existingUids.includes(uid)
        ? existingViewers
        : [
            ...existingViewers,
            {
              viewerId: uid,
              viewerName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber).slice(0, 100),
              viewerAvatar: profileMedia?.avatarDataUrl || userProfile?.avatarUrl || '',
              viewedAt: new Date().toISOString(),
            },
          ];

      const nextReactions = shouldUnlike
        ? (target.reactions || []).filter((r) => r.userId !== uid)
        : [
            ...(target.reactions || []).filter((r) => r.userId !== uid),
            {
              userId: uid,
              userName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber).slice(0, 100),
              emoji: isHeartEmoji(cleanEmoji) ? '🩵' : cleanEmoji,
              reactedAt: new Date().toISOString(),
            },
          ].slice(0, 200);

      const updated: StatusUpdate = {
        ...target,
        viewedByUids: nextUids.slice(0, 200),
        viewers: nextViewers.slice(0, 200),
        reactions: nextReactions,
      };
      setOwnStatuses((prev) => prev.map((s) => (s.statusId === statusId ? updated : s)));
      setSharedStatuses((prev) => prev.map((s) => (s.statusId === statusId ? updated : s)));
      void updateStatusInSupabase(updated);
      if (!shouldUnlike && isHeartEmoji(cleanEmoji)) {
        void saveStatusLikeToSupabase({
          statusId,
          userId: uid,
          userName: getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber).slice(0, 100),
          userAvatar: profileMedia?.avatarDataUrl || userProfile?.avatarUrl || '',
          emoji: '🩵',
        });
      }
    },
    [ownStatuses, profileMedia?.avatarDataUrl, sharedStatuses, userAccount?.phoneNumber, userAccount?.uid, userProfile]
  );

  const replyToStatus = useCallback(
    async (status: StatusUpdate, replyText: string): Promise<string> => {
      const uid = userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      const clean = replyText.trim();
      if (!clean) throw new Error('Enter a reply message.');

      const targetProfile =
        directoryProfiles.find((p) => p.uid === status.userId) ||
        ({
          uid: status.userId,
          fullName: status.authorName,
          country: 'Global',
          countryCode: 'GL',
          preferredLanguage: 'en',
          preferredLanguageName: 'English',
          onlineStatus: 'offline',
        } as UserProfile);

      const chatId = await startDirectChat(targetProfile);
      const statusSnippet =
        status.mediaType === 'text'
          ? (status.textContent || 'Text status').slice(0, 90)
          : status.caption
            ? `${status.mediaType.toUpperCase()} status: ${status.caption.slice(0, 75)}`
            : `${status.mediaType.toUpperCase()} status update`;

      await sendMessage({
        chatId,
        chatType: 'direct',
        participantIds: [uid, status.userId].sort(),
        text: clean,
        e2eeEnabled: true,
        replyToId: status.statusId,
        replyToText: `Status (${status.authorName}): ${statusSnippet}`,
      });
      return chatId;
    },
    [directoryProfiles, sendMessage, startDirectChat, userAccount?.uid, userProfile?.uid]
  );

  const deleteStatusUpdate = useCallback(async (status: StatusUpdate) => {
    // Cancel any in-flight optimistic background upload & free blob URL safely
    const pendingJob = pendingStatusUploadsRef.current.get(status.statusId);
    if (pendingJob) {
      pendingJob.abortController?.abort();
      pendingStatusUploadsRef.current.delete(status.statusId);
    }
    statusUploadQueueRef.current = statusUploadQueueRef.current.filter(
      (id) => id !== status.statusId
    );
    const previewToRevoke = status.localPreviewUrl || pendingJob?.localPreviewUrl;
    if (previewToRevoke && previewToRevoke.startsWith('blob:')) {
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(previewToRevoke);
        } catch {
          // ignore
        }
      }, 250);
    }

    setOwnStatuses((prev) => prev.filter((s) => s.statusId !== status.statusId));
    setSharedStatuses((prev) => prev.filter((s) => s.statusId !== status.statusId));
    try {
      if (status.storagePath) {
        await deleteStatusMediaFromStorage(status.storagePath).catch(() => {});
      }
      if (status.uploadState !== 'uploading' && status.uploadState !== 'failed') {
        await deleteStatusInSupabase(status.statusId, status.storagePath);
      }
    } catch {
      // Non-fatal local delete already applied
    }
  }, []);

  const updateStatusPrivacy = useCallback(
    async (params: {
      statusId: string;
      privacyMode: StatusPrivacyMode;
      excludedViewerIds: string[];
      allowedViewerIds: string[];
    }) => {
      const uid = userProfile?.uid || userAccount?.uid || 'pkchat_local_user';
      const authorizedViewerIds = computeAuthorizedViewerIds({
        ownerUid: uid,
        privacyMode: params.privacyMode,
        contactUids: buildKnownContactUids(),
        excludedIds: params.excludedViewerIds,
        allowedIds: params.allowedViewerIds,
        blockedUserIds: profileMedia?.blockedUserIds || userProfile?.blockedUserIds || [],
      });
      let updatedStatus: StatusUpdate | null = null;
      setOwnStatuses((prev) =>
        prev.map((s) => {
          if (s.statusId !== params.statusId) return s;
          updatedStatus = {
            ...s,
            privacyMode: params.privacyMode,
            authorizedViewerIds,
            excludedViewerIds: params.excludedViewerIds,
            allowedViewerIds: params.allowedViewerIds,
          };
          return updatedStatus;
        })
      );
      if (updatedStatus) {
        void updateStatusInSupabase(updatedStatus);
      }
    },
    [
      buildKnownContactUids,
      profileMedia?.blockedUserIds,
      userAccount?.uid,
      userProfile?.blockedUserIds,
      userProfile?.uid,
    ]
  );

  // Admin Security Shield & Gmail Owner Approval Actions
  const getSupabaseAccessToken = useCallback(async (): Promise<string | null> => {
    const { data } = await getSupabaseClient().auth.getSession();
    return data?.session?.access_token ?? null;
  }, []);

  const runSecurityGuardianScan = useCallback(async () => {
    const idToken = await getSupabaseAccessToken();
    if (!idToken) throw new Error('Owner authentication required.');
    return runGuardianAudit(idToken);
  }, [getSupabaseAccessToken]);

  const triggerSecurityLockdownDrill = useCallback(
    async (category?: SecurityIncident['category'], summary?: string) => {
      const idToken = await getSupabaseAccessToken();
      if (!idToken) throw new Error('Owner authentication required.');
      const data = await triggerAdminTestIncident({ idToken, category, summary });
      setGlobalSecurityState(data.state);
      setSecurityIncidents(data.incidents);
      setSecurityAuditLogs(data.auditLogs);
    },
    [getSupabaseAccessToken]
  );

  const resolveSecurityThreatAdmin = useCallback(
    async (immediateNormal = false) => {
      const idToken = await getSupabaseAccessToken();
      if (!idToken) throw new Error('Owner authentication required.');
      const data = await resolveAdminThreat({ idToken, immediateNormal });
      setGlobalSecurityState(data.state);
      setSecurityIncidents(data.incidents);
      setSecurityAuditLogs(data.auditLogs);
    },
    [getSupabaseAccessToken]
  );

  const requestOwnerGmailApproval = useCallback(
    async (params: {
      incidentId: string;
      riskLevel: 'HIGH' | 'CRITICAL' | 'MEDIUM';
      explanation: string;
      proposedChanges: string;
      proposedCodeDiff: string;
      testResults: string;
      actionId: AllowlistedRemediationAction;
    }) => {
      const idToken = await getSupabaseAccessToken();
      if (!idToken) throw new Error('Owner authentication required.');
      if (!gmailAccessToken) {
        throw new Error('Connect Owner Gmail first so OAuth access token exists in memory.');
      }
      const res = await sendGmailApprovalRequest({
        idToken,
        gmailAccessToken,
        ...params,
      });
      setGmailApprovals((prev) => [res.approval, ...prev]);
      await refreshSecurityStatus();
      return res;
    },
    [getSupabaseAccessToken, gmailAccessToken, refreshSecurityStatus]
  );

  const checkOwnerGmailApprovalReply = useCallback(
    async (approvalId: string) => {
      const idToken = await getSupabaseAccessToken();
      if (!idToken) throw new Error('Owner authentication required.');
      if (!gmailAccessToken) {
        throw new Error('Connect Owner Gmail first so OAuth access token exists in memory.');
      }
      const res = await verifyGmailApprovalReply({
        idToken,
        gmailAccessToken,
        approvalId,
      });
      if (res.state) setGlobalSecurityState(res.state);
      if (res.auditLogs) setSecurityAuditLogs(res.auditLogs);
      if (res.approval) {
        setGmailApprovals((prev) =>
          prev.map((a) => (a.approvalId === res.approval?.approvalId ? res.approval : a))
        );
      }
      return { verified: res.verified, decision: res.decision, message: res.message };
    },
    [getSupabaseAccessToken, gmailAccessToken]
  );

  const wallpapers = useMemo(
    () => [...BUILT_IN_WALLPAPERS, ...customWallpapers],
    [customWallpapers]
  );

  const disasterAlerts = useMemo(() => {
    const nowMs = Date.now();
    const combined = [...publishedDisasters, ...officialFeedDisasters];
    const seen = new Set<string>();
    return combined.filter((a) => {
      if (!a || !a.alertId || seen.has(a.alertId)) return false;
      if (a.verifiedOfficial !== true || a.status === 'resolved') return false;
      if (a.expiresAt && Number.isFinite(Date.parse(a.expiresAt)) && Date.parse(a.expiresAt) <= nowMs) {
        return false;
      }
      const authentic = isAuthenticOfficialBulletin({
        title: a.title,
        description: a.evacuationInstructions || a.shelterAdvice || '',
        officialSource: a.officialSource,
        sourceUrl: a.sourceUrl,
      }).authentic;
      if (!authentic) return false;
      seen.add(a.alertId);
      return true;
    });
  }, [officialFeedDisasters, publishedDisasters]);

  const effectiveCallRecords = useMemo(() => {
    if (!Array.isArray(callRecords) || callRecords.length === 0) return callRecords;
    if (!Array.isArray(contacts) || contacts.length === 0) return callRecords;
    const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
    return callRecords.map((rec) => {
      const isOutgoing = rec.callerId === uid;
      const peerUid = (rec.participantIds || []).find((id) => id && id !== uid);
      const peerPhone = isOutgoing ? rec.targetPhone : rec.callerPhone;
      const matched = findMatchingSavedContact(contacts, { uid: peerUid, phone: peerPhone });
      if (!matched) return rec;
      const savedPhone = getContactPhoneE164(matched);
      return isOutgoing
        ? {
            ...rec,
            targetName: matched.displayName || rec.targetName,
            ...(savedPhone ? { targetPhone: savedPhone } : {}),
          }
        : {
            ...rec,
            callerName: matched.displayName || rec.callerName,
            ...(savedPhone ? { callerPhone: savedPhone } : {}),
          };
    });
  }, [callRecords, contacts, supabaseUser?.id, userAccount?.uid, userProfile?.uid]);

  const activeCall = useMemo(() => {
    if (activeCallId) {
      return effectiveCallRecords.find((c) => c.callId === activeCallId) || null;
    }
    return effectiveCallRecords.find((c) => c.status === 'active' || c.status === 'ringing') || null;
  }, [effectiveCallRecords, activeCallId]);

  const statuses = useMemo(() => {
    const map = new Map<string, StatusUpdate>();
    [...ownStatuses, ...sharedStatuses].forEach((s) => {
      if (isStatusActive(s, statusNowMs)) {
        map.set(s.statusId, s);
      }
    });
    return Array.from(map.values());
  }, [ownStatuses, sharedStatuses, statusNowMs]);

  const unseenStatusCount = useMemo(() => {
    const uid = supabaseUser?.id || userProfile?.uid;
    if (!uid) return 0;
    return statuses.filter((s) => s.userId !== uid && !s.viewedByUids?.includes(uid)).length;
  }, [statuses, supabaseUser?.id, userProfile?.uid]);

  // Burn Timer 1-second ticker and auto-shredder for expired messages & live_8h locations (expires_at / expiresAtMs)
  const autoShreddedIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const hasActiveExpiringItems = (Array.isArray(messages) ? messages : []).some(
      (m) =>
        Boolean(m) &&
        !m.deleted &&
        (typeof m.expiresAtMs === 'number' ||
          (typeof m.originalText === 'string' && m.originalText.includes('|live_8h|')))
    );
    if (!hasActiveExpiringItems) return;
    const timer = window.setInterval(() => {
      setMsgNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [messages]);

  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid || (isLocalPreviewSession ? 'pkchat_preview_user' : undefined);
    if (!uid) return;
    const expiredOwn = (Array.isArray(messages) ? messages : []).filter(
      (m) =>
        Boolean(m) &&
        !m.deleted &&
        m.senderId === uid &&
        isMessageExpiredByBurnTimer(m, msgNowMs) &&
        !autoShreddedIdsRef.current.has(m.messageId)
    );
    expiredOwn.forEach((m) => {
      autoShreddedIdsRef.current.add(m.messageId);
      void deleteMessage(m.messageId).catch(() => {});
    });
  }, [deleteMessage, isLocalPreviewSession, messages, msgNowMs, supabaseUser?.id, userProfile?.uid]);

  const flushOfflineOutbox = useCallback(async (): Promise<number> => {
    const uid = supabaseUser?.id || userProfile?.uid;
    if (!uid || flushingOutboxRef.current) return 0;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
    if (intentionalDataOff) return 0;

    const pending = getOfflineOutbox(uid);
    if (pending.length === 0) {
      setOfflineQueuedRecords([]);
      return 0;
    }

    flushingOutboxRef.current = true;
    let sentCount = 0;
    try {
      const activeSessionUid = await resolveActiveSupabaseAuthUid(true);
      for (const item of pending) {
        try {
          const effectiveSenderId =
            item.senderId &&
            item.senderId !== 'pkchat_local_user' &&
            item.senderId !== 'pkchat_preview_user'
              ? item.senderId
              : activeSessionUid || uid;
          let effectiveChatId = item.chatId;
          let effectiveParticipants = Array.from(
            new Set([
              effectiveSenderId,
              ...(item.participantIds || []).filter(
                (p) => Boolean(p) && p !== 'pkchat_local_user' && p !== 'pkchat_preview_user'
              ),
            ])
          );
          if (item.chatType === 'direct' && !isTempTestChatId(item.chatId)) {
            const peer =
              effectiveParticipants.find((p) => p !== effectiveSenderId) ||
              extractPeerUidFromDirectChatId(item.chatId, effectiveSenderId);
            if (peer) {
              effectiveChatId = buildCanonicalDirectChatId(effectiveSenderId, peer) || item.chatId;
              effectiveParticipants = normalizeDirectParticipantIds(effectiveSenderId, peer);
            } else {
              effectiveParticipants = normalizeDirectParticipantIds(effectiveSenderId);
            }
          }
          const itemMediaUrl =
            item.mediaPreviewData &&
            (item.mediaPreviewData.startsWith('https://') ||
              (item.messageType === 'voice' &&
                item.mediaPreviewData.startsWith('data:audio/') &&
                item.mediaPreviewData.length <= 260_000))
              ? item.mediaPreviewData
              : undefined;
          const itemIsLocation =
            item.messageType === 'location' ||
            item.msgType === 'location' ||
            (typeof item.lat === 'number' && Number.isFinite(item.lat) && typeof item.lng === 'number' && Number.isFinite(item.lng));
          const itemUseE2ee = Boolean(!itemIsLocation && item.e2eeEnabled && item.encryptedPayload);
          const res = await publishMessageToSupabaseDetailed({
            messageId: item.messageId,
            chatId: effectiveChatId,
            chatType: item.chatType,
            participantIds: effectiveParticipants,
            senderId: effectiveSenderId,
            senderName: item.senderName,
            senderLanguage: item.senderLanguage,
            messageType: itemIsLocation ? 'location' : item.messageType,
            msgType: itemIsLocation ? 'location' : item.msgType || item.messageType,
            originalText: itemUseE2ee ? '' : item.originalText,
            e2eeEnabled: itemUseE2ee,
            encryptedPayload: itemUseE2ee ? item.encryptedPayload : undefined,
            iv: itemUseE2ee ? item.iv : undefined,
            senderKeyId: itemUseE2ee ? item.senderKeyId : undefined,
            recipientKeyId: itemUseE2ee ? item.recipientKeyId : undefined,
            mediaName: item.mediaName,
            mediaMimeType: item.mediaMimeType,
            mediaSize: item.mediaSize,
            mediaDuration: item.mediaDuration,
            thumbnailUrl: item.thumbnailUrl,
            mediaUrl: itemMediaUrl,
            lat: item.lat,
            lng: item.lng,
            accuracy: item.accuracy,
            mapsUrl: item.mapsUrl,
            effect: item.effect,
            metadata: item.metadata,
            replyToId: item.replyToId,
            replyToText: itemUseE2ee ? undefined : item.replyToText,
            expiresAtMs: item.expiresAtMs,
          });
          if (!res.ok) {
            const isTransientOffline =
              res.errorCode === 'OFFLINE' || res.errorCode === 'NETWORK_ERROR';
            if (isTransientOffline) {
              break;
            }
            const nextQueue = removeOfflineOutboxItem(item.messageId);
            setOfflineQueuedRecords(nextQueue);
            setMessages((prev) =>
              prev.map((m) => {
                if (m.messageId !== item.messageId) return m;
                const failedMsg: ChatMessage = {
                  ...m,
                  pendingOfflineSync: false,
                  deliveryStatus: 'failed',
                  deliveryErrorCode: res.errorCode || 'SEND_FAILED',
                  deliveryError: res.errorMessage || 'Queued message failed on send.',
                };
                void saveLocalFirstMessage(failedMsg);
                return failedMsg;
              })
            );
            continue;
          }
          const nextQueue = removeOfflineOutboxItem(item.messageId);
          setOfflineQueuedRecords(nextQueue);
          setMessages((prev) =>
            prev.map((m) => {
              if (m.messageId !== item.messageId) return m;
              const alreadyDelivered = Boolean(
                m.deliveredTo?.some((id) => Boolean(id) && id !== item.senderId)
              );
              const sentMsg: ChatMessage = {
                ...m,
                pendingOfflineSync: false,
                deliveryStatus: alreadyDelivered ? 'delivered' : 'sent',
                deliveryErrorCode: undefined,
                deliveryError: undefined,
              };
              void saveLocalFirstMessage(sentMsg);
              return sentMsg;
            })
          );
          sentCount += 1;
        } catch {
          break;
        }
      }
    } finally {
      flushingOutboxRef.current = false;
    }
    return sentCount;
  }, [intentionalDataOff, supabaseUser?.id, userProfile?.uid]);

  useEffect(() => {
    const uid = supabaseUser?.id || userProfile?.uid;
    if (!uid) return;
    setOfflineQueuedRecords(getOfflineOutbox(uid));
    if (supabaseConnected && !intentionalDataOff) {
      void flushOfflineOutbox();
    }
    const handleOnline = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void flushOfflineOutbox();
    };
    const navConn = (
      navigator as unknown as {
        connection?: {
          addEventListener?: (ev: string, fn: () => void) => void;
          removeEventListener?: (ev: string, fn: () => void) => void;
        };
      }
    )?.connection;
    window.addEventListener('online', handleOnline);
    navConn?.addEventListener?.('change', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
      navConn?.removeEventListener?.('change', handleOnline);
    };
  }, [
    flushOfflineOutbox,
    intentionalDataOff,
    realtimeReconnectEpoch,
    supabaseConnected,
    supabaseUser?.id,
    userProfile?.uid,
  ]);

  const activeVisibleMessages = useMemo(() => {
    const uid = supabaseUser?.id || userProfile?.uid || (isLocalPreviewSession ? 'pkchat_preview_user' : undefined);
    const knownIds = new Set(messages.map((m) => m.messageId));
    const queuedForUser = offlineQueuedRecords
      .filter((r) => (!uid || r.senderId === uid) && !knownIds.has(r.messageId))
      .map(queuedRecordToChatMessage);
    return [...messages, ...queuedForUser].filter((m) => !isMessageExpiredByBurnTimer(m, msgNowMs));
  }, [isLocalPreviewSession, messages, msgNowMs, offlineQueuedRecords, supabaseUser?.id, userProfile?.uid]);

  // Ensure screen registry check stays consistent
  void ALL_SCREENS_META;
  void LANGUAGES;

  const unreadMessagesCount = useMemo(() => {
    const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
    if (!uid) return 0;
    const hiddenSet = new Set(deletedForMeIds);
    let count = 0;
    for (const m of activeVisibleMessages) {
      if (m.deleted || hiddenSet.has(m.messageId)) continue;
      if (!m.senderId || m.senderId === uid) continue;
      if (Array.isArray(m.readBy) && m.readBy.includes(uid)) continue;
      count += 1;
    }
    return count;
  }, [activeVisibleMessages, deletedForMeIds, supabaseUser?.id, userAccount?.uid, userProfile?.uid]);

  const unseenMissedCallsCount = useMemo(() => {
    const uid = supabaseUser?.id || userProfile?.uid || userAccount?.uid || '';
    if (!uid) return 0;
    let count = 0;
    for (const rec of effectiveCallRecords) {
      const isOutgoing = rec.callerId === uid;
      const isMissed =
        !isOutgoing &&
        (rec.status === 'missed' || (rec.status === 'ended' && (rec.durationSeconds || 0) === 0));
      if (!isMissed) continue;
      const createdMs = toEpochMs(rec.createdAt);
      if (createdMs === 0 || createdMs > lastViewedCallsAtMs) {
        count += 1;
      }
    }
    return count;
  }, [effectiveCallRecords, lastViewedCallsAtMs, supabaseUser?.id, userAccount?.uid, userProfile?.uid]);

  const effectiveDirectoryProfiles = useMemo(() => {
    const safeList = Array.isArray(directoryProfiles) ? directoryProfiles.filter(Boolean) : [];
    if (!TEMP_TEST_CHAT_ENABLED) return safeList;
    if (safeList.some((p) => p?.uid === TEMP_TEST_CONTACT_UID)) return safeList;
    return [buildTempTestDirectoryProfile(), ...safeList];
  }, [directoryProfiles]);

  const effectiveDirectChats = useMemo(() => {
    const myUid = userProfile?.uid || supabaseUser?.id || 'pkchat_local_user';
    const baseList = Array.isArray(directChats)
      ? directChats.filter((c): c is DirectChat => Boolean(c && typeof c.chatId === 'string'))
      : [];
    const safeList =
      contacts.length === 0
        ? baseList
        : baseList.map((chat) => {
            const peerUid = (chat.participantIds || []).find((id) => id && id !== myUid);
            const matched = findMatchingSavedContact(contacts, {
              uid: peerUid,
              phone: chat.title,
            });
            if (!matched || matched.displayName === chat.title) return chat;
            return { ...chat, title: matched.displayName };
          });
    if (!TEMP_TEST_CHAT_ENABLED) return safeList;
    const testChatId = getTempTestChatId(myUid);
    if (safeList.some((c) => c.chatId === testChatId)) return safeList;
    return [buildTempTestDirectChat(myUid), ...safeList];
  }, [contacts, directChats, supabaseUser?.id, userProfile?.uid]);

  const effectiveOnlineUserIds = useMemo(() => {
    const safeList = Array.isArray(onlineUserIds) ? onlineUserIds.filter(Boolean) : [];
    if (!TEMP_TEST_CHAT_ENABLED) return safeList;
    if (safeList.includes(TEMP_TEST_CONTACT_UID)) return safeList;
    return [...safeList, TEMP_TEST_CONTACT_UID];
  }, [onlineUserIds]);

  const value: PkChatContextValue = {
    authReady,
    supabaseConnected,
    networkError,
    clearNetworkError,
    retryConnection,
    activeScreen,
    setActiveScreen,
    selectedCountry,
    setSelectedCountry,
    pendingPhone,
    setPendingPhone,
    otpConfirmation,
    otpChannelMode,
    otpReadiness,
    refreshOtpReadiness,
    isWebPreviewTestSession,
    isLocalPreviewSession,
    otpStatusMessage,
    otpError,
    otpErrorCode,
    sendPhoneOtp,
    sendVoiceCallOtp,
    verifyPhoneOtp,
    supabaseUser,
    isSessionLocked,
    sendEmailOtp,
    verifyEmailOtp,
    startTrialWithLanguage,
    signInWithGoogle,
    logoutUser,
    deleteAccountAndData,
    userAccount,
    userAccountLoaded,
    userProfile,
    directoryProfiles: effectiveDirectoryProfiles,
    languagePref,
    userSettings,
    userDevices,
    currentDeviceId,
    e2eeFingerprint,
    worldLanguages,
    worldLanguagesVersion,
    refreshLanguageCatalog,
    appLanguage,
    appLanguageName,
    updateAppLanguage,
    completeOnboardingProfile,
    userDob,
    saveDateOfBirth,
    signInMatchedOldUserByPhoto,
    updatePreferredLanguage,
    updateLanguageSettings,
    updateProfile,
    updateUserSettings,
    profileMedia,
    profileMediaCache,
    profileSyncLoading,
    profileSyncError,
    saveProfileCustomization,
    loadContactProfileMedia,
    blockUserByUid,
    unblockUserByUid,
    contacts,
    directChats: effectiveDirectChats,
    groupChats,
    messages: activeVisibleMessages,
    translations,
    voiceTranslationPendingKeys,
    voiceTranslationErrors,
    translateVoiceMessage,
    activeChatId,
    activeChatType,
    setActiveChat,
    addContact,
    saveOrUpdateContact,
    toggleBlockContact,
    reportContact,
    incomingContactRequests,
    outgoingContactRequests,
    linkPhoneForDiscovery,
    lookupUserByPhone,
    sendContactRequest,
    respondToContactRequest,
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
    onlineUserIds: effectiveOnlineUserIds,
    lastSeenByUid,
    chatActivities,
    offlineOutboxCount: offlineQueuedRecords.length,
    flushOfflineOutbox,
    unreadMessagesCount,
    callRecords: effectiveCallRecords,
    ringingAckCallIds,
    unseenMissedCallsCount,
    markMissedCallsSeen,
    activeCall,
    setActiveCallId,
    startCall,
    updateCallStatus,
    wallpapers,
    uploadCustomWallpaper,
    locationConsent,
    consentedLocation,
    locationLoading,
    locationError,
    grantGpsLocation,
    setManualConsentedLocation,
    stopLocationSharing,
    toggleAutoTravelUpdate,
    emergencyContacts,
    sosAlerts,
    disasterAlerts,
    disasterFeedErrors,
    disasterAlertsLastCheckedAt,
    disasterAlertsRefreshing,
    disasterApiUnreachable,
    disasterCountryBriefing,
    detectedNetworkCountry,
    alertCountrySelection,
    setAlertCountrySelection,
    activeAlertScope,
    refreshDisasterAlerts,
    addEmergencyContact,
    replaceEmergencyContacts,
    removeEmergencyContact,
    clearAllEmergencyContacts,
    triggerSosAlert,
    resolveSosAlert,
    sosTrackingExpiresAtMs,
    sosLastTrackSyncAtMs,
    homeLocation,
    saveHomeLocation,
    clearHomeLocation,
    publishOfficialDisasterAlert,
    subscription,
    paymentRecords,
    performSubscriptionAction,
    securityLogs,
    logSecurityEvent,
    revokeDevice,
    isAppLocked,
    unlockWithPin,
    unlockWithBiometric,
    lockAppNow,
    setPinLock,
    isAdminUser,
    adminMfaVerified,
    setAdminMfaVerified,
    allUsersCount: directoryProfiles.length,
    allSubscriptionsCount: subscription ? 1 : 0,
    notifications,
    markNotificationRead,
    scheduledPosts,
    schedulePKPost,
    cancelScheduledPost,
    statuses,
    unseenStatusCount,
    statusPrivacyDefault,
    statusExcludedDefault,
    statusAllowedDefault,
    saveStatusPrivacyPreferences,
    createStatusUpdate,
    enqueueStatusUpdates,
    retryStatusUpload,
    markStatusViewed,
    reactToStatus,
    replyToStatus,
    deleteStatusUpdate,
    updateStatusPrivacy,
    globalSecurityState,
    securityIncidents,
    securityAuditLogs,
    gmailApprovals,
    recheckCountdown,
    isVoiceSpeaking,
    gmailAccessToken,
    connectOwnerGmail,
    disconnectOwnerGmail,
    refreshSecurityStatus,
    playCurrentSecurityVoiceAlert,
    runSecurityGuardianScan,
    triggerSecurityLockdownDrill,
    resolveSecurityThreatAdmin,
    requestOwnerGmailApproval,
    checkOwnerGmailApprovalReply,
    weatherSnapshot,
    refreshWeatherNow,
    intentionalDataOff,
    toggleIntentionalDataOff,
    incomingSosSiren,
    dismissIncomingSosSiren,
    acknowledgeOnTheWaySosSiren,
    acknowledgeSosEmergencyMessage,
    sosRelayStatus,
    pendingSosQueueCount,
    flushPendingSosQueue,
    triggerQuickSosOneTap,
    triggerLongPressSosSiren,
    sharePhotoToManyContacts,
  };

  return <PkChatContext.Provider value={value}>{children}</PkChatContext.Provider>;
}

export function usePkChat() {
  const ctx = useContext(PkChatContext);
  if (!ctx) throw new Error('usePkChat must be used within PkChatProvider');
  return ctx;
}
