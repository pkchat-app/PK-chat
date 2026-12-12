import type { ChatMessage, DirectChat, UserProfile } from '../types/pkchat';

/**
 * TEMPORARY TESTING SETUP (Isolated for 1-step removal when testing is finished)
 * -----------------------------------------------------------------------------
 * Provides:
 * - A persistent "Online" test contact in the Chats list
 * - Automatic incoming left-side text & voice replies in chronological order
 * - Seamless audio & video call auto-connect testing
 */
export const TEMP_TEST_CHAT_ENABLED = true;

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
