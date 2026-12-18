export type CleanMediaType = 'photo' | 'video';

export interface CleanMediaItem {
  type: CleanMediaType;
  src: string;
}

export interface CleanShareContactPayload {
  to: string;
  type: CleanMediaType;
  mediaType: CleanMediaType;
  mediaUrl: string;
  text: string;
  caption: string;
  fileName: string;
}

export interface CleanShareStatusPayload {
  type: CleanMediaType;
  mediaType: CleanMediaType;
  mediaUrl: string;
  caption: string;
  text: string;
  fileName: string;
  createdAt: number;
}

export interface ShareContactsResult {
  ok: boolean;
  reason?: 'NO_MEDIA' | 'NO_CONTACTS' | 'NO_SEND_HANDLER' | 'DELIVERY_FAILED';
  count?: number;
  failedCount?: number;
  failedIds?: string[];
  media?: CleanMediaItem;
}

export interface ShareStatusResult {
  ok: boolean;
  reason?: 'NO_MEDIA' | 'NO_STATUS_HANDLER';
  media?: CleanMediaItem;
}

let pkSelectedMedia: CleanMediaItem | null = null;

/**
 * Create an immutable media snapshot (photo or video) without any raw filename or caption.
 */
export function createCleanMediaSnapshot(
  mediaType: string,
  mediaSrc: string | null | undefined
): CleanMediaItem | null {
  const cleanSrc = typeof mediaSrc === 'string' ? mediaSrc.trim() : '';
  if (!cleanSrc) return null;
  const cleanType: CleanMediaType = mediaType === 'video' ? 'video' : 'photo';
  return Object.freeze({
    type: cleanType,
    src: cleanSrc,
  });
}

/**
 * 1) Store selected/captured photo or video cleanly without any raw filename.
 */
export function setCleanMedia(mediaType: string, mediaSrc: string | null | undefined): void {
  pkSelectedMedia = createCleanMediaSnapshot(mediaType, mediaSrc);
}

export function getCleanMedia(): CleanMediaItem | null {
  return pkSelectedMedia ? { ...pkSelectedMedia } : null;
}

/**
 * 2) Individually send the selected photo or video to multiple selected contacts without filename clutter.
 * Preserves a stable snapshot throughout delivery and isolates per-contact failures so one error never aborts others.
 */
export async function shareMediaToContacts(
  contactIds: string[],
  sendMessageFn: (payload: CleanShareContactPayload) => Promise<unknown>,
  options: { clearAfterSend?: boolean; mediaOverride?: CleanMediaItem | null } = {}
): Promise<ShareContactsResult> {
  const snapshotSource = options.mediaOverride?.src ? options.mediaOverride : pkSelectedMedia;
  const mediaSnapshot = createCleanMediaSnapshot(
    snapshotSource?.type || 'photo',
    snapshotSource?.src
  );
  if (!mediaSnapshot) {
    return { ok: false, reason: 'NO_MEDIA' };
  }

  const list = Array.isArray(contactIds)
    ? Array.from(new Set(contactIds.map((id) => String(id || '').trim()).filter(Boolean)))
    : [];
  if (list.length === 0) {
    return { ok: false, reason: 'NO_CONTACTS' };
  }
  if (typeof sendMessageFn !== 'function') {
    return { ok: false, reason: 'NO_SEND_HANDLER' };
  }

  let deliveredCount = 0;
  const failedIds: string[] = [];

  for (const contactId of list) {
    try {
      await sendMessageFn({
        to: contactId,
        type: mediaSnapshot.type,
        mediaType: mediaSnapshot.type,
        mediaUrl: mediaSnapshot.src,
        text: '',
        caption: '',
        fileName: '',
      });
      deliveredCount += 1;
    } catch {
      failedIds.push(contactId);
    }
  }

  if (deliveredCount > 0 && options.clearAfterSend === true) {
    pkSelectedMedia = null;
  }

  if (deliveredCount === 0) {
    return {
      ok: false,
      reason: 'DELIVERY_FAILED',
      count: 0,
      failedCount: failedIds.length,
      failedIds,
      media: mediaSnapshot,
    };
  }

  return {
    ok: true,
    count: deliveredCount,
    failedCount: failedIds.length,
    failedIds,
    media: mediaSnapshot,
  };
}

