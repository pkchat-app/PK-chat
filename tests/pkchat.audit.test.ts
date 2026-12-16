import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';

// Minimal Node environment polyfills for browser-targeted modules
if (!globalThis.crypto) {
  (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;
}
const memStorage = new Map<string, string>();
if (!globalThis.localStorage) {
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return memStorage.size;
    },
    clear() {
      memStorage.clear();
    },
    getItem(key: string) {
      return memStorage.has(key) ? memStorage.get(key)! : null;
    },
    key(index: number) {
      return Array.from(memStorage.keys())[index] ?? null;
    },
    removeItem(key: string) {
      memStorage.delete(key);
    },
    setItem(key: string, value: string) {
      memStorage.set(key, String(value));
    },
  };
}
if (typeof globalThis.window === 'undefined') {
  (globalThis as unknown as { window: Record<string, unknown> }).window = {
    location: { hostname: 'localhost' },
    setTimeout,
    clearTimeout,
  };
}
if (typeof globalThis.btoa === 'undefined') {
  globalThis.btoa = (s: string) => Buffer.from(s, 'binary').toString('base64');
  globalThis.atob = (s: string) => Buffer.from(s, 'base64').toString('binary');
}

import {
  WEB_PREVIEW_TEST_OTP,
  WEB_PREVIEW_TEST_PHONE,
  detectInitialCountryCodeFromLocale,
  detectOperatingCountryContext,
  hashPhoneE164,
  isWebPreviewTestPhoneBypass,
  mapOAuthSignInError,
  normalizePhoneToE164,
  shouldFallbackToRedirect,
  validatePhoneMatchesOperatingCountry,
} from '../src/lib/phoneAuth';
import {
  GOOGLE_PLAY_BILLING_CONFIG,
  STANDARD_ANNUAL_PRICE_USD,
  STANDARD_ANNUAL_RENEWAL_DAYS,
  STANDARD_FREE_TRIAL_DAYS,
  UNLIMITED_ADS_ANNUAL_PRICE_USD,
  VIP_FOUNDER_FREE_ACCESS_NUMBERS,
  hasFreeVipStatusAndAdAccess,
  isVipFounderFreeNumber,
  verifyUserSubscriptionBilling,
} from '../src/lib/subscriptionBilling';
import {
  classifyAdScaleDeterministic,
  filterPublicAdsForViewer,
  formatTargetCountriesLabel,
  getAdsBySameSeller,
  normalizeTargetCountries,
  preScreenAdContentSafety,
} from '../src/lib/businessAdsEngine';
import {
  PK_CONFIG,
  createBusinessAd,
  getAdsForUserCountry,
  normalizePhoneNumber,
  resolveAccessProfile,
  runPKChatReadinessCheck,
  sanitizePublicText,
} from '../src/lib/pkCoreController';
import {
  PK_APP_EXPERIENCE,
  PKSoundEngine,
  pkSound,
} from '../src/lib/pkExperienceController';
import {
  PKChatSoundEngine,
  getVerifiedLocationAlerts,
  pkChatMirrorSound,
  resolveFestivalGreetings,
} from '../src/lib/pkMirrorEngine';
import { DEFAULT_RING_TIMEOUT_MS } from '../src/lib/audioTones';
import {
  hashPin,
  verifyPin,
  encryptE2eeText,
  decryptE2eeText,
  getOrCreateE2eeKeyPair,
  secureShredUint8Array,
  secureShredTextPayload,
  isMessageExpiredByBurnTimer,
} from '../src/lib/crypto';
import {
  STATUS_TTL_MS,
  toEpochMs,
  isStatusActive,
  getStatusRemainingLabel,
  formatStatusRelativeTime,
  computeAuthorizedViewerIds,
  canUserViewStatus,
  groupStatusesByAuthor,
} from '../src/lib/statusMedia';
import {
  formatDurationClock,
  formatFileSize,
  getDocExtensionBadge,
  validateVideoDurationSeconds,
} from '../src/lib/chatMediaUtils';
import { getSecurityCopyForLanguage } from '../src/lib/securityTranslations';
import {
  TAMIL_AREAS,
  filterRelevantMessengerAlerts,
  getPKFamilyCareMessage,
} from '../src/lib/messengerDisasterAlerts';
import {
  MAX_LARGE_VIDEO_BYTES,
  MAX_VIDEO_DURATION_SECONDS,
  SecurityShieldSystem,
  analyzeVideoFrameForUnsafeContent,
  detectExplicitSexualContent,
  evaluateClassSafetyContent,
  inspectAttachmentForMalware,
  inspectMagicBytesBuffer,
  isSafeMediaUrl,
  isVerifiedOfficialDisasterAgency,
  sanitizeChatPayload,
} from '../src/lib/securityShield';
import {
  buildOfficialInboxGreetings,
  computeUnreadOfficialInboxCount,
  localizeRedAlert,
  markOfficialIdsRead,
} from '../src/lib/officialInboxEngine';
import {
  buildEmergencySmsMessage,
  buildSmsLaunchUri,
  buildTelDialUri,
  sanitizeSmsPhoneNumber,
} from '../src/lib/offlineSmsSos';
import {
  clearOfflineOutbox,
  enqueueOfflineMessage,
  getOfflineOutbox,
  queuedRecordToChatMessage,
  removeOfflineOutboxItem,
} from '../src/lib/offlineOutbox';
import {
  CHAT_ANIMATION_META,
  FESTIVAL_3D_CARDS,
  detectChatKeywordAnimation,
  getUniversalBroadcastPresets,
  getUniversalCelebrationCards,
} from '../src/data/festivals';
import {
  autoDeleteCountryEmergencyData,
  clearLegacyCountryEmergencyLocalCache,
  clearLegacySosPreseedCaches,
  isPreseededNonUserSosNumber,
} from '../src/lib/countryEmergencyCleanup';
import { runPKChatSystemDiagnostics } from '../src/lib/pkDiagnostics';
import {
  DIRECT_CALL_PRESETS,
  DIRECT_MESSAGE_PRESETS,
  GROUP_CALL_PRESETS,
  GROUP_MESSAGE_PRESETS,
  NOTIFICATION_TONE_PRESETS,
  RINGTONE_PRESETS,
  clearCustomAudioTrack,
  getCustomAudioTrack,
  getNotificationToneLabel,
  getRingtoneLabel,
  getSelectedNotificationTonePreset,
  getSelectedRingtonePreset,
  isMasterSoundEnabled,
  isRingingActive,
  playNotificationTone,
  playRingtonePreview,
  setCustomAudioTrack,
  setMasterSoundEnabled,
  setSelectedNotificationTonePreset,
  setSelectedRingtonePreset,
  PKChatSignatureAudioEngine,
  pkSignatureAudio,
  stopRingingLoop,
} from '../src/lib/audioTones';
import { enforceCanonicalFounderName } from '../src/lib/i18n';
import {
  BRAND_THEME_STORAGE_KEY,
  PK_SIGNATURE_WALLPAPER_ID,
  PK_SIGNATURE_WALLPAPER_URL,
  PK_WORLD_PEACE_WALLPAPER_ID,
  WALLPAPER_FIT_STORAGE_KEY,
  getLightBrandTheme,
  getWallpaperFitMode,
  setLightBrandTheme,
  setWallpaperFitMode,
} from '../src/lib/appearanceTheme';
import { WORLD_LANGUAGES_CATALOG } from '../src/data/worldLanguages';
import {
  evaluateOutgoingCallState,
  formatSosOnTheWayMessage,
  formatSosSirenChatPayload,
  getDataPackageMode,
  getPkChatDndUntilMs,
  isIntentionalDataOff,
  isPkChatDndEnabled,
  parseSosSirenChatPayload,
  setDataPackageMode,
  setIntentionalDataOff,
  setPkChatDndEnabled,
  setPkChatDndOvernight,
  shouldSuppressIncomingAudio,
} from '../src/lib/connectivityAndDnd';
import {
  REMINDERS_STORAGE_KEY,
  collectDueReminders,
  computePresetRemindAtMs,
  deleteReminder,
  getActivePendingRemindersCount,
  getRemindersList,
  markReminderDone,
  saveReminder,
  snoozeReminder,
} from '../src/lib/rememberReminders';
import { readFileSync } from 'node:fs';
import { getInstantWeatherSnapshot } from '../src/lib/weatherService';
import {
  isRingbackActive,
  isSosSirenActive,
  setRingbackSpeakerMode,
} from '../src/lib/audioTones';
import type { StatusUpdate } from '../src/types/pkchat';

interface TestResult {
  name: string;
  passed: boolean;
  detail?: string;
}

const results: TestResult[] = [];

