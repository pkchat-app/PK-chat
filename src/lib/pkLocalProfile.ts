import type { CallRecord, ChatMessage, ContactRecord, DirectChat } from '../types/pkchat';

export const PK_LOCAL_PHONE_KEY = 'pkchat_user_phone';
export const PK_LOCAL_PROFILE_KEY = 'pkchat_local_profile_v1';
export const PK_LOCAL_CALLS_KEY = 'pkchat_local_calls_v1';
export const PK_LOCAL_CHATS_KEY = 'pkchat_local_chats_v1';
export const PK_LOCAL_MESSAGES_KEY = 'pkchat_local_messages_v1';
export const PK_LOCAL_CONTACTS_KEY = 'pkchat_local_contacts_v1';

export interface PkLocalProfileSnapshot {
  uid: string;
  phoneNumber: string;
  fullName: string;
  hasCustomName?: boolean;
  about: string;
  bio: string;
  statusMessage: string;
  avatarUrl: string;
  country: string;
  countryCode: string;
  dialCode: string;
  preferredLanguage: string;
  preferredLanguageName: string;
  updatedAtIso: string;
}

const PK_CUSTOM_NAME_FLAG_PREFIX = 'pkchat_custom_name_v1:';

const DEFAULT_LOCAL_PROFILE: PkLocalProfileSnapshot = {
  uid: 'pkchat_local_user',
  phoneNumber: '',
  fullName: 'Friend',
  hasCustomName: false,
  about: 'Hey there! I am using PK Chat.',
  bio: '',
  statusMessage: '',
  avatarUrl: '',
  country: 'Sri Lanka',
  countryCode: 'LK',
  dialCode: '+94',
  preferredLanguage: 'en',
  preferredLanguageName: 'English',
  updatedAtIso: new Date().toISOString(),
};

function safeGetStorageItem(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {
    // Ignore storage access restrictions
  }
  return null;
}

function safeSetStorageItem(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore quota or storage restrictions
  }
}

function safeRemoveStorageItem(key: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access restrictions
  }
}

