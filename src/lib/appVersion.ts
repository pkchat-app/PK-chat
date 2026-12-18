export const PK_CHAT_CLIENT_VERSION = '2026.11.15';
export const PK_CHAT_ANDROID_PACKAGE = 'com.pkset.app';
export const PK_CHAT_PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${PK_CHAT_ANDROID_PACKAGE}`;
export const PK_CHAT_PUBLIC_ORIGIN = 'https://pkset.app';

export function getPublicPrivacyPolicyUrl(): string {
  if (typeof window !== 'undefined' && window.location?.protocol === 'https:') {
    const host = (window.location.hostname || '').toLowerCase();
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `${window.location.origin}/privacy`;
    }
  }
  return `${PK_CHAT_PUBLIC_ORIGIN}/privacy`;
}

export function getPublicDeleteAccountUrl(): string {
  if (typeof window !== 'undefined' && window.location?.protocol === 'https:') {
    const host = (window.location.hostname || '').toLowerCase();
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `${window.location.origin}/delete-account`;
    }
  }
  return `${PK_CHAT_PUBLIC_ORIGIN}/delete-account`;
}