async function runCase(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ name, passed: true });
    console.log(`  PASS  ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, detail: msg });
    console.error(`  FAIL  ${name}: ${msg}`);
  }
}

async function main() {
  console.log('\n=== PK CHAT Unit & Privacy Test Suite ===');

  await runCase('phoneAuth: normalizePhoneToE164 & detectInitialCountryCodeFromLocale handle global regions', () => {
    assert.equal(normalizePhoneToE164('077 123 4567', '+94'), '+94771234567');
    assert.equal(normalizePhoneToE164('+94 77 000 1234', '+94'), '+94770001234');
    assert.equal(normalizePhoneToE164('94771234567', '+94'), '+94771234567');
    assert.equal(detectInitialCountryCodeFromLocale('en-GB'), 'GB');
    assert.equal(detectInitialCountryCodeFromLocale('ta-IN'), 'IN');
    assert.equal(detectInitialCountryCodeFromLocale('en-US'), 'US');
    assert.equal(detectInitialCountryCodeFromLocale('en'), 'LK');
  });

  await runCase('phoneAuth: hashPhoneE164 produces deterministic 64-char SHA-256 hex digest', async () => {
    const h1 = await hashPhoneE164('+94771234567');
    const h2 = await hashPhoneE164('  +94771234567 ');
    const h3 = await hashPhoneE164('+94771234568');
    assert.equal(h1.length, 64);
    assert.match(h1, /^[a-f0-9]{64}$/);
    assert.equal(h1, h2);
    assert.notEqual(h1, h3);
  });

  await runCase('phoneAuth: Web Preview Test Mode bypass triggers strictly for +94717868693 with 123456', () => {
    assert.equal(WEB_PREVIEW_TEST_PHONE, '+94717868693');
    assert.equal(WEB_PREVIEW_TEST_OTP, '123456');
    assert.equal(isWebPreviewTestPhoneBypass('+94717868693'), true);
    assert.equal(isWebPreviewTestPhoneBypass('071 786 8693'), true);
    assert.equal(isWebPreviewTestPhoneBypass('+94771234567'), false);
    assert.equal(isWebPreviewTestPhoneBypass('+447700900123'), false);
  });

  await runCase('crypto: hashPin & verifyPin bind PIN strictly to uid', async () => {
    const hash = await hashPin('123456', 'user_alpha');
    assert.equal(await verifyPin('123456', 'user_alpha', hash), true);
    assert.equal(await verifyPin('654321', 'user_alpha', hash), false);
    assert.equal(await verifyPin('123456', 'user_beta', hash), false);
  });

  await runCase('crypto: encryptE2eeText & decryptE2eeText v1 + v2 ECDH round-trip', async () => {
    const kp = await getOrCreateE2eeKeyPair();
    assert.ok(kp.publicKeyBase64.length > 20);
    assert.ok(kp.fingerprint.length >= 16);

    const chatId = 'direct_u1_u2';
    const sample = 'Vanakkam PK CHAT — Tamil ❤️ 🔒 2026';
    const cipherV1 = await encryptE2eeText(sample, chatId);
    assert.notEqual(cipherV1, sample);
    assert.equal(await decryptE2eeText(cipherV1, chatId), sample);

    const cipherV2 = await encryptE2eeText(sample, chatId, kp.publicKeyBase64);
    assert.ok(cipherV2.startsWith('v2:'));
    assert.equal(await decryptE2eeText(cipherV2, chatId, kp.publicKeyBase64), sample);
  });

  await runCase('statusMedia: 24h expiry detection & labels work accurately', () => {
    const now = 1_760_000_000_000;
    assert.equal(isStatusActive({ expiresAt: now + 60_000 }, now), true);
    assert.equal(isStatusActive({ expiresAt: now - 1 }, now), false);
    assert.equal(isStatusActive({ expiresAt: now }, now), false);
    assert.equal(getStatusRemainingLabel(now - 500, now), 'Expired');
    assert.equal(getStatusRemainingLabel(now + 2 * 3600_000 + 15 * 60_000, now), '2h 15m left');
    assert.equal(formatStatusRelativeTime(now - 10_000, now), 'Just now');
    assert.equal(formatStatusRelativeTime(now - 5 * 60_000, now), '5m ago');
    assert.equal(toEpochMs({ seconds: 1700000000 }), 1700000000 * 1000);
    assert.equal(STATUS_TTL_MS, 24 * 60 * 60 * 1000);
  });

  await runCase('statusMedia: privacy filtering respects contacts, contacts_except, only_share_with, and blocks', () => {
    const owner = 'owner_1';
    const contacts = ['c1', 'c2', 'c3', 'blocked_user'];

    const allContacts = computeAuthorizedViewerIds({
      ownerUid: owner,
      privacyMode: 'contacts',
      contactUids: contacts,
      blockedUserIds: ['blocked_user'],
    });
    assert.deepEqual(allContacts.sort(), ['c1', 'c2', 'c3', 'owner_1'].sort());

    const exceptList = computeAuthorizedViewerIds({
      ownerUid: owner,
      privacyMode: 'contacts_except',
      contactUids: contacts,
      excludedIds: ['c2'],
      blockedUserIds: ['blocked_user'],
    });
    assert.deepEqual(exceptList.sort(), ['c1', 'c3', 'owner_1'].sort());

    const selectedOnly = computeAuthorizedViewerIds({
      ownerUid: owner,
      privacyMode: 'only_share_with',
      contactUids: contacts,
      allowedIds: ['c3', 'blocked_user'],
      excludedIds: ['c1'],
      blockedUserIds: ['blocked_user'],
    });
    assert.deepEqual(selectedOnly.sort(), ['c3', 'owner_1'].sort());
  });

  await runCase('statusMedia: canUserViewStatus & groupStatusesByAuthor split unseen vs viewed and hide expired', () => {
    const now = 1_760_000_000_000;
    const makeStatus = (partial: Partial<StatusUpdate>): StatusUpdate => ({
      statusId: partial.statusId || 's1',
      userId: partial.userId || 'u_other',
      authorName: partial.authorName || 'Nimal',
      mediaType: 'text',
      textContent: 'Hello',
      privacyMode: 'contacts',
      authorizedViewerIds: partial.authorizedViewerIds ?? ['me', 'u_other'],
      excludedViewerIds: partial.excludedViewerIds ?? [],
      allowedViewerIds: [],
      viewedByUids: partial.viewedByUids ?? [],
      viewers: [],
      reactions: [],
      createdAt: partial.createdAt ?? now - 10_000,
      expiresAt: partial.expiresAt ?? now + 100_000,
    });

    const activeUnseen = makeStatus({ statusId: 's_unseen', userId: 'u_a', authorName: 'Arun', createdAt: now - 5_000 });
    const activeSeen = makeStatus({
      statusId: 's_seen',
      userId: 'u_b',
      authorName: 'Bala',
      viewedByUids: ['me'],
      createdAt: now - 2_000,
    });
    const excluded = makeStatus({
      statusId: 's_excluded',
      userId: 'u_c',
      authorizedViewerIds: ['me', 'u_c'],
      excludedViewerIds: ['me'],
    });
    const expired = makeStatus({
      statusId: 's_expired',
      userId: 'u_a',
      expiresAt: now - 500,
    });
    const mine = makeStatus({
      statusId: 's_mine',
      userId: 'me',
      authorName: 'Me',
      authorizedViewerIds: ['me'],
    });

    assert.equal(canUserViewStatus(activeUnseen, 'me', now), true);
    assert.equal(canUserViewStatus(excluded, 'me', now), false);
    assert.equal(canUserViewStatus(expired, 'me', now), false);

    const grouped = groupStatusesByAuthor(
      [activeUnseen, activeSeen, excluded, expired, mine],
      'me',
      now
    );
    assert.equal(grouped.myStatuses.length, 1);
    assert.equal(grouped.recentGroups.length, 1);
    assert.equal(grouped.recentGroups[0].userId, 'u_a');
    assert.equal(grouped.recentGroups[0].unseenCount, 1);
    assert.equal(grouped.viewedGroups.length, 1);
    assert.equal(grouped.viewedGroups[0].userId, 'u_b');
  });

  await runCase('chatMediaUtils: formatFileSize & getDocExtensionBadge produce accurate metadata', () => {
    assert.equal(formatFileSize(512), '512 B');
    assert.equal(formatFileSize(4096), '4 KB');
    assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');
    assert.equal(getDocExtensionBadge('contract.pdf').ext, 'PDF');
    assert.equal(getDocExtensionBadge('sheet.xlsx').ext, 'XLSX');
    assert.equal(getDocExtensionBadge('report.docx').ext, 'DOCX');
  });

  await runCase('securityTranslations: localized copy exists for en, ta, si, hi, ar', () => {
    for (const code of ['en', 'ta', 'si', 'hi', 'ar']) {
      const copy = getSecurityCopyForLanguage(code);
      assert.equal(copy.languageCode, code);
      assert.ok(copy.lockdownTitle.length > 5);
    }
  });

  await runCase('securityShield: enforces 10-minute lockout, alert dispatch, and auto-clear', async () => {
    const shield = new SecurityShieldSystem();
    shield.clearLockdown();
    assert.equal(shield.checkSecurityStatus('ta').isLocked, false);

    let capturedAlert = '';
    const locked = await shield.triggerSecurityLockdown('Tamper test detected', {
      onDispatchAlert: async (alertMessage) => {
        capturedAlert = alertMessage;
      },
    });
    assert.equal(locked.isLocked, true);
    assert.ok(locked.remainingSeconds >= 595 && locked.remainingSeconds <= 600);
    assert.ok(locked.message?.includes('App temporarily paused for verified security protection'));
    assert.ok(shield.checkSecurityStatus('ta').message?.includes('பாதுகாப்பு காரணங்களுக்காக'));
    assert.ok(capturedAlert.includes('Tamper test detected'));
    assert.ok(Boolean(localStorage.getItem(shield.STORAGE_KEY_ALERT_SENT)));

    // Anti-debug toggle (off by default to prevent false lockouts on normal phones/APKs) & viewport sanity
    assert.equal(shield.isAntiDebugEnabled(), false);
    shield.setAntiDebugEnabled(true);
    assert.equal(shield.isAntiDebugEnabled(), true);
    shield.setAntiDebugEnabled(false);
    assert.equal(shield.isAntiDebugEnabled(), false);
    assert.equal(shield.isDevToolsViewportAnomaly(160), false);

    // Expired timestamp should clear automatically
    localStorage.setItem(shield.STORAGE_KEY_LOCK_TIME, String(Date.now() - 1000));
    const resumed = shield.checkSecurityStatus('en');
    assert.equal(resumed.isLocked, false);
    assert.equal(localStorage.getItem(shield.STORAGE_KEY_LOCK_TIME), null);
  });

  console.log('\n=== PK CHAT Live Backend Integration Tests (http://127.0.0.1:3000) ===');
  const baseUrl = 'http://127.0.0.1:3000';

  await runCase('HTTP GET /api/health returns 200 operational', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as { status?: string; securityStatus?: string };
    assert.equal(json.status, 'operational');
    assert.equal(json.securityStatus, 'NORMAL');
  });

  await runCase('HTTP GET /api/security/status returns NORMAL posture', async () => {
    const res = await fetch(`${baseUrl}/api/security/status`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as { state?: { status?: string } };
    assert.equal(json.state?.status, 'NORMAL');
  });

  await runCase('HTTP GET /api/disasters/official returns structured feed', async () => {
    const res = await fetch(`${baseUrl}/api/disasters/official`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as { alerts?: unknown[]; sourcesChecked?: unknown };
    assert.ok(Array.isArray(json.alerts));
  });

  await runCase('HTTP GET /api/otp/status returns gateway status', async () => {
    const res = await fetch(`${baseUrl}/api/otp/status`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(typeof json, 'object');
  });

  await runCase('HTTP POST /api/translate rejects empty payload with 400', async () => {
    const res = await fetch(`${baseUrl}/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
  });

  await runCase('HTTP POST /api/profile/validate-image rejects unauthenticated request (401/403)', async () => {
    const res = await fetch(`${baseUrl}/api/profile/validate-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageDataUrl: 'data:image/jpeg;base64,/9j/4AAQ' }),
    });
    assert.ok(res.status === 401 || res.status === 403, `Expected 401/403, got ${res.status}`);
  });

  await runCase('subscriptionBilling: zero hardcoded VIP numbers & standard users get 1-year (365-day) free usage then $5/year', async () => {
    assert.deepEqual([...VIP_FOUNDER_FREE_ACCESS_NUMBERS], []);
    assert.equal(STANDARD_FREE_TRIAL_DAYS, 365);
    assert.equal(STANDARD_ANNUAL_RENEWAL_DAYS, 365);
    assert.equal(UNLIMITED_ADS_ANNUAL_PRICE_USD, 100);
    assert.equal(isVipFounderFreeNumber('+94770001111'), false);
    assert.equal(hasFreeVipStatusAndAdAccess('0770001111'), false);
    assert.equal(verifyUserSubscriptionBilling('0770001111', 365), true);
    assert.equal(verifyUserSubscriptionBilling('0770001111', 366), false);
  });

  await runCase('HTTP POST /api/subscriptions/validate activates 1-year free window with zero VIP bypasses', async () => {
    const res = await fetch(`${baseUrl}/api/subscriptions/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start_trial', provider: 'google_play_test' }),
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      valid?: boolean;
      plan?: string;
      status?: string;
      vipFounderBypass?: boolean;
      description?: string;
    };
    assert.equal(json.valid, true);
    assert.equal(json.plan, 'trial');
    assert.equal(json.status, 'trialing');
    assert.equal(json.vipFounderBypass, false);
    assert.ok(json.description?.includes('1-Year'));

    const nonVipRes = await fetch(`${baseUrl}/api/subscriptions/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'verify_vip_founder',
        provider: 'google_play_test',
        phoneNumber: '+94770001111',
      }),
    });
    assert.equal(nonVipRes.status, 403);
  });

  await runCase('HTTP POST /api/subscriptions/validate rejects unsupported action with 400', async () => {
    const res = await fetch(`${baseUrl}/api/subscriptions/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'invalid_action' }),
    });
    assert.equal(res.status, 400);
  });

  await runCase('HTTP GET /api/app/version detects up-to-date and outdated client builds', async () => {
    const upToDateRes = await fetch(`${baseUrl}/api/app/version?clientVersion=2026.11.15`);
    assert.equal(upToDateRes.status, 200);
    const upToDate = (await upToDateRes.json()) as {
      androidPackageId?: string;
      latestVersion?: string;
      updateAvailable?: boolean;
      playStoreUrl?: string;
    };
    assert.equal(upToDate.androidPackageId, 'com.pkchat.app');
    assert.equal(upToDate.updateAvailable, false);
    assert.ok(upToDate.playStoreUrl?.includes('com.pkchat.app'));

    const olderRes = await fetch(`${baseUrl}/api/app/version?clientVersion=2026.10.01`);
    assert.equal(olderRes.status, 200);
    const older = (await olderRes.json()) as { updateAvailable?: boolean };
    assert.equal(older.updateAvailable, true);
  });

  await runCase('offlineSmsSos: builds GPS + Map SOS text & platform-safe sms: launch URIs', () => {
    assert.equal(sanitizeSmsPhoneNumber('+94 70-000-0001'), '+94700000001');
    const msg = buildEmergencySmsMessage({
      senderName: 'Jerad Karan',
      recipients: ['+94700000001'],
      latitude: 6.92708,
      longitude: 79.86124,
      accuracyMeters: 12,
      note: 'Flood water rising near road',
    });
    assert.ok(msg.includes('PK CHAT SOS EMERGENCY from Jerad Karan!'));
    assert.ok(msg.includes('6.92708, 79.86124'));
    assert.ok(msg.includes('https://maps.google.com/?q=6.92708,79.86124'));
    assert.ok(msg.includes('Flood water rising near road'));

    const androidUri = buildSmsLaunchUri(
      ['+94 70 000 0001', '+94700000002', '+94700000001'],
      msg,
      'Mozilla/5.0 (Linux; Android 14)'
    );
    assert.ok(androidUri?.startsWith('sms:+94700000001,+94700000002?body='));

    const iosUri = buildSmsLaunchUri(
      ['+94700000001'],
      msg,
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'
    );
    assert.ok(iosUri?.startsWith('sms:+94700000001&body='));
  });

  await runCase('HTTP POST /api/navigation/route computes distance, bearing, and turn steps', async () => {
    const invalidRes = await fetch(`${baseUrl}/api/navigation/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromLat: 999, fromLng: 79.86 }),
    });
    assert.equal(invalidRes.status, 400);

    const routeRes = await fetch(`${baseUrl}/api/navigation/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromLat: 6.9271,
        fromLng: 79.8612,
        toLat: 6.9355,
        toLng: 79.8428,
        destinationQuery: 'Colombo Fort',
      }),
    });
    assert.equal(routeRes.status, 200);
    const routeJson = (await routeRes.json()) as {
      mode?: string;
      distanceKm?: number;
      etaMinutes?: number;
      steps?: Array<{ instruction: string }>;
      geometry?: Array<{ lat: number; lng: number }>;
    };
    assert.ok(routeJson.mode === 'osrm_live' || routeJson.mode === 'gps_offline');
    assert.ok(typeof routeJson.distanceKm === 'number' && routeJson.distanceKm > 0);
    assert.ok(typeof routeJson.etaMinutes === 'number' && routeJson.etaMinutes >= 1);
    assert.ok(Array.isArray(routeJson.steps) && routeJson.steps.length >= 1);
    assert.ok(Array.isArray(routeJson.geometry) && routeJson.geometry.length >= 2);
  });

  await runCase('celebrations: universal 12-card catalog, keyword detection & presets are complete', () => {
    assert.equal(FESTIVAL_3D_CARDS.length, 12);
    for (const card of FESTIVAL_3D_CARDS) {
      assert.ok(Boolean(CHAT_ANIMATION_META[card.animation]), `Missing meta for ${card.animation}`);
    }
    assert.equal(detectChatKeywordAnimation('அன்பின் நித்திய சின்னமான தாஜ்மஹால் நினைவுச் செய்தி!'), 'taj');
    assert.equal(detectChatKeywordAnimation('Happy Lunar New Year 🧧🏮 சந்திரப் புத்தாண்டு'), 'lunar');
    assert.equal(detectChatKeywordAnimation('Mothers Day அன்னையர் தினம்'), 'mother');
    assert.equal(detectChatKeywordAnimation('Fathers Day தந்தைமார் தினம்'), 'father');
    assert.equal(detectChatKeywordAnimation('Friendship Day நண்பர்கள் தினம்'), 'friend');
    assert.equal(detectChatKeywordAnimation('Happy Global New Year 🎆'), 'fireworks');
    assert.equal(detectChatKeywordAnimation('Happy Birthday 🎂'), 'birthday');
    assert.equal(detectChatKeywordAnimation('Happy Anniversary 💍'), 'anniversary');
    assert.equal(detectChatKeywordAnimation('Happy Wedding Day 💒'), 'wedding');
    assert.equal(detectChatKeywordAnimation('Take Care 🫂 Stay safe!'), 'takecare');

    const familyCards = getUniversalCelebrationCards('family');
    assert.ok(familyCards.some((c) => c.id === 'fest_mothers_day'));
    assert.ok(familyCards.some((c) => c.id === 'fest_fathers_day'));
    assert.ok(familyCards.some((c) => c.id === 'fest_friendship'));

    const presets = getUniversalBroadcastPresets();
    assert.ok(presets.some((p) => p.id === 'fest_birthday'));
    assert.ok(presets.some((p) => p.id === 'fest_anniversary'));
    assert.ok(presets.some((p) => p.id === 'fest_wedding'));
    assert.ok(presets.some((p) => p.id === 'fest_take_care'));
    assert.ok(presets.some((p) => p.id === 'fest_global_newyear' && p.midnightRecommended));

    const tajCard = FESTIVAL_3D_CARDS.find((c) => c.id === 'fest_taj_mahal');
    assert.ok(tajCard, 'fest_taj_mahal card should exist');
    assert.equal(tajCard.effectTa, 'காதலின் நித்திய சின்னம்');
    assert.ok(tajCard.text.includes('தாஜ்மஹால் - காதலின் நித்திய சின்னம்'));
    assert.equal(detectChatKeywordAnimation(tajCard.text), 'taj');
    assert.equal(sanitizeChatPayload(tajCard.text).safe, true);
  });

  await runCase('HTTP POST /api/greetings/ai-auto generates localized celebration & midnight New Year wishes', async () => {
    const newYearRes = await fetch(`${baseUrl}/api/greetings/ai-auto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        festivalTitle: 'Global New Year 🎆',
        languageCode: 'ta',
        languageName: 'Tamil',
        recipientName: 'Nimal',
        isMidnightNewYear: true,
      }),
    });
    assert.equal(newYearRes.status, 200);
    const newYearJson = (await newYearRes.json()) as {
      greetingText?: string;
      festivalTitle?: string;
    };
    assert.ok(typeof newYearJson.greetingText === 'string' && newYearJson.greetingText.length > 10);
    assert.equal(newYearJson.festivalTitle, 'Global New Year 🎆');

    const tajRes = await fetch(`${baseUrl}/api/greetings/ai-auto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        festivalTitle: 'Taj Mahal 🏛️',
        languageCode: 'ta',
        languageName: 'Tamil',
      }),
    });
    assert.equal(tajRes.status, 200);
    const tajJson = (await tajRes.json()) as { greetingText?: string };
    assert.ok(typeof tajJson.greetingText === 'string' && tajJson.greetingText.length > 10);
  });

  await runCase('securityShield: payload sanitizer blocks script/iframe/XSS & AV scan blocks executables', () => {
    const clean = sanitizeChatPayload('Vanakkam Jerad! இனிய தை பொங்கல் நல்வாழ்த்துகள்! 🌾');
    assert.equal(clean.safe, true);
    assert.ok(clean.sanitizedText.includes('Vanakkam'));

    for (const malicious of [
      '<script>alert(1)</script>',
      '<iframe src="https://evil.example"></iframe>',
      'Click javascript:alert(document.cookie)',
      '<img src=x onerror=stealSession()>',
    ]) {
      const blocked = sanitizeChatPayload(malicious);
      assert.equal(blocked.safe, false, `Expected malicious payload to be blocked: ${malicious}`);
      assert.ok(blocked.blockedReason?.includes('Cyber Shield'));
    }

    const safePdf = inspectAttachmentForMalware({
      fileName: 'contract.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 120_000,
    });
    assert.equal(safePdf.safe, true);
    assert.ok(safePdf.badge.includes('Anti-Virus Scanned'));

    const exeFile = inspectAttachmentForMalware({
      fileName: 'trojan_installer.exe',
      mimeType: 'application/x-msdownload',
      sizeBytes: 1024,
    });
    assert.equal(exeFile.safe, false);

    const htmlFile = inspectAttachmentForMalware({
      fileName: 'phishing.html',
      mimeType: 'text/html',
      sizeBytes: 2048,
    });
    assert.equal(htmlFile.safe, false);
  });

  await runCase('countryEmergencyCleanup: purges legacy country + non-user founder/sample SOS caches while keeping user contacts intact', async () => {
    localStorage.setItem('country_emergency_info', JSON.stringify({ police: '119', ambulance: '1990' }));
    localStorage.setItem('selected_country', 'LK');
    localStorage.setItem('pk_country_emergency_info', 'legacy');
    localStorage.setItem('users/user_123/country_emergency_info', 'legacy');
    localStorage.setItem(
      'pk_personal_sos_contacts',
      JSON.stringify([
        { name: 'Family', number: '0785554321' },
        { name: 'Helpline', number: '119' },
      ])
    );

    assert.equal(isPreseededNonUserSosNumber('119'), true);
    assert.equal(isPreseededNonUserSosNumber('0785554321'), false);

    const result = await autoDeleteCountryEmergencyData('user_123');
    clearLegacySosPreseedCaches();
    assert.ok(result.clearedLocalKeys.includes('country_emergency_info'));
    assert.ok(result.clearedLocalKeys.includes('selected_country'));
    assert.ok(result.clearedLocalKeys.includes('pk_country_emergency_info'));
    assert.ok(result.clearedLocalKeys.includes('users/user_123/country_emergency_info'));
    assert.equal(localStorage.getItem('country_emergency_info'), null);
    assert.equal(localStorage.getItem('selected_country'), null);
    const remainingPersonal = localStorage.getItem('pk_personal_sos_contacts') || '';
    assert.ok(remainingPersonal.includes('0785554321'));
    assert.equal(remainingPersonal.includes('119'), false);

    const emptyResult = await autoDeleteCountryEmergencyData('');
    assert.equal(emptyResult.deletedReports, 0);
    assert.deepEqual(clearLegacyCountryEmergencyLocalCache('user_123'), []);
  });

  await runCase('pkDiagnostics: comprehensive 6-system suite passes & confirms gov emergency endpoints purged (404)', async () => {
    const report = await runPKChatSystemDiagnostics({ baseUrl, silent: true });
    assert.equal(report.checks.length, 6);
    assert.ok(report.checks.some((c) => c.id === 'core_readiness' && c.passed));
    for (const chk of report.checks) {
      assert.equal(chk.passed, true, `Diagnostic failed for ${chk.id}: ${chk.summary}`);
    }
    assert.equal(report.allPassed, true);
  });

  await runCase('audioTones: provides 4 independent PK Chat Signature channels, custom upload persistence, and headless safety', () => {
    localStorage.removeItem('pk_master_sound_enabled');
    localStorage.removeItem('pk_ringtone_preset');
    localStorage.removeItem('pk_group_ringtone_preset');
    localStorage.removeItem('pk_notification_tone_preset');
    localStorage.removeItem('pk_group_notification_tone_preset');
    clearCustomAudioTrack('direct_call');
    clearCustomAudioTrack('direct_message');

    assert.equal(isMasterSoundEnabled(), true);
    assert.equal(isRingingActive(), false);
    assert.equal(DIRECT_CALL_PRESETS.length, 5);
    assert.equal(GROUP_CALL_PRESETS.length, 5);
    assert.equal(DIRECT_MESSAGE_PRESETS.length, 5);
    assert.equal(GROUP_MESSAGE_PRESETS.length, 5);
    assert.equal(RINGTONE_PRESETS.length, 5);
    assert.equal(NOTIFICATION_TONE_PRESETS.length, 5);

    assert.equal(getSelectedRingtonePreset('direct_call'), 'pk_signature_call');
    assert.equal(getSelectedRingtonePreset('group_call'), 'pk_group_call');
    assert.equal(getSelectedNotificationTonePreset('direct_message'), 'pk_direct_chime');
    assert.equal(getSelectedNotificationTonePreset('group_message'), 'pk_group_chime');
    assert.equal(getRingtoneLabel(undefined, 'direct_call'), 'PK Chat Default (Signature)');
    assert.equal(getRingtoneLabel(undefined, 'group_call'), 'PK Chat Default (Signature)');
    assert.equal(getNotificationToneLabel(undefined, 'direct_message'), 'PK Chat Default (Signature)');
    assert.equal(getNotificationToneLabel(undefined, 'group_message'), 'PK Chat Default (Signature)');

    setSelectedRingtonePreset('harbor_chimes', 'direct_call');
    setSelectedRingtonePreset('sanctuary_harp', 'group_call');
    setSelectedNotificationTonePreset('dewdrop_pluck', 'direct_message');
    setSelectedNotificationTonePreset('warm_bell', 'group_message');
    assert.equal(getSelectedRingtonePreset('direct_call'), 'harbor_chimes');
    assert.equal(getSelectedRingtonePreset('group_call'), 'sanctuary_harp');
    assert.equal(getSelectedNotificationTonePreset('direct_message'), 'dewdrop_pluck');
    assert.equal(getSelectedNotificationTonePreset('group_message'), 'warm_bell');

    setCustomAudioTrack('direct_call', {
      name: 'my-guitar.mp3',
      mimeType: 'audio/mpeg',
      dataUrl: 'data:audio/mpeg;base64,SUQz',
      sizeBytes: 128,
    });
    assert.equal(getSelectedRingtonePreset('direct_call'), 'custom');
    assert.equal(getCustomAudioTrack('direct_call')?.name, 'my-guitar.mp3');
    clearCustomAudioTrack('direct_call');
    assert.equal(getSelectedRingtonePreset('direct_call'), 'pk_signature_call');

    assert.equal(playRingtonePreview('silent', 'direct_call'), false);
    assert.equal(playNotificationTone('silent', 'direct_message'), false);
    // In headless Node without AudioContext, preview/alert safely returns false instead of throwing
    assert.equal(playRingtonePreview('pk_signature_call', 'direct_call'), false);
    assert.equal(playNotificationTone('pk_direct_chime', 'direct_message'), false);

    setMasterSoundEnabled(false);
    assert.equal(isMasterSoundEnabled(), false);
    setMasterSoundEnabled(true);
    stopRingingLoop();
  });

  await runCase('founderNameGuard: enforces canonical English "Prashanth Keransiya" without Tamil transliteration', () => {
    assert.equal(enforceCanonicalFounderName('நிறுவனர் பிரசாத் கிரன்சியா'), 'நிறுவனர் Prashanth Keransiya');
    assert.equal(enforceCanonicalFounderName('பிரசாந்த் கிரன்சியா குடும்பத்தினர்'), 'Prashanth Keransiya குடும்பத்தினர்');
    assert.equal(enforceCanonicalFounderName('Founder Prashath Keransiya'), 'Founder Prashanth Keransiya');
    assert.equal(enforceCanonicalFounderName('Prashanth keransiya'), 'Prashanth Keransiya');
    assert.equal(enforceCanonicalFounderName('Prasanth Keransiya'), 'Prashanth Keransiya');
  });

  await runCase('appearanceTheme: defaults to non-cropped wallpaper fit (contain) and persists locked light-blue glass styles', () => {
    localStorage.removeItem(BRAND_THEME_STORAGE_KEY);
    localStorage.removeItem(WALLPAPER_FIT_STORAGE_KEY);

    assert.equal(getLightBrandTheme(), 'ocean_blue');
    assert.equal(getWallpaperFitMode(), 'contain');

    setLightBrandTheme('sky_glass');
    setWallpaperFitMode('cover');
    assert.equal(getLightBrandTheme(), 'sky_glass');
    assert.equal(getWallpaperFitMode(), 'cover');

    setLightBrandTheme('ocean_blue');
    setWallpaperFitMode('contain');
    assert.equal(getLightBrandTheme(), 'ocean_blue');
    assert.equal(getWallpaperFitMode(), 'contain');
  });

  await runCase('HTTP /api/qr/* issues signed profile QR tokens, verifies scans in real time, blocks tampered tokens, and rotates cleanly on revoke', async () => {
    const uid = `qr_test_user_${Date.now()}`;
    const issueRes = await fetch(`${baseUrl}/api/qr/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid,
        fullName: 'Test User',
        phoneNumber: '+94770001234',
        country: 'Sri Lanka',
        countryCode: 'LK',
        preferredLanguage: 'ta',
        preferredLanguageName: 'Tamil',
        about: 'PK Chat Founder Profile',
        includeMatrix: true,
      }),
    });
    assert.equal(issueRes.status, 200);
    const issued = (await issueRes.json()) as {
      token?: string;
      tokenId?: string;
      qrMatrix?: { size: number; data: number[] };
      profile?: { uid: string; fullName: string; phoneNumber: string };
    };
    assert.ok(issued.token && issued.token.startsWith('pkc:qr:v1:'));
    assert.ok(issued.qrMatrix && issued.qrMatrix.size >= 21 && issued.qrMatrix.data.length === issued.qrMatrix.size ** 2);
    assert.equal(issued.profile?.fullName, 'Prashanth keransiya');

    // Verify valid scan
    const verifyRes = await fetch(`${baseUrl}/api/qr/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawQrText: issued.token, scannerUid: 'scanner_peer_1' }),
    });
    assert.equal(verifyRes.status, 200);
    const verified = (await verifyRes.json()) as {
      valid?: boolean;
      scanCount?: number;
      profile?: { uid: string; preferredLanguage: string };
    };
    assert.equal(verified.valid, true);
    assert.equal(verified.scanCount, 1);
    assert.equal(verified.profile?.uid, uid);
    assert.equal(verified.profile?.preferredLanguage, 'ta');

    // Tampered signature must fail with 403
    const tampered = `${issued.token!.slice(0, -4)}0000`;
    const tamperRes = await fetch(`${baseUrl}/api/qr/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawQrText: tampered }),
    });
    assert.equal(tamperRes.status, 403);

    // Unauthenticated QR revoke without currentToken proof must reject with 401
    const unauthRevokeRes = await fetch(`${baseUrl}/api/qr/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid }),
    });
    assert.equal(unauthRevokeRes.status, 401);

    // Revoke & rotate QR token using currentToken possession proof
    const revokeRes = await fetch(`${baseUrl}/api/qr/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid, currentToken: issued.token }),
    });
    assert.equal(revokeRes.status, 200);
    const rotated = (await revokeRes.json()) as { token?: string; revokedTokenId?: string };
    assert.ok(rotated.token && rotated.token !== issued.token);
    assert.equal(rotated.revokedTokenId, issued.tokenId);

    // Old revoked QR token must reject with 410 Gone
    const oldVerifyRes = await fetch(`${baseUrl}/api/qr/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawQrText: issued.token }),
    });
    assert.equal(oldVerifyRes.status, 410);

    // New rotated QR token must verify cleanly with 200
    const newVerifyRes = await fetch(`${baseUrl}/api/qr/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawQrText: rotated.token }),
    });
    assert.equal(newVerifyRes.status, 200);
  });

  await runCase('HTTP /api/network/routing & /api/system/maintenance return adaptive media node & Colombo midnight telemetry', async () => {
    const uhdRes = await fetch(`${baseUrl}/api/network/routing?bandwidthKbps=25000`);
    assert.equal(uhdRes.status, 200);
    const uhdJson = (await uhdRes.json()) as { mediaTier?: string; lowSignalFallbackActive?: boolean };
    assert.equal(uhdJson.mediaTier, '4k_uhd');
    assert.equal(uhdJson.lowSignalFallbackActive, false);

    const lowRes = await fetch(`${baseUrl}/api/network/routing?lowSignal=true`);
    assert.equal(lowRes.status, 200);
    const lowJson = (await lowRes.json()) as { mediaTier?: string; lowSignalFallbackActive?: boolean };
    assert.equal(lowJson.mediaTier, 'low_signal_resilient');
    assert.equal(lowJson.lowSignalFallbackActive, true);

    const runRes = await fetch(`${baseUrl}/api/system/maintenance/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'android_nightly_daemon' }),
    });
    assert.equal(runRes.status, 200);
    const runJson = (await runRes.json()) as { timezone?: string; lastTrigger?: string; runsCompleted?: number };
    assert.equal(runJson.timezone, 'Asia/Colombo');
    assert.equal(runJson.lastTrigger, 'android_nightly_daemon');
    assert.ok((runJson.runsCompleted || 0) >= 1);
  });

  await runCase('worldLanguages: provides 130+ supported languages', () => {
    const supportedCount = WORLD_LANGUAGES_CATALOG.filter((l) => l.supported).length;
    assert.ok(supportedCount >= 130, `Expected >= 130 supported languages, got ${supportedCount}`);
  });

  await runCase('HTTP /api/class/* creates meeting links, syncs whiteboard strokes, and enforces 0ms Pass-Through', async () => {
    const createRes = await fetch(`${baseUrl}/api/class/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Grade 11 Physics',
        hostName: 'Teacher Nimal',
        teacherLanguage: 'ta',
      }),
    });
    assert.equal(createRes.status, 200);
    const created = (await createRes.json()) as {
      roomId?: string;
      meetingUrl?: string;
      deepLinkUri?: string;
    };
    assert.ok(created.roomId);
    assert.equal(created.meetingUrl, `https://pkchat.app/class/${created.roomId}`);
    assert.equal(created.deepLinkUri, `pkchat://class/${created.roomId}`);

    const strokeRes = await fetch(`${baseUrl}/api/class/${created.roomId}/stroke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        authorName: 'Teacher Nimal',
        tool: 'pen',
        color: '#0284C7',
        width: 4,
        points: [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.5 }],
      }),
    });
    assert.equal(strokeRes.status, 200);
    const strokeJson = (await strokeRes.json()) as { totalStrokes?: number };
    assert.equal(strokeJson.totalStrokes, 1);

    const subPassRes = await fetch(`${baseUrl}/api/class/${created.roomId}/subtitle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        speakerLanguageCode: 'ta',
        listenerLanguageCode: 'ta-LK',
        text: 'வணக்கம் மாணவர்களே!',
      }),
    });
    assert.equal(subPassRes.status, 200);
    const subPass = (await subPassRes.json()) as {
      subtitle?: { isPassThrough?: boolean; translatedText?: string; lipSyncLatencyMs?: number };
    };
    assert.equal(subPass.subtitle?.isPassThrough, true);
    assert.equal(subPass.subtitle?.lipSyncLatencyMs, 0);
    assert.equal(subPass.subtitle?.translatedText, 'வணக்கம் மாணவர்களே!');

    const translatePassRes = await fetch(`${baseUrl}/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Hello students',
        sourceLanguage: 'en-GB',
        targetLanguage: 'en-US',
      }),
    });
    assert.equal(translatePassRes.status, 200);
    const translatePassJson = (await translatePassRes.json()) as {
      passThrough?: boolean;
      engine?: string;
      translatedText?: string;
    };
    assert.equal(translatePassJson.passThrough, true);
    assert.equal(translatePassJson.engine, 'pk-chat-pass-through');
    assert.equal(translatePassJson.translatedText, 'Hello students');

    const createdFull = created as {
      roomId?: string;
      meetingUrl?: string;
      deepLinkUri?: string;
      hostAccessToken?: string;
    };
    assert.ok(createdFull.hostAccessToken);

    // Student without hostAccessToken cannot clear host board (403)
    const studentClearRes = await fetch(`${baseUrl}/api/class/${created.roomId}/whiteboard/clear`, {
      method: 'POST',
    });
    assert.equal(studentClearRes.status, 403);

    // Student cannot hijack teacher role in active room (403)
    const hijackTeacherRes = await fetch(`${baseUrl}/api/class/${created.roomId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: 'student_attacker', name: 'Attacker', role: 'teacher' }),
    });
    assert.equal(hijackTeacherRes.status, 403);

    // Live Subtitle Firewall blocks <script> XSS attempts (400) and redacts PAN sequences
    const xssSubRes = await fetch(`${baseUrl}/api/class/${created.roomId}/subtitle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '<script>alert(1)</script>' }),
    });
    assert.equal(xssSubRes.status, 400);

    const panSubRes = await fetch(`${baseUrl}/api/class/${created.roomId}/subtitle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ speakerLanguageCode: 'en', listenerLanguageCode: 'en', text: 'Card 4111-2222-3333-4444 test' }),
    });
    assert.equal(panSubRes.status, 200);
    const panSubJson = (await panSubRes.json()) as { subtitle?: { translatedText?: string } };
    assert.ok(panSubJson.subtitle?.translatedText?.includes('[REDACTED-PAN]'));

    // Host locks whiteboard -> student stroke blocked (403)
    const lockRes = await fetch(`${baseUrl}/api/class/${created.roomId}/lock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-class-host-token': createdFull.hostAccessToken!,
      },
      body: JSON.stringify({ locked: true }),
    });
    assert.equal(lockRes.status, 200);

    const lockedStudentStroke = await fetch(`${baseUrl}/api/class/${created.roomId}/stroke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authorUid: 'student_1', points: [{ x: 0.2, y: 0.2 }] }),
    });
    assert.equal(lockedStudentStroke.status, 403);

    // Host clears board cleanly with hostAccessToken (200)
    const clearRes = await fetch(`${baseUrl}/api/class/${created.roomId}/whiteboard/clear`, {
      method: 'POST',
      headers: { 'x-class-host-token': createdFull.hostAccessToken! },
    });
    assert.equal(clearRes.status, 200);
  });

  await runCase('Zone 1 E2EE >64KB chunking, Secure Shredder, and Burn Timer expiry work reliably', async () => {
    const bigPayload = 'A'.repeat(72_000);
    const chatId = 'chat_big_payload_audit';
    const kp = await getOrCreateE2eeKeyPair();
    const encrypted = await encryptE2eeText(bigPayload, chatId, kp.publicKeyBase64);
    assert.ok(encrypted && encrypted.length > 0);
    const decrypted = await decryptE2eeText(encrypted, chatId, kp.publicKeyBase64);
    assert.equal(decrypted, bigPayload);

    const sensitiveBuf = new Uint8Array([10, 20, 30, 40, 50]);
    secureShredUint8Array(sensitiveBuf);
    assert.deepEqual(Array.from(sensitiveBuf), [0, 0, 0, 0, 0]);
    assert.ok(secureShredTextPayload().includes('shredded'));

    assert.equal(isMessageExpiredByBurnTimer({ expiresAtMs: Date.now() - 1000, deleted: false }), true);
    assert.equal(isMessageExpiredByBurnTimer({ expiresAtMs: Date.now() + 60_000, deleted: false }), false);
  });

  await runCase('Zone 2, 3, & 4 HTTP Citadel: expired class link 410, Audio Forensics 400, GPS hardening & Master Authority', async () => {
    // Time-limited class expiry check (ttlMs: 15ms)
    const expCreate = await fetch(`${baseUrl}/api/class/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Short Audit Room', ttlMs: 15 }),
    });
    assert.equal(expCreate.status, 200);
    const expRoom = (await expCreate.json()) as { roomId: string };
    await new Promise((r) => setTimeout(r, 35));
    const afterExp = await fetch(`${baseUrl}/api/class/${expRoom.roomId}`);
    assert.equal(afterExp.status, 410);

    // Zone 3 Audio Forensics rejects Windows MZ binary disguised as audio/webm
    const mzBase64 = Buffer.from('MZ\x90\x00ThisIsExecutableNotAudio').toString('base64');
    const badAudioRes = await fetch(`${baseUrl}/api/speech/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64: mzBase64, mimeType: 'audio/webm', targetLanguage: 'en' }),
    });
    assert.equal(badAudioRes.status, 400);

    // Zone 4 Null Island GPS rejection & geofence accuracy
    const nullGpsRes = await fetch(`${baseUrl}/api/emergency/reverse-geocode?lat=0&lng=0`);
    assert.equal(nullGpsRes.status, 400);

    const fenceRes = await fetch(`${baseUrl}/api/security/gps-geofence/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 6.9271, lng: 79.8612, fenceLat: 6.93, fenceLng: 79.86, radiusKm: 5 }),
    });
    assert.equal(fenceRes.status, 200);
    const fenceJson = (await fenceRes.json()) as { validGps?: boolean; withinGeofence?: boolean };
    assert.equal(fenceJson.validGps, true);
    assert.equal(fenceJson.withinGeofence, true);

    // Master authority endpoint requires owner authentication (401 without Bearer token)
    const masterRes = await fetch(`${baseUrl}/api/security/master-authority`);
    assert.equal(masterRes.status, 401);
  });

  await runCase('MasterAlertRoutingEngine: global alerts route to Admin Core first & block unverified regional dispatch', async () => {
    const officialRes = await fetch(`${baseUrl}/api/disasters/official`);
    assert.equal(officialRes.status, 200);
    const officialJson = (await officialRes.json()) as {
      masterCoreRouting?: { adminCoreId?: string; interceptedFirst?: boolean };
      alerts?: Array<{ alertId?: string }>;
    };
    assert.equal(officialJson.masterCoreRouting?.adminCoreId, 'JERAD_PRASANTH_MASTER_CORE');
    assert.equal(officialJson.masterCoreRouting?.interceptedFirst, true);

    // Custom intercepted alert must lock at Admin Core first with isVerifiedByAdmin=false
    const qAlertId = `audit_core_${Date.now()}`;
    const interceptRes = await fetch(`${baseUrl}/api/disasters/master-core/intercept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        alertId: qAlertId,
        hazardType: 'flood',
        title: 'Quarantined Regional Flood Relay',
        officialSource: 'Third-Party Unverified Relay',
        location: 'Test Coastal Sector',
        regionCode: 'LK',
        severity: 'warning',
      }),
    });
    assert.equal(interceptRes.status, 200);
    const interceptJson = (await interceptRes.json()) as {
      routedToAdminCoreFirst?: boolean;
      alert?: { routingStage?: string; isVerifiedByAdmin?: boolean };
    };
    assert.equal(interceptJson.routedToAdminCoreFirst, true);
    assert.equal(interceptJson.alert?.routingStage, 'LOCKED_IN_ADMIN_CORE');
    assert.equal(interceptJson.alert?.isVerifiedByAdmin, false);

    // Unverified quarantined alert must NEVER leak into public /api/disasters/official feed
    const afterInterceptFeed = await fetch(`${baseUrl}/api/disasters/official`);
    const afterJson = (await afterInterceptFeed.json()) as { alerts?: Array<{ alertId?: string }> };
    assert.equal(
      (afterJson.alerts || []).some((a) => a.alertId === qAlertId),
      false
    );

    // Regional dispatch & queue endpoints enforce owner Master Core auth (401 without token)
    const unauthDispatch = await fetch(`${baseUrl}/api/disasters/master-core/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alertId: qAlertId, regionCode: 'LK', isVerifiedByAdmin: false }),
    });
    assert.equal(unauthDispatch.status, 401);

    const unauthQueue = await fetch(`${baseUrl}/api/disasters/master-core/queue`);
    assert.equal(unauthQueue.status, 401);
  });

  await runCase('Instant PK Signature Wallpaper & Weather Snapshot render immediately without blocking', () => {
    assert.equal(PK_SIGNATURE_WALLPAPER_ID, 'wp_pk_signature');
    assert.ok(PK_SIGNATURE_WALLPAPER_URL.startsWith('data:image/svg+xml'));
    const constantsSrc = readFileSync('src/data/constants.ts', 'utf8');
    assert.ok(constantsSrc.includes('PK_SIGNATURE_WALLPAPER_ID'));
    assert.ok(constantsSrc.includes("title: 'PK Chat Signature Frost'"));

    const weather = getInstantWeatherSnapshot({ countryCode: 'LK', cityName: 'Colombo' });
    assert.equal(weather.city, 'Colombo');
    assert.equal(typeof weather.tempC, 'number');
    assert.ok(weather.icon.length > 0);
  });

  await runCase('Outgoing Call State & Intentional Data-Off Continuity (Offline vs Calling... vs Ringing...)', () => {
    setIntentionalDataOff(false);
    assert.equal(isIntentionalDataOff(), false);

    // Target intentionally turned Mobile Data Off -> show "Offline", DO NOT disturb via GPS/SMS
    const targetDataOff = evaluateOutgoingCallState({
      targetOnlineStatus: 'offline',
      targetIntentionalDataOff: true,
      localNetworkOnline: true,
      localIntentionalDataOff: false,
    });
    assert.equal(targetDataOff.label, 'Offline');
    assert.equal(targetDataOff.canRingDevice, false);
    assert.equal(targetDataOff.allowZeroDataFallback, false);

    // Local device has exhausted/offline internet (NOT intentionally Data Off) & target reachable via SMS continuity
    const zeroDataCall = evaluateOutgoingCallState({
      targetOnlineStatus: 'offline',
      targetIntentionalDataOff: false,
      localNetworkOnline: false,
      localIntentionalDataOff: false,
    });
    assert.equal(zeroDataCall.label, 'Calling...');
    assert.equal(zeroDataCall.canRingDevice, true);
    assert.equal(zeroDataCall.allowZeroDataFallback, true);

    // Target is online and caller is online -> show "Ringing..." cleanly
    const normalRinging = evaluateOutgoingCallState({
      targetOnlineStatus: 'online',
      targetIntentionalDataOff: false,
      localNetworkOnline: true,
      localIntentionalDataOff: false,
    });
    assert.equal(normalRinging.label, 'Ringing...');
    assert.equal(normalRinging.canRingDevice, true);
    assert.equal(normalRinging.allowZeroDataFallback, false);
  });

  await runCase('PK Chat DND & 1s SOS Siren Mandatory Override', () => {
    setIntentionalDataOff(false);
    setPkChatDndEnabled(false);
    assert.equal(shouldSuppressIncomingAudio({}), false);

    // PK Chat DND silences regular PK Chat calls & notifications
    setPkChatDndEnabled(true);
    assert.equal(shouldSuppressIncomingAudio({}), true);

    // 1-second Long-Press SOS Urgent Siren MUST ALWAYS override DND & Intentional Data Off
    setIntentionalDataOff(true);
    assert.equal(shouldSuppressIncomingAudio({ isSosOverride: true }), false);

    // Reset DND & Data-Off state
    setIntentionalDataOff(false);
    setPkChatDndEnabled(false);
  });

  await runCase('SOS Siren Payload Codec, Data Package Modes, & Headless Ringback/Speaker Controls', () => {
    const encoded = formatSosSirenChatPayload({
      alertId: 'sos_audit_101',
      senderName: 'Prashanth keransiya | Family',
      latitude: 6.92712,
      longitude: 79.86124,
      accuracyMeters: 12,
    });
    const decoded = parseSosSirenChatPayload(encoded);
    assert.ok(decoded !== null);
    assert.equal(decoded?.alertId, 'sos_audit_101');
    assert.equal(decoded?.senderName, 'Prashanth keransiya   Family');
    assert.equal(decoded?.latitude, 6.92712);
    assert.equal(decoded?.longitude, 79.86124);
    assert.equal(decoded?.accuracyMeters, 12);

    const onTheWayMsg = formatSosOnTheWayMessage('Test Responder');
    assert.ok(onTheWayMsg.includes('I Am On The Way!'));
    assert.ok(onTheWayMsg.includes('Test Responder'));

    setDataPackageMode('social_saver');
    assert.equal(getDataPackageMode(), 'social_saver');
    setDataPackageMode('zero_data_continuity');
    assert.equal(getDataPackageMode(), 'zero_data_continuity');
    setDataPackageMode('standard');
    assert.equal(getDataPackageMode(), 'standard');

    assert.equal(isRingbackActive(), false);
    assert.equal(isSosSirenActive(), false);
    assert.equal(setRingbackSpeakerMode(true), true);
    assert.equal(setRingbackSpeakerMode(false), false);
  });

  await runCase('Remember Reminders (Create, Due Collection, Snooze, Done, Delete & Presets)', () => {
    localStorage.removeItem(REMINDERS_STORAGE_KEY);
    const now = Date.now();
    const r15 = computePresetRemindAtMs('15m', undefined, now);
    assert.equal(r15, now + 15 * 60_000);
    const r1h = computePresetRemindAtMs('1h', undefined, now);
    assert.equal(r1h, now + 60 * 60_000);

    const saved = saveReminder({
      reminderId: 'rem_test_1',
      userId: 'user_rem_1',
      title: 'Follow up on Tamil class notes',
      note: 'Send PDF to group',
      category: 'class',
      targetId: 'room_1',
      targetLabel: 'Grade 10 Tamil',
      remindAtMs: now - 5000,
    });
    assert.equal(saved.status, 'pending');
    assert.equal(getActivePendingRemindersCount('user_rem_1'), 1);

    const due = collectDueReminders(now);
    assert.equal(due.length, 1);
    assert.equal(due[0].reminderId, 'rem_test_1');
    assert.equal(due[0].status, 'due');

    const snoozed = snoozeReminder('rem_test_1', 10, now);
    assert.ok(snoozed !== null);
    assert.equal(snoozed?.status, 'snoozed');
    assert.equal(snoozed?.remindAtMs, now + 10 * 60_000);

    const done = markReminderDone('rem_test_1');
    assert.equal(done?.status, 'done');
    assert.equal(getActivePendingRemindersCount('user_rem_1'), 0);

    deleteReminder('rem_test_1');
    assert.equal(getRemindersList('user_rem_1').length, 0);
  });

  await runCase('Overnight 7 AM DND & World-Peace Default Wallpaper Audit', () => {
    setPkChatDndEnabled(false);
    assert.equal(isPkChatDndEnabled(), false);

    const untilMs = setPkChatDndOvernight(7);
    assert.ok(untilMs > Date.now());
    assert.equal(getPkChatDndUntilMs(), untilMs);
    assert.equal(isPkChatDndEnabled(), true);
    assert.equal(shouldSuppressIncomingAudio({}), true);
    assert.equal(shouldSuppressIncomingAudio({ isSosOverride: true }), false);

    setPkChatDndEnabled(false);
    assert.equal(getPkChatDndUntilMs(), null);

    assert.equal(PK_WORLD_PEACE_WALLPAPER_ID, 'wp_world_peace');
    const constantsSrc = readFileSync('src/data/constants.ts', 'utf8');
    assert.ok(constantsSrc.includes('wallpaperId: PK_WORLD_PEACE_WALLPAPER_ID'));
    assert.ok(constantsSrc.includes("title: 'PK World Peace & Unity'"));
    assert.ok(constantsSrc.includes("id: 'sky_glass'"));
  });

  await runCase('UI Source Integrity (PK Live Class, Remember Alerts, Zero Zoom/Green/Reconnecting)', () => {
    const uiFiles = [
      'src/components/ScreenNavigator.tsx',
      'src/components/ClassWhiteboardView.tsx',
      'src/components/CallsView.tsx',
      'src/components/SettingsAndBillingView.tsx',
      'src/components/ChatWorkspace.tsx',
      'src/components/OnboardingFlow.tsx',
      'src/components/StatusUpdatesView.tsx',
    ];
    const whatsappRedesignedFiles = new Set([
      'src/components/ChatWorkspace.tsx',
      'src/components/StatusUpdatesView.tsx',
      'src/components/CallsView.tsx',
    ]);
    for (const file of uiFiles) {
      const src = readFileSync(file, 'utf8');
      assert.equal(/Zoom Class|Zoom Settings|Zoom DND|Zoom-Style/.test(src), false, `Found Zoom UI text in ${file}`);
      if (!whatsappRedesignedFiles.has(file)) {
        assert.equal(/#075E54|#25D366|#008069|#00a884|bg-emerald-/.test(src), false, `Found legacy green style in ${file}`);
      }
    }
    const navSrc = readFileSync('src/components/ScreenNavigator.tsx', 'utf8');
    const classSrc = readFileSync('src/components/ClassWhiteboardView.tsx', 'utf8');
    const callsSrc = readFileSync('src/components/CallsView.tsx', 'utf8');
    assert.ok(navSrc.includes('PK Live Class'));
    assert.ok(navSrc.includes('PkLiveClassIcon'));
    assert.ok(classSrc.includes('PK Live Class'));
    assert.ok(classSrc.includes('Remember Class'));
    assert.ok(callsSrc.includes('Remember Call'));
    assert.ok(callsSrc.includes('pk-dialer-section'));
    assert.equal(/>Reconnecting\.\.\.</.test(callsSrc), false);
    assert.equal(/>Reconnecting\.\.\.</.test(navSrc), false);
    assert.ok(classSrc.includes('startClassStudyRecording'));
    assert.ok(classSrc.includes('Saved Study'));
    assert.ok(classSrc.includes('class-safety-blackout'));
    assert.ok(callsSrc.includes('Yes · Allow Recording'));
  });

  await runCase('PK Live Class AI Safety Blackout & 0ms False-Positive Educational Guard', async () => {
    const safeLesson = evaluateClassSafetyContent(
      'Today we are analyzing photosynthesis and the compass rose in geography class.'
    );
    assert.equal(safeLesson.safe, true);
    assert.equal(safeLesson.blackoutRequired, false);

    const unsafeMsg = evaluateClassSafetyContent('Please send nudes or start nsfw sex cam now');
    assert.equal(unsafeMsg.safe, false);
    assert.equal(unsafeMsg.blackoutRequired, true);

    // Pure whiteboard white frame (no blackout)
    const wbData = new Uint8ClampedArray(40 * 40 * 4).fill(255);
    assert.equal(
      analyzeVideoFrameForUnsafeContent({ data: wbData, width: 40, height: 40 }).blackoutRequired,
      false
    );

    // Predominantly exposed skin-tone center frame triggers immediate blackout
    const exposedData = new Uint8ClampedArray(40 * 40 * 4);
    for (let i = 0; i < exposedData.length; i += 4) {
      exposedData[i] = 220;
      exposedData[i + 1] = 155;
      exposedData[i + 2] = 115;
      exposedData[i + 3] = 255;
    }
    assert.equal(
      analyzeVideoFrameForUnsafeContent({ data: exposedData, width: 40, height: 40 }).blackoutRequired,
      true
    );

    const subtitleBlockRes = await fetch('http://127.0.0.1:3000/api/class/pkc-safety-audit/subtitle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        speakerUid: 'audit_tester',
        speakerName: 'Audit Tester',
        speakerLanguageCode: 'en',
        listenerLanguageCode: 'ta',
        text: 'explicit porn video link here',
      }),
    });
    assert.equal(subtitleBlockRes.status, 403);
    const blockJson = (await subtitleBlockRes.json()) as { blackoutTriggered?: boolean };
    assert.equal(blockJson.blackoutTriggered, true);
  });

  await runCase('Official PK Chat Greetings, Localized Red Alerts & Auto-Mark-Read Clearing', () => {
    const dec25 = new Date('2026-12-25T09:00:00Z');
    const greetings = buildOfficialInboxGreetings({
      fullName: 'Prashanth',
      dob: '1998-12-25',
      now: dec25,
    });
    assert.ok(greetings.some((g) => g.occasion === 'birthday' && g.activeToday));
    assert.ok(greetings.some((g) => g.occasion === 'national_festival'));
    assert.ok(greetings.some((g) => g.occasion === 'christmas' && g.activeToday));
    assert.ok(greetings.some((g) => g.occasion === 'new_year'));
    assert.ok(greetings.some((g) => g.occasion === 'ramzan'));
    assert.ok(greetings.every((g) => g.founderName === 'Prashanth Keransiya'));
    assert.ok(
      greetings.every(
        (g) =>
          g.body.endsWith('Prashanth Keransiya Family') &&
          !/wife|own relative|சொந்த உறவினர்/i.test(g.body)
      )
    );
    assert.ok(greetings.every((g) => !/Prasanth/i.test(g.body)));

    const sampleAlert = {
      alertId: 'lk_cyclone_001',
      hazardType: 'cyclone' as const,
      title: 'Severe Tropical Cyclone Warning',
      officialSource: 'Department of Meteorology (Sri Lanka)',
      sourceUrl: 'https://meteo.gov.lk/',
      location: 'Colombo, Sri Lanka',
      severity: 'extreme' as const,
      issuedAt: '2026-12-25T08:00:00Z',
      status: 'active' as const,
      verifiedOfficial: true as const,
    };
    const tamilAlert = localizeRedAlert(sampleAlert, 'ta', 'Sri Lanka');
    assert.equal(tamilAlert.isRedAlert, true);
    assert.ok(tamilAlert.redAlertBadge.includes('சிவப்பு எச்சரிக்கை'));
    assert.ok(tamilAlert.localizedAdvice.includes('பாதுகாப்பு'));

    const sinhalaAlert = localizeRedAlert(sampleAlert, 'si', 'Sri Lanka');
    assert.ok(sinhalaAlert.redAlertBadge.includes('රතු අනතුරු'));

    const uid = 'audit_inbox_uid';
    const unreadBefore = computeUnreadOfficialInboxCount({
      uid,
      notifications: [
        { id: 'n1', category: 'security', title: 'Shield OK', body: 'Verified', read: false },
      ],
      disasterAlerts: [sampleAlert],
      greetings,
    });
    assert.ok(unreadBefore >= 3);

    markOfficialIdsRead(uid, [
      'n1',
      `disaster_${sampleAlert.alertId}`,
      ...greetings.map((g) => g.id),
    ]);
    const unreadAfter = computeUnreadOfficialInboxCount({
      uid,
      notifications: [
        { id: 'n1', category: 'security', title: 'Shield OK', body: 'Verified', read: false },
      ],
      disasterAlerts: [sampleAlert],
      greetings,
    });
    assert.equal(unreadAfter, 0);
  });

  await runCase('100% Government-Verified Disaster Filter Rejects Social Rumors & Verifies Official Feeds', async () => {
    assert.equal(
      isVerifiedOfficialDisasterAgency('USGS Earthquake Hazards Program', 'https://earthquake.usgs.gov/').verified,
      true
    );
    assert.equal(
      isVerifiedOfficialDisasterAgency('Department of Meteorology (Sri Lanka)', 'https://meteo.gov.lk/').verified,
      true
    );
    assert.equal(
      isVerifiedOfficialDisasterAgency('Viral Telegram Channel', 'https://t.me/fake_tsunami').verified,
      false
    );
    assert.equal(
      isVerifiedOfficialDisasterAgency('Twitter User Post', 'https://x.com/rumor123').verified,
      false
    );

    const rejectRes = await fetch('http://127.0.0.1:3000/api/disasters/verify-source', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        officialSource: 'Facebook Rumor Page',
        sourceUrl: 'https://facebook.com/fake-flood-alert',
      }),
    });
    assert.equal(rejectRes.status, 403);

    const acceptRes = await fetch('http://127.0.0.1:3000/api/disasters/verify-source', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        officialSource: 'NOAA National Weather Service',
        sourceUrl: 'https://api.weather.gov/alerts',
      }),
    });
    assert.equal(acceptRes.status, 200);
  });

  await runCase('Play Store Android Readiness: Offline Outbox Queuing, tel: Carrier Fallback & Honest UI Labels', () => {
    clearOfflineOutbox();
    assert.equal(getOfflineOutbox('user_outbox_1').length, 0);

    enqueueOfflineMessage({
      messageId: 'q_msg_1',
      chatId: 'chat_abc',
      chatType: 'direct',
      participantIds: ['user_outbox_1', 'user_peer_2'],
      senderId: 'user_outbox_1',
      senderName: 'Prashanth keransiya',
      senderLanguage: 'en',
      messageType: 'text',
      originalText: 'Queued while offline',
      e2eeEnabled: false,
      queuedAtIso: '2026-11-19T10:00:00Z',
    });
    // Re-enqueuing same ID deduplicates cleanly
    enqueueOfflineMessage({
      messageId: 'q_msg_1',
      chatId: 'chat_abc',
      chatType: 'direct',
      participantIds: ['user_outbox_1', 'user_peer_2'],
      senderId: 'user_outbox_1',
      senderName: 'Prashanth keransiya',
      senderLanguage: 'en',
      messageType: 'text',
      originalText: 'Queued while offline',
      e2eeEnabled: false,
      queuedAtIso: '2026-11-19T10:00:00Z',
    });
    const list = getOfflineOutbox('user_outbox_1');
    assert.equal(list.length, 1);

    const uiBubble = queuedRecordToChatMessage(list[0]);
    assert.equal(uiBubble.pendingOfflineSync, true);
    assert.equal(uiBubble.originalText, 'Queued while offline');

    removeOfflineOutboxItem('q_msg_1');
    assert.equal(getOfflineOutbox('user_outbox_1').length, 0);

    assert.equal(buildTelDialUri('+94 77-000-5678'), 'tel:+94770005678');
    assert.equal(buildTelDialUri('12'), null);

    const guardedFiles = [
      'src/components/CallsView.tsx',
      'src/components/SafetyAndDisasterView.tsx',
      'src/components/SettingsAndBillingView.tsx',
      'src/components/WazeNavigationModal.tsx',
      'src/components/ChatWorkspace.tsx',
      'src/components/EmergencySosIncomingOverlay.tsx',
      'src/components/ScreenNavigator.tsx',
      'server.ts',
    ];
    for (const file of guardedFiles) {
      const src = readFileSync(file, 'utf8');
      assert.equal(
        /Offline Satellite Compass|Satellite GPS|Zero-Data Continuity|Zero-Data Mode|Waze Navigation|Waze Turn|Waze-style|window\.open|window\.alert/.test(src),
        false,
        `Found unrealistic or disallowed pattern in ${file}`
      );
    }

    const callsSrc = readFileSync('src/components/CallsView.tsx', 'utf8');
    assert.equal(callsSrc.includes('ringTimerRef'), false, 'CallsView must not simulate remote answer via timer');
    assert.ok(callsSrc.includes('triggerCellularDialFallback'));

    const classSrc = readFileSync('src/components/ClassWhiteboardView.tsx', 'utf8');
    assert.equal(
      classSrc.includes("setClassCallStatusLabel('Connected');\n        return 'active';"),
      false,
      'ClassWhiteboardView must not simulate remote call connection via timer'
    );
    assert.ok(classSrc.includes('handleToggleClassMic'));
    assert.ok(classSrc.includes('handleLeaveClass'));
    assert.ok(classSrc.includes('startClassLoopbackTest'));
  });

  await runCase('Deep File/Virus Guard (Magic Bytes, 4-Hour Video Limits, Safe URLs)', () => {
    // Disguised executables and XSS payloads must be blocked by magic bytes
    assert.equal(
      inspectMagicBytesBuffer(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), {
        fileName: 'lecture.mp4',
        mimeType: 'video/mp4',
      }).safe,
      false
    );
    assert.equal(
      inspectMagicBytesBuffer(new Uint8Array([0x7f, 0x45, 0x4c, 0x46]), {
        fileName: 'notes.pdf',
        mimeType: 'application/pdf',
      }).safe,
      false
    );
    assert.equal(
      inspectMagicBytesBuffer(new TextEncoder().encode('#!/bin/sh\nrm -rf /'), {
        fileName: 'readme.txt',
        mimeType: 'text/plain',
      }).safe,
      false
    );
    assert.equal(
      inspectMagicBytesBuffer(new TextEncoder().encode('<html><script>alert(1)</script></html>'), {
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
      }).safe,
      false
    );
    assert.equal(
      inspectMagicBytesBuffer(new TextEncoder().encode('NOT_A_PDF_HEADER'), {
        fileName: 'invoice.pdf',
        mimeType: 'application/pdf',
      }).safe,
      false
    );

    // Valid magic headers pass cleanly
    assert.equal(
      inspectMagicBytesBuffer(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]), {
        fileName: 'class_recording.mp4',
        mimeType: 'video/mp4',
      }).safe,
      true
    );
    assert.equal(
      inspectMagicBytesBuffer(new TextEncoder().encode('%PDF-1.7\n...'), {
        fileName: 'syllabus.pdf',
        mimeType: 'application/pdf',
      }).safe,
      true
    );
    assert.equal(
      inspectMagicBytesBuffer(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), {
        fileName: 'board.png',
        mimeType: 'image/png',
      }).safe,
      true
    );
    assert.equal(
      inspectMagicBytesBuffer(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
      }).safe,
      true
    );

    // Size & duration policies (Up to 2 GB & 4 Hours for videos; 25 MB for docs; 0-byte blocked; double extension blocked)
    assert.equal(
      inspectAttachmentForMalware({
        fileName: '4hr_lecture.mp4',
        mimeType: 'video/mp4',
        sizeBytes: MAX_LARGE_VIDEO_BYTES,
        mediaCategory: 'video',
      }).safe,
      true
    );
    assert.equal(
      inspectAttachmentForMalware({
        fileName: 'oversize.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 30 * 1024 * 1024,
        mediaCategory: 'document',
      }).safe,
      false
    );
    assert.equal(
      inspectAttachmentForMalware({
        fileName: 'report.pdf.exe',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        mediaCategory: 'document',
      }).safe,
      false
    );
    assert.equal(
      inspectAttachmentForMalware({
        fileName: 'empty.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 0,
        mediaCategory: 'video',
      }).safe,
      false
    );

    assert.equal(validateVideoDurationSeconds(MAX_VIDEO_DURATION_SECONDS).valid, true);
    assert.equal(formatDurationClock(MAX_VIDEO_DURATION_SECONDS), '4h 00m 00s');
    assert.equal(validateVideoDurationSeconds(MAX_VIDEO_DURATION_SECONDS + 1).valid, false);

    // Safe media URL filtering
    assert.equal(isSafeMediaUrl('/api/media/file/med_abc12345'), true);
    assert.equal(isSafeMediaUrl('https://firebasestorage.googleapis.com/v0/b/app/o/vid.mp4'), true);
    assert.equal(isSafeMediaUrl('blob:http://localhost:3000/123-456'), true);
    assert.equal(isSafeMediaUrl('data:image/jpeg;base64,/9j/4AAQ'), true);
    assert.equal(isSafeMediaUrl('javascript:alert(1)'), false);
    assert.equal(isSafeMediaUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeMediaUrl('data:image/svg+xml,<svg onload=alert(1)>'), false);
  });

  await runCase('HTTP Chunked Media Upload, Range Streaming, Magic-Byte Rejection & Class Leave', async () => {
    const uid = 'audit_media_user_1';
    // 1. Reject dangerous filename at init
    const badInit = await fetch('http://127.0.0.1:3000/api/media/upload/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid,
        kind: 'doc',
        fileName: 'trojan.exe',
        mimeType: 'application/octet-stream',
        totalBytes: 512,
      }),
    });
    assert.equal(badInit.status, 400);

    // 2. Reject disguised MZ executable inside .mp4 chunk at offset 0
    const spoofInit = await fetch('http://127.0.0.1:3000/api/media/upload/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid,
        kind: 'vid',
        fileName: 'fake_video.mp4',
        mimeType: 'video/mp4',
        totalBytes: 16,
      }),
    });
    assert.equal(spoofInit.status, 200);
    const spoofSession = (await spoofInit.json()) as { uploadId: string; uploadToken: string };
    const mzPayload = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const spoofChunkRes = await fetch(
      `http://127.0.0.1:3000/api/media/upload/chunk?uploadId=${encodeURIComponent(spoofSession.uploadId)}&offset=0`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-upload-token': spoofSession.uploadToken,
        },
        body: mzPayload,
      }
    );
    assert.equal(spoofChunkRes.status, 400);

    // 3. Valid multi-chunk PDF upload + complete + HTTP Range streaming
    const chunkA = Buffer.from('%PDF-1.7\n1 0 obj\n', 'utf8');
    const chunkB = Buffer.from('<< /Type /Catalog >>\n%%EOF\n', 'utf8');
    const totalBytes = chunkA.length + chunkB.length;

    const initRes = await fetch('http://127.0.0.1:3000/api/media/upload/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid,
        kind: 'doc',
        fileName: 'syllabus_audit.pdf',
        mimeType: 'application/pdf',
        totalBytes,
      }),
    });
    assert.equal(initRes.status, 200);
    const session = (await initRes.json()) as { uploadId: string; uploadToken: string };

    const up1 = await fetch(
      `http://127.0.0.1:3000/api/media/upload/chunk?uploadId=${encodeURIComponent(session.uploadId)}&offset=0`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-upload-token': session.uploadToken,
        },
        body: chunkA,
      }
    );
    assert.equal(up1.status, 200);

    const up2 = await fetch(
      `http://127.0.0.1:3000/api/media/upload/chunk?uploadId=${encodeURIComponent(session.uploadId)}&offset=${chunkA.length}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-upload-token': session.uploadToken,
        },
        body: chunkB,
      }
    );
    assert.equal(up2.status, 200);

    const compRes = await fetch('http://127.0.0.1:3000/api/media/upload/complete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-upload-token': session.uploadToken,
      },
      body: JSON.stringify({ uploadId: session.uploadId }),
    });
    assert.equal(compRes.status, 200);
    const compJson = (await compRes.json()) as { mediaId: string; url: string; sizeBytes: number };
    assert.equal(compJson.sizeBytes, totalBytes);

    const fullFileRes = await fetch(`http://127.0.0.1:3000${compJson.url}`);
    assert.equal(fullFileRes.status, 200);
    assert.equal(fullFileRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(await fullFileRes.text(), `${chunkA.toString('utf8')}${chunkB.toString('utf8')}`);

    const rangeFileRes = await fetch(`http://127.0.0.1:3000${compJson.url}`, {
      headers: { Range: 'bytes=0-7' },
    });
    assert.equal(rangeFileRes.status, 206);
    assert.equal(await rangeFileRes.text(), '%PDF-1.7');

    // 4. Class leave endpoint cleanly removes participant
    const roomSlug = `pkc-leave-audit-${Date.now()}`;
    await fetch(`http://127.0.0.1:3000/api/class/${roomSlug}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid: 'student_leave_1',
        name: 'Audit Student',
        role: 'student',
        preferredLanguage: 'ta',
      }),
    });
    const leaveRes = await fetch(`http://127.0.0.1:3000/api/class/${roomSlug}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: 'student_leave_1' }),
    });
    assert.equal(leaveRes.status, 200);
    const leaveJson = (await leaveRes.json()) as { participants: Array<{ uid: string }> };
    assert.equal(leaveJson.participants.some((p) => p.uid === 'student_leave_1'), false);
  });

  await runCase('End-to-End Parity: Automated Greetings (Prashanth Keransiya), Locked Light-Blue UI, Camera Menu & Home SOS Geofence', async () => {
    for (const festivalTitle of ['Birthday 🎂', 'Christmas 🎄', 'National Independence Day 🕊️', 'Global New Year 🎆']) {
      const greetRes = await fetch(`${baseUrl}/api/greetings/ai-auto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          festivalTitle,
          languageCode: 'en',
          languageName: 'English',
          recipientName: 'Arun',
        }),
      });
      assert.equal(greetRes.status, 200);
      const greetJson = (await greetRes.json()) as { greetingText: string };
      assert.equal(/பிரசாந்த்\s+கிரன்சியா|பிரசாத்\s+கிரன்சியா|Prasanth|பிகேஜெட்|பார்டர்|wife|own relative|சொந்த உறவினர்/i.test(greetJson.greetingText), false);
      assert.ok(greetJson.greetingText.includes('Prashanth Keransiya Family'));
      assert.ok(/peace|happiness|blessing/i.test(greetJson.greetingText));
    }

    const navSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ScreenNavigator.tsx'), 'utf8');
    assert.equal(/Toggle Light and Dark Theme/.test(navSrc), false, 'Dark theme toggle must be removed');

    const statusSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/StatusUpdatesView.tsx'), 'utf8');
    const quickCamBlock = statusSrc.slice(statusSrc.indexOf('const onQuickCamera'), statusSrc.indexOf('window.addEventListener(\'pkchat-open-status-privacy\''));
    assert.equal(quickCamBlock.includes('galleryPhotoInputRef.current?.click()'), false);

    const ctxSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/PkChatContext.tsx'), 'utf8');
    assert.ok(ctxSrc.includes('pk_home_location_v1'));
    assert.ok(ctxSrc.includes('root.classList.remove(\'dark\')'));

    const settingsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SettingsAndBillingView.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatWorkspace.tsx'), 'utf8');
    assert.ok(settingsSrc.includes('Prashanth Keransiya'));
    assert.equal(/wife/i.test(settingsSrc), false);
    assert.ok(chatSrc.includes('PK Chat Official Broadcast · <span translate="no">Prashanth Keransiya</span>'));
    assert.equal(/wife/i.test(chatSrc), false);
    assert.ok(settingsSrc.includes('Light-Blue Frosted Glass (Locked Permanent)'));
    assert.equal(/Prasanth keransiya/i.test(settingsSrc), false);
  });

  await runCase('PK CHAT Signature Sound System: continuous looping incoming ringtone, distinct notification chime, IncomingCallOverlay & Settings controls', () => {
    const audioSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/audioTones.ts'), 'utf8');
    assert.ok(audioSrc.includes('RINGTONE_STATE_EVENT'));
    assert.ok(audioSrc.includes('RINGTONE_LOOP_INTERVAL_MS'));
    assert.ok(audioSrc.includes('playCrystalBellTone'));
    assert.ok(audioSrc.includes('emitRingtoneState'));
    // Preview defaults to continuous loop (shouldLoop = options?.loop !== false) with setInterval + stopRingingLoop cleanup
    assert.ok(audioSrc.includes('const shouldLoop = options?.loop !== false'));
    assert.ok(audioSrc.includes('activeRingInterval = setInterval'));

    const overlaySrc = fs.readFileSync(path.join(process.cwd(), 'src/components/IncomingCallOverlay.tsx'), 'utf8');
    assert.ok(overlaySrc.includes('startRingingLoop'));
    assert.ok(overlaySrc.includes('stopRingingLoop'));
    assert.ok(overlaySrc.includes('pkchat-simulate-incoming-call'));
    assert.ok(overlaySrc.includes('Answer'));
    assert.ok(overlaySrc.includes('Decline'));
    assert.ok(overlaySrc.includes('Mute Ring'));

    const navSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ScreenNavigator.tsx'), 'utf8');
    assert.ok(navSrc.includes('<IncomingCallOverlay />'));

    const settingsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SettingsAndBillingView.tsx'), 'utf8');
    assert.ok(settingsSrc.includes('Test Incoming Call'));
    assert.ok(settingsSrc.includes('Stop Ringtone'));
    assert.ok(settingsSrc.includes('Stop Loop'));
    assert.ok(settingsSrc.includes('Loop Preview'));
    assert.ok(settingsSrc.includes('if (isCallChannel) return;'));
  });

  await runCase('Country & Network Phone Matching (detectOperatingCountryContext & validatePhoneMatchesOperatingCountry)', () => {
    const lkCtx = detectOperatingCountryContext('Asia/Colombo', 'en-LK');
    assert.equal(lkCtx.countryCode, 'LK');
    assert.equal(lkCtx.dialCode, '+94');
    assert.equal(lkCtx.source, 'timezone');

    const validLk = validatePhoneMatchesOperatingCountry({
      rawPhone: '077 000 1234',
      selectedCountryCode: 'LK',
      selectedDialCode: '+94',
      operatingContext: lkCtx,
    });
    assert.equal(validLk.valid, true);
    assert.equal(validLk.e164, '+94770001234');

    const mismatchUkInLk = validatePhoneMatchesOperatingCountry({
      rawPhone: '7700900123',
      selectedCountryCode: 'GB',
      selectedDialCode: '+44',
      operatingContext: lkCtx,
    });
    assert.equal(mismatchUkInLk.valid, false);
    assert.ok(mismatchUkInLk.reason?.includes('+94'));

    const invalidLkFixed = validatePhoneMatchesOperatingCountry({
      rawPhone: '112345678',
      selectedCountryCode: 'LK',
      selectedDialCode: '+94',
      operatingContext: lkCtx,
    });
    assert.equal(invalidLkFixed.valid, false);

    const previewTestBypass = validatePhoneMatchesOperatingCountry({
      rawPhone: WEB_PREVIEW_TEST_PHONE,
      selectedCountryCode: 'US',
      selectedDialCode: '+1',
      operatingContext: detectOperatingCountryContext('America/New_York', 'en-US'),
    });
    assert.equal(previewTestBypass.valid, true);
  });

  await runCase('Sequential Onboarding, Immediate Old-User Camera Recovery, Instant Call Answer Handoff & VIP SOS Isolation', () => {
    const onboardingSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/OnboardingFlow.tsx'), 'utf8');
    assert.ok(onboardingSrc.includes('1. Gmail Login'));
    assert.ok(onboardingSrc.includes('2. Photo Verify'));
    assert.ok(onboardingSrc.includes('3. Country Phone'));
    assert.ok(onboardingSrc.includes('handleStep3OkNextToProfile'));
    assert.ok(onboardingSrc.includes('validatePhoneMatchesOperatingCountry'));
    assert.ok(onboardingSrc.includes('Old User · Open Camera &amp; Recover'));
    assert.ok(onboardingSrc.includes('handleStartEyeFaceCameraCheck'));

    const overlaySrc = fs.readFileSync(path.join(process.cwd(), 'src/components/IncomingCallOverlay.tsx'), 'utf8');
    assert.ok(overlaySrc.includes('__pkPendingAnsweredCall'));
    assert.ok(overlaySrc.includes('pkchat-call-answered'));
    // Must navigate immediately without blocking on updateCallStatus
    const answerBlock = overlaySrc.slice(overlaySrc.indexOf('const handleAnswer'), overlaySrc.indexOf('const handleDecline'));
    assert.equal(answerBlock.includes('await updateCallStatus'), false);

    const callsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');
    assert.ok(callsSrc.includes('applyAnsweredCallHandoff'));
    assert.ok(callsSrc.includes('pkchat-call-answered'));
    assert.ok(callsSrc.includes('Local Mic/Cam Test'));
    assert.ok(callsSrc.includes("conn?.addEventListener?.('change', evaluateConnection)"));

    const secOverlaySrc = fs.readFileSync(path.join(process.cwd(), 'src/components/GlobalSecurityOverlay.tsx'), 'utf8');
    assert.equal(/>Reconnecting\.\.\.</.test(secOverlaySrc), false);

    const ctxSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/PkChatContext.tsx'), 'utf8');
    assert.ok(ctxSrc.includes('pk_seq_onboarding_done_'));
    assert.ok(ctxSrc.includes('isVipFounderFreeNumber(contact.phone)'));
    assert.ok(ctxSrc.includes('!isVipFounderFreeNumber(ec.phone)'));
    assert.ok(ctxSrc.includes('VIP Founder numbers are reserved strictly for Subscription Free Access and cannot be used as SOS contacts.'));
  });

  await runCase('Live Video Call Translation HUD & Continuous Speech Pipeline Verification', () => {
    const callsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');
    assert.ok(callsSrc.includes('Live Call Translation HUD'));
    assert.ok(callsSrc.includes('showCaptionsInOverlay'));
    assert.ok(callsSrc.includes('keepListeningRef'));
    assert.ok(callsSrc.includes('startContinuousSpeechRecognition'));
    assert.ok(callsSrc.includes('stopContinuousSpeechRecognition'));
    assert.ok(callsSrc.includes('Local Mic/Cam Test'));
    assert.ok(callsSrc.includes('Voice ON'));
    assert.ok(callsSrc.includes('Captions'));
    // Must allow live translation captions and voice playback during video calls without halting MediaStream
    assert.ok(callsSrc.includes("handoff.callType === 'video'") && callsSrc.includes('isVideo'));
  });

  await runCase('100% Light-Blue Frosted Glass UI, Strict English Founder Name & Zero Obsolete Branding', () => {
    const filesToAudit = [
      'index.html',
      'src/index.css',
      'src/components/ScreenNavigator.tsx',
      'src/components/CallsView.tsx',
      'src/components/OnboardingFlow.tsx',
      'src/components/SettingsAndBillingView.tsx',
      'src/components/ChatWorkspace.tsx',
      'src/components/StatusUpdatesView.tsx',
      'src/components/SafetyAndDisasterView.tsx',
      'src/components/AdminDashboardView.tsx',
    ];

    const whatsappGreenAllowed = new Set([
      'src/components/CallsView.tsx',
      'src/components/ChatWorkspace.tsx',
      'src/components/StatusUpdatesView.tsx',
    ]);
    for (const relPath of filesToAudit) {
      const content = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      // Must preserve PK CHAT light-blue frosted glass / sky palette
      assert.ok(
        content.includes('backdrop-blur') ||
          content.includes('backdrop-filter: blur') ||
          content.includes('#dff3ff') ||
          content.includes('#d7efff') ||
          content.includes('#e3f3ff') ||
          content.includes('#dff1ff') ||
          content.includes('#e0f2fe') ||
          content.includes('#d2ebff'),
        `${relPath} must use PK CHAT light-blue frosted glass tokens`
      );
      // Must NOT override with opaque plain white page shells (and non-WhatsApp views avoid WhatsApp green hexes)
      assert.equal(content.includes('bg-slate-50 dark:bg-slate-950'), false, `${relPath} has opaque slate-50 shell`);
      assert.equal(content.includes('via-white'), false, `${relPath} has via-white gradient override`);
      assert.equal(/Zoom Class/i.test(content), false, `${relPath} has obsolete Zoom Class label`);
      if (!whatsappGreenAllowed.has(relPath)) {
        assert.equal(content.includes('#075E54'), false, `${relPath} has WhatsApp dark green hex`);
        assert.equal(content.includes('#25D366'), false, `${relPath} has WhatsApp green hex`);
      }
      assert.equal(content.includes('Prasanth'), false, `${relPath} has misspelled Prasanth`);
    }

    const inboxEngineSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/officialInboxEngine.ts'), 'utf8');
    const i18nSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/i18n.tsx'), 'utf8');
    const constantsSrc = fs.readFileSync(path.join(process.cwd(), 'src/data/constants.ts'), 'utf8');
    assert.ok(inboxEngineSrc.includes('Prashanth Keransiya Family'));
    assert.equal(inboxEngineSrc.includes('சொந்த உறவினர்'), false);
    assert.equal(/own relative/i.test(inboxEngineSrc), false);
    assert.ok(i18nSrc.includes("FOUNDER_CANONICAL_NAME = 'Prashanth Keransiya'"));
    assert.equal(constantsSrc.includes('Prasanth'), false);
    assert.equal(constantsSrc.includes('பிகேஜெட்'), false);
  });

  await runCase('100% WhatsApp Experience, Settings Directory (Account/Privacy/Chats/Notifications/Storage/Help) & VIP Rules', () => {
    const chatSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatWorkspace.tsx'), 'utf8');
    assert.ok(chatSrc.includes('Neengal saptirgala'));
    assert.ok(chatSrc.includes('CheckCheck'));
    assert.ok(chatSrc.includes('MediaRecorder'));
    assert.ok(chatSrc.includes('uploadChatMediaFile'));

    const settingsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SettingsAndBillingView.tsx'), 'utf8');
    assert.ok(settingsSrc.includes('Account (Profile, Country Phone, DOB & Face/Eye Recovery)'));
    assert.ok(settingsSrc.includes('Privacy (Last seen, Profile photo, About, Status exclusion & Blocked)'));
    assert.ok(settingsSrc.includes('Chats (Dynamic Backgrounds, Bubble Color & History)'));
    assert.ok(settingsSrc.includes('Notifications & Ringtones'));
    assert.ok(settingsSrc.includes('Storage & Data (Usage, Data Saver & Security Logs)'));
    assert.ok(settingsSrc.includes('Storage &amp; Data Manager'));
    assert.ok(settingsSrc.includes('Help (Help Center, App Stores & Contact Us)'));
    assert.equal(/Toggle Dark Mode|Enable Dark Mode/i.test(settingsSrc), false);

    assert.equal(STANDARD_FREE_TRIAL_DAYS, 365);
    assert.equal(STANDARD_ANNUAL_PRICE_USD, 5);
    assert.equal(isVipFounderFreeNumber('+94770001234'), false);
    assert.equal(hasFreeVipStatusAndAdAccess('+94770001234'), false);
  });

  await runCase('PK Live Class Speaker/Grid View, Beauty Filter, Host Controls UI & /api/class/:roomId/host-action API', async () => {
    const classSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ClassWhiteboardView.tsx'), 'utf8');
    assert.ok(classSrc.includes('Grid View'));
    assert.ok(classSrc.includes('Speaker View'));
    assert.ok(classSrc.includes('Beauty '));
    assert.ok(classSrc.includes('Host Controls'));
    assert.ok(classSrc.includes('Mute All'));
    assert.ok(classSrc.includes('Lower Hands'));
    assert.ok(classSrc.includes('End Class'));

    const createRes = await fetch(`${baseUrl}/api/class/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Host Control Verification Room',
        hostUid: 'host_u1',
        hostName: 'Teacher Host',
        teacherLanguage: 'en',
      }),
    });
    assert.equal(createRes.status, 200);
    const created = (await createRes.json()) as { roomId: string; hostAccessToken: string };
    assert.ok(created.hostAccessToken);

    // Join a student with raised hand
    await fetch(`${baseUrl}/api/class/${created.roomId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: 'stu_1', name: 'Student One', role: 'student', preferredLanguage: 'ta' }),
    });
    await fetch(`${baseUrl}/api/class/${created.roomId}/hand`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: 'stu_1', handRaised: true }),
    });

    // Non-host request must fail with 403
    const unauthHostRes = await fetch(`${baseUrl}/api/class/${created.roomId}/host-action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'mute_all' }),
    });
    assert.equal(unauthHostRes.status, 403);

    // Authorized host can mute all, lower all hands, remove participant, and end class
    const muteRes = await fetch(`${baseUrl}/api/class/${created.roomId}/host-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-class-host-token': created.hostAccessToken,
      },
      body: JSON.stringify({ action: 'mute_all' }),
    });
    assert.equal(muteRes.status, 200);
    const muteJson = (await muteRes.json()) as { participants: Array<{ uid: string; muted?: boolean }> };
    assert.equal(muteJson.participants.find((p) => p.uid === 'stu_1')?.muted, true);

    const lowerRes = await fetch(`${baseUrl}/api/class/${created.roomId}/host-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-class-host-token': created.hostAccessToken,
      },
      body: JSON.stringify({ action: 'lower_all_hands' }),
    });
    assert.equal(lowerRes.status, 200);
    const lowerJson = (await lowerRes.json()) as { participants: Array<{ uid: string; handRaised: boolean }> };
    assert.equal(lowerJson.participants.find((p) => p.uid === 'stu_1')?.handRaised, false);

    const endRes = await fetch(`${baseUrl}/api/class/${created.roomId}/host-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-class-host-token': created.hostAccessToken,
      },
      body: JSON.stringify({ action: 'end_class' }),
    });
    assert.equal(endRes.status, 200);
  });

  await runCase('Real-Time Video Call Screen Sharing (getDisplayMedia, Iframe Preview Fallback, Camera Restore & Active Controls)', () => {
    const callsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');
    assert.ok(callsSrc.includes('getDisplayMedia'));
    assert.ok(callsSrc.includes('audio: true'));
    assert.ok(callsSrc.includes('createFallbackScreenShareStream'));
    assert.ok(callsSrc.includes('You are sharing your screen'));
    assert.ok(callsSrc.includes('Stop Sharing'));
    assert.ok(callsSrc.includes('Share Screen'));
    assert.ok(callsSrc.includes('handleStopScreenShare'));
    assert.ok(callsSrc.includes('replaceTrack'));
    assert.ok(callsSrc.includes('handleToggleVideoCamera'));
    assert.ok(callsSrc.includes('beautyFilterEnabled'));
  });

  await runCase('Sponsored Business Ads Engine & Google Play Billing Config (90d trial, $10/yr, $5/$10 Pay-at-Publish & $100/yr Unlimited)', () => {
    assert.equal(GOOGLE_PLAY_BILLING_CONFIG.generalSubscription.trialDays, 90);
    assert.equal(GOOGLE_PLAY_BILLING_CONFIG.generalSubscription.priceUsd, 10);
    assert.equal(GOOGLE_PLAY_BILLING_CONFIG.adTiers.small.priceUsd, 5);
    assert.equal(GOOGLE_PLAY_BILLING_CONFIG.adTiers.large.priceUsd, 10);
    assert.equal(GOOGLE_PLAY_BILLING_CONFIG.unlimitedPackage.priceUsd, 100);
    assert.equal(GOOGLE_PLAY_BILLING_CONFIG.billingLibraryVersion, '8.0.0');

    const unsafe = preScreenAdContentSafety({
      businessName: 'Bad Co',
      category: 'Retail',
      title: 'Buy illegal firearm',
      description: 'Quick phishing kit available today',
    });
    assert.equal(unsafe.safe, false);

    const safe = preScreenAdContentSafety({
      businessName: 'Kandy Fresh Tea',
      category: 'Food & Bakery',
      title: 'Fresh Ceylon Loose Leaf',
      description: 'Same-day local shop tea pack delivery across Kandy.',
    });
    assert.equal(safe.safe, true);

    assert.equal(
      classifyAdScaleDeterministic({
        title: 'Local Bakery Cupcakes',
        description: 'Warm cupcakes daily.',
        mediaType: 'image',
        targetCountry: 'Sri Lanka',
      }),
      'small'
    );
    assert.equal(
      classifyAdScaleDeterministic({
        title: 'Nationwide Wholesale Distributor',
        description: 'Global franchise supply chain campaign.',
        mediaType: 'video',
        durationSeconds: 40,
        targetCountry: 'Global',
        enableLiveClass: true,
      }),
      'large'
    );

    const filtered = filterPublicAdsForViewer({
      ads: [
        {
          adId: 'a1',
          businessId: 'b1',
          sellerUid: 's_ok',
          businessName: 'Lanka Craft',
          category: 'Fashion & Crafts',
          title: 'Handloom Sarees',
          description: 'Traditional weave.',
          mediaType: 'image',
          mediaUrl: 'data:image/jpeg;base64,/9j/',
          mediaMimeType: 'image/jpeg',
          durationSeconds: 0,
          targetCountry: 'Sri Lanka',
          targetLanguage: 'Tamil',
          adScale: 'small',
          pricePaidUsd: 5,
          playBillingSku: 'pk_ad_small_5usd',
          billingTokenMasked: 'gpb_***1234',
          selfieVerified: true,
          enableDirectCall: true,
          enableLiveClass: false,
          status: 'active',
          reportCount: 0,
          underReviewThreshold: 15,
          aiModerationSummary: 'Approved safety check',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        {
          adId: 'a2',
          businessId: 'b2',
          sellerUid: 's_blocked',
          businessName: 'Blocked Seller',
          category: 'Retail & Local Shop',
          title: 'Should Hide',
          description: 'Blocked by viewer.',
          mediaType: 'image',
          mediaUrl: 'data:image/jpeg;base64,/9j/',
          mediaMimeType: 'image/jpeg',
          durationSeconds: 0,
          targetCountry: 'Sri Lanka',
          targetLanguage: 'Tamil',
          adScale: 'small',
          pricePaidUsd: 5,
          playBillingSku: 'pk_ad_small_5usd',
          billingTokenMasked: 'gpb_***9999',
          selfieVerified: true,
          enableDirectCall: true,
          enableLiveClass: false,
          status: 'active',
          reportCount: 0,
          underReviewThreshold: 15,
          aiModerationSummary: 'Approved safety check',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      country: 'Sri Lanka',
      language: 'Tamil',
      blockedSellerUids: ['s_blocked'],
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].adId, 'a1');
  });

  await runCase('HTTP E2E /api/ads/* Lifecycle (Selfie Gate, Pay-at-Publish, Private 1-to-1 Order & Anti-False-Report Shield)', async () => {
    const cfgRes = await fetch(`${baseUrl}/api/ads/config`);
    assert.equal(cfgRes.status, 200);
    const cfgJson = (await cfgRes.json()) as {
      smallAdPriceUsd: number;
      largeAdPriceUsd: number;
      annualProPriceUsd: number;
      freeTrialDays: number;
    };
    assert.equal(cfgJson.smallAdPriceUsd, 5);
    assert.equal(cfgJson.largeAdPriceUsd, 10);
    assert.equal(cfgJson.annualProPriceUsd, 10);
    assert.equal(cfgJson.freeTrialDays, 90);

    const sellerUid = `e2e_seller_${Date.now()}`;
    const buyerUid = `e2e_buyer_${Date.now()}`;

    // Save business profile ($0 setup) with private contact details
    const profRes = await fetch(`${baseUrl}/api/ads/business-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerUid: sellerUid,
        businessName: 'Jaffna Spice Basket',
        category: 'Food & Bakery',
        country: 'Sri Lanka',
        countryCode: 'LK',
        primaryLanguage: 'Tamil',
        privatePhone: '+94775551234',
        privateEmail: 'spice.private@example.com',
      }),
    });
    assert.equal(profRes.status, 200);

    // 1) Missing selfie must block publish with 403
    const unverifiedPub = await fetch(`${baseUrl}/api/ads/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerUid,
        businessName: 'Jaffna Spice Basket',
        category: 'Food & Bakery',
        title: 'Organic Curry Pack',
        description: 'Fresh roasted spice blend.',
        mediaType: 'image',
        mediaUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/',
        targetCountry: 'Sri Lanka',
        targetLanguage: 'Tamil',
        playBillingPurchaseToken: 'gpb_valid_token_9988',
      }),
    });
    assert.equal(unverifiedPub.status, 403);

    // 2) Verify live selfie (at least 24 decoded bytes)
    const sampleImgB64 = Buffer.from('PKCHAT-VERIFIED-LIVE-SELFIE-TEST-FRAME-BYTES-123456').toString('base64');
    const selfieRes = await fetch(`${baseUrl}/api/ads/verify-selfie`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerUid: sellerUid,
        selfieDataUrl: `data:image/jpeg;base64,${sampleImgB64}`,
        phoneNumber: '+94775551234',
        email: 'spice.private@example.com',
      }),
    });
    assert.equal(selfieRes.status, 200);
    const selfieJson = (await selfieRes.json()) as { verified: boolean };
    assert.equal(selfieJson.verified, true);

    // 3) Unsafe content rejected with 400
    const unsafePub = await fetch(`${baseUrl}/api/ads/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerUid,
        businessName: 'Jaffna Spice Basket',
        title: 'Buy illegal firearm bundle',
        description: 'Carding phishing kit inside.',
        mediaType: 'image',
        mediaUrl: `data:image/jpeg;base64,${sampleImgB64}`,
        playBillingPurchaseToken: 'gpb_valid_token_9988',
      }),
    });
    assert.equal(unsafePub.status, 400);

    // 4) Missing Google Play Billing token rejected with 402
    const unpaidPub = await fetch(`${baseUrl}/api/ads/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerUid,
        businessName: 'Jaffna Spice Basket',
        category: 'Food & Bakery',
        title: 'Fresh Jaffna Curry Powder',
        description: 'Pure sun-dried masala packed daily in Jaffna.',
        mediaType: 'image',
        mediaUrl: `data:image/jpeg;base64,${sampleImgB64}`,
        targetCountry: 'Sri Lanka',
        targetLanguage: 'Tamil',
      }),
    });
    assert.equal(unpaidPub.status, 402);

    // 5) Valid publish succeeds with $5 Small tier & never leaks privatePhone/privateEmail
    const validPub = await fetch(`${baseUrl}/api/ads/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerUid,
        businessName: 'Jaffna Spice Basket',
        category: 'Food & Bakery',
        title: 'Fresh Jaffna Curry Powder',
        description: 'Pure sun-dried masala packed daily in Jaffna.',
        mediaType: 'image',
        mediaUrl: `data:image/jpeg;base64,${sampleImgB64}`,
        targetCountry: 'Sri Lanka',
        targetLanguage: 'Tamil',
        playBillingPurchaseToken: 'gpb_small_paid_token_123456',
      }),
    });
    assert.equal(validPub.status, 200);
    const pubJson = (await validPub.json()) as {
      ad: { adId: string; pricePaidUsd: number; adScale: string };
    };
    assert.equal(pubJson.ad.adScale, 'small');
    assert.equal(pubJson.ad.pricePaidUsd, 5);
    const pubRaw = JSON.stringify(pubJson);
    assert.equal(pubRaw.includes('+94775551234'), false);
    assert.equal(pubRaw.includes('spice.private@example.com'), false);

    // 6) Public listing query respects country/language & hides private contacts
    const publicRes = await fetch(
      `${baseUrl}/api/ads/public?country=Sri%20Lanka&language=Tamil&page=1&pageSize=10`
    );
    assert.equal(publicRes.status, 200);
    const publicText = await publicRes.text();
    assert.ok(publicText.includes(pubJson.ad.adId));
    assert.equal(publicText.includes('+94775551234'), false);
    assert.equal(publicText.includes('spice.private@example.com'), false);

    // 7) 1-to-1 private request + $0 FREE Product Received confirmation
    const reqRes = await fetch(`${baseUrl}/api/ads/${pubJson.ad.adId}/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        buyerUid,
        buyerName: 'Kumaran',
        fulfillmentType: 'deliver_to_location',
        deliveryNote: 'Deliver near Town Hall',
        buyerLocation: { latitude: 9.6615, longitude: 80.0255, displayAddress: 'Jaffna' },
      }),
    });
    assert.equal(reqRes.status, 200);
    const reqJson = (await reqRes.json()) as {
      request: { requestId: string; feeUsd: number; status: string };
    };
    assert.equal(reqJson.request.feeUsd, 0);
    assert.equal(reqJson.request.status, 'requested');

    const rcvRes = await fetch(`${baseUrl}/api/ads/requests/${reqJson.request.requestId}/received`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ buyerUid }),
    });
    assert.equal(rcvRes.status, 200);
    const rcvJson = (await rcvRes.json()) as { request: { status: string; feeUsd: number }; feeUsd: number };
    assert.equal(rcvJson.request.status, 'received');
    assert.equal(rcvJson.feeUsd, 0);

    // 8) Anti-False-Report Protection: 16 reports transition ad to 'under_review', NEVER auto-ban
    let lastReportStatus = '';
    let autoBanPrevented = false;
    for (let i = 0; i < 16; i += 1) {
      const repRes = await fetch(`${baseUrl}/api/ads/${pubJson.ad.adId}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reporterUid: `mass_reporter_${i}`,
          category: 'spam_misleading',
          reason: 'Competitor false report wave',
        }),
      });
      assert.equal(repRes.status, 200);
      const repJson = (await repRes.json()) as { adStatus: string; autoBanPrevented: boolean };
      lastReportStatus = repJson.adStatus;
      autoBanPrevented = repJson.autoBanPrevented;
    }
    assert.equal(lastReportStatus, 'under_review');
    assert.equal(autoBanPrevented, true);

    // Dismissing false reports restores ad cleanly to 'active'
    const dismissRes = await fetch(`${baseUrl}/api/ads/${pubJson.ad.adId}/verify-violation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmedViolation: false }),
    });
    assert.equal(dismissRes.status, 200);
    const dismissJson = (await dismissRes.json()) as { ad: { status: string; reportCount: number } };
    assert.equal(dismissJson.ad.status, 'active');
    assert.equal(dismissJson.ad.reportCount, 0);

    // Confirming violation suspends ad and issues formal ViolationWarningNotice
    const suspendRes = await fetch(`${baseUrl}/api/ads/${pubJson.ad.adId}/verify-violation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirmedViolation: true,
        violationCategory: 'prohibited_scam',
        evidenceSummary: 'Verified test suspension proof.',
      }),
    });
    assert.equal(suspendRes.status, 200);
    const suspendJson = (await suspendRes.json()) as {
      ad: { status: string };
      warningNotice: { actionTaken: string } | null;
    };
    assert.equal(suspendJson.ad.status, 'suspended');
    assert.equal(suspendJson.warningNotice?.actionTaken, 'suspended');

    const warnRes = await fetch(`${baseUrl}/api/ads/warnings/${sellerUid}`);
    assert.equal(warnRes.status, 200);
    const warnJson = (await warnRes.json()) as { warnings: Array<{ adId: string }> };
    assert.ok(warnJson.warnings.some((w) => w.adId === pubJson.ad.adId));
  });

  await runCase('Unique PK Chat Audio/Ringtone System & 45s Missed Call Timeout Cleanup', () => {
    assert.equal(DEFAULT_RING_TIMEOUT_MS, 45_000);
    const audioSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/audioTones.ts'), 'utf8');
    const incomingSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/IncomingCallOverlay.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');

    assert.ok(audioSrc.includes('installAudioGestureUnlock'));
    assert.ok(audioSrc.includes('runWhenAudioResumed'));
    assert.ok(audioSrc.includes('RINGTONE_LOOP_INTERVAL_MS = 2900'));
    assert.ok(audioSrc.includes('DEFAULT_RING_TIMEOUT_MS = 45_000'));

    assert.ok(incomingSrc.includes('DEFAULT_RING_TIMEOUT_MS'));
    assert.ok(incomingSrc.includes('sanitizeIncomingDisplayName'));
    assert.ok(incomingSrc.includes('callerPhone'));

    assert.ok(callsSrc.includes('DEFAULT_RING_TIMEOUT_MS'));
    assert.ok(callsSrc.includes('sanitizeCallLabel'));
    assert.ok(callsSrc.includes('handoff.callerPhone'));
  });

  await runCase('Clean OTP-Free Onboarding (Gmail Name + Live Camera + OK/Next) & Phone-Number Calling Routing', () => {
    const typesSrc = fs.readFileSync(path.join(process.cwd(), 'src/types/pkchat.ts'), 'utf8');
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    const onboardingSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/OnboardingFlow.tsx'), 'utf8');
    const ctxSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/PkChatContext.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');

    assert.equal(typesSrc.includes("'otp_verify'"), false);
    assert.equal(typesSrc.includes("'country_select'"), false);
    assert.equal(appSrc.includes("'otp_verify'"), false);
    assert.equal(appSrc.includes("'country_select'"), false);
    assert.equal(onboardingSrc.includes("'otp_verify'"), false);
    assert.equal(onboardingSrc.includes("'country_select'"), false);
    assert.equal(ctxSrc.includes("'otp_verify'"), false);

    // Gmail name must bind directly to editable fullName without quickNameInput snap-back
    assert.equal(onboardingSrc.includes('quickNameInput'), false);
    assert.ok(onboardingSrc.includes('handleStep3OkNextToProfile'));
    assert.ok(onboardingSrc.includes('OK / Next'));
    assert.ok(ctxSrc.includes('callerPhone'));
    assert.ok(ctxSrc.includes('targetPhone'));

    // Contact call button must never pass contact.country as the dialed number
    assert.equal(callsSrc.includes('number: contact.country'), false);
  });

  await runCase('Soft Musical PK Chat Audio Engine, Play-Billing-Only UI & Zero-Name 4-VIP Security Check', () => {
    const audioSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/audioTones.ts'), 'utf8');
    const billingSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/subscriptionBilling.ts'), 'utf8');
    const settingsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SettingsAndBillingView.tsx'), 'utf8');
    const storeModalSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/StoreDownloadModal.tsx'), 'utf8');
    const incomingSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/IncomingCallOverlay.tsx'), 'utf8');

    // Sole default ringtone asset (pk_full_ringtone.mp3) wired in audio engine & IncomingCallOverlay
    assert.ok(audioSrc.includes('PK_FULL_RINGTONE_URL'));
    assert.ok(audioSrc.includes('PK_PROVIDED_RINGTONE_FALLBACK_URL'));
    assert.ok(audioSrc.includes('playPrimaryDefaultNotificationFile'));
    assert.ok(incomingSrc.includes('pk_full_ringtone.mp3'));

    // Zero hardcoded VIP phone numbers or names
    const vipSubBlock = billingSrc.slice(0, 750);
    assert.equal(vipSubBlock.includes('VIP_FOUNDER_FREE_ACCESS_NUMBERS = []'), true);
    assert.equal(/Prashanth|Wife|Nithya|Priya|Kamal/i.test(vipSubBlock), false);

    // Strictly Google Play Store Billing ONLY in billing UI & payout modal
    assert.equal(settingsSrc.includes('apple_iap_test'), false);
    assert.equal(settingsSrc.includes('test_mode_gateway'), false);
    assert.equal(storeModalSrc.includes('Stripe'), false);
    assert.equal(storeModalSrc.includes('Apple App Store'), false);
  });

  await runCase('HTTP E2E $100/yr Unlimited Ads, 4th VIP $0 Ads, Multi-Country/All Country Targeting & Explicit Content Shield', async () => {
    const sampleImgB64 = Buffer.from('PKCHAT-UNLIMITED-ADS-TEST-IMAGE-BYTES-987654321').toString('base64');

    // 1) Explicit sexual content blocked across securityShield + /api/ads/business-profile + /api/ads/publish
    const badText = detectExplicitSexualContent('Hot hardcore porn escort xxx service available now');
    assert.equal(badText.safe, false);
    const badTamilText = detectExplicitSexualContent('சூடான செக்ஸ் வீடியோ call');
    assert.equal(badTamilText.safe, false);

    const sellerUnlimUid = `e2e_unlim_${Date.now()}`;
    const badBizProfRes = await fetch(`${baseUrl}/api/ads/business-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerUid: sellerUnlimUid,
        businessName: 'XXX Escort Hub',
        category: 'Services',
      }),
    });
    assert.equal(badBizProfRes.status, 400);

    // 2) Valid business profile + selfie + $100/yr Unlimited Ads activation
    await fetch(`${baseUrl}/api/ads/business-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerUid: sellerUnlimUid,
        businessName: 'Ceylon Exports Hub',
        category: 'Services',
        country: 'Sri Lanka',
        primaryLanguage: 'English',
      }),
    });
    await fetch(`${baseUrl}/api/ads/verify-selfie`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerUid: sellerUnlimUid,
        selfieDataUrl: `data:image/jpeg;base64,${sampleImgB64}`,
      }),
    });

    // Reject explicit sexual ad copy even with token
    const badAdRes = await fetch(`${baseUrl}/api/ads/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerUid: sellerUnlimUid,
        businessName: 'Ceylon Exports Hub',
        category: 'Services',
        title: 'Nude Cam Girl OnlyFans Promo',
        description: 'Live adult sexting service.',
        mediaType: 'image',
        mediaUrl: `data:image/jpeg;base64,${sampleImgB64}`,
        playBillingPurchaseToken: 'gpb_token_should_fail_safety',
      }),
    });
    assert.equal(badAdRes.status, 400);

    // Activate $100/yr Unlimited Pass
    const unlimActRes = await fetch(`${baseUrl}/api/ads/unlimited/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uid: sellerUnlimUid,
        playBillingPurchaseToken: 'gpb_100usd_annual_token_abc123',
      }),
    });
    assert.equal(unlimActRes.status, 200);
    const unlimJson = (await unlimActRes.json()) as {
      active: boolean;
      vipFree: boolean;
      pricePaidUsd: number;
      sku: string;
    };
    assert.equal(unlimJson.active, true);
    assert.equal(unlimJson.vipFree, false);
    assert.equal(unlimJson.pricePaidUsd, 100);
    assert.equal(unlimJson.sku, 'pk_ad_unlimited_100usd');

    // Publish without individual token using active Unlimited Pass + All Country targeting
    const unlimPubRes = await fetch(`${baseUrl}/api/ads/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerUid: sellerUnlimUid,
        businessName: 'Ceylon Exports Hub',
        category: 'Services',
        title: 'Global Spice Air Freight',
        description: 'Direct air shipping from Colombo to all countries.',
        mediaType: 'image',
        mediaUrl: `data:image/jpeg;base64,${sampleImgB64}`,
        targetCountry: 'All Country',
        targetCountries: ['All Country'],
        targetLanguage: 'English',
      }),
    });
    assert.equal(unlimPubRes.status, 200);
    const unlimPubJson = (await unlimPubRes.json()) as {
      ad: { adId: string; pricePaidUsd: number; targetCountry: string; targetCountries?: string[] };
    };
    assert.equal(unlimPubJson.ad.pricePaidUsd, 0);
    assert.deepEqual(unlimPubJson.ad.targetCountries, ['All Country']);

    // Publish second multi-country ad via Google Play Billing checkout ($5 single ad status)
    const stdSellerUid = `e2e_std_${Date.now()}`;
    await fetch(`${baseUrl}/api/ads/business-profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerUid: stdSellerUid,
        businessName: 'Lanka Digital Academy',
        category: 'Education & Coaching',
        country: 'Sri Lanka',
        privatePhone: '+94770001111',
        privateEmail: 'academy@example.com',
      }),
    });
    await fetch(`${baseUrl}/api/ads/verify-selfie`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ownerUid: stdSellerUid,
        selfieDataUrl: `data:image/jpeg;base64,${sampleImgB64}`,
        phoneNumber: '+94770001111',
        email: 'academy@example.com',
      }),
    });
    const vipPubRes = await fetch(`${baseUrl}/api/ads/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerUid: stdSellerUid,
        sellerPhone: '+94770001111',
        sellerEmail: 'academy@example.com',
        businessName: 'Lanka Digital Academy',
        category: 'Education & Coaching',
        title: '130-Language Spoken Workshop',
        description: 'Live interactive class across South Asia & Europe.',
        mediaType: 'video',
        durationSeconds: 30,
        mediaUrl: `data:image/jpeg;base64,${sampleImgB64}`,
        targetCountry: 'Sri Lanka',
        targetCountries: ['Sri Lanka', 'India', 'United Kingdom'],
        targetLanguage: 'English',
        packageSelection: 'single_5usd',
        playBillingPurchaseToken: `gpb_single_${Date.now()}`,
        playBillingSku: 'pk_ad_single_5usd',
        amountUsd: 5,
      }),
    });
    assert.equal(vipPubRes.status, 200);
    const vipPubJson = (await vipPubRes.json()) as {
      ad: { adId: string; pricePaidUsd: number; playBillingSku: string; targetCountries?: string[] };
    };
    assert.equal(vipPubJson.ad.pricePaidUsd, 5);
    assert.equal(vipPubJson.ad.playBillingSku, 'pk_ad_single_5usd');
    assert.deepEqual(vipPubJson.ad.targetCountries, ['Sri Lanka', 'India', 'United Kingdom']);

    // Multi-country & All Country query check for Japan viewer
    const japanRes = await fetch(`${baseUrl}/api/ads/public?country=Japan&language=English&page=1&pageSize=20`);
    assert.equal(japanRes.status, 200);
    const japanText = await japanRes.text();
    assert.ok(japanText.includes(unlimPubJson.ad.adId), 'All Country ad must appear in Japan feed');

    // Status-style seller gallery grouping & formatting helpers
    assert.deepEqual(normalizeTargetCountries('Sri Lanka', ['Sri Lanka', 'India']), ['Sri Lanka', 'India']);
    assert.equal(formatTargetCountriesLabel({ targetCountry: 'All Country', targetCountries: ['All Country'] }), 'All Country');
    const sameSeller = getAdsBySameSeller(
      [
        Object.assign({}, unlimPubJson.ad, { sellerUid: sellerUnlimUid }),
        Object.assign({}, vipPubJson.ad, { sellerUid: stdSellerUid }),
      ] as unknown as Parameters<typeof getAdsBySameSeller>[0],
      sellerUnlimUid
    );
    assert.equal(sameSeller.length, 1);
    assert.equal(sameSeller[0].adId, unlimPubJson.ad.adId);

    // StatusUpdatesView & PkChatContext explicitly wire explicit content guards
    const statusViewSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/StatusUpdatesView.tsx'), 'utf8');
    const ctxSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/PkChatContext.tsx'), 'utf8');
    assert.ok(statusViewSrc.includes('detectExplicitSexualContent'));
    assert.ok(statusViewSrc.includes('analyzeImageDataUrlForExplicitContent'));
    assert.ok(ctxSrc.includes('analyzeImageDataUrlForExplicitContent'));
  });

  await runCase('Unified Core Engine & Business Track Controller + /api/system/readiness E2E', async () => {
    assert.equal(PK_CONFIG.brandName, 'PK Chat');
    assert.equal(PK_CONFIG.billing.trialDays, 365);
    assert.equal(PK_CONFIG.billing.annualSubscriptionUSD, 5);
    assert.equal(PK_CONFIG.billing.ads.smallUSD, 5);
    assert.equal(PK_CONFIG.billing.ads.largeUSD, 10);
    assert.equal(PK_CONFIG.billing.ads.unlimited2MonthsUSD, 100);
    assert.deepEqual([...PK_CONFIG.navigationTabs], ['Home', 'Chats', 'Updates', 'Calls']);

    // Phone normalization & standard access profile (zero hardcoded VIP/Admin numbers)
    assert.equal(normalizePhoneNumber('+94 77 000 1122'), '94770001122');
    const stdProf = resolveAccessProfile('+94770001122');
    assert.equal(stdProf.isVip, false);
    assert.equal(stdProf.isAdmin, false);
    assert.equal(stdProf.hasLifetimeFreeAccess, false);
    assert.equal(stdProf.trialDays, 365);
    assert.equal(stdProf.annualFeeUSD, 5);

    // Business Track Ad Builder & All Countries vs Selected Countries filtering
    const globalAd = createBusinessAd({
      advertiserPhone: '+94770001122',
      advertiserName: 'Colombo Traders',
      adPackage: 'unlimited_annual',
      selectAllCountries: true,
      headline: 'Global Cargo Dispatch',
      description: 'Nationwide & worldwide shipping.',
    });
    assert.equal(globalAd.pricing.chargedUSD, 100);
    assert.equal(globalAd.pricing.waivedByPrivileges, false);
    assert.equal(globalAd.targeting.targetScope, 'ALL_COUNTRIES');

    const localUkAd = createBusinessAd({
      advertiserPhone: '+447700900111',
      advertiserName: 'London Bakery',
      adPackage: 'small',
      selectAllCountries: false,
      selectedCountries: ['gb'],
      headline: 'Fresh Pastries',
      description: 'Daily warm sourdough in London.',
    });
    assert.equal(localUkAd.pricing.chargedUSD, 5);
    assert.equal(localUkAd.pricing.waivedByPrivileges, false);
    assert.deepEqual(localUkAd.targeting.countries, ['GB']);

    const gbFeed = getAdsForUserCountry([globalAd, localUkAd], 'GB');
    assert.equal(gbFeed.length, 2);
    const lkFeed = getAdsForUserCountry([globalAd, localUkAd], 'LK');
    assert.equal(lkFeed.length, 1);
    assert.equal(lkFeed[0].id, globalAd.id);

    // UI banned-term sanitizer
    const sanitized = sanitizePublicText('Gemini AI Bot Assistant powered by OpenAI and Claude');
    assert.equal(/\b(ai|gemini|robot|bot|assistant|auto-generated|openai|claude)\b/i.test(sanitized), false);

    // Readiness self-check & live HTTP endpoint
    const readiness = runPKChatReadinessCheck([localUkAd]);
    assert.equal(readiness.readyForPlayStorePreparation, true);
    assert.equal(readiness.issues.length, 0);

    const httpReadiness = await fetch(`${baseUrl}/api/system/readiness`);
    assert.equal(httpReadiness.status, 200);
    const httpJson = (await httpReadiness.json()) as {
      readyForPlayStorePreparation: boolean;
      configSummary: { trialDays: number; annualFeeUSD: number };
    };
    assert.equal(httpJson.readyForPlayStorePreparation, true);
    assert.equal(httpJson.configSummary.trialDays, 90);
    assert.equal(httpJson.configSummary.annualFeeUSD, 10);
  });

  await runCase('PK_APP_EXPERIENCE, PKSoundEngine (pkSound) & Safe Firebase Login Controller', async () => {
    // 1. Default experience config checks
    assert.equal(PK_APP_EXPERIENCE.appName, 'PK Chat');
    assert.equal(PK_APP_EXPERIENCE.defaultLanguage, 'en');
    assert.deepEqual([...PK_APP_EXPERIENCE.optionalLanguages], ['en', 'ta', 'tanglish']);
    assert.equal(PK_APP_EXPERIENCE.audio.ringtoneVolume, 1.0);
    assert.equal(PK_APP_EXPERIENCE.audio.notificationVolume, 0.85);
    assert.equal(PK_APP_EXPERIENCE.audio.ringtoneToneId, 'pk_signature_ring_v2');
    assert.equal(PK_APP_EXPERIENCE.audio.notificationToneId, 'pk_signature_notify_v2');

    // 2. Headless PKSoundEngine behavior (never throws without AudioContext)
    const headlessSound = new PKSoundEngine();
    assert.equal(headlessSound.playNotificationTone(), false);
    assert.equal(headlessSound.startRingtone(), true);
    assert.equal(headlessSound.isRinging, true);
    assert.equal(headlessSound.startRingtone(), true); // idempotent guard
    headlessSound.stopRingtone();
    assert.equal(headlessSound.isRinging, false);
    assert.equal(headlessSound.ringTimer, null);

    // 3. Mocked Web Audio API context tests for crisp melody & notification synthesis
    const scheduledOscs: Array<{ type: string; freq: number; startedAt: number; stoppedAt: number }> = [];
    let resumeCalled = 0;
    class MockAudioContext {
      currentTime = 1.5;
      state: AudioContextState = 'suspended';
      destination = {} as AudioDestinationNode;
      resume() {
        resumeCalled += 1;
        this.state = 'running';
        return Promise.resolve();
      }
      createOscillator() {
        const record = { type: 'sine', freq: 0, startedAt: 0, stoppedAt: 0 };
        scheduledOscs.push(record);
        return {
          get type() {
            return record.type;
          },
          set type(val: string) {
            record.type = val;
          },
          frequency: {
            setValueAtTime: (val: number) => {
              record.freq = val;
            },
          },
          connect: () => {},
          start: (when: number) => {
            record.startedAt = when;
          },
          stop: (when: number) => {
            record.stoppedAt = when;
          },
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
        };
      }
    }

    const winObj = globalThis.window as unknown as Record<string, unknown>;
    const prevAudioCtx = winObj.AudioContext;
    winObj.AudioContext = MockAudioContext;
    try {
      const mockedSound = new PKSoundEngine();
      const notified = mockedSound.playNotificationTone();
      assert.equal(notified, true);
      assert.equal(resumeCalled >= 1, true);
      assert.equal(scheduledOscs.length, 2);
      assert.equal(scheduledOscs[0].freq, 587.33);
      assert.equal(scheduledOscs[0].type, 'triangle');
      assert.equal(scheduledOscs[1].freq, 880.0);
      assert.equal(scheduledOscs[1].type, 'sine');

      scheduledOscs.length = 0;
      const ringingStarted = mockedSound.startRingtone();
      assert.equal(ringingStarted, true);
      assert.equal(mockedSound.isRinging, true);
      assert.ok(mockedSound.ringTimer !== null);
      assert.equal(scheduledOscs.length, 5);
      assert.deepEqual(
        scheduledOscs.map((o) => o.freq),
        [523.25, 659.25, 783.99, 659.25, 987.77]
      );
      mockedSound.stopRingtone();
      assert.equal(mockedSound.isRinging, false);
      assert.equal(mockedSound.ringTimer, null);

      // Verify stopRingingLoop stops shared pkSound too
      pkSound.startRingtone();
      assert.equal(pkSound.isRinging, true);
      stopRingingLoop();
      assert.equal(pkSound.isRinging, false);
    } finally {
      if (prevAudioCtx === undefined) {
        delete winObj.AudioContext;
      } else {
        winObj.AudioContext = prevAudioCtx;
      }
      pkSound.stopRingtone();
    }

    // 4. Verify PK sound engine & default English experience wiring (100% Supabase, zero Firebase)
    const audioTonesSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/audioTones.ts'), 'utf8');
    const pkCtxSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/PkChatContext.tsx'), 'utf8');
    const onboardingSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/OnboardingFlow.tsx'), 'utf8');
    assert.ok(audioTonesSrc.includes('pk_signature_ring_v2'));
    assert.ok(audioTonesSrc.includes('pk_signature_notify_v2'));
    assert.ok(audioTonesSrc.includes('pkSound.stopRingtone()'));
    assert.equal(fs.existsSync(path.join(process.cwd(), 'src/lib/firebase.ts')), false);
    assert.ok(pkCtxSrc.includes('PK_APP_EXPERIENCE.defaultLanguage'));
    assert.ok(onboardingSrc.includes('PK_APP_EXPERIENCE.defaultLanguage'));
  });

  await runCase('PKChatMirrorApp, PKChatSoundEngine, Global Festival Greetings & Hierarchical Gov Alerts', async () => {
    // 1. Resolve Festival Greetings (New Year 1-day prior Dec 31 & Jan 1, Lover's Day, Women's Day, Mother's Day 2nd Sun May, Christmas)
    const dec31 = resolveFestivalGreetings(new Date('2026-12-31T10:00:00'));
    assert.equal(dec31.some((f) => f.id === 'new-year' && f.startsOneDayPrior), true);

    const jan1 = resolveFestivalGreetings(new Date('2026-01-01T10:00:00'));
    assert.equal(jan1.some((f) => f.id === 'new-year'), true);

    const feb14 = resolveFestivalGreetings(new Date('2026-02-14T10:00:00'));
    assert.equal(feb14.some((f) => f.id === 'lovers-day' && f.occasion === "Lover's Day"), true);

    const mar8 = resolveFestivalGreetings(new Date('2026-03-08T10:00:00'));
    assert.equal(mar8.some((f) => f.id === 'womens-day'), true);

    // Second Sunday of May 2026 is May 10, 2026
    const mothersDay = resolveFestivalGreetings(new Date('2026-05-10T10:00:00'));
    assert.equal(mothersDay.some((f) => f.id === 'mothers-day'), true);

    const dec25 = resolveFestivalGreetings(new Date('2026-12-25T10:00:00'));
    assert.equal(dec25.some((f) => f.id === 'christmas'), true);

    // Also verify officialInboxEngine surfaces Lover's Day with canonical founder signature
    const febInbox = buildOfficialInboxGreetings({
      fullName: 'User',
      now: new Date('2026-02-14T10:00:00'),
    });
    const loversOfficial = febInbox.find((g) => g.id.startsWith('greeting_lovers-day_'));
    assert.ok(loversOfficial && loversOfficial.activeToday);
    assert.equal(loversOfficial.founderName, 'Prashanth Keransiya');

    // 2. Strictly Verified Government Disaster Alerts (Country -> Province/State -> District/City -> Village)
    const alertsPool = [
      {
        id: 'al-colombo',
        title: 'Official Flood Advisory',
        country: 'Sri Lanka',
        provinceOrState: 'Western Province',
        districtOrCity: 'Colombo',
        villageOrArea: 'all',
        governmentSource: 'Disaster Management Centre',
        isOfficialVerified: true,
        timestamp: 'Just now',
      },
      {
        id: 'al-unverified',
        title: 'Unverified Social Rumor',
        country: 'Sri Lanka',
        provinceOrState: 'Western Province',
        districtOrCity: 'Colombo',
        villageOrArea: 'all',
        governmentSource: 'Official',
        isOfficialVerified: false,
        timestamp: 'Just now',
      },
      {
        id: 'al-no-source',
        title: 'Missing Gov Source',
        country: 'Sri Lanka',
        provinceOrState: 'Western Province',
        districtOrCity: 'Colombo',
        villageOrArea: 'all',
        governmentSource: '   ',
        isOfficialVerified: true,
        timestamp: 'Just now',
      },
      {
        id: 'al-jaffna',
        title: 'Coastal Wind Advisory',
        country: 'Sri Lanka',
        provinceOrState: 'Northern Province',
        districtOrCity: 'Jaffna',
        villageOrArea: 'Jaffna Town',
        governmentSource: 'Department of Meteorology',
        isOfficialVerified: true,
        timestamp: 'Just now',
      },
    ];

    const colomboMatched = getVerifiedLocationAlerts(alertsPool, {
      country: 'Sri Lanka',
      provinceOrState: 'Western Province',
      districtOrCity: 'Colombo',
      villageOrArea: 'Colombo Central',
    });
    assert.equal(colomboMatched.length, 1);
    assert.equal(colomboMatched[0].id, 'al-colombo');

    const jaffnaMatched = getVerifiedLocationAlerts(alertsPool, {
      country: 'sri lanka',
      provinceOrState: 'northern province',
      districtOrCity: 'jaffna',
      villageOrArea: 'jaffna town',
    });
    assert.equal(jaffnaMatched.length, 1);
    assert.equal(jaffnaMatched[0].id, 'al-jaffna');

    // 3. PKChatSoundEngine ringtone loop & notification chime + stopRingingLoop interoperability
    const scheduledNotes: Array<{ type: string; freq: number }> = [];
    class MirrorMockAudioCtx {
      currentTime = 0;
      state: AudioContextState = 'running';
      destination = {} as AudioDestinationNode;
      resume() {
        return Promise.resolve();
      }
      createOscillator() {
        const rec = { type: 'sine', freq: 0 };
        scheduledNotes.push(rec);
        return {
          get type() {
            return rec.type;
          },
          set type(v: string) {
            rec.type = v;
          },
          frequency: {
            setValueAtTime: (f: number) => {
              rec.freq = f;
            },
          },
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
        };
      }
    }
    const winObj = globalThis.window as unknown as Record<string, unknown>;
    const prevAudioCtx = winObj.AudioContext;
    winObj.AudioContext = MirrorMockAudioCtx;
    try {
      const mirrorSound = new PKChatSoundEngine();
      assert.equal(mirrorSound.playNotificationTone(), true);
      // 2 notes x 2 oscillators (main + harmonic) = 4
      assert.equal(scheduledNotes.length, 4);
      scheduledNotes.length = 0;

      mirrorSound.startIncomingRingtone();
      assert.equal(mirrorSound.isRinging, true);
      // 5 cadence notes x 2 oscillators = 10
      assert.equal(scheduledNotes.length, 10);
      mirrorSound.stopIncomingRingtone();
      assert.equal(mirrorSound.isRinging, false);

      pkChatMirrorSound.startIncomingRingtone();
      assert.equal(pkChatMirrorSound.isRinging, true);
      stopRingingLoop();
      assert.equal(pkChatMirrorSound.isRinging, false);
    } finally {
      if (prevAudioCtx === undefined) {
        delete winObj.AudioContext;
      } else {
        winObj.AudioContext = prevAudioCtx;
      }
      pkChatMirrorSound.stopIncomingRingtone();
    }

    // 4. Verify App.tsx, ScreenNavigator.tsx, and PKChatMirrorApp.tsx integration
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    const navSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ScreenNavigator.tsx'), 'utf8');
    const mirrorSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/PKChatMirrorApp.tsx'), 'utf8');
    assert.ok(appSrc.includes('PKChatMirrorApp'));
    assert.ok(appSrc.includes("case 'mirror_preview'"));
    assert.ok(navSrc.includes('mirror_preview'));
    assert.ok(mirrorSrc.includes('Security Secured'));
    assert.ok(mirrorSrc.includes('PK Chat'));
  });

  await runCase('PKChatSignatureAudioEngine: Pure Instrumental 2-Phrase Marimba Ringtone & Chime', async () => {
    const engine = new PKChatSignatureAudioEngine();
    assert.deepEqual(engine.getConfig(), {
      loopIntervalMs: 2100,
      masterGain: 0.24,
    });

    // Headless safety when AudioContext is absent
    engine.playRingtonePhraseOnce();
    engine.playNotificationTone();
    engine.startIncomingRingtone();
    assert.equal(engine.isRinging, true);
    engine.stopIncomingRingtone();
    assert.equal(engine.isRinging, false);

    // Mocked Web Audio API verification
    const oscLogs: Array<{ type: string; freq: number }> = [];
    let closedCount = 0;
    class SignatureMockAudioCtx {
      currentTime = 0.5;
      state: AudioContextState = 'suspended';
      destination = {} as AudioDestinationNode;
      resume() {
        this.state = 'running';
        return Promise.resolve();
      }
      close() {
        closedCount += 1;
        return Promise.resolve();
      }
      createOscillator() {
        const rec = { type: 'sine', freq: 0 };
        oscLogs.push(rec);
        return {
          get type() {
            return rec.type;
          },
          set type(v: string) {
            rec.type = v;
          },
          frequency: {
            setValueAtTime: (f: number) => {
              rec.freq = f;
            },
          },
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
        };
      }
    }

    const winObj = globalThis.window as unknown as Record<string, unknown>;
    const prevAudioCtx = winObj.AudioContext;
    winObj.AudioContext = SignatureMockAudioCtx;
    try {
      const mocked = new PKChatSignatureAudioEngine();
      // 1. Ringtone phrase: G5(783.99), C6(1046.5), A5(880.0), D6(1174.66) x 2 osc each = 8 oscillators
      mocked.playRingtonePhraseOnce();
      assert.equal(oscLogs.length, 8);
      assert.deepEqual(
        oscLogs.filter((o) => o.type === 'sine').map((o) => o.freq),
        [783.99, 1046.5, 880.0, 1174.66]
      );
      assert.deepEqual(
        oscLogs.filter((o) => o.type === 'triangle').map((o) => o.freq),
        [783.99 * 2, 1046.5 * 2, 880.0 * 2, 1174.66 * 2]
      );

      // 2. Notification chime: G5(783.99), C6(1046.5) x 2 osc each = 4 oscillators
      oscLogs.length = 0;
      mocked.playNotificationTone();
      assert.equal(oscLogs.length, 4);
      assert.deepEqual(
        oscLogs.filter((o) => o.type === 'sine').map((o) => o.freq),
        [783.99, 1046.5]
      );

      // 3. Shared stopRingingLoop() integration & dispose()
      pkSignatureAudio.startIncomingRingtone();
      assert.equal(pkSignatureAudio.isRinging, true);
      stopRingingLoop();
      assert.equal(pkSignatureAudio.isRinging, false);

      mocked.dispose();
      assert.equal(closedCount, 1);
      assert.equal(mocked.isRinging, false);
    } finally {
      if (prevAudioCtx === undefined) {
        delete winObj.AudioContext;
      } else {
        winObj.AudioContext = prevAudioCtx;
      }
      pkSignatureAudio.dispose();
    }

    // Verify SettingsAndBillingView wires sole default ringtone preview & reset controls cleanly
    const settingsSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/SettingsAndBillingView.tsx'),
      'utf8'
    );
    assert.ok(settingsSrc.includes('preview-full-default-ringtone-btn'));
    assert.ok(settingsSrc.includes('resetToPrimaryDefaultRingtone()'));
    assert.equal(settingsSrc.includes('Preview Marimba Ring'), false);
  });

  await runCase('StatusUpdatesView: 24h Grouping, Auto-View Recording, Private Reply & Slide-Up Viewed-By Bottom Sheet', () => {
    const statusViewPath = path.join(process.cwd(), 'src/components/StatusUpdatesView.tsx');
    assert.equal(fs.existsSync(statusViewPath), true);
    assert.equal(fs.existsSync(path.join(process.cwd(), 'src/components/WhatsAppStatusSection.tsx')), false);
    assert.equal(fs.existsSync(path.join(process.cwd(), 'src/components/PeaceUnityWatermark.tsx')), false);

    const statusViewSrc = fs.readFileSync(statusViewPath, 'utf8');

    // Verify real-time context wiring
    assert.ok(statusViewSrc.includes('markStatusViewed'));
    assert.ok(statusViewSrc.includes('replyToStatus'));
    assert.ok(statusViewSrc.includes('reactToStatus'));

    // Verify Light-Blue Frosted Glass & small circular avatars + slide-up Viewed by sheet
    assert.ok(statusViewSrc.includes('#e3f3ff'));
    assert.ok(statusViewSrc.includes('#7dd3fc'));
    assert.ok(statusViewSrc.includes('#0284c7'));
    assert.ok(statusViewSrc.includes('fixed inset-x-0 bottom-0'));
    assert.ok(statusViewSrc.includes('Viewed by'));
    assert.ok(statusViewSrc.includes('<UserAvatar'));
    assert.equal(statusViewSrc.includes('/default-avatar.png'), false);
    assert.equal(statusViewSrc.includes('& Wife'), false);
    assert.ok(statusViewSrc.includes('No views yet'));

    // Functional check: 24-hour window, viewer count & unseen vs viewed grouping
    const nowMs = Date.now();
    const activeMyStatus = {
      statusId: 'st_mine_1',
      userId: 'uid_owner',
      authorName: 'Prashanth keransiya',
      mediaType: 'image' as const,
      mediaUrl: 'https://example.com/photo.jpg',
      privacyMode: 'contacts' as const,
      authorizedViewerIds: ['uid_owner', 'uid_peer_1'],
      excludedViewerIds: [],
      allowedViewerIds: [],
      viewedByUids: ['uid_peer_1'],
      viewers: [
        {
          viewerId: 'uid_peer_1',
          viewerName: 'Kavitha',
          viewerAvatar: '',
          viewedAt: new Date(nowMs - 5 * 60_000).toISOString(),
        },
      ],
      reactions: [{ userId: 'uid_peer_1', userName: 'Kavitha', emoji: '❤️', reactedAt: new Date(nowMs).toISOString() }],
      createdAt: nowMs - 60 * 60_000,
      expiresAt: nowMs + STATUS_TTL_MS - 60 * 60_000,
    };
    const expiredStatus = {
      ...activeMyStatus,
      statusId: 'st_expired',
      expiresAt: nowMs - 1000,
    };
    const peerUnseen = {
      ...activeMyStatus,
      statusId: 'st_peer_unseen',
      userId: 'uid_peer_1',
      authorName: 'Kavitha',
      viewedByUids: [],
      viewers: [],
      reactions: [],
    };

    const grouped = groupStatusesByAuthor([activeMyStatus, expiredStatus, peerUnseen], 'uid_owner', nowMs);
    assert.equal(grouped.myStatuses.length, 1);
    assert.equal(grouped.myStatuses[0].viewers.length, 1);
    assert.equal(grouped.myStatuses[0].viewers[0].viewerName, 'Kavitha');
    assert.equal(grouped.recentGroups.length, 1);
    assert.equal(grouped.recentGroups[0].unseenCount, 1);
    assert.equal(grouped.viewedGroups.length, 0);
  });

  await runCase('PkLiveClassRoom & /classes Firestore Security Rules: Waiting Room, Host Admit, Atomic Mute All, Screen Share & In-Class Chat', () => {
    const classRoomPath = path.join(process.cwd(), 'src/components/PkLiveClassRoom.tsx');
    const whiteboardPath = path.join(process.cwd(), 'src/components/ClassWhiteboardView.tsx');
    const rulesPath = path.join(process.cwd(), 'firestore.rules');
    const blueprintPath = path.join(process.cwd(), 'firebase-blueprint.json');

    assert.equal(fs.existsSync(classRoomPath), true);
    const roomSrc = fs.readFileSync(classRoomPath, 'utf8');
    const boardSrc = fs.readFileSync(whiteboardPath, 'utf8');
    const rulesSrc = fs.readFileSync(rulesPath, 'utf8');
    const blueprintSrc = fs.readFileSync(blueprintPath, 'utf8');

    // Exports & PK Chat integration
    assert.ok(roomSrc.includes('export function PkLiveClassRoom'));
    assert.ok(roomSrc.includes('export const ZoomClassRoom = PkLiveClassRoom'));
    assert.ok(roomSrc.includes('export default PkLiveClassRoom'));
    assert.ok(roomSrc.includes('handleFirestoreError'));
    assert.ok(roomSrc.includes('writeBatch'));
    assert.ok(roomSrc.includes('getDisplayMedia'));
    assert.ok(roomSrc.includes('stopAllMediaTracks'));
    assert.ok(roomSrc.includes('<UserAvatar'));
    assert.equal(roomSrc.includes('/default-avatar.png'), false);
    assert.equal(/Zoom Class|Zoom DND|Zoom Settings|Zoom Side Panel/.test(roomSrc), false);
    assert.equal(roomSrc.includes('& Wife'), false);

    // Light-blue frosted glass accents & ClassWhiteboardView launcher
    assert.ok(roomSrc.includes('#e3f3ff'));
    assert.ok(roomSrc.includes('#7dd3fc'));
    assert.ok(roomSrc.includes('#0284c7'));
    assert.ok(boardSrc.includes('PkLiveClassRoom'));
    assert.ok(boardSrc.includes('Live Video Room'));

    // Firestore Rules & Blueprint verification for /classes/{roomId}
    assert.ok(rulesSrc.includes('function isClassHost(roomId)'));
    assert.ok(rulesSrc.includes('function isClassParticipant(roomId)'));
    assert.ok(rulesSrc.includes('function isValidClassSession(data)'));
    assert.ok(rulesSrc.includes('function isValidClassParticipant(data)'));
    assert.ok(rulesSrc.includes('function isValidClassWaitingEntry(data)'));
    assert.ok(rulesSrc.includes('function isValidClassChatMessage(data)'));
    assert.ok(rulesSrc.includes('match /classes/{roomId}'));
    assert.ok(rulesSrc.includes('match /participants/{participantUid}'));
    assert.ok(rulesSrc.includes('match /waitingRoom/{studentUid}'));
    assert.ok(rulesSrc.includes('match /messages/{messageId}'));

    assert.ok(blueprintSrc.includes('"ClassSession"'));
    assert.ok(blueprintSrc.includes('"ClassParticipant"'));
    assert.ok(blueprintSrc.includes('"ClassWaitingEntry"'));
    assert.ok(blueprintSrc.includes('"ClassChatMessage"'));
    assert.ok(blueprintSrc.includes('"/classes/{roomId}"'));
  });

  await runCase('MessengerDisasterAlerts: English-First Safety Care Alert Messaging, Language Switch, Country/Major Filtering & UI Integration', () => {
    assert.ok(TAMIL_AREAS.includes('jaffna'));
    assert.ok(TAMIL_AREAS.includes('tamil nadu'));
    assert.ok(TAMIL_AREAS.includes('nuwara eliya'));

    // Default English-first for global travelers/users everywhere
    const jaffnaDefault = getPKFamilyCareMessage({ city: 'Jaffna', region: 'Northern Province', country: 'Sri Lanka' });
    assert.equal(jaffnaDefault.language, 'en');
    assert.equal(jaffnaDefault.headline, 'Please take care and stay safe with your family.');
    assert.equal(jaffnaDefault.signOff, 'With care for your well-being — Prashanth Keransiya');
    assert.ok(jaffnaDefault.subtext.includes('SOS'));

    // Explicit switch to Tamil inside the alert view
    const tamilCare = getPKFamilyCareMessage({ city: 'Madurai', region: 'Tamil Nadu', country: 'India', language: 'ta' });
    assert.equal(tamilCare.language, 'ta');
    assert.ok(tamilCare.signOff.includes('Prashanth Keransiya'));

    const globalCare = getPKFamilyCareMessage({ city: 'London', region: 'Greater London', country: 'United Kingdom' });
    assert.equal(globalCare.language, 'en');
    assert.equal(globalCare.headline, 'Please take care and stay safe with your family.');
    assert.equal(globalCare.signOff, 'With care for your well-being — Prashanth Keransiya');
    assert.ok(globalCare.subtext.includes('SOS'));

    const sampleAlerts = [
      {
        id: 'lk_1',
        title: 'Heavy Flood Advisory',
        description: 'Move to higher ground',
        country: 'Sri Lanka',
        region: 'Jaffna District',
        source: 'DMC Official',
        issuedAt: 1700000001000,
        severity: 'advisory',
      },
      {
        id: 'jp_major',
        title: 'Major Tsunami Warning',
        description: 'Evacuate coastal areas',
        country: 'Japan',
        region: 'Honshu Coast',
        source: 'JMA Official',
        issuedAt: 1700000002000,
        isMajor: true,
        severity: 'extreme',
      },
      {
        id: 'fr_minor',
        title: 'Local Wind Advisory',
        description: 'Light gust advisory',
        country: 'France',
        region: 'Lyon',
        source: 'Meteo',
        issuedAt: 1700000003000,
        isMajor: false,
        severity: 'advisory',
      },
    ];

    const filtered = filterRelevantMessengerAlerts(sampleAlerts, 'Sri Lanka');
    assert.equal(filtered.length, 2);
    assert.deepEqual(filtered.map((a) => a.id), ['jp_major', 'lk_1']);

    const compSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MessengerDisasterAlerts.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatWorkspace.tsx'), 'utf8');
    const safetySrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SafetyAndDisasterView.tsx'), 'utf8');

    assert.ok(compSrc.includes('export function MessengerDisasterAlerts'));
    assert.ok(compSrc.includes('export default MessengerDisasterAlerts'));
    assert.ok(compSrc.includes('verifiedOfficial'));
    assert.ok(compSrc.includes('PK Chat Official 🛡️✓'));
    assert.ok(compSrc.includes("variant = 'chat_message'"));
    assert.equal(compSrc.includes('& Wife'), false);
    assert.ok(chatSrc.includes('<MessengerDisasterAlerts variant="chat_message"'));
    assert.ok(safetySrc.includes('<MessengerDisasterAlerts variant="chat_message"'));
  });

  await runCase('PWA GitHub Pages & PWABuilder: public/manifest.json, relative icon-512.png/icon-192.png, index.html & vite.config.ts base /PK-chat/', () => {
    const manifestPath = path.join(process.cwd(), 'public/manifest.json');
    assert.ok(fs.existsSync(manifestPath), 'public/manifest.json must exist');
    assert.equal(fs.existsSync(path.join(process.cwd(), 'manifest.json')), false, 'No duplicate root manifest.json');

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      name: string;
      short_name: string;
      start_url: string;
      scope: string;
      display: string;
      theme_color: string;
      background_color: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };

    assert.equal(manifest.name, 'PK Chat');
    assert.equal(manifest.short_name, 'PKchat');
    assert.equal(manifest.start_url, '/PK-chat/');
    assert.equal(manifest.scope, '/PK-chat/');
    assert.equal(manifest.display, 'standalone');
    assert.deepEqual(
      (manifest as Record<string, unknown>).display_override,
      ['standalone', 'fullscreen', 'minimal-ui']
    );
    assert.deepEqual(
      (manifest as Record<string, unknown>).launch_handler,
      { client_mode: 'focus-existing' }
    );
    assert.equal((manifest as Record<string, unknown>).prefer_related_applications, false);
    assert.equal(manifest.theme_color, '#0A192F');
    assert.equal(manifest.background_color, '#0A192F');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

    for (const icon of manifest.icons) {
      assert.equal(icon.src.startsWith('/'), false, `Icon src must not have leading slash: ${icon.src}`);
      const iconFile = path.join(process.cwd(), 'public', icon.src);
      assert.ok(fs.existsSync(iconFile), `Icon file must exist in public/: ${icon.src}`);
      const header = fs.readFileSync(iconFile).subarray(0, 8);
      assert.deepEqual([...header], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${icon.src} must be valid PNG`);
    }

    assert.ok(manifest.icons.some((i) => i.src === 'icon-512.png' && i.sizes === '512x512' && i.purpose === 'any'));
    assert.ok(manifest.icons.some((i) => i.src === 'pwa-maskable-512x512.png' && i.sizes === '512x512' && i.purpose === 'maskable'));
    assert.ok(manifest.icons.some((i) => i.src === 'icon-192.png' && i.sizes === '192x192' && i.purpose === 'any'));
    assert.ok(manifest.icons.some((i) => i.src === 'pwa-maskable-192x192.png' && i.sizes === '192x192' && i.purpose === 'maskable'));
    for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
      for (const name of ['ic_launcher.png', 'ic_launcher_foreground.png', 'ic_launcher_round.png']) {
        assert.ok(fs.existsSync(path.join(process.cwd(), 'android/res', `mipmap-${density}`, name)));
      }
    }

    const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('<link rel="manifest" href="./manifest.json" />'));
    assert.equal(indexHtml.includes('href="/manifest.json"'), false);
    assert.ok(indexHtml.includes('<meta name="theme-color" content="#0A192F" />'));
    assert.ok(indexHtml.includes('href="./favicon-32x32.png"'));
    assert.ok(indexHtml.includes('href="./icon-192.png"'));
    assert.ok(indexHtml.includes('href="./icon-512.png"'));
    assert.ok(indexHtml.includes('href="./apple-touch-icon.png"'));
    assert.equal(indexHtml.includes('href="/favicon-32x32.png"'), false);
    assert.equal(indexHtml.includes('href="/apple-touch-icon.png"'), false);

    const viteConfig = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf8');
    assert.ok(viteConfig.includes("base: '/PK-chat/'"));
    assert.ok(viteConfig.includes('manifest: false'));
    assert.ok(viteConfig.includes("includeAssets: ['manifest.json']"));
    assert.ok(viteConfig.includes('pkchat-github-pages-404'));
    assert.ok(viteConfig.includes("path.join(distDir, '404.html')"));

    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'src/main.tsx'), 'utf8');
    assert.ok(mainSrc.includes('appUpdater.ensureServiceWorkerRegistered()'));

    const constantsSrc = fs.readFileSync(path.join(process.cwd(), 'src/data/constants.ts'), 'utf8');
    assert.equal(constantsSrc.includes("'/assets/aistudio/"), false, 'BRAND_LOGO_URL must not hardcode a root leading slash');
    assert.ok(fs.existsSync(path.join(process.cwd(), 'public/.nojekyll')));
  });

  await runCase('Firebase Google Sign-In (pkchat-41ef3): popup->redirect fallback, browserLocalPersistence, getRedirectResult & exact error.code/message', () => {
    const fbCfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'firebase-applet-config.json'), 'utf8')) as {
      projectId: string;
      authDomain: string;
    };
    assert.equal(fbCfg.projectId, 'pkchat-41ef3');
    assert.equal(fbCfg.authDomain, 'pkchat-41ef3.firebaseapp.com');

    assert.equal(shouldFallbackToRedirect({ code: 'auth/popup-blocked' }), true);
    assert.equal(shouldFallbackToRedirect({ code: 'auth/popup-closed-by-user' }), true);
    assert.equal(shouldFallbackToRedirect({ code: 'auth/cancelled-popup-request' }), true);
    assert.equal(shouldFallbackToRedirect({ code: 'auth/operation-not-supported-in-this-environment' }), true);
    assert.equal(shouldFallbackToRedirect({ code: 'auth/web-storage-unsupported' }), true);
    assert.equal(shouldFallbackToRedirect({ code: 'auth/unauthorized-domain', message: 'Domain not authorized' }), false);

    const unauthMsg = mapOAuthSignInError(
      { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
      'Google'
    );
    assert.ok(unauthMsg.includes('[auth/unauthorized-domain]'));
    assert.ok(unauthMsg.includes('pkchat-41ef3'));
    assert.ok(unauthMsg.includes('Firebase: Error (auth/unauthorized-domain).'));

    const fbSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/firebase.ts'), 'utf8');
    const ctxSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/PkChatContext.tsx'), 'utf8');
    const onboardSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/OnboardingFlow.tsx'), 'utf8');
    assert.ok(fbSrc.includes('getApps().length > 0 ? getApp() : initializeApp(firebaseConfig)'));
    assert.ok(fbSrc.includes('GoogleAuthProvider'));
    assert.ok(fbSrc.includes('browserLocalPersistence'));
    assert.ok(fbSrc.includes('authPersistenceReady'));
    assert.ok(ctxSrc.includes('shouldFallbackToRedirect'));
    assert.ok(ctxSrc.includes('signInWithRedirect(auth, provider)'));
    assert.ok(ctxSrc.includes('getRedirectResult(auth)'));
    assert.ok(onboardSrc.includes('Google Sign-In Error'));

    // Ensure zero stale pk-chhat project references remain in active web/server runtime files
    const runtimeFilesToVerify = [
      'src/lib/firebase.ts',
      'src/lib/phoneAuth.ts',
      'src/lib/statusMedia.ts',
      'src/data/constants.ts',
      'server.ts',
    ];
    for (const relPath of runtimeFilesToVerify) {
      const content = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
      assert.equal(content.includes('pk-chhat'), false, `Stale pk-chhat reference found in ${relPath}`);
    }

    // Verify Firestore rules allow verified Google/Gmail users, safe non-existent gets (user_devices & chats), and VIP/trial subscription updates
    const rulesSrc = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
    assert.ok(rulesSrc.includes("request.auth.token.email_verified == true"));
    assert.ok(rulesSrc.includes("'google.com'"));
    assert.ok(rulesSrc.includes('allow get: if isSignedIn() && isValidId(deviceId) && (resource == null || existing().userId == request.auth.uid || isAdmin());'));
    assert.ok(rulesSrc.includes('allow get: if isSignedIn() && isValidId(chatId) && (resource == null || request.auth.uid in existing().participantIds || isAdmin());'));
    assert.ok(rulesSrc.includes("'monthlyPriceUsd', 'autoRenew', 'trialStartAt', 'trialEndAt', 'currentPeriodEnd', 'updatedAt'"));

    // Verify Start button, mode selection & WhatsApp-style native launch flow never trap users
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    assert.ok(onboardSrc.includes('General Use Mode'));
    assert.ok(onboardSrc.includes('Business / Advertiser Mode'));
    assert.ok(onboardSrc.includes('allowLocalFallback: true'));
    assert.ok(onboardSrc.includes('Continue into PK Chat Now'));
    assert.ok(onboardSrc.includes('Sign in with Gmail'));
    assert.ok(ctxSrc.includes('if (params.allowLocalFallback !== false)'));
    assert.ok(appSrc.includes('Enter PK CHAT Now'));
    assert.ok(appSrc.includes('data-native-launch-screen="true"'));

    // Verify strictly PK Chat branded first-time welcome screen (zero WhatsApp branding) & 3-step onboarding
    assert.ok(onboardSrc.includes('Welcome to PK Chat'));
    assert.ok(onboardSrc.includes('Agree and Continue'));
    assert.equal(/whatsapp/i.test(onboardSrc), false, 'OnboardingFlow must not contain WhatsApp branding');
    assert.ok(ctxSrc.includes('pk_onboarding_3step_active'));

    // Verify Profile screen Photo (Camera/Gallery/Remove) & Date of Birth (Save + Change/Edit)
    const settingsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/SettingsAndBillingView.tsx'), 'utf8');
    assert.ok(settingsSrc.includes('Save Date of Birth'));
    assert.ok(settingsSrc.includes('Change / Edit'));
    assert.ok(settingsSrc.includes('handleSaveProfileDob'));
    assert.ok(settingsSrc.includes('handleQuickGalleryAvatarPick'));
    assert.ok(settingsSrc.includes('pkchat-dob-updated'));

    // Verify sole app-wide default ringtone asset (public/sounds/pk_full_ringtone.mp3 + /assets/aistudio/ fallback) & wiring
    const ringtoneFilePath = path.join(process.cwd(), 'public/sounds/pk_full_ringtone.mp3');
    assert.equal(fs.existsSync(ringtoneFilePath), true, 'public/sounds/pk_full_ringtone.mp3 must exist');
    assert.ok(fs.statSync(ringtoneFilePath).size > 50_000, 'pk_full_ringtone.mp3 must be non-empty');
    const audioSrcCheck = fs.readFileSync(path.join(process.cwd(), 'src/lib/audioTones.ts'), 'utf8');
    assert.ok(audioSrcCheck.includes('PK_FULL_RINGTONE_URL'));
    assert.ok(audioSrcCheck.includes('PK_PROVIDED_RINGTONE_FALLBACK_URL'));
    assert.ok(audioSrcCheck.includes('SOLE_DEFAULT_MIGRATION_KEY'));
    assert.ok(audioSrcCheck.includes('FULL_TRACK_RING_TIMEOUT_MS'));
    assert.ok(audioSrcCheck.includes('audio.playbackRate = 1.0'));
    assert.ok(audioSrcCheck.includes("audio.addEventListener('ended'"));
    assert.ok(audioSrcCheck.includes('playPrimaryDefaultRingtoneFile'));
    assert.ok(audioSrcCheck.includes('playPrimaryDefaultNotificationFile'));
    assert.ok(audioSrcCheck.includes('resetToPrimaryDefaultRingtone'));
    const callsRingCheck = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');
    const incomingRingCheck = fs.readFileSync(path.join(process.cwd(), 'src/components/IncomingCallOverlay.tsx'), 'utf8');
    assert.ok(callsRingCheck.includes('isOutgoingCallRinging'));
    assert.ok(callsRingCheck.includes('FULL_TRACK_RING_TIMEOUT_MS'));
    assert.ok(incomingRingCheck.includes('updateCallStatusRef'));
    assert.ok(incomingRingCheck.includes('FULL_TRACK_RING_TIMEOUT_MS'));
    assert.ok(settingsSrc.includes('pk_full_ringtone.mp3'));
    assert.ok(settingsSrc.includes('Sole Default Active'));
    assert.ok(settingsSrc.includes('Preview Full Ringtone'));
    assert.ok(settingsSrc.includes('Switch Back to Default'));
  });

  await runCase('Unified WhatsApp-Like Calling: Receiver-Only Ringtone, Real-Time WebRTC Offer/Answer + ICE, Phone-to-UID Resolution & Voice Notes', () => {
    const audioSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/audioTones.ts'), 'utf8');
    const ctxSrc = fs.readFileSync(path.join(process.cwd(), 'src/context/PkChatContext.tsx'), 'utf8');
    const incomingSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/IncomingCallOverlay.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatWorkspace.tsx'), 'utf8');

    // 1. Strict Receiver-Only Ringtone Rule: caller's startOutgoingRingbackLoop must NEVER play pk_full_ringtone.mp3 or custom ringtone music
    const ringbackFnStart = audioSrc.indexOf('export function startOutgoingRingbackLoop');
    const ringbackFnEnd = audioSrc.indexOf('export function stopOutgoingRingbackLoop');
    assert.ok(ringbackFnStart > 0 && ringbackFnEnd > ringbackFnStart, 'startOutgoingRingbackLoop block must exist');
    const ringbackBody = audioSrc.slice(ringbackFnStart, ringbackFnEnd);
    assert.equal(
      ringbackBody.includes('createProvidedRingtoneAudio'),
      false,
      'Caller startOutgoingRingbackLoop must NEVER play ringtone song/music'
    );
    assert.equal(
      ringbackBody.includes('new Audio('),
      false,
      'Caller startOutgoingRingbackLoop must NEVER play custom ringtone song/music'
    );
    assert.ok(incomingSrc.includes('startRingingLoop'), 'IncomingCallOverlay must play ringtone on receiver device');
    assert.ok(incomingSrc.includes('stopRingingLoop'), 'IncomingCallOverlay must stop ringtone immediately on answer/decline/end');

    // 2. Real-time Firebase + WebRTC signaling (activeCallId sync, answerSdp, ICE gathering, remote audio/video)
    assert.ok(ctxSrc.includes('setActiveCallId'));
    assert.ok(ctxSrc.includes('payload.answerSdp = answerSdp.slice(0, 32000)'));
    assert.ok(incomingSrc.includes('setActiveCallId(activeIncoming.callId)'));
    assert.ok(incomingSrc.includes('offerSdp: activeIncoming.offerSdp'));
    assert.ok(callsSrc.includes('waitForIceGatheringComplete'));
    assert.ok(callsSrc.includes('attachRemoteTracksToPeerConnection'));
    assert.ok(callsSrc.includes('remoteAudioRef'));
    assert.ok(callsSrc.includes('remoteVideoRef'));
    assert.ok(callsSrc.includes('sessionCallIdRef'));
    assert.ok(callsSrc.includes('lookupUserByPhone(resolvedNumber)'));
    assert.ok(callsSrc.includes('pkchat-start-outgoing-call'));
    assert.ok(callsSrc.includes('handleUpgradeAudioToVideo'));

    // 3. Spacious full-screen WhatsApp video call + PiP + Chat/Contacts outgoing call handoff + Voice Note direct send
    assert.ok(callsSrc.includes('hasRemoteVideo'));
    assert.ok(chatSrc.includes('launchOutgoingCall'));
    assert.ok(chatSrc.includes('handleSendActiveRecordingNow'));
    assert.ok(chatSrc.includes('dataUrl.length <= RTDB_MAX_DATA_URL_CHARS'));
  });

  await runCase('PK Live Class Multi-Peer WebRTC Mesh, Mid-Call Video Renegotiation, Firestore Contact Sync & Missed Call Alerts', () => {
    const webrtcCfgSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/webrtcConfig.ts'), 'utf8');
    const rulesSrc = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
    const classRoomSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/PkLiveClassRoom.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');
    const incomingSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/IncomingCallOverlay.tsx'), 'utf8');

    // 1. Shared STUN/TURN WebRTC config
    assert.ok(webrtcCfgSrc.includes('export function buildRtcIceServers'));
    assert.ok(webrtcCfgSrc.includes('export function waitForIceGatheringComplete'));
    assert.ok(webrtcCfgSrc.includes('VITE_TURN_URL'));

    // 2. Firestore rules for PK Live Class WebRTC signaling & mid-call video renegotiation
    assert.ok(rulesSrc.includes('function isValidClassRtcSignal'));
    assert.ok(rulesSrc.includes('match /signals/{signalId}'));
    assert.ok(rulesSrc.includes("'callType', 'offerSdp', 'answerSdp'"));

    // 3. PK Live Class multi-peer WebRTC mesh, live screen share track swap, speaker toggle & Waiting Room Deny
    assert.ok(classRoomSrc.includes('new RTCPeerConnection'));
    assert.ok(classRoomSrc.includes("collection(db, 'classes', cleanRoomId, 'signals')"));
    assert.ok(classRoomSrc.includes("where('toUid', '==', effectiveUid)"));
    assert.ok(classRoomSrc.includes('pc.ontrack'));
    assert.ok(classRoomSrc.includes('replaceTrack'));
    assert.ok(classRoomSrc.includes('RemoteClassTile'));
    assert.ok(classRoomSrc.includes('speakerOn'));
    assert.ok(classRoomSrc.includes('denyStudent'));
    assert.equal(/bg-(green|emerald)-|text-(green|emerald)-/.test(classRoomSrc), false, 'PkLiveClassRoom must use PK Chat blue palette');

    // 4. CallsView shared WebRTC config, mid-call audio->video renegotiation & Dial Pad Firestore contact save
    assert.ok(callsSrc.includes("from '../lib/webrtcConfig'"));
    assert.ok(callsSrc.includes('renegotiationOffer'));
    assert.ok(callsSrc.includes("{ callType: 'video', offerSdp: newOfferSdp }"));
    assert.ok(callsSrc.includes('await addContact({'));

    // 5. IncomingCallOverlay background OS Notification & top pull-down Missed Call alert banner
    assert.ok(incomingSrc.includes('new Notification('));
    assert.ok(incomingSrc.includes('Missed PK Chat Call'));
    assert.ok(incomingSrc.includes('missedCallBanner'));
    assert.ok(incomingSrc.includes('handleCallBackMissed'));
    assert.equal(/bg-(green|emerald)-|text-(green|emerald)-/.test(incomingSrc), false, 'IncomingCallOverlay must use PK Chat blue palette');
  });

  await runCase('Exact WhatsApp Proportions, Selection-Only Message Actions, Full-Screen Portaled Calls & Live Class Spotlight', () => {
    const navSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ScreenNavigator.tsx'), 'utf8');
    const statusSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/StatusUpdatesView.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ChatWorkspace.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');
    const incomingSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/IncomingCallOverlay.tsx'), 'utf8');
    const classRoomSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/PkLiveClassRoom.tsx'), 'utf8');

    // 1. No stacking-context trap on main workspace wrapper
    assert.equal(
      navSrc.includes('relative z-10 flex-1 flex max-w-[1440px]'),
      false,
      'ScreenNavigator main wrapper must not trap overlays behind header/nav with z-10'
    );

    // 2. Full-screen 100dvh portaled overlays for Calls, Incoming Call, Missed Call Banner, and PK Live Class
    assert.ok(callsSrc.includes("from 'react-dom'"));
    assert.ok(callsSrc.includes('createPortal('));
    assert.ok(callsSrc.includes('w-screen h-[100dvh] z-[90]'));
    assert.ok(callsSrc.includes('Connected · '));
    assert.ok(incomingSrc.includes("from 'react-dom'"));
    assert.ok(incomingSrc.includes('createPortal('));
    assert.ok(incomingSrc.includes('w-screen h-[100dvh] z-[95]'));
    assert.ok(incomingSrc.includes('z-[96]'));
    assert.ok(classRoomSrc.includes("from 'react-dom'"));
    assert.ok(classRoomSrc.includes('createPortal('));
    assert.ok(classRoomSrc.includes('w-screen h-[100dvh] z-[92]'));

    // 3. Clean WhatsApp Chat Composer (no permanent Style/Burn bars) & selection-only message actions
    assert.equal(chatSrc.includes('Burn: Off'), false, 'Permanent Burn: Off strip must not crowd the bottom composer');
    assert.equal(chatSrc.includes('>Style:</span>'), false, 'Permanent Style strip must not crowd the bottom composer');
    assert.ok(chatSrc.includes('aria-label="Message"') && chatSrc.includes(": 'Message'"));
    assert.ok(chatSrc.includes('longPressMsgId === msg.messageId'));

    // 4. Compact WhatsApp Status rows (54px avatar inside 65px 2.5px-ring container)
    assert.ok(statusSrc.includes('w-[65px] h-[65px]') && statusSrc.includes('!w-[54px] !h-[54px]'));
    assert.ok(statusSrc.includes('My status'));
    assert.ok(statusSrc.includes('Recent updates'));
    assert.ok(statusSrc.includes('Viewed updates'));

    // 5. Compact WhatsApp Dial Pad (68px circular keys) & Live Class Speaker Spotlight + Camera Flip
    assert.ok(callsSrc.includes('dialerPickerTab'));
    assert.ok(callsSrc.includes('w-[68px] h-[68px]'));
    assert.ok(classRoomSrc.includes('handleSwitchCamera'));
    assert.ok(classRoomSrc.includes('spotlightRemote'));
    assert.equal(/Zoom Class|Zoom Settings|Zoom DND|Zoom-Style/.test(classRoomSrc), false);
    assert.equal(/bg-(green|emerald)-|text-(green|emerald)-/.test(classRoomSrc), false);
  });

  await runCase('Unregistered Dial Guard, Overlay mediaError, TURN + Trickle ICE Candidates & Native FCM Incoming Call Push', async () => {
    const { buildRtcIceServers, hasConfiguredTurnRelay } = await import('../src/lib/webrtcConfig');

    // 1. TURN env parsing (VITE_TURN_URL, VITE_TURN_USERNAME, VITE_TURN_CREDENTIAL)
    const stunOnly = buildRtcIceServers({
      VITE_TURN_URL: '',
      VITE_TURN_USERNAME: '',
      VITE_TURN_CREDENTIAL: '',
    });
    assert.ok(stunOnly.length >= 2);
    assert.equal(
      hasConfiguredTurnRelay({ VITE_TURN_URL: '', VITE_TURN_USERNAME: '', VITE_TURN_CREDENTIAL: '' }),
      false
    );

    const withTurn = buildRtcIceServers({
      VITE_TURN_URL: 'turn:turn.pkchat.example:3478, turns:turn.pkchat.example:5349?transport=tcp',
      VITE_TURN_USERNAME: 'pkturnuser',
      VITE_TURN_CREDENTIAL: 'pkturnpass',
    });
    const turnEntry = withTurn.find((s) =>
      Array.isArray(s.urls)
        ? s.urls.some((u) => u.startsWith('turn:'))
        : typeof s.urls === 'string' && s.urls.startsWith('turn:')
    );
    assert.ok(turnEntry, 'Expected TURN server entry when VITE_TURN_URL is configured');
    assert.equal(turnEntry?.username, 'pkturnuser');
    assert.equal(turnEntry?.credential, 'pkturnpass');
    assert.equal(
      hasConfiguredTurnRelay({
        VITE_TURN_URL: 'turn:turn.pkchat.example:3478',
        VITE_TURN_USERNAME: 'pkturnuser',
        VITE_TURN_CREDENTIAL: 'pkturnpass',
      }),
      true
    );

    // 2. CallsView.tsx unregistered dial guard, z-[90] overlay mediaError, and trickle ICE candidates
    const callsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CallsView.tsx'), 'utf8');
    assert.ok(callsSrc.includes('This number is not registered on PK Chat'));
    assert.ok(callsSrc.includes('Call via SIM'));
    assert.ok(callsSrc.includes('Invite to PK Chat'));
    assert.ok(callsSrc.includes('finalParticipants.length < 2'));
    assert.ok(callsSrc.includes("collection(db, 'call_records', callId, 'candidates')"));
    assert.ok(callsSrc.includes('startTrickleIceSync'));
    assert.ok(callsSrc.includes('publishLocalIceCandidate'));
    assert.ok(callsSrc.includes('flushPendingRemoteIce'));

    const overlayIdx = callsSrc.indexOf('w-screen h-[100dvh] z-[90]');
    const overlayPortalEndIdx = callsSrc.indexOf('document.body', overlayIdx);
    const overlaySlice = callsSrc.slice(overlayIdx, overlayPortalEndIdx);
    assert.ok(
      overlaySlice.includes('{mediaError && (') && overlaySlice.includes('{mediaError}'),
      'mediaError must be rendered visibly inside the z-[90] full-screen call overlay'
    );

    // 3. Native PushNotifications + PkChatContext wiring + Cloud Functions FCM trigger + AndroidManifest permissions
    const nativePushSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/lib/nativePushNotifications.ts'),
      'utf8'
    );
    const contextSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/context/PkChatContext.tsx'),
      'utf8'
    );
    const functionsSrc = fs.readFileSync(
      path.join(process.cwd(), 'functions/src/index.ts'),
      'utf8'
    );
    const manifestSrc = fs.readFileSync(
      path.join(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    const rulesSrc = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');

    assert.ok(nativePushSrc.includes("from '@capacitor/push-notifications'"));
    assert.ok(nativePushSrc.includes('pkchat_incoming_calls'));
    assert.ok(contextSrc.includes('initNativePushNotifications'));
    assert.ok(functionsSrc.includes('export const onCallRecordCreated'));
    assert.ok(functionsSrc.includes("document: 'call_records/{callId}'"));
    assert.ok(functionsSrc.includes('sendEachForMulticast'));
    assert.ok(manifestSrc.includes('android.permission.USE_FULL_SCREEN_INTENT'));
    assert.ok(manifestSrc.includes('android.permission.FOREGROUND_SERVICE_PHONE_CALL'));
    assert.ok(manifestSrc.includes('android.permission.FOREGROUND_SERVICE_MICROPHONE'));
    assert.ok(manifestSrc.includes('android.permission.FOREGROUND_SERVICE_CAMERA'));
    assert.ok(manifestSrc.includes('android:showWhenLocked="true"'));
    assert.ok(rulesSrc.includes('match /candidates/{candidateId}'));
    assert.ok(rulesSrc.includes('isValidCallIceCandidate'));
    assert.ok(rulesSrc.includes('fcmToken'));
  });

  await runCase('Take Care & Wedding Presets, 1-Minute Scheduled Posts Dispatcher & Server-Side VIP Enforcement', async () => {
    const { resolveServerAccessProfile } = await import('../src/lib/pkCoreController');

    // 1. Take Care & Wedding in ChatWorkspace.tsx and festivals.ts
    const chatSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/ChatWorkspace.tsx'),
      'utf8'
    );
    const functionsSrc = fs.readFileSync(
      path.join(process.cwd(), 'functions/src/index.ts'),
      'utf8'
    );
    assert.ok(chatSrc.includes("id: 'takecare'"));
    assert.ok(chatSrc.includes("id: '3d_take_care'"));
    assert.ok(chatSrc.includes("id: '3d_wedding'"));
    assert.ok(chatSrc.includes("id: 'wedding'"));

    // 2. 1-minute scheduled_posts dispatcher in functions/src/index.ts
    assert.ok(functionsSrc.includes('export const dispatchScheduledPosts = onSchedule('));
    assert.ok(functionsSrc.includes("schedule: 'every 1 minutes'"));
    assert.ok(functionsSrc.includes(".collection('scheduled_posts')"));
    assert.ok(functionsSrc.includes(".where('status', '==', 'pending')"));
    assert.ok(functionsSrc.includes(".where('wishTime', '<=', now)"));
    assert.ok(functionsSrc.includes("db.collection('messages').doc(messageId)"));
    assert.ok(functionsSrc.includes("db.collection('statuses').doc(statusId)"));
    assert.ok(functionsSrc.includes("tx.update(postDoc.ref, { status: 'sent' })"));

    // 3. Server-side VIP allowlist override & entitlement enforcement
    const strictTwo = '+94771112222,+94773334444';
    assert.equal(resolveServerAccessProfile('0771112222', strictTwo).isVip, true);
    assert.equal(resolveServerAccessProfile('+94773334444', strictTwo).isVip, true);
    assert.equal(resolveServerAccessProfile('+94770009999', strictTwo).isVip, false);
    assert.equal(resolveServerAccessProfile('+94770009999', strictTwo).hasLifetimeFreeAccess, false);
    assert.ok(functionsSrc.includes('export const verifyAndSyncSubscriptionEntitlement'));
    assert.ok(functionsSrc.includes('export const enforceSubscriptionVipGuard'));

    const entRes = await fetch(`${baseUrl}/api/subscriptions/entitlement`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneNumber: '+94770001234',
        trialDaysCompleted: 120,
        isVip: true, // client-spoofed flag must be ignored by server
      }),
    });
    assert.equal(entRes.status, 200);
    const entJson = (await entRes.json()) as {
      enforcedServerSide: boolean;
      isVip: boolean;
      hasAccess: boolean;
      requiresPaidSubscription: boolean;
    };
    assert.equal(entJson.enforcedServerSide, true);
    assert.equal(entJson.isVip, false);
    assert.equal(entJson.hasAccess, false);
    assert.equal(entJson.requiresPaidSubscription, true);
  });

  await runCase('5-Prompt Audit Completion: Firestore Class Sync, Native Google Auth, Safe-Area Insets, 360px Header & Release Signing', async () => {
    const apiSrc = fs.readFileSync(path.resolve('src/lib/api.ts'), 'utf8');
    const wbSrc = fs.readFileSync(path.resolve('src/components/ClassWhiteboardView.tsx'), 'utf8');
    const roomSrc = fs.readFileSync(path.resolve('src/components/PkLiveClassRoom.tsx'), 'utf8');
    const nativeAuthSrc = fs.readFileSync(path.resolve('src/lib/nativeGoogleAuth.ts'), 'utf8');
    const ctxSrc = fs.readFileSync(path.resolve('src/context/PkChatContext.tsx'), 'utf8');
    const capCfg = fs.readFileSync(path.resolve('capacitor.config.ts'), 'utf8');
    const navSrc = fs.readFileSync(path.resolve('src/components/ScreenNavigator.tsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const settingsSrc = fs.readFileSync(path.resolve('src/components/SettingsAndBillingView.tsx'), 'utf8');
    const gradleSrc = fs.readFileSync(path.resolve('android/app/build.gradle'), 'utf8');
    const rulesSrc = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    const wfSrc = fs.readFileSync(path.resolve('.github/workflows/build-android-apk.yml'), 'utf8');

    // Item 2: VITE_API_BASE_URL, Capacitor https://localhost, Firestore strokes/subtitles & student onSnapshot waitingRoom
    assert.ok(apiSrc.includes('VITE_API_BASE_URL'));
    assert.ok(apiSrc.includes("protocol === 'https:' && host === 'localhost'"));
    assert.ok(wbSrc.includes("collection(db, 'classes', cleanRoomId, 'strokes')"));
    assert.ok(wbSrc.includes("collection(db, 'classes', cleanRoomId, 'subtitles')"));
    assert.ok(roomSrc.includes("onSnapshot(\n            doc(db, 'classes', cleanRoomId)"));
    assert.ok(rulesSrc.includes('match /strokes/{strokeId}'));
    assert.ok(rulesSrc.includes('match /subtitles/{subtitleId}'));

    // Item 3: Native Capacitor Google Sign-In & GOOGLE_SERVICES_JSON_B64
    assert.ok(nativeAuthSrc.includes("@capacitor-firebase/authentication"));
    assert.ok(nativeAuthSrc.includes('FirebaseAuthentication.signInWithGoogle'));
    assert.ok(ctxSrc.includes('signInWithNativeGoogleAuth'));
    assert.ok(capCfg.includes('FirebaseAuthentication'));
    assert.ok(wfSrc.includes('GOOGLE_SERVICES_JSON_B64'));

    // Item 5: Safe-area insets, 360px header overflow, flex-wrap & release keystore signing
    assert.ok(cssSrc.includes('env(safe-area-inset-top'));
    assert.ok(cssSrc.includes('env(safe-area-inset-bottom'));
    assert.ok(navSrc.includes('pt-[env(safe-area-inset-top,0px)]'));
    assert.ok(navSrc.includes('pb-[env(safe-area-inset-bottom,0px)]'));
    assert.ok(navSrc.includes('Weather · {weatherSnapshot.city}'));
    assert.ok(settingsSrc.includes('flex flex-wrap items-center justify-between gap-1.5'));
    assert.ok(gradleSrc.includes('signingConfigs'));
    assert.ok(gradleSrc.includes('RELEASE_STORE_FILE'));
    assert.ok(wfSrc.includes('RELEASE_KEYSTORE_B64'));
  });

  await runCase('Future-Proof Universal Android Compatibility (ABIs, 16KB Page Alignment, AAB+APK, FGS Types, Predictive Back, Safe-Area Fallback & app_config/android)', async () => {
    const varsGradle = fs.readFileSync(path.resolve('android/variables.gradle'), 'utf8');
    const appGradle = fs.readFileSync(path.resolve('android/app/build.gradle'), 'utf8');
    const manifest = fs.readFileSync(path.resolve('android/app/src/main/AndroidManifest.xml'), 'utf8');
    const mainActivity = fs.readFileSync(
      path.resolve('android/app/src/main/java/com/pkset/app/MainActivity.java'),
      'utf8'
    );
    const fgsService = fs.readFileSync(
      path.resolve('android/app/src/main/java/com/pkset/app/PkCallForegroundService.java'),
      'utf8'
    );
    const stylesXml = fs.readFileSync(path.resolve('android/app/src/main/res/values/styles.xml'), 'utf8');
    const capCfg = fs.readFileSync(path.resolve('capacitor.config.ts'), 'utf8');
    const wfSrc = fs.readFileSync(path.resolve('.github/workflows/build-android-apk.yml'), 'utf8');
    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const rulesSrc = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    const blueprintSrc = fs.readFileSync(path.resolve('firebase-blueprint.json'), 'utf8');

    // 1. Universal ABIs, 16 KB page-size alignment, SDK 24..36, APK + Play Store AAB
    assert.ok(varsGradle.includes('minSdkVersion = 24'));
    assert.ok(varsGradle.includes('compileSdkVersion = 36'));
    assert.ok(varsGradle.includes('targetSdkVersion = 36'));
    assert.ok(appGradle.includes('armeabi-v7a'));
    assert.ok(appGradle.includes('arm64-v8a'));
    assert.ok(appGradle.includes('x86_64'));
    assert.ok(appGradle.includes('useLegacyPackaging = false'));
    assert.ok(appGradle.includes('bundle {'));
    assert.ok(wfSrc.includes('assembleRelease bundleRelease'));
    assert.ok(wfSrc.includes('pk-chat-release-aab'));

    // 2. Android 8–16+ Foreground Service types, runtime permissions, predictive back, safe-area inset fallbacks
    assert.ok(manifest.includes('android:enableOnBackInvokedCallback="true"'));
    assert.ok(manifest.includes('android:foregroundServiceType="phoneCall|microphone|camera"'));
    assert.ok(manifest.includes('android.permission.POST_NOTIFICATIONS'));
    assert.ok(manifest.includes('android.permission.BLUETOOTH_CONNECT'));
    assert.ok(manifest.includes('android.permission.USE_FULL_SCREEN_INTENT'));
    assert.ok(fgsService.includes('FOREGROUND_SERVICE_TYPE_PHONE_CALL'));
    assert.ok(fgsService.includes('FOREGROUND_SERVICE_TYPE_MICROPHONE'));
    assert.ok(fgsService.includes('FOREGROUND_SERVICE_TYPE_CAMERA'));
    assert.ok(mainActivity.includes('WindowInsetsCompat'));
    assert.ok(mainActivity.includes('--pk-android-inset-top'));
    assert.ok(mainActivity.includes('POST_NOTIFICATIONS'));
    assert.ok(mainActivity.includes('BLUETOOTH_CONNECT'));
    assert.ok(mainActivity.includes('canUseFullScreenIntent'));
    assert.ok(stylesXml.includes('windowLayoutInDisplayCutoutMode'));
    assert.ok(capCfg.includes("insetsHandling: 'css'"));
    assert.ok(capCfg.includes("initialViewportFitValueHint: 'cover'"));
    assert.ok(cssSrc.includes('--pk-android-inset-top'));
    assert.ok(
      cssSrc.includes(
        'max(env(safe-area-inset-top, 0px), var(--safe-area-inset-top, 0px), var(--pk-android-inset-top, 0px))'
      )
    );

    // 3. Firestore app_config/android schema, rules, URL sanitization, TURN/API overrides & version policy
    assert.ok(blueprintSrc.includes('"/app_config/{platformId}"'));
    assert.ok(rulesSrc.includes('match /app_config/{platformId}'));
    assert.ok(rulesSrc.includes('isValidAppRemoteConfig'));

    const {
      sanitizeRemoteHttpsUrl,
      sanitizeRemoteTurnUrl,
      evaluateRemoteVersionPolicy,
      setRemoteAppConfigForRuntime,
    } = await import('../src/lib/remoteAppConfig');
    const { getApiBaseUrl } = await import('../src/lib/api');
    const { buildRtcIceServers } = await import('../src/lib/webrtcConfig');

    // SSRF & scheme protection on remote URLs
    assert.equal(sanitizeRemoteHttpsUrl('https://api.pkchat.example/v1/'), 'https://api.pkchat.example/v1');
    assert.equal(sanitizeRemoteHttpsUrl('http://insecure.example'), '');
    assert.equal(sanitizeRemoteHttpsUrl('https://127.0.0.1/admin'), '');
    assert.equal(sanitizeRemoteHttpsUrl('https://169.254.169.254/latest'), '');
    assert.equal(sanitizeRemoteHttpsUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeRemoteTurnUrl('turns:turn.pkchat.example:5349?transport=tcp'), 'turns:turn.pkchat.example:5349?transport=tcp');
    assert.equal(sanitizeRemoteTurnUrl('https://evil.example'), '');

    // Version policy evaluation (graceful vs mandatory update)
    const upToDate = evaluateRemoteVersionPolicy('2026.11.15', {
      platform: 'android',
      minSupportedVersion: '2026.01.01',
      latestVersion: '2026.11.15',
      forceUpdate: false,
      featureFlags: {},
    });
    assert.equal(upToDate.updateAvailable, false);
    assert.equal(upToDate.forceUpdate, false);

    const graceful = evaluateRemoteVersionPolicy('2026.11.15', {
      platform: 'android',
      minSupportedVersion: '2026.01.01',
      latestVersion: '2027.02.01',
      forceUpdate: false,
      releaseNotes: 'Android 17 optimization',
      featureFlags: {},
    });
    assert.equal(graceful.updateAvailable, true);
    assert.equal(graceful.forceUpdate, false);

    const mandatory = evaluateRemoteVersionPolicy('2026.11.15', {
      platform: 'android',
      minSupportedVersion: '2026.12.01',
      latestVersion: '2027.02.01',
      forceUpdate: false,
      featureFlags: {},
    });
    assert.equal(mandatory.updateAvailable, true);
    assert.equal(mandatory.belowMinSupported, true);
    assert.equal(mandatory.forceUpdate, true);

    // Remote API base URL + public TURN URL/username override live wiring (secrets stay server-side)
    setRemoteAppConfigForRuntime({
      apiBaseUrl: 'https://api.pkchat.example',
      turnUrl: 'turns:relay.pkchat.example:5349',
      turnUsername: 'remote_u',
    });
    assert.equal(getApiBaseUrl(), 'https://api.pkchat.example');
    const servers = buildRtcIceServers();
    assert.ok(servers.some((s) => s.urls === 'turns:relay.pkchat.example:5349' && s.username === 'remote_u' && !s.credential));
    // Clean up runtime override
    setRemoteAppConfigForRuntime({ apiBaseUrl: '', turnUrl: '', turnUsername: '' });
  });

  await runCase('APK & Google Play 14-Day Closed Testing Readiness: Just-in-Time Permissions, Zero Dead-Ends & Keystore Parity', async () => {
    const mainActivity = fs.readFileSync(
      path.resolve('android/app/src/main/java/com/pkset/app/MainActivity.java'),
      'utf8'
    );
    const nativeAuthSrc = fs.readFileSync(path.resolve('src/lib/nativeGoogleAuth.ts'), 'utf8');
    const nativePushSrc = fs.readFileSync(path.resolve('src/lib/nativePushNotifications.ts'), 'utf8');
    const onboardingSrc = fs.readFileSync(path.resolve('src/components/OnboardingFlow.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.resolve('src/components/CallsView.tsx'), 'utf8');
    const liveClassSrc = fs.readFileSync(path.resolve('src/components/PkLiveClassRoom.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const ctxSrc = fs.readFileSync(path.resolve('src/context/PkChatContext.tsx'), 'utf8');
    const wfSrc = fs.readFileSync(path.resolve('.github/workflows/build-android-apk.yml'), 'utf8');

    // 1. No first-launch permission popup crash/blocking in MainActivity.onCreate()
    assert.ok(!mainActivity.includes('requestModernAndroidRuntimePermissions()'));
    assert.ok(mainActivity.includes('addJavascriptInterface(new PkAndroidPermissionsBridge(), "PkAndroidPermissions")'));
    assert.ok(mainActivity.includes('public void requestNotificationPermission()'));
    assert.ok(mainActivity.includes('public void requestCameraPermission()'));
    assert.ok(mainActivity.includes('public void requestAudioPermission()'));
    assert.ok(mainActivity.includes('public void requestCallPermissions(boolean includeVideo)'));
    assert.ok(mainActivity.includes('public void openFullScreenIntentSettings()'));
    assert.ok(mainActivity.includes('public void openAppSettings()'));
    assert.ok(mainActivity.includes('ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT'));
    assert.ok(mainActivity.includes('pkchat-android-permissions-result'));

    // 2. androidPermissions runtime helper safely no-ops on web and formats clear errors
    const { ensureFeaturePermissions, formatMediaPermissionError } = await import(
      '../src/lib/androidPermissions'
    );
    const webPerm = await ensureFeaturePermissions('call_video');
    assert.equal(webPerm.granted, true);
    assert.equal(webPerm.nativeAndroid, false);

    const deniedErr = new Error('Permission denied');
    deniedErr.name = 'NotAllowedError';
    assert.ok(formatMediaPermissionError(deniedErr, 'microphone').includes('Microphone permission is denied'));
    const notFoundErr = new Error('Requested device not found');
    notFoundErr.name = 'NotFoundError';
    assert.ok(formatMediaPermissionError(notFoundErr, 'camera').includes('No camera was detected'));

    // 3. Native Google Auth Credential Manager fallback + SHA-1 diagnostics
    assert.ok(nativeAuthSrc.includes('useCredentialManager: false'));
    assert.ok(nativeAuthSrc.includes('useCredentialManager: true'));
    assert.ok(nativeAuthSrc.includes('DEVELOPER_ERROR'));
    assert.ok(nativeAuthSrc.includes('Play App Signing SHA-1'));

    // 4. Zero fresh-install onboarding dead-ends & phone/OTP fallback
    assert.ok(onboardingSrc.includes('Skip Photo for Now'));
    assert.ok(onboardingSrc.includes('Skip Phone for Now'));
    assert.ok(onboardingSrc.includes('Verify via SMS OTP'));
    assert.ok(onboardingSrc.includes('sendPhoneOtp('));
    assert.ok(onboardingSrc.includes('verifyPhoneOtp('));
    assert.ok(onboardingSrc.includes("ensureFeaturePermissions('camera')"));
    assert.ok(ctxSrc.includes('const anonCred = await signInAnonymously(auth)'));
    assert.ok(ctxSrc.includes('Sign in with Gmail or Phone first so PK Chat can schedule cloud posts.'));

    // 5. Just-in-time feature permissions + clear Settings recovery across Calls, Live Class, Chat, Push
    assert.ok(callsSrc.includes("ensureFeaturePermissions(wantVideo ? 'call_video' : 'call_audio')"));
    assert.ok(callsSrc.includes("ensureFeaturePermissions(targetIsVideo ? 'call_video' : 'call_audio')"));
    assert.ok(callsSrc.includes('Allow Lock-Screen Calls'));
    assert.ok(callsSrc.includes('Open App Settings'));
    assert.ok(liveClassSrc.includes("ensureFeaturePermissions('call_video')"));
    assert.ok(liveClassSrc.includes('Retry Camera/Mic'));
    assert.ok(chatSrc.includes("ensureFeaturePermissions('microphone')"));
    assert.ok(chatSrc.includes('Open App Settings'));
    assert.ok(nativePushSrc.includes("ensureFeaturePermissions('notifications')"));

    // 6. APK + Play Store AAB release keystore & Firebase config parity in CI workflow
    assert.ok(wfSrc.includes('"com.pkset.app"'));
    assert.ok(wfSrc.includes("keytool -list -v -keystore android/app/pkchat-release.keystore"));
    assert.ok(wfSrc.includes("grep -E 'SHA1:|SHA256:'"));
    assert.ok(wfSrc.includes('./gradlew assembleRelease bundleRelease --no-daemon'));
  });

  await runCase('100% Supabase Realtime Architecture: Messages, Calls/ICE & Zero Firebase Runtime Dependencies', async () => {
    const supabaseClientSrc = fs.readFileSync(path.resolve('src/lib/supabaseClient.ts'), 'utf8');
    const supabaseRtSrc = fs.readFileSync(path.resolve('src/lib/supabaseRealtime.ts'), 'utf8');
    const rtdbSrc = fs.readFileSync(path.resolve('src/lib/realtimeDb.ts'), 'utf8');
    const profileStorageSrc = fs.readFileSync(path.resolve('src/lib/profileStorage.ts'), 'utf8');
    const ctxSrc = fs.readFileSync(path.resolve('src/context/PkChatContext.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.resolve('src/components/CallsView.tsx'), 'utf8');

    assert.equal(fs.existsSync(path.resolve('src/lib/firebase.ts')), false);
    assert.ok(supabaseClientSrc.includes('createClient'));
    assert.ok(supabaseRtSrc.includes('publishMessageToSupabase'));
    assert.ok(!profileStorageSrc.includes('firebase/storage'));

    const { sanitizeRtdbKey } = await import('../src/lib/realtimeDb');
    assert.equal(sanitizeRtdbKey('user.a#b$c[0]/test'), 'user_a_b_c_0_test');

    assert.ok(rtdbSrc.includes('publishCallToRtdb'));
    assert.ok(ctxSrc.includes('publishMessageToSupabase'));
    assert.ok(ctxSrc.includes('publishCallToRtdb'));
    assert.ok(ctxSrc.includes('updateCallInRtdb'));
    assert.ok(callsSrc.includes('publishIceCandidateToRtdb'));
    assert.ok(callsSrc.includes('subscribeIceCandidatesFromRtdb'));
  });

  await runCase('100% WhatsApp Chat/Voice Recorder, Status & Calls/Dialer Redesign Powered by Firebase RTDB (<250KB, Zero Storage, Sky-Blue Glass)', () => {
    const rtdbSrc = fs.readFileSync(path.resolve('src/lib/realtimeDb.ts'), 'utf8');
    const statusMediaSrc = fs.readFileSync(path.resolve('src/lib/statusMedia.ts'), 'utf8');
    const dbRulesRaw = fs.readFileSync(path.resolve('database.rules.json'), 'utf8');
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const statusSrc = fs.readFileSync(path.resolve('src/components/StatusUpdatesView.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.resolve('src/components/CallsView.tsx'), 'utf8');
    const incomingSrc = fs.readFileSync(path.resolve('src/components/IncomingCallOverlay.tsx'), 'utf8');
    const ctxSrc = fs.readFileSync(path.resolve('src/context/PkChatContext.tsx'), 'utf8');

    // 1. RTDB live typing, online presence, calls/{callId} signaling & strict < 250KB base64 cap
    assert.ok(rtdbSrc.includes('RTDB_MAX_DATA_URL_CHARS = 250000'));
    assert.ok(statusMediaSrc.includes('FIRESTORE_SAFE_MEDIA_CHARS = 250000'));
    assert.ok(rtdbSrc.includes('export async function setChatTypingInRtdb'));
    assert.ok(rtdbSrc.includes('export function subscribeChatTypingFromRtdb'));
    assert.ok(rtdbSrc.includes('export async function setUserOnlinePresenceInRtdb'));
    assert.ok(rtdbSrc.includes('export function subscribeUserPresenceFromRtdb'));
    assert.ok(rtdbSrc.includes('`calls/${safeCallId}`'));
    assert.ok(dbRulesRaw.includes('"calls"'));
    assert.ok(dbRulesRaw.includes('"rtdb_typing"'));
    assert.ok(dbRulesRaw.includes('"rtdb_presence"'));
    assert.ok(ctxSrc.includes('setChatTypingInRtdb'));
    assert.ok(ctxSrc.includes('setUserOnlinePresenceInRtdb'));

    // 2. WhatsApp Chat Box & Voice Message Recorder in Light Sky-Blue Glassmorphism
    assert.ok(chatSrc.includes('WHATSAPP_DOODLE_PATTERN_URI'));
    assert.ok(chatSrc.includes('pk-sent-bubble-glass'));
    assert.ok(chatSrc.includes('pk-sky-glass-btn'));
    assert.ok(chatSrc.includes('#0284C7'));
    assert.ok(chatSrc.includes('WhatsAppVoiceNoteBubble'));
    assert.ok(chatSrc.includes('handleMicPointerDown'));
    assert.ok(chatSrc.includes('Slide to cancel'));
    assert.ok(chatSrc.includes('audioBitsPerSecond: 24000'));
    assert.ok(chatSrc.includes('subscribeChatTypingFromRtdb'));
    assert.ok(chatSrc.includes('subscribeUserPresenceFromRtdb'));

    // 3. WhatsApp Status Section (My status, Recent/Viewed, Photo dark preview, Text composer, 5s viewer + hold-to-pause + viewers eye)
    assert.ok(statusSrc.includes('const DURATION_MS = 5000'));
    assert.ok(statusSrc.includes('My status'));
    assert.ok(statusSrc.includes('Recent updates'));
    assert.ok(statusSrc.includes('Viewed updates'));
    assert.ok(statusSrc.includes('Add a caption...'));
    assert.ok(statusSrc.includes('Type a status'));
    assert.ok(statusSrc.includes('onPointerDown={() => setViewerPaused(true)}'));
    assert.ok(statusSrc.includes('viewersDrawerOpen'));
    assert.ok(statusSrc.includes('#0EA5E9'));
    assert.ok(statusSrc.includes('pk-sky-glass-btn'));

    // 4. WhatsApp Calls & Dialer Section (Create call link, Recent history, Contacts/Dial Pad toggle, dark blurred Ringing & Active Audio/Video)
    assert.ok(callsSrc.includes('Create call link'));
    assert.ok(callsSrc.includes('dialerPickerTab'));
    assert.ok(callsSrc.includes('Dial Pad'));
    assert.ok(callsSrc.includes('pk-sky-glass-btn'));
    assert.ok(callsSrc.includes('This number is not registered on PK Chat'));
    assert.ok(incomingSrc.includes('#0B141A'));
    assert.ok(incomingSrc.includes('#EA0038'));
    assert.ok(incomingSrc.includes('pk-sky-glass-btn'));
    assert.ok(incomingSrc.includes('Ringing...'));
  });

  await runCase('Exact WhatsApp Mobile UI Sizing, Spacing, Typography & Touch Target Calibration Across All Screens', () => {
    const navSrc = fs.readFileSync(path.resolve('src/components/ScreenNavigator.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const statusSrc = fs.readFileSync(path.resolve('src/components/StatusUpdatesView.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.resolve('src/components/CallsView.tsx'), 'utf8');

    // 1. Global Mobile Viewport & Navigation Sizing (56px Top App Bar, 64px Bottom Nav Bar with 64x32 pills & 24px icons)
    assert.ok(navSrc.includes('h-[56px] min-h-[56px]'));
    assert.ok(navSrc.includes('text-[20px]'));
    assert.ok(navSrc.includes('w-[40px] h-[40px]'));
    assert.ok(navSrc.includes('w-[22px] h-[22px]'));
    assert.ok(navSrc.includes('h-[64px] min-h-[64px]'));
    assert.ok(navSrc.includes('w-[64px] max-w-[92%] h-[32px]'));
    assert.ok(navSrc.includes('w-[24px] h-[24px]'));
    assert.ok(navSrc.includes('text-[12px]'));

    // 2. Chats List & Inside Chat Screen Exact Proportions
    assert.ok(chatSrc.includes('min-h-[72px] h-[72px]'));
    assert.ok(chatSrc.includes('!w-[48px] !h-[48px]'));
    assert.ok(chatSrc.includes('h-[20px] min-w-[20px]'));
    assert.ok(chatSrc.includes('h-[56px] min-h-[56px]'));
    assert.ok(chatSrc.includes('!w-[40px] !h-[40px]'));
    assert.ok(chatSrc.includes('max-w-[78%]'));
    assert.ok(chatSrc.includes('text-[15px] leading-[1.4]'));
    assert.ok(chatSrc.includes('w-[15px] h-[15px]'));
    assert.ok(chatSrc.includes('text-[11px]'));
    assert.ok(chatSrc.includes('px-[12px] py-[8px]'));
    assert.ok(chatSrc.includes('rounded-[12px]'));
    assert.ok(chatSrc.includes('min-h-[48px]'));
    assert.ok(chatSrc.includes('rounded-[24px]'));
    assert.ok(chatSrc.includes('w-[48px] h-[48px]'));
    assert.ok(chatSrc.includes('w-[56px] h-[56px] rounded-[16px]'));

    // 3. Status (Updates) Ring Avatars (54px inside 2.5px ring + 3px gap = 65px) & FABs (56px primary + 44px secondary)
    assert.ok(statusSrc.includes('w-[65px] h-[65px]'));
    assert.ok(statusSrc.includes('viewBox="0 0 65 65"'));
    assert.ok(statusSrc.includes('strokeWidth="2.5"'));
    assert.ok(statusSrc.includes('!w-[54px] !h-[54px]'));
    assert.ok(statusSrc.includes('w-[20px] h-[20px]'));
    assert.ok(statusSrc.includes('w-[44px] h-[44px]'));
    assert.ok(statusSrc.includes('w-[56px] h-[56px] rounded-[16px]'));
    assert.ok(statusSrc.includes('gap-[16px]'));

    // 4. Calls History Rows (68px), 56px FAB & Dial Pad (68px circular keys, 24px digits, 11px letters, 60px Sky-Blue Glass Call button)
    assert.ok(callsSrc.includes('min-h-[68px] h-[68px]'));
    assert.ok(callsSrc.includes('!w-[48px] !h-[48px]'));
    assert.ok(callsSrc.includes('text-[13px]'));
    assert.ok(callsSrc.includes('w-[22px] h-[22px]'));
    assert.ok(callsSrc.includes('w-[56px] h-[56px] rounded-[16px]'));
    assert.ok(callsSrc.includes('w-[68px] h-[68px]'));
    assert.ok(callsSrc.includes('text-[24px]'));
    assert.ok(callsSrc.includes('text-[11px]'));
    assert.ok(callsSrc.includes('w-[60px] h-[60px]'));
  });

  await runCase('Zero-Green Sky-Blue Glassmorphism, Per-Chat Shared Themes, 3D/Soundmojis, Voice Transcribe, Polls, Reactions, Locked Chats & Scheduled Midnight Wishes', async () => {
    // 1. Strict Zero-Green verification across ALL files in src/
    const walkSrc = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkSrc(full));
        else if (/\.(ts|tsx|css)$/.test(entry.name)) out.push(full);
      }
      return out;
    };
    const bannedGreenPattern = /#25D366|#00A884|#008069|#DCF8C6|#D9FDD3|#005C4B|#128C7E|#075E54|#16A34A|#22C55E|#10B981|#059669|#047857|#14532D|#1DA851|#008F72|#1EBE5D|#7A9A78|#EFEAE2|#006B58|\b(?:bg|text|border|ring|from|to|via)-(?:green|emerald|teal)-/i;
    for (const file of walkSrc(path.resolve('src'))) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(bannedGreenPattern.test(content), false, `Zero-Green violation in ${path.relative(process.cwd(), file)}`);
    }

    // 2. Verify CSS Sky-Blue Glass utility classes & 3D/Effects keyframes
    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    assert.ok(cssSrc.includes('.pk-sky-glass-btn'));
    assert.ok(cssSrc.includes('.pk-sky-glass-pill'));
    assert.ok(cssSrc.includes('.pk-sent-bubble-glass'));
    assert.ok(cssSrc.includes('.pk-sky-glass-header'));
    assert.ok(cssSrc.includes('.animate-pk-3d-emoji'));
    assert.ok(cssSrc.includes('.animate-pk-confetti-fall'));
    assert.ok(cssSrc.includes('.animate-pk-heart-rise'));

    // 3. Verify 4-Tab Bottom Navigation ([Chats] | [Updates] | [PK Chat Live] | [Calls])
    const navSrc = fs.readFileSync(path.resolve('src/components/ScreenNavigator.tsx'), 'utf8');
    assert.ok(navSrc.includes("label: t('nav.chats', 'Chats')"));
    assert.ok(navSrc.includes("label: t('nav.updates', 'Updates')"));
    assert.ok(navSrc.includes("label: 'PK Chat Live'"));
    assert.ok(navSrc.includes("label: t('nav.calls', 'Calls')"));
    assert.ok(navSrc.includes('pk-sky-glass-pill'));

    // 4. Verify Soundmojis, 3D Live Emojis & Full-Screen Effect Engine + Midnight Helper
    const soundmojisMod = await import('../src/lib/soundmojis');
    const chatThemesMod = await import('../src/lib/chatThemes');
    assert.ok(soundmojisMod.SOUNDMOJIS.length >= 5);
    assert.ok(soundmojisMod.THREE_D_LIVE_EMOJIS.length >= 10);
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('❤️'), true);
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('🎂🎉🥳'), true);
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('Hello world'), false);
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('❤️'), 'hearts');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('Happy birthday 🎂'), 'confetti');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('🚀 launch'), 'sparks');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('❄️ snow'), 'weather');
    const midnight = soundmojisMod.getTonightMidnightDate();
    assert.equal(midnight.getHours(), 0);
    assert.equal(midnight.getMinutes(), 0);
    assert.ok(chatThemesMod.CHAT_THEME_PRESETS.length >= 5);
    assert.ok(chatThemesMod.CHAT_THEME_MAX_DATA_URL_CHARS <= 250000);

    // 5. Verify RTDB Rules & Helpers for Shared Themes, Reactions/Edits/Polls, Disappearing, Effects & Scheduled Items
    const dbRulesRaw = fs.readFileSync(path.resolve('database.rules.json'), 'utf8');
    const rtdbSrc = fs.readFileSync(path.resolve('src/lib/realtimeDb.ts'), 'utf8');
    assert.ok(dbRulesRaw.includes('rtdb_chat_themes'));
    assert.ok(dbRulesRaw.includes('rtdb_message_meta'));
    assert.ok(dbRulesRaw.includes('rtdb_chat_settings'));
    assert.ok(dbRulesRaw.includes('rtdb_chat_effects'));
    assert.ok(dbRulesRaw.includes('rtdb_scheduled_items'));
    assert.ok(rtdbSrc.includes('setSharedChatThemeInRtdb'));
    assert.ok(rtdbSrc.includes('toggleMessageReactionInRtdb'));
    assert.ok(rtdbSrc.includes('editMessageInRtdb'));
    assert.ok(rtdbSrc.includes('deleteMessageForEveryoneInRtdb'));
    assert.ok(rtdbSrc.includes('votePollInRtdb'));
    assert.ok(rtdbSrc.includes('triggerChatEffectInRtdb'));
    assert.ok(rtdbSrc.includes('saveScheduledItemToRtdb'));

    // 6. Verify ChatWorkspace & StatusUpdatesView UI features
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const statusSrc = fs.readFileSync(path.resolve('src/components/StatusUpdatesView.tsx'), 'utf8');
    assert.ok(chatSrc.includes('Transcribe'));
    assert.ok(chatSrc.includes('Chat theme'));
    assert.ok(chatSrc.includes('Set theme for:'));
    assert.ok(chatSrc.includes('Locked chats'));
    assert.ok(chatSrc.includes('Disappearing messages'));
    assert.ok(chatSrc.includes('Media, links, and docs'));
    assert.ok(chatSrc.includes('3D Live Emojis'));
    assert.ok(chatSrc.includes('Soundmojis'));
    assert.ok(chatSrc.includes('Create poll'));
    assert.ok(chatSrc.includes('This message was deleted'));
    assert.ok(chatSrc.includes('Tonight 12:00 AM'));
    assert.ok(statusSrc.includes('Tonight 12:00 AM'));
    assert.ok(statusSrc.includes('handleScheduleStatus'));
  });

  await runCase('Exact WhatsApp Clone Structure: PK Chat Live in Communities Slot, Slide-Up-to-Lock + Pause/Resume Voice Recorder, 9-Row WhatsApp Settings Hub & Preserved Classic Dial Pad', () => {
    const navSrc = fs.readFileSync(path.resolve('src/components/ScreenNavigator.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const classSrc = fs.readFileSync(path.resolve('src/components/ClassWhiteboardView.tsx'), 'utf8');
    const settingsSrc = fs.readFileSync(path.resolve('src/components/SettingsAndBillingView.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.resolve('src/components/CallsView.tsx'), 'utf8');

    // 1. Dedicated PK Chat Live in WhatsApp Communities slot 3 + Full-screen mobile chat without overlapping chrome
    assert.ok(navSrc.includes("key: 'pk_chat_live'"));
    assert.ok(navSrc.includes("label: 'PK Chat Live'"));
    assert.ok(navSrc.includes("setActiveScreen('class_room')"));
    assert.ok(navSrc.includes('isFullScreenMobileChat'));
    assert.ok(classSrc.includes('PK Chat Live'));

    // 2. Full WhatsApp Voice Recorder: Hold, Slide-left-to-cancel, Slide-up-to-lock, Pause/Resume, Delete & Send
    assert.ok(chatSrc.includes('micDragOffsetY'));
    assert.ok(chatSrc.includes('recordingPaused'));
    assert.ok(chatSrc.includes('handleTogglePauseRecording'));
    assert.ok(chatSrc.includes('Slide up to lock'));
    assert.ok(chatSrc.includes('Delete voice recording'));
    assert.ok(chatSrc.includes('Pause voice recording'));
    assert.ok(chatSrc.includes('h-[100dvh] lg:h-[calc(100dvh-3.5rem)]'));

    // 3. Exact 9 Official WhatsApp Settings Rows in Order + Top Profile Card with QR Code Icon
    const requiredSettingsOrder = [
      "title: 'Account'",
      "title: 'Privacy'",
      "title: 'Avatar'",
      "title: 'Chats'",
      "title: 'Notifications'",
      "title: 'Storage and data'",
      "title: 'App language'",
      "title: 'Help'",
      "title: 'Invite a friend'",
    ];
    let lastIdx = -1;
    for (const token of requiredSettingsOrder) {
      const idx = settingsSrc.indexOf(token);
      assert.ok(idx > lastIdx, `Expected WhatsApp Settings row ${token} in exact order`);
      lastIdx = idx;
    }
    assert.ok(settingsSrc.includes('Open my PK Chat QR code'));
    assert.ok(settingsSrc.includes('min-h-[64px]'));

    // 4. Classic Dial Pad preserved intact in CallsView
    assert.ok(callsSrc.includes('w-[68px] h-[68px]'));
    assert.ok(callsSrc.includes('w-[60px] h-[60px]'));
    assert.ok(callsSrc.includes('pk-sky-glass-btn'));
  });

  await runCase('Box-Free Standalone Emojis, Middle Finger (🖕), Per-Emoji Skin Tones & Synced Rain/Good-Night/Mood Ambient Effects', async () => {
    const soundmojisMod = await import('../src/lib/soundmojis');
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const rtdbSrc = fs.readFileSync(path.resolve('src/lib/realtimeDb.ts'), 'utf8');

    // 1. Standalone emoji detection including 😂, 🖕, and skin-toned 🖕🏽
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('😂'), true);
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('🖕'), true);
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('🖕🏽'), true);
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('🌧️'), true);
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('🌙'), true);
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('Regular text'), false);

    // 2. Per-emoji skin-tone eligibility (eligible gestures like 🖕 👍 get 6 tones; ineligible like 😂 🌧️ stay untouched)
    assert.equal(soundmojisMod.isSkinToneEligibleEmoji('🖕'), true);
    assert.equal(soundmojisMod.isSkinToneEligibleEmoji('👍'), true);
    assert.equal(soundmojisMod.isSkinToneEligibleEmoji('🙏'), true);
    assert.equal(soundmojisMod.isSkinToneEligibleEmoji('😂'), false);
    assert.equal(soundmojisMod.isSkinToneEligibleEmoji('🌧️'), false);
    assert.equal(soundmojisMod.isSkinToneEligibleEmoji('🌙'), false);
    assert.equal(soundmojisMod.applySkinToneToEmoji('🖕', '\u{1F3FD}'), '🖕🏽');
    assert.equal(soundmojisMod.applySkinToneToEmoji('😂', '\u{1F3FD}'), '😂');
    assert.equal(soundmojisMod.getSkinToneVariants('🖕').length, 6);
    assert.equal(soundmojisMod.getSkinToneVariants('😂').length, 1);

    // 3. Synchronized Ambient Effects strictly for matching emojis (regular emojis return null)
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('🌧️'), 'rain');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('🌦️'), 'rain');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('⛈️'), 'rain');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('🌙'), 'night');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('😴'), 'night');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('🌟'), 'night');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('✨'), 'night');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('❤️'), 'hearts');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('🎉'), 'confetti');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('🔥'), 'sparks');
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('😂'), null);
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('🖕'), null);
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('🖕🏽'), null);
    assert.equal(soundmojisMod.detectFullScreenEmojiEffect('👍'), null);

    // 4. Box-free standalone rendering, middle finger picker inclusion, skin-tone popover & synced rain/night overlays
    const emojiCatalogMod = await import('../src/lib/whatsappEmojis');
    const allCatalogEmojis = emojiCatalogMod.WHATSAPP_EMOJI_CATEGORIES.flatMap((c) => [...c.emojis]);
    assert.ok(allCatalogEmojis.includes('🖕'));
    assert.ok(chatSrc.includes('isStandaloneEmojiBubble'));
    assert.ok(chatSrc.includes('bg-transparent border-0 shadow-none'));
    assert.ok(chatSrc.includes('Choose emoji skin tone'));
    assert.ok(chatSrc.includes('animate-pk-raindrop-fall'));
    assert.ok(chatSrc.includes('animate-pk-rain-trickle'));
    assert.ok(chatSrc.includes('animate-pk-moon-glow'));
    assert.ok(chatSrc.includes('animate-pk-star-twinkle'));
    assert.ok(cssSrc.includes('.pk-emoji-glyph'));
    assert.ok(cssSrc.includes('.animate-pk-ambient-veil'));
    assert.ok(rtdbSrc.includes("'rain' | 'night'"));
  });

  await runCase('Full 8-Category WhatsApp Emoji Set, Zero-Tofu Rendering, Search/Recents, Flag Support & Translation Relay Permission Guard', async () => {
    const emojiCatalogMod = await import('../src/lib/whatsappEmojis');
    const soundmojisMod = await import('../src/lib/soundmojis');
    const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const ctxSrc = fs.readFileSync(path.resolve('src/context/PkChatContext.tsx'), 'utf8');

    // 1. All 8 official WhatsApp categories present and richly populated
    const categoryIds = emojiCatalogMod.WHATSAPP_EMOJI_CATEGORIES.map((c) => c.id);
    assert.deepEqual(categoryIds, [
      'smileys',
      'animals',
      'food',
      'travel',
      'activities',
      'objects',
      'symbols',
      'flags',
    ]);
    const allEmojis = emojiCatalogMod.WHATSAPP_EMOJI_CATEGORIES.flatMap((c) => [...c.emojis]);
    assert.ok(allEmojis.length >= 600, `Expected >= 600 categorized emojis, got ${allEmojis.length}`);
    for (const required of ['😂', '🖕', '🌧️', '🌦️', '⛈️', '🌙', '😴', '🌟', '✨', '🇮🇳', '🇺🇸']) {
      assert.ok(allEmojis.includes(required), `Missing required WhatsApp emoji ${required}`);
    }

    // 2. Fast emoji search & standalone flag box-free detection
    assert.ok(emojiCatalogMod.searchWhatsAppEmojis('middle').includes('🖕'));
    assert.ok(emojiCatalogMod.searchWhatsAppEmojis('rain').includes('🌧️'));
    assert.ok(emojiCatalogMod.searchWhatsAppEmojis('night').includes('🌙'));
    assert.ok(emojiCatalogMod.searchWhatsAppEmojis('india').includes('🇮🇳'));
    assert.equal(soundmojisMod.isLarge3DEmojiMessage('🇮🇳'), true);
    assert.equal(soundmojisMod.isSkinToneEligibleEmoji('💃'), true);
    assert.equal(soundmojisMod.isSkinToneEligibleEmoji('🇮🇳'), false);

    // 3. Zero-tofu full-color emoji font stack + immediate composer clearing + backspace
    assert.ok(indexHtml.includes('Noto+Color+Emoji'));
    assert.ok(cssSrc.includes('Noto Color Emoji'));
    assert.ok(chatSrc.includes('WHATSAPP_EMOJI_CATEGORIES'));
    assert.ok(chatSrc.includes('handleBackspaceMessageInput'));
    assert.ok(chatSrc.includes('Search emojis'));

    // 4. Translation relay permission error guard in PkChatContext
    assert.ok(ctxSrc.includes('firestoreMessageCreated'));
    assert.ok(ctxSrc.includes('persistTranslationSafe'));
  });

  await runCase('Chats List Sky-Blue Status Ring on Active Status Avatars & Tap-to-View Status Flow', async () => {
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const statusSrc = fs.readFileSync(path.resolve('src/components/StatusUpdatesView.tsx'), 'utf8');

    // 1. Sky-Blue Status Ring component & active-status lookup map present in ChatWorkspace
    assert.ok(chatSrc.includes('function ChatListAvatarWithStatusRing'));
    assert.ok(chatSrc.includes('const activeStatusByUid = useMemo'));
    assert.ok(chatSrc.includes('const openAuthorStatusViewer = useCallback'));
    assert.ok(chatSrc.includes("stroke={isUnseen ? '#0EA5E9' : '#7DD3FC'}"));
    assert.ok(chatSrc.includes('data-status-ring={statusInfo?.hasUnseen ? \'unseen\' : \'viewed\'}'));

    // 2. Clean tap separation: tapping ringed avatar stops propagation & opens status viewer; tapping row opens chat
    assert.ok(chatSrc.includes('ev.stopPropagation();\n        onOpenStatus?.();'));
    assert.ok(chatSrc.includes('pkchat_pending_status_author_uid'));
    assert.ok(chatSrc.includes('pkchat-open-status-author'));

    // 3. StatusUpdatesView consumes pending author UID, opens viewer directly (marking viewed), and returns cleanly on close
    assert.ok(statusSrc.includes('pkchat_pending_status_author_uid'));
    assert.ok(statusSrc.includes('pkchat-open-status-author'));
    assert.ok(statusSrc.includes('returnScreenAfterViewerRef'));
    assert.ok(statusSrc.includes('markStatusViewed(activeStory.statusId)'));
  });

  await runCase('Outgoing & Incoming Audio/Video Calls: Android Permissions, WebView Auto-Grant, Immediate Post-Login Listener & Clock-Skew-Proof Signaling', async () => {
    const callSig = await import('../src/lib/callSignaling');
    const webrtcMod = await import('../src/lib/webrtcConfig');
    const manifestSrc = fs.readFileSync(path.resolve('android/app/src/main/AndroidManifest.xml'), 'utf8');
    const mainActSrc = fs.readFileSync(path.resolve('android/app/src/main/java/com/pkset/app/MainActivity.java'), 'utf8');
    const ctxSrc = fs.readFileSync(path.resolve('src/context/PkChatContext.tsx'), 'utf8');
    const overlaySrc = fs.readFileSync(path.resolve('src/components/IncomingCallOverlay.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.resolve('src/components/CallsView.tsx'), 'utf8');
    const rtdbSrc = fs.readFileSync(path.resolve('src/lib/realtimeDb.ts'), 'utf8');

    // 1. All 6 required AndroidManifest permissions present
    for (const perm of [
      'android.permission.INTERNET',
      'android.permission.ACCESS_NETWORK_STATE',
      'android.permission.RECORD_AUDIO',
      'android.permission.CAMERA',
      'android.permission.MODIFY_AUDIO_SETTINGS',
      'android.permission.POST_NOTIFICATIONS',
    ]) {
      assert.ok(manifestSrc.includes(perm), `Missing AndroidManifest permission ${perm}`);
    }

    // 2. MainActivity WebView auto-prompts/grants WebRTC mic & camera + routes call audio via AudioManager
    assert.ok(mainActSrc.includes('class PkCallWebChromeClient extends BridgeWebChromeClient'));
    assert.ok(mainActSrc.includes('public void onPermissionRequest(final PermissionRequest request)'));
    assert.ok(mainActSrc.includes('PermissionRequest.RESOURCE_AUDIO_CAPTURE'));
    assert.ok(mainActSrc.includes('PermissionRequest.RESOURCE_VIDEO_CAPTURE'));
    assert.ok(mainActSrc.includes('setMediaPlaybackRequiresUserGesture(false)'));
    assert.ok(mainActSrc.includes('AudioManager.MODE_IN_COMMUNICATION'));
    assert.ok(mainActSrc.includes('public void setCallAudioMode(boolean active, boolean speakerOn)'));

    // 3. Clock-skew-proof call record merge (active beats ringing & ended beats active even with earlier clock)
    const callerCreated = {
      callId: 'call_skew_1',
      callerId: 'uid_caller',
      callerName: 'Caller A',
      participantIds: ['uid_caller', 'uid_receiver'],
      callType: 'audio' as const,
      status: 'ringing' as const,
      sourceLanguage: 'en',
      targetLanguage: 'ta',
      durationSeconds: 0,
      offerSdp: 'v=0\r\no=- offer',
      createdAt: '2026-12-04T10:00:10.000Z',
      updatedAt: '2026-12-04T10:00:10.000Z',
    };
    const receiverAnsweredEarlierClock = {
      ...callerCreated,
      status: 'active' as const,
      offerSdp: undefined,
      answerSdp: 'v=0\r\no=- answer',
      updatedAt: '2026-12-04T10:00:05.000Z',
    };
    const mergedActive = callSig.mergeCallRecord(callerCreated, receiverAnsweredEarlierClock);
    assert.equal(mergedActive.status, 'active');
    assert.equal(mergedActive.offerSdp, 'v=0\r\no=- offer');
    assert.equal(mergedActive.answerSdp, 'v=0\r\no=- answer');

    const receiverEndedEarlierClock = {
      ...mergedActive,
      status: 'ended' as const,
      durationSeconds: 42,
      updatedAt: '2026-12-04T10:00:02.000Z',
    };
    const mergedEnded = callSig.mergeCallRecord(mergedActive, receiverEndedEarlierClock);
    assert.equal(mergedEnded.status, 'ended');
    assert.equal(mergedEnded.durationSeconds, 42);

    // 4. Fresh incoming call filter accepts live ringing calls & ignores stale >2min historical docs
    const nowMs = Date.parse('2026-12-04T10:00:30.000Z');
    assert.equal(callSig.isFreshIncomingCall(callerCreated, 'uid_receiver', null, nowMs), true);
    assert.equal(callSig.isFreshIncomingCall(callerCreated, 'uid_caller', null, nowMs), false);
    const staleCall = { ...callerCreated, updatedAt: '2026-12-04T09:50:00.000Z' };
    assert.equal(callSig.isFreshIncomingCall(staleCall, 'uid_receiver', null, nowMs), false);

    // 5. Ordered participantIds preserves caller-first order for Firestore trickle ICE rules
    assert.deepEqual(
      callSig.resolveOrderedCallParticipants({
        recordParticipants: ['uid_caller', 'uid_receiver'],
        callerId: 'uid_caller',
        currentUid: 'uid_receiver',
      }),
      ['uid_caller', 'uid_receiver']
    );
    assert.deepEqual(
      callSig.resolveOrderedCallParticipants({
        callerId: 'uid_caller',
        currentUid: 'uid_receiver',
      }),
      ['uid_caller', 'uid_receiver']
    );

    // 6. WebRTC peer config, RTDB serverTimestamp & immediate post-login incoming call listener
    const rtcCfg = webrtcMod.buildRtcPeerConfiguration();
    assert.ok((rtcCfg.iceServers?.length || 0) >= 5);
    assert.equal(rtcCfg.iceCandidatePoolSize, 4);
    assert.ok(rtdbSrc.includes('rtdbServerTimestamp()'));
    assert.ok(rtdbSrc.includes('rtdb_calls/${safeCallId}/participantIds'));
    assert.ok(ctxSrc.includes('Dedicated incoming & active call signaling listener — starts IMMEDIATELY after login'));
    assert.ok(ctxSrc.includes('mergeCallRecordLists'));
    assert.ok(overlaySrc.includes('const currentUid = firebaseUser?.uid || userProfile?.uid;'));
    assert.ok(overlaySrc.includes('pkchat-native-incoming-call'));
    assert.ok(callsSrc.includes('acquireCallMediaStream'));
    assert.ok(callsSrc.includes('completeCalleeWebRtcAnswer'));
    assert.ok(callsSrc.includes('setAndroidCallAudioMode'));
  });

  await runCase('Streamlined Glassmorphic Shell: Always-Visible Header Weather Pill, Clean Chats Search/Filters & Frosted Updates/Calls', async () => {
    const cssSrc = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    const navSrc = fs.readFileSync(path.resolve('src/components/ScreenNavigator.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const statusSrc = fs.readFileSync(path.resolve('src/components/StatusUpdatesView.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.resolve('src/components/CallsView.tsx'), 'utf8');

    // 1. Exact Light Sky-Blue Glassmorphism CSS tokens (--sky-bg, --glass-bg, --glass-border, .pk-glass-row)
    assert.ok(cssSrc.includes('--sky-bg: linear-gradient(180deg, #dff3ff 0%, #c4e7ff 55%, #eaf7ff 100%)'));
    assert.ok(cssSrc.includes('--glass-bg: rgba(255, 255, 255, 0.58)'));
    assert.ok(cssSrc.includes('--glass-border: rgba(255, 255, 255, 0.85)'));
    assert.ok(cssSrc.includes('.pk-glass-row'));

    // 2. Live weather pill is always visible (inline-flex, not hidden on mobile) alongside PK Chat in frosted header
    assert.ok(navSrc.includes('bg-white/58 dark:bg-[#0a192f]/90 backdrop-blur-[14px]'));
    assert.ok(navSrc.includes('pk-weather-pill inline-flex'));
    assert.ok(navSrc.includes('{weatherSnapshot.icon}'));
    assert.ok(navSrc.includes('{weatherSnapshot.tempC}°C'));
    assert.ok(navSrc.includes('· {weatherSnapshot.city}'));
    assert.ok(navSrc.includes("new CustomEvent('pkchat-focus-search')"));

    // 3. Chats tab leads cleanly with #chat-search input, All/Unread/Groups chips & frosted chat rows
    assert.ok(chatSrc.includes('id="chat-search"'));
    assert.ok(chatSrc.includes('placeholder="Search or start new chat..."'));
    assert.ok(chatSrc.includes("(['all', 'unread', 'groups', 'direct'] as const)"));
    assert.ok(chatSrc.includes('pk-glass-row'));

    // 4. Updates and Calls views use Light Sky-Blue Glassmorphism surfaces and clean headings
    assert.ok(statusSrc.includes('bg-white/58 dark:bg-[#111B21]/92 backdrop-blur-[14px]'));
    assert.ok(statusSrc.includes('Recent updates'));
    assert.ok(callsSrc.includes('bg-white/58 dark:bg-[#111B21]/92 backdrop-blur-[14px]'));
    assert.ok(callsSrc.includes('Recent calls'));
    assert.ok(callsSrc.includes('id="pk-dialer-section"'));
    assert.ok(callsSrc.includes('id="dial-input"'));
    assert.ok(callsSrc.includes("window.addEventListener('pkchat-dial-key'"));

    // 5. Global switchTab / pressKey / backspaceKey / startCall / startPKCall bridge wired cleanly (no window.alert)
    assert.ok(navSrc.includes('win.switchTab ='));
    assert.ok(navSrc.includes('win.pressKey ='));
    assert.ok(navSrc.includes('win.backspaceKey ='));
    assert.ok(navSrc.includes('win.startCall ='));
    assert.ok(navSrc.includes('win.startPKCall ='));
    assert.equal(navSrc.includes('window.alert('), false);
  });

  await runCase('Supabase Realtime Messaging, voice-messages Bucket Storage & Direct P2P WebRTC Signaling (Free Google STUN)', async () => {
    const sbClientMod = await import('../src/lib/supabaseClient');
    const sbRtMod = await import('../src/lib/supabaseRealtime');
    const webrtcMod = await import('../src/lib/webrtcConfig');
    const ctxSrc = fs.readFileSync(path.resolve('src/context/PkChatContext.tsx'), 'utf8');
    const chatSrc = fs.readFileSync(path.resolve('src/components/ChatWorkspace.tsx'), 'utf8');
    const callsSrc = fs.readFileSync(path.resolve('src/components/CallsView.tsx'), 'utf8');
    const overlaySrc = fs.readFileSync(path.resolve('src/components/IncomingCallOverlay.tsx'), 'utf8');
    const schemaSrc = fs.readFileSync(path.resolve('supabase/schema.sql'), 'utf8');
    const manifestSrc = fs.readFileSync(path.resolve('android/app/src/main/AndroidManifest.xml'), 'utf8');

    // 1. Supabase public client config & voice-messages Storage bucket
    const cfg = sbClientMod.getSupabaseConfig();
    assert.equal(cfg.url, 'https://qhyicdzlwtfhpaeglxfs.supabase.co');
    assert.ok(cfg.anonKey.startsWith('sb_publishable_'));
    assert.equal(sbClientMod.VOICE_MESSAGES_BUCKET, 'voice-messages');

    // 2. Security validation: HTTPS-only media URLs and path-traversal-proof channel/path sanitizer
    assert.equal(sbRtMod.isValidHttpsMediaUrl('https://qhyicdzlwtfhpaeglxfs.supabase.co/storage/v1/object/public/voice-messages/a.webm'), true);
    assert.equal(sbRtMod.isValidHttpsMediaUrl('http://insecure.example.com/a.webm'), false);
    assert.equal(sbRtMod.isValidHttpsMediaUrl('javascript:alert(1)'), false);
    assert.equal(sbRtMod.isValidHttpsMediaUrl('data:audio/webm;base64,AAAA'), false);
    assert.equal(sbRtMod.sanitizeSupabaseChannelKey('../../etc/passwd?x=1').includes('..'), false);
    assert.equal(sbRtMod.sanitizeSupabaseChannelKey('../../etc/passwd?x=1').includes('/'), false);

    // 3. Call signaling event-to-record state mapping across incoming-call, call-accepted, call-declined, call-ended & ice-candidate
    const ringingRec = sbRtMod.mapSupabaseSignalToCallRecord(
      'incoming-call',
      {
        callId: 'call_sb_1',
        senderId: 'uid_caller',
        callerId: 'uid_caller',
        callerName: 'Arun',
        callType: 'video',
        offerSdp: 'v=0\r\no=- sb-offer',
      },
      'uid_callee'
    );
    assert.ok(ringingRec);
    assert.equal(ringingRec?.status, 'ringing');
    assert.equal(ringingRec?.callType, 'video');
    assert.equal(ringingRec?.offerSdp, 'v=0\r\no=- sb-offer');

    const acceptedRec = sbRtMod.mapSupabaseSignalToCallRecord(
      'call-accepted',
      { callId: 'call_sb_1', senderId: 'uid_callee', callerId: 'uid_caller', answerSdp: 'v=0\r\no=- sb-answer' },
      'uid_caller'
    );
    assert.equal(acceptedRec?.status, 'active');
    assert.equal(acceptedRec?.answerSdp, 'v=0\r\no=- sb-answer');

    const declinedRec = sbRtMod.mapSupabaseSignalToCallRecord(
      'call-declined',
      { callId: 'call_sb_1', senderId: 'uid_callee', callerId: 'uid_caller' },
      'uid_caller'
    );
    assert.equal(declinedRec?.status, 'ended');

    const endedRec = sbRtMod.mapSupabaseSignalToCallRecord(
      'call-ended',
      { callId: 'call_sb_1', senderId: 'uid_callee', callerId: 'uid_caller', durationSeconds: 95 },
      'uid_caller'
    );
    assert.equal(endedRec?.status, 'ended');
    assert.equal(endedRec?.durationSeconds, 95);

    const iceRec = sbRtMod.mapSupabaseSignalToCallRecord(
      'ice-candidate',
      { callId: 'call_sb_1', senderId: 'uid_caller', candidate: '{"candidate":"cand"}' },
      'uid_callee'
    );
    assert.equal(iceRec, null);

    // 4. All 5 free Google STUN servers configured in WebRTC peer connection
    const rtcCfg = webrtcMod.buildRtcPeerConfiguration();
    const stunUrls = (rtcCfg.iceServers || []).flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]));
    for (const stun of [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun2.l.google.com:19302',
      'stun:stun3.l.google.com:19302',
      'stun:stun4.l.google.com:19302',
    ]) {
      assert.ok(stunUrls.includes(stun), `Missing free Google STUN server ${stun}`);
    }

    // 5. Source wiring: Realtime messaging, voice-messages upload with audio DSP, HD 720p/480p 24-30fps video & Android permissions
    assert.ok(ctxSrc.includes('subscribeUserCallSignalsFromSupabase'));
    assert.ok(ctxSrc.includes('subscribeChatMessagesFromSupabase'));
    assert.ok(ctxSrc.includes('publishMessageToSupabase'));
    assert.ok(ctxSrc.includes("broadcastSupabaseCallSignal("));
    assert.ok(ctxSrc.includes("'incoming-call'"));
    assert.ok(ctxSrc.includes("'webrtc-offer'"));
    assert.ok(ctxSrc.includes("'webrtc-answer'"));

    assert.ok(chatSrc.includes('uploadVoiceMessageToSupabase'));
    assert.ok(chatSrc.includes('echoCancellation: true'));
    assert.ok(chatSrc.includes('noiseSuppression: true'));
    assert.ok(chatSrc.includes('autoGainControl: true'));

    assert.ok(callsSrc.includes('subscribeCallPeerSignalsFromSupabase'));
    assert.ok(callsSrc.includes("'ice-candidate'"));
    assert.ok(callsSrc.includes('frameRate: { ideal: 24, max: 30 }'));
    assert.ok(overlaySrc.includes("'call-accepted'"));
    assert.ok(overlaySrc.includes("'call-declined'"));

    assert.ok(schemaSrc.includes('create table if not exists public.messages'));
    assert.ok(schemaSrc.includes("'voice-messages'"));
    assert.ok(manifestSrc.includes('android.permission.CAMERA'));
    assert.ok(manifestSrc.includes('android.permission.RECORD_AUDIO'));
    assert.ok(manifestSrc.includes('android.permission.MODIFY_AUDIO_SETTINGS'));
    assert.ok(manifestSrc.includes('android.permission.INTERNET'));
  });

  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.filter((r) => !r.passed).length;
  console.log(`\nSummary: ${passedCount} passed, ${failedCount} failed (total ${results.length})\n`);
  process.exit(failedCount > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal test harness error:', err);
  process.exit(1);
});