function hasSavedCustomNameFlagForUid(uid?: string | null): boolean {
  const clean = String(uid || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  if (!clean || clean === 'pkchat_local_user') return false;
  return safeGetStorageItem(`${PK_CUSTOM_NAME_FLAG_PREFIX}${clean}`) === '1';
}

function setSavedCustomNameFlagForUid(uid: string | undefined | null, enabled: boolean): void {
  const clean = String(uid || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  if (!clean || clean === 'pkchat_local_user') return;
  if (enabled) {
    safeSetStorageItem(`${PK_CUSTOM_NAME_FLAG_PREFIX}${clean}`, '1');
  } else {
    safeRemoveStorageItem(`${PK_CUSTOM_NAME_FLAG_PREFIX}${clean}`);
  }
}

export function getNeutralProfileFallback(phoneNumber?: string | null): string {
  const cleanPhone = sanitizeLocalPhoneNumber(phoneNumber || '');
  return cleanPhone || 'Friend';
}

export function isPlaceholderOrHandleDisplayName(
  name?: string | null,
  email?: string | null,
  options?: { allowConfirmedCustom?: boolean }
): boolean {
  const clean = String(name || '').trim();
  if (!clean) return true;
  if (/^friend$/i.test(clean)) return true;
  if (/^pk\s*(?:chat\s*)?(user|member|contact|caller)$/i.test(clean)) return true;
  if (/^jeradkaran\d*$/i.test(clean) || /^jeradprasanth\d*$/i.test(clean)) return true;
  if (clean.includes('@')) return true;
  if (/^\+?[\d\s().-]{6,}$/.test(clean)) return true;
  if (!options?.allowConfirmedCustom && /^prasan?th\s+keransiya$/i.test(clean)) {
    return true;
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail) {
    const localPart = (cleanEmail.split('@')[0] || '').toLowerCase();
    if (localPart && clean.toLowerCase() === localPart) {
      return true;
    }
  }
  return false;
}

export function resolveWhatsAppStyleDisplayName(params: {
  explicitName?: string | null;
  remoteName?: string | null;
  localName?: string | null;
  hasCustomName?: boolean;
  phoneNumber?: string | null;
  email?: string | null;
  fallback?: string;
}): { displayName: string; hasCustomName: boolean } {
  const cleanEmail = String(params.email || '').trim().toLowerCase();

  // 1) Explicit name typed by the user in Onboarding or Profile Settings
  const explicitTrimmed = String(params.explicitName || '').trim();
  if (explicitTrimmed) {
    const isRejectedExplicit =
      /^friend$/i.test(explicitTrimmed) ||
      /^pk\s*(?:chat\s*)?(user|member|contact|caller)$/i.test(explicitTrimmed) ||
      /^jeradkaran\d*$/i.test(explicitTrimmed) ||
      /^jeradprasanth\d*$/i.test(explicitTrimmed) ||
      /^\+?[\d\s().-]{6,}$/.test(explicitTrimmed) ||
      explicitTrimmed.includes('@') ||
      (cleanEmail && explicitTrimmed.toLowerCase() === (cleanEmail.split('@')[0] || '').toLowerCase());
    if (!isRejectedExplicit) {
      return { displayName: explicitTrimmed.slice(0, 100), hasCustomName: true };
    }
  }

  // 2) Previously confirmed local custom name or saved remote custom name (never email/Google metadata/founder fallback)
  const localTrimmed = String(params.localName || '').trim();
  if (
    localTrimmed &&
    !isPlaceholderOrHandleDisplayName(localTrimmed, cleanEmail, {
      allowConfirmedCustom: Boolean(params.hasCustomName),
    })
  ) {
    return { displayName: localTrimmed.slice(0, 100), hasCustomName: true };
  }

  const remoteTrimmed = String(params.remoteName || '').trim();
  if (
    remoteTrimmed &&
    !isPlaceholderOrHandleDisplayName(remoteTrimmed, cleanEmail, {
      allowConfirmedCustom: Boolean(params.hasCustomName),
    })
  ) {
    return { displayName: remoteTrimmed.slice(0, 100), hasCustomName: true };
  }

  // 3) Neutral fallback: phone number or 'Friend'
  const neutral =
    getNeutralProfileFallback(params.phoneNumber) ||
    (params.fallback || '').trim() ||
    'Friend';
  return { displayName: neutral.slice(0, 100), hasCustomName: false };
}

export function resolveProperDisplayName(params: {
  explicitName?: string | null;
  metaName?: string | null;
  remoteName?: string | null;
  localName?: string | null;
  hasCustomName?: boolean;
  phoneNumber?: string | null;
  email?: string | null;
  fallback?: string;
}): string {
  // metaName & email are intentionally never used to populate a user's PK CHAT display name
  return resolveWhatsAppStyleDisplayName({
    explicitName: params.explicitName,
    remoteName: params.remoteName,
    localName: params.localName,
    hasCustomName: params.hasCustomName,
    phoneNumber: params.phoneNumber,
    email: params.email,
    fallback: params.fallback,
  }).displayName;
}

export function getDisplayNameForUi(
  fullName?: string | null,
  phoneNumber?: string | null,
  fallback = 'Friend'
): string {
  const clean = String(fullName || '').trim();
  if (
    clean &&
    !/^pk\s*(?:chat\s*)?(user|member|contact|caller)$/i.test(clean) &&
    !/^jeradkaran\d*$/i.test(clean) &&
    !/^jeradprasanth\d*$/i.test(clean) &&
    !clean.includes('@')
  ) {
    return clean;
  }
  return sanitizeLocalPhoneNumber(phoneNumber || '') || fallback;
}

export function sanitizeLocalPhoneNumber(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const hasLeadingPlus = trimmed.startsWith('+');
  const digitsAndSpaces = trimmed.replace(/[^\d\s-]/g, '').replace(/\s+/g, ' ').trim();
  const compactDigits = digitsAndSpaces.replace(/\D/g, '');
  if (!compactDigits) return '';
  return (hasLeadingPlus ? '+' : '') + digitsAndSpaces.slice(0, 24);
}

export function loadLocalProfileSnapshot(): PkLocalProfileSnapshot {
  const directPhone = sanitizeLocalPhoneNumber(safeGetStorageItem(PK_LOCAL_PHONE_KEY) || '');
  const rawProfile = safeGetStorageItem(PK_LOCAL_PROFILE_KEY);
  if (rawProfile) {
    try {
      const parsed = JSON.parse(rawProfile) as Partial<PkLocalProfileSnapshot>;
      const uid = parsed.uid || DEFAULT_LOCAL_PROFILE.uid;
      const mergedPhone = sanitizeLocalPhoneNumber(parsed.phoneNumber || directPhone);
      const storedFlag =
        parsed.hasCustomName === true || hasSavedCustomNameFlagForUid(uid);
      const resolved = resolveWhatsAppStyleDisplayName({
        localName: parsed.fullName,
        hasCustomName: storedFlag,
        phoneNumber: mergedPhone,
      });
      return {
        ...DEFAULT_LOCAL_PROFILE,
        ...parsed,
        uid,
        phoneNumber: mergedPhone,
        fullName: resolved.displayName,
        hasCustomName: resolved.hasCustomName,
        about: (parsed.about || DEFAULT_LOCAL_PROFILE.about).slice(0, 240),
        bio: (parsed.bio || '').slice(0, 300),
        statusMessage: (parsed.statusMessage || '').slice(0, 240),
        avatarUrl: (parsed.avatarUrl || '').slice(0, 200000),
        preferredLanguage: (parsed.preferredLanguage || 'en').slice(0, 16),
        preferredLanguageName: (parsed.preferredLanguageName || 'English').slice(0, 64),
      };
    } catch {
      // Fall through to default with directPhone
    }
  }
  return {
    ...DEFAULT_LOCAL_PROFILE,
    phoneNumber: directPhone,
    fullName: getNeutralProfileFallback(directPhone),
    hasCustomName: false,
  };
}

export function saveLocalProfileSnapshot(
  patch: Partial<PkLocalProfileSnapshot>
): PkLocalProfileSnapshot {
  const current = loadLocalProfileSnapshot();
  const nextUid = (patch.uid || current.uid || DEFAULT_LOCAL_PROFILE.uid).trim();
  const nextPhone =
    patch.phoneNumber !== undefined
      ? sanitizeLocalPhoneNumber(patch.phoneNumber)
      : current.phoneNumber;

  let nextName: string;
  let nextHasCustomName: boolean;

  if (patch.fullName !== undefined) {
    const trimmedPatchName = patch.fullName.trim();
    if (!trimmedPatchName) {
      nextName = getNeutralProfileFallback(nextPhone);
      nextHasCustomName = false;
    } else {
      const resolved = resolveWhatsAppStyleDisplayName({
        explicitName: trimmedPatchName,
        hasCustomName: patch.hasCustomName,
        phoneNumber: nextPhone,
      });
      nextName = resolved.displayName;
      nextHasCustomName =
        patch.hasCustomName !== undefined ? Boolean(patch.hasCustomName) && resolved.hasCustomName : resolved.hasCustomName;
    }
  } else {
    const resolved = resolveWhatsAppStyleDisplayName({
      localName: current.fullName,
      hasCustomName: patch.hasCustomName ?? (current.hasCustomName || hasSavedCustomNameFlagForUid(nextUid)),
      phoneNumber: nextPhone,
    });
    nextName = resolved.displayName;
    nextHasCustomName = resolved.hasCustomName;
  }

  const next: PkLocalProfileSnapshot = {
    ...current,
    ...patch,
    uid: nextUid,
    phoneNumber: nextPhone,
    fullName: nextName.slice(0, 100) || 'Friend',
    hasCustomName: nextHasCustomName,
    about: (patch.about ?? current.about).slice(0, 240),
    bio: (patch.bio ?? current.bio).slice(0, 300),
    statusMessage: (patch.statusMessage ?? current.statusMessage).slice(0, 240),
    avatarUrl: (patch.avatarUrl ?? current.avatarUrl).slice(0, 200000),
    updatedAtIso: new Date().toISOString(),
  };
  setSavedCustomNameFlagForUid(nextUid, nextHasCustomName);
  safeSetStorageItem(PK_LOCAL_PHONE_KEY, next.phoneNumber);
  safeSetStorageItem(PK_LOCAL_PROFILE_KEY, JSON.stringify(next));
  return next;
}

export function saveLocalPhoneNumber(rawPhone: string): PkLocalProfileSnapshot {
  const cleanPhone = sanitizeLocalPhoneNumber(rawPhone);
  return saveLocalProfileSnapshot({ phoneNumber: cleanPhone });
}

function sanitizeStorageUid(uid?: string | null): string {
  const clean = String(uid || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return clean || 'pkchat_local_user';
}

function resolveActiveStorageUid(explicitUid?: string | null): string {
  if (explicitUid && explicitUid.trim()) {
    return sanitizeStorageUid(explicitUid);
  }
  const snap = loadLocalProfileSnapshot();
  return sanitizeStorageUid(snap.uid);
}

function scopedKey(baseKey: string, uid?: string | null): string {
  const safeUid = resolveActiveStorageUid(uid);
  return `${baseKey}:${safeUid}`;
}

export function getDialpadContactsStorageKey(uid?: string | null): string | null {
  const clean = String(uid || '').trim();
  if (!clean || clean === 'pkchat_local_user') return null;
  return `pk_dialpad_saved_contacts:${sanitizeStorageUid(clean)}`;
}

export function getEmergencyContactsStorageKey(uid?: string | null): string | null {
  const clean = String(uid || '').trim();
  if (!clean || clean === 'pkchat_local_user') return null;
  return `pk_emergency_contacts_v1:${sanitizeStorageUid(clean)}`;
}

export function clearPkLocalLegacyCaches(): void {
  const keysToClear = [
    PK_LOCAL_PHONE_KEY,
    PK_LOCAL_PROFILE_KEY,
    PK_LOCAL_CALLS_KEY,
    PK_LOCAL_CHATS_KEY,
    PK_LOCAL_MESSAGES_KEY,
    PK_LOCAL_CONTACTS_KEY,
    'pkchat_local_statuses_v1',
    'pk_dialpad_saved_contacts',
    'pk_emergency_contacts_v1',
  ];
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (const k of keysToClear) {
        window.localStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage access restrictions
  }
}

export function loadLocalCallRecords(uid?: string | null): CallRecord[] {
  const effectiveUid = uid !== undefined ? uid : resolveActiveStorageUid();
  if (!effectiveUid || effectiveUid === 'pkchat_local_user') return [];
  const raw = safeGetStorageItem(scopedKey(PK_LOCAL_CALLS_KEY, effectiveUid));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const safeUid = sanitizeStorageUid(effectiveUid);
    return (parsed.slice(0, 80) as CallRecord[])
      .filter((r) => Boolean(r && typeof r === 'object'))
      .filter((r) => {
        if (r.callerId === effectiveUid || r.callerId === safeUid) return true;
        return Array.isArray(r.participantIds) && (r.participantIds.includes(effectiveUid) || r.participantIds.includes(safeUid));
      })
      .map((r, idx) => ({
        ...r,
        callId:
          typeof r.callId === 'string' && r.callId.trim()
            ? r.callId.trim()
            : `local_call_${idx}_${Date.now()}`,
        participantIds: Array.isArray(r.participantIds) ? r.participantIds : [],
      }));
  } catch {
    return [];
  }
}

export function saveLocalCallRecords(records: CallRecord[], uid?: string | null): void {
  const effectiveUid = uid !== undefined ? uid : resolveActiveStorageUid();
  if (!effectiveUid || effectiveUid === 'pkchat_local_user') return;
  safeSetStorageItem(scopedKey(PK_LOCAL_CALLS_KEY, effectiveUid), JSON.stringify(records.slice(0, 80)));
}

export function loadLocalDirectChats(uid: string): DirectChat[] {
  const effectiveUid = String(uid || '').trim();
  if (!effectiveUid || effectiveUid === 'pkchat_local_user') return [];
  const raw = safeGetStorageItem(scopedKey(PK_LOCAL_CHATS_KEY, effectiveUid));
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return (parsed.slice(0, 60) as DirectChat[]).filter(
          (c) =>
            Boolean(c && typeof c === 'object') &&
            (c.createdBy === effectiveUid ||
              (Array.isArray(c.participantIds) && c.participantIds.includes(effectiveUid)))
        );
      }
    } catch {
      // Return empty on parse failure to protect user isolation
    }
  }
  return [];
}