/**
 * 3) Share the selected photo or video directly to 24-hour Status without filename or caption clutter.
 * Preserves a stable snapshot until postStatusFn completes cleanly.
 */
export async function shareMediaToStatus(
  postStatusFn: (payload: CleanShareStatusPayload) => Promise<unknown>,
  options: { clearAfterPost?: boolean; mediaOverride?: CleanMediaItem | null } = {}
): Promise<ShareStatusResult> {
  const snapshotSource = options.mediaOverride?.src ? options.mediaOverride : pkSelectedMedia;
  const mediaSnapshot = createCleanMediaSnapshot(
    snapshotSource?.type || 'photo',
    snapshotSource?.src
  );
  if (!mediaSnapshot) {
    return { ok: false, reason: 'NO_MEDIA' };
  }
  if (typeof postStatusFn !== 'function') {
    return { ok: false, reason: 'NO_STATUS_HANDLER' };
  }

  await postStatusFn({
    type: mediaSnapshot.type,
    mediaType: mediaSnapshot.type,
    mediaUrl: mediaSnapshot.src,
    caption: '',
    text: '',
    fileName: '',
    createdAt: Date.now(),
  });

  if (options.clearAfterPost === true) {
    pkSelectedMedia = null;
  }
  return { ok: true, media: mediaSnapshot };
}

/**
 * Converts a photo/video data URL, blob URL, or HTTPS URL into a clean Blob for Status publishing.
 * Decodes data: base64 URLs directly without fetch() to avoid CSP/WebView failures.
 */
export async function mediaSrcToBlob(
  mediaSrc: string,
  mediaType: CleanMediaType
): Promise<{ blob: Blob; mimeType: string }> {
  const cleanSrc = String(mediaSrc || '').trim();
  const fallbackMime = mediaType === 'video' ? 'video/mp4' : 'image/jpeg';
  if (!cleanSrc) {
    throw new Error('Selected media is unavailable.');
  }

  if (cleanSrc.startsWith('data:')) {
    const commaIdx = cleanSrc.indexOf(',');
    if (commaIdx === -1) {
      throw new Error('Unable to decode selected media.');
    }
    const header = cleanSrc.slice(5, commaIdx);
    const dataPart = cleanSrc.slice(commaIdx + 1);
    const mimeMatch = header.match(/^([^;]+)/);
    const mimeType = mimeMatch?.[1] || fallbackMime;
    const isBase64 = /;base64/i.test(header);
    if (isBase64) {
      const binary = atob(dataPart);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return { blob: new Blob([bytes], { type: mimeType }), mimeType };
    }
    return {
      blob: new Blob([decodeURIComponent(dataPart)], { type: mimeType }),
      mimeType,
    };
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 15_000);
  try {
    const resp = await fetch(cleanSrc, { signal: controller.signal });
    if (!resp.ok) {
      throw new Error('Unable to load selected media for Status.');
    }
    const blob = await resp.blob();
    const mimeType = blob.type || fallbackMime;
    return { blob, mimeType };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

declare global {
  interface Window {
    pkSetCleanMedia?: typeof setCleanMedia;
    pkGetCleanMedia?: typeof getCleanMedia;
    pkShareMediaToContacts?: typeof shareMediaToContacts;
    pkShareMediaToStatus?: typeof shareMediaToStatus;
  }
}

if (typeof window !== 'undefined') {
  window.pkSetCleanMedia = setCleanMedia;
  window.pkGetCleanMedia = getCleanMedia;
  window.pkShareMediaToContacts = shareMediaToContacts;
  window.pkShareMediaToStatus = shareMediaToStatus;
}