export function saveLocalDirectChats(chats: DirectChat[], uid?: string | null): void {
  const effectiveUid = uid !== undefined ? uid : resolveActiveStorageUid();
  if (!effectiveUid || effectiveUid === 'pkchat_local_user') return;
  safeSetStorageItem(scopedKey(PK_LOCAL_CHATS_KEY, effectiveUid), JSON.stringify(chats.slice(0, 60)));
}

export function extractNormalizedPhoneDigits(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length >= 6 ? digits : '';
}

export function getContactPhoneE164(contact?: Partial<ContactRecord> | null): string {
  if (!contact) return '';
  const candidate = String(contact.phoneE164 || contact.phoneMasked || '').trim();
  if (!candidate) return '';
  if (/^\+\d{6,16}$/.test(candidate.replace(/[\s-]/g, ''))) {
    return `+${candidate.replace(/\D/g, '')}`;
  }
  const digits = candidate.replace(/\D/g, '');
  if (digits.length >= 7 && !/verified|registered|member|contact|caller/i.test(candidate)) {
    return candidate.startsWith('+') ? `+${digits}` : candidate;
  }
  return '';
}

export function findMatchingSavedContact(
  contacts: ContactRecord[],
  query: { uid?: string | null; phone?: string | null }
): ContactRecord | undefined {
  if (!Array.isArray(contacts) || contacts.length === 0) return undefined;
  const uid = String(query.uid || '').trim();
  if (uid) {
    const byUid = contacts.find((c) => c.contactUid === uid);
    if (byUid) return byUid;
    if (uid.startsWith('phone_')) {
      const uidDigits = uid.replace(/\D/g, '');
      if (uidDigits.length >= 7) {
        const byPhoneUid = contacts.find((c) => {
          const cDigits = extractNormalizedPhoneDigits(c.phoneE164 || c.phoneMasked);
          return (
            cDigits === uidDigits ||
            (cDigits.length >= 9 && uidDigits.length >= 9 && cDigits.slice(-9) === uidDigits.slice(-9))
          );
        });
        if (byPhoneUid) return byPhoneUid;
      }
    }
  }
  const qDigits = extractNormalizedPhoneDigits(query.phone);
  if (qDigits.length >= 7) {
    return contacts.find((c) => {
      const cDigits = extractNormalizedPhoneDigits(c.phoneE164 || c.phoneMasked);
      if (!cDigits) return false;
      if (cDigits === qDigits) return true;
      return cDigits.length >= 9 && qDigits.length >= 9 && cDigits.slice(-9) === qDigits.slice(-9);
    });
  }
  return undefined;
}

export function loadLocalContacts(uid: string): ContactRecord[] {
  const effectiveUid = String(uid || '').trim();
  if (!effectiveUid || effectiveUid === 'pkchat_local_user') return [];
  const raw = safeGetStorageItem(scopedKey(PK_LOCAL_CONTACTS_KEY, effectiveUid));
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return (parsed.slice(0, 120) as ContactRecord[])
          .filter((c) => Boolean(c && typeof c === 'object') && (!c.ownerId || c.ownerId === effectiveUid))
          .map((c, idx) => {
            const derivedPhone = getContactPhoneE164(c);
            return {
              ...c,
              ownerId: c.ownerId || effectiveUid,
              id:
                typeof c.id === 'string' && c.id.trim()
                  ? c.id.trim()
                  : `local_contact_id_${idx}`,
              contactUid:
                typeof c.contactUid === 'string' && c.contactUid.trim()
                  ? c.contactUid.trim()
                  : `local_contact_uid_${idx}`,
              ...(derivedPhone ? { phoneE164: derivedPhone, phoneMasked: derivedPhone } : {}),
            };
          });
      }
    } catch {
      // Return empty on parse failure to avoid cross-user bleed
    }
  }
  return [];
}

export function saveLocalContacts(contacts: ContactRecord[], uid?: string | null): void {
  const effectiveUid = uid !== undefined ? uid : resolveActiveStorageUid();
  if (!effectiveUid || effectiveUid === 'pkchat_local_user') return;
  safeSetStorageItem(scopedKey(PK_LOCAL_CONTACTS_KEY, effectiveUid), JSON.stringify(contacts.slice(0, 120)));
}

export function loadLocalMessages(uid?: string | null): ChatMessage[] {
  const effectiveUid = uid !== undefined ? uid : resolveActiveStorageUid();
  if (!effectiveUid || effectiveUid === 'pkchat_local_user') return [];
  const raw = safeGetStorageItem(scopedKey(PK_LOCAL_MESSAGES_KEY, effectiveUid));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed.slice(-300) as ChatMessage[]).filter((m) => {
      if (!m || typeof m !== 'object') return false;
      if (m.senderId === effectiveUid) return true;
      return Array.isArray(m.participantIds) && m.participantIds.includes(effectiveUid);
    });
  } catch {
    return [];
  }
}

export function saveLocalMessages(messages: ChatMessage[], uid?: string | null): void {
  const effectiveUid = uid !== undefined ? uid : resolveActiveStorageUid();
  if (!effectiveUid || effectiveUid === 'pkchat_local_user') return;
  const trimmed = messages.slice(-250);
  safeSetStorageItem(scopedKey(PK_LOCAL_MESSAGES_KEY, effectiveUid), JSON.stringify(trimmed));
}
