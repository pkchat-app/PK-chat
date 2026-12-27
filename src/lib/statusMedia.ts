import {
  deleteStatusMediaFromRtdb,
  saveCompressedStatusImageToRtdb,
  saveSmallChatMediaToRtdb,
} from './realtimeDb';
import {
  uploadStatusMediaToSupabaseStorage,
  uploadVoiceMessageToSupabase,
} from './supabaseRealtime';
import {
  CHAT_MEDIA_BUCKET,
  getSupabaseClient,
  MEDIA_BUCKET,
  STATUSES_BUCKET,
  VOICE_MESSAGES_BUCKET,
} from './supabaseClient';
import { isStaticHostedWithoutApi, resolveApiUrl } from './api';
import { inspectMagicBytesBuffer } from './securityShield';
import { StatusPrivacyMode, StatusUpdate } from '../types/pkchat';

export const STATUS_TTL_MS = 24 * 60 * 60 * 1000;
const SAFE_INLINE_MEDIA_CHARS = 250000;
const LOCAL_STATUSES_STORAGE_KEY_PREFIX = 'pkchat_local_statuses_v1';

function getScopedStatusesKey(ownerUid?: string | null): string {
  const clean = String(ownerUid || '').trim();
  if (!clean || clean === 'pkchat_local_user') return '';
  return `${LOCAL_STATUSES_STORAGE_KEY_PREFIX}:${clean.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
}

export function loadLocalStatuses(ownerUid?: string | null): StatusUpdate[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  const scopedKey = getScopedStatusesKey(ownerUid);
  if (!scopedKey) return [];
  try {
    const raw = window.localStorage.getItem(scopedKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return (parsed as StatusUpdate[]).filter(
      (s) => s && typeof s.statusId === 'string' && isStatusActive(s, now)
    );
  } catch {
    return [];
  }
}

export function saveLocalStatuses(statuses: StatusUpdate[], ownerUid?: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const scopedKey = getScopedStatusesKey(ownerUid);
  if (!scopedKey) return;
  try {
    const now = Date.now();
    const active = statuses
      .filter((s) => {
        if (!s || typeof s.statusId !== 'string' || !isStatusActive(s, now)) return false;
        // Never persist un-uploaded local blob-only optimistic statuses across page reloads
        if (s.uploadState === 'uploading' || s.uploadState === 'failed') return false;
        if (typeof s.mediaUrl === 'string' && s.mediaUrl.startsWith('blob:')) return false;
        return true;
      })
      .map((s) => {
        const { localPreviewUrl: _dropPreview, uploadProgress: _dropProg, uploadError: _dropErr, ...clean } = s;
        return clean;
      })
      .slice(-30);
    try {
      window.localStorage.setItem(scopedKey, JSON.stringify(active));
    } catch {
      // Quota fallback: keep latest 10 statuses while retaining compact thumbnails and stripping oversized inline videos
      const compact = active.slice(-10).map((s) => ({
        ...s,
        mediaUrl:
          s.mediaUrl && s.mediaUrl.startsWith('data:') && s.mediaUrl.length > 48_000
            ? undefined
            : s.mediaUrl,
        thumbnailUrl:
          s.thumbnailUrl && s.thumbnailUrl.startsWith('data:') && s.thumbnailUrl.length > 48_000
            ? undefined
            : s.thumbnailUrl,
      }));
      window.localStorage.setItem(scopedKey, JSON.stringify(compact));
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearLegacyLocalStatuses(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(LOCAL_STATUSES_STORAGE_KEY_PREFIX);
  } catch {
    // Non-fatal
  }
}

export const STATUS_TEXT_BACKGROUNDS = [
  { id: 'sky_frost', label: 'PK Sky Frost', css: '#0284C7', gradient: 'from-[#0284C7] to-[#0369A1]' },
  { id: 'ocean', label: 'Deep Ocean', css: '#1D4ED8', gradient: 'from-blue-700 to-cyan-600' },
  { id: 'Sunset', label: 'Warm Sunset', css: '#C2410C', gradient: 'from-orange-600 to-rose-600' },
  { id: 'plum', label: 'Royal Plum', css: '#7E22CE', gradient: 'from-purple-700 to-fuchsia-600' },
  { id: 'midnight', label: 'Midnight Slate', css: '#0F172A', gradient: 'from-slate-900 to-slate-700' },
  { id: 'crimson', label: 'Crimson Pulse', css: '#BE123C', gradient: 'from-rose-700 to-pink-600' },
  { id: 'teal', label: 'Ice Cyan', css: '#0891B2', gradient: 'from-cyan-600 to-sky-500' },
  { id: 'gold', label: 'Amber Gold', css: '#B45309', gradient: 'from-amber-600 to-yellow-600' },
] as const;

export const STATUS_QUICK_REACTIONS = ['🩵', '🙏', '😂', '😮', '😢', '🔥'] as const;

export function toEpochMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof value === 'object') {
    const rec = value as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') {
      return rec.toMillis();
    }
    if (typeof rec.seconds === 'number') {
      return rec.seconds * 1000;
    }
  }
  return 0;
}

export function isStatusActive(status: Pick<StatusUpdate, 'expiresAt'>, nowMs = Date.now()): boolean {
  const exp = toEpochMs(status.expiresAt);
  return exp > nowMs;
}

export function getStatusRemainingLabel(expiresAt: unknown, nowMs = Date.now()): string {
  const diff = toEpochMs(expiresAt) - nowMs;
  if (diff <= 0) return 'Expired';
  const totalMinutes = Math.max(1, Math.floor(diff / 60000));
  if (totalMinutes < 60) return `${totalMinutes}m left`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m left` : `${hours}h left`;
}

export function formatStatusRelativeTime(createdAt: unknown, nowMs = Date.now()): string {
  const ts = toEpochMs(createdAt);
  if (!ts) return 'Just now';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return 'Yesterday';
}

export function computeAuthorizedViewerIds(params: {
  ownerUid: string;
  privacyMode: StatusPrivacyMode;
  contactUids: string[];
  excludedIds?: string[];
  allowedIds?: string[];
  blockedUserIds?: string[];
}): string[] {
  const {
    ownerUid,
    privacyMode,
    contactUids,
    excludedIds = [],
    allowedIds = [],
    blockedUserIds = [],
  } = params;

  const blockedSet = new Set(blockedUserIds.filter((id) => id && id !== ownerUid));
  const excludedSet = new Set(excludedIds.filter((id) => id && id !== ownerUid));

  const candidateIds: string[] =
    privacyMode === 'only_share_with'
      ? allowedIds
      : privacyMode === 'contacts_except'
        ? contactUids.filter((id) => !excludedSet.has(id))
        : contactUids;

  const finalSet = new Set<string>([ownerUid]);
  for (const id of candidateIds) {
    if (typeof id === 'string' && id.trim() && !blockedSet.has(id) && !excludedSet.has(id)) {
      finalSet.add(id.trim());
    }
  }
  return Array.from(finalSet).slice(0, 200);
}

export function canUserViewStatus(
  status: Pick<StatusUpdate, 'userId' | 'authorizedViewerIds' | 'excludedViewerIds' | 'expiresAt'>,
  viewerUid: string,
  nowMs = Date.now()
): boolean {
  if (!viewerUid) return false;
  if (status.userId === viewerUid) return isStatusActive(status, nowMs);
  if (!isStatusActive(status, nowMs)) return false;
  if (status.excludedViewerIds?.includes(viewerUid)) return false;
  return Array.isArray(status.authorizedViewerIds) && status.authorizedViewerIds.includes(viewerUid);
}

export interface GroupedContactStatuses {
  userId: string;
  authorName: string;
  authorAvatar?: string;
  statuses: StatusUpdate[];
  latestCreatedAtMs: number;
  hasUnseen: boolean;
  unseenCount: number;
}

export function groupStatusesByAuthor(
  statuses: StatusUpdate[],
  currentUid: string,
  nowMs = Date.now()
): {
  myStatuses: StatusUpdate[];
  recentGroups: GroupedContactStatuses[];
  viewedGroups: GroupedContactStatuses[];
} {
  const active = statuses.filter((s) => canUserViewStatus(s, currentUid, nowMs));

  const myStatuses = active
    .filter((s) => s.userId === currentUid)
    .sort((a, b) => toEpochMs(a.createdAt) - toEpochMs(b.createdAt));

  const othersByAuthor = new Map<string, StatusUpdate[]>();
  for (const s of active) {
    if (s.userId === currentUid) continue;
    const list = othersByAuthor.get(s.userId) || [];
    list.push(s);
    othersByAuthor.set(s.userId, list);
  }

  const recentGroups: GroupedContactStatuses[] = [];
  const viewedGroups: GroupedContactStatuses[] = [];

  for (const [userId, items] of othersByAuthor.entries()) {
    items.sort((a, b) => toEpochMs(a.createdAt) - toEpochMs(b.createdAt));
    const latest = items[items.length - 1];
    const unseenCount = items.filter((s) => !s.viewedByUids?.includes(currentUid)).length;
    const hasUnseen = unseenCount > 0;
    const group: GroupedContactStatuses = {
      userId,
      authorName: latest.authorName,
      authorAvatar: latest.authorAvatar,
      statuses: items,
      latestCreatedAtMs: toEpochMs(latest.createdAt),
      hasUnseen,
      unseenCount,
    };
    if (hasUnseen) {
      recentGroups.push(group);
    } else {
      viewedGroups.push(group);
    }
  }

  recentGroups.sort((a, b) => b.latestCreatedAtMs - a.latestCreatedAtMs);
  viewedGroups.sort((a, b) => b.latestCreatedAtMs - a.latestCreatedAtMs);

  return { myStatuses, recentGroups, viewedGroups };
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Unable to read media blob.'));
    };
    reader.onerror = () => reject(new Error('Failed to read media file.'));
    reader.readAsDataURL(blob);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unable to decode selected image.'));
    img.src = src;
  });
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string; ext: string } {
  const match = dataUrl.match(/^data:(image\/(jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new Error('Invalid image encoding. Use JPEG, PNG, or WebP.');
  }
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const ext = match[2].toLowerCase() === 'png' ? 'png' : match[2].toLowerCase() === 'webp' ? 'webp' : 'jpg';
  const bin = atob(match[3]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { blob: new Blob([bytes], { type: mime }), mimeType: mime, ext };
}

const VALID_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;

export async function compressStatusImageFile(file: File): Promise<{
  dataUrl: string;
  mimeType: string;
}> {
  const mimeLower = String(file.type || '').toLowerCase();
  const hasImageMime = mimeLower.startsWith('image/');
  const hasImageExt = VALID_IMAGE_EXTENSIONS.test(file.name || '');
  const isGenericMobilePick = mimeLower === '' || mimeLower === 'application/octet-stream';
  if (!hasImageMime && !hasImageExt && !isGenericMobilePick) {
    throw new Error('Please choose a valid photo (JPEG, PNG, WebP, GIF, or Camera photo).');
  }
  if (file.size === 0) {
    throw new Error('Selected photo is empty.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Image exceeds 15 MB limit.');
  }

  // Block executables/scripts while permitting all valid WhatsApp-compatible photo formats
  try {
    const headerBuf = await file.slice(0, 128).arrayBuffer();
    const magic = inspectMagicBytesBuffer(new Uint8Array(headerBuf), {
      fileName: file.name || 'status_photo.jpg',
      mimeType: mimeLower || 'image/jpeg',
    });
    if (!magic.safe) {
      throw new Error(magic.blockedReason || 'Selected file is not a safe image.');
    }
  } catch (err) {
    if (err instanceof Error && /blocked|executable|script|unsafe|HTML/i.test(err.message)) {
      throw err;
    }
  }

  const raw = await readAsDataUrl(file);
  const img = await loadImage(raw);

  for (const maxDim of [1440, 1080, 720, 540, 420]) {
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || maxDim) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || maxDim) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    for (const q of [0.82, 0.68, 0.54, 0.42, 0.32]) {
      const encoded = canvas.toDataURL('image/jpeg', q);
      if (encoded.length <= SAFE_INLINE_MEDIA_CHARS) {
        return { dataUrl: encoded, mimeType: 'image/jpeg' };
      }
    }
  }
  throw new Error('Could not compress image under 250 KB.');
}

export async function extractVideoThumbnailDataUrl(
  source: File | Blob | string,
  options?: { timeoutMs?: number }
): Promise<{ thumbnailDataUrl: string; durationSec: number | null }> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return { thumbnailDataUrl: '', durationSec: null };
  }
  const timeoutMs = options?.timeoutMs ?? 4500;
  let objectUrl = '';
  let targetUrl = '';
  const isBlobSource = typeof source !== 'string';

  if (isBlobSource) {
    if (!source || source.size === 0) {
      return { thumbnailDataUrl: '', durationSec: null };
    }
    objectUrl = URL.createObjectURL(source);
    targetUrl = objectUrl;
  } else {
    targetUrl = String(source || '').trim();
    if (!targetUrl) {
      return { thumbnailDataUrl: '', durationSec: null };
    }
  }

  return await new Promise<{ thumbnailDataUrl: string; durationSec: number | null }>((resolve) => {
    const vid = document.createElement('video');
    let settled = false;
    let seekFallbackTimer: number | null = null;
    let capturedDuration: number | null = null;

    const cleanup = () => {
      if (seekFallbackTimer !== null) {
        window.clearTimeout(seekFallbackTimer);
        seekFallbackTimer = null;
      }
      window.clearTimeout(overallTimer);
      vid.onloadedmetadata = null;
      vid.onloadeddata = null;
      vid.onseeked = null;
      vid.onerror = null;
      try {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      } catch {
        // ignore cleanup error
      }
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };

    const finish = (thumbnailDataUrl: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ thumbnailDataUrl, durationSec: capturedDuration });
    };

    const captureFrame = (): string => {
      const vw = vid.videoWidth || 0;
      const vh = vid.videoHeight || 0;
      if (vw <= 0 || vh <= 0) return '';
      for (const [maxDim, quality] of [
        [240, 0.74],
        [180, 0.62],
        [140, 0.5],
      ] as const) {
        const scale = Math.min(1, maxDim / Math.max(vw, vh));
        const width = Math.max(24, Math.round(vw * scale));
        const height = Math.max(24, Math.round(vh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return '';
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(0, 0, width, height);
        try {
          ctx.drawImage(vid, 0, 0, width, height);
          const encoded = canvas.toDataURL('image/jpeg', quality);
          if (encoded.startsWith('data:image/jpeg') && encoded.length <= 42_000) {
            return encoded;
          }
        } catch {
          return '';
        }
      }
      return '';
    };

    const overallTimer = window.setTimeout(() => {
      const fallbackFrame = captureFrame();
      finish(fallbackFrame);
    }, timeoutMs);

    vid.muted = true;
    vid.playsInline = true;
    vid.preload = 'auto';
    if (!isBlobSource && /^https?:\/\//i.test(targetUrl)) {
      vid.crossOrigin = 'anonymous';
    }

    vid.onloadedmetadata = () => {
      if (Number.isFinite(vid.duration) && vid.duration > 0) {
        capturedDuration = Math.round(vid.duration);
      }
      if (Number.isFinite(vid.duration) && vid.duration > 0.25) {
        const seekTarget = Math.min(0.45, Math.max(0.08, vid.duration * 0.1));
        try {
          vid.currentTime = seekTarget;
          seekFallbackTimer = window.setTimeout(() => {
            const frame = captureFrame();
            if (frame) finish(frame);
          }, 1200);
        } catch {
          // Wait for loadeddata
        }
      }
    };

    vid.onseeked = () => {
      const frame = captureFrame();
      if (frame) finish(frame);
    };

    vid.onloadeddata = () => {
      // If duration wasn't seekable or seeked won't fire, capture current frame safely after a short beat
      if (!Number.isFinite(vid.duration) || vid.duration <= 0.25) {
        const frame = captureFrame();
        if (frame) finish(frame);
      } else if (seekFallbackTimer === null) {
        seekFallbackTimer = window.setTimeout(() => {
          const frame = captureFrame();
          if (frame) finish(frame);
        }, 900);
      }
    };

    vid.onerror = () => {
      finish('');
    };

    vid.src = targetUrl;
  });
}

export interface MediaUploadProgressDetail {
  pct: number;
  loadedBytes: number;
  totalBytes: number;
}

const CHUNKED_UPLOAD_SLICE_BYTES = 2 * 1024 * 1024;
const MEDIA_REQUEST_TIMEOUT_MS = 45_000;
const SUPABASE_DIRECT_UPLOAD_MAX_BYTES = 50 * 1024 * 1024; // 50 MB direct Supabase Storage cap
const CHAT_MEDIA_STORAGE_BUCKETS = [
  MEDIA_BUCKET,
  CHAT_MEDIA_BUCKET,
  STATUSES_BUCKET,
  VOICE_MESSAGES_BUCKET,
] as const;
const CHUNKED_RELAY_UNAVAILABLE_CODE = 'CHUNKED_RELAY_404';

async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs = MEDIA_REQUEST_TIMEOUT_MS
): Promise<Response> {
  const timeoutController = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => timeoutController.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      timeoutController.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => timeoutController.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: timeoutController.signal });
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function getSafeChatMediaExtension(kind: 'img' | 'vid' | 'aud' | 'doc', fileName: string, mimeType: string): string {
  const fromName = (fileName.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (fromName && fromName.length <= 6 && !['exe', 'bat', 'sh', 'js', 'html', 'htm', 'svg', 'php'].includes(fromName)) {
    return fromName;
  }
  const clean = mimeType.toLowerCase();
  if (kind === 'img') {
    if (clean.includes('png')) return 'png';
    if (clean.includes('webp')) return 'webp';
    if (clean.includes('gif')) return 'gif';
    return 'jpg';
  }
  if (kind === 'vid') {
    if (clean.includes('webm')) return 'webm';
    if (clean.includes('quicktime')) return 'mov';
    return 'mp4';
  }
  if (kind === 'aud') {
    if (clean.includes('mp4') || clean.includes('m4a')) return 'm4a';
    if (clean.includes('mpeg') || clean.includes('mp3')) return 'mp3';
    if (clean.includes('ogg')) return 'ogg';
    if (clean.includes('wav')) return 'wav';
    return 'webm';
  }
  if (clean.includes('pdf')) return 'pdf';
  return 'bin';
}

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new Error('Upload canceled by user.');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Upload canceled by user.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Uploads chat photos, videos, audio, and documents directly to Supabase Storage with
 * per-attempt timeout + retry across configured buckets so cross-server & APK delivery
 * never stalls or depends on a single local Node server.
 */
async function uploadChatMediaToSupabaseStorage(params: {
  uid: string;
  kind: 'img' | 'vid' | 'aud' | 'doc';
  blobOrFile: Blob | File;
  fileName: string;
  mimeType: string;
  signal?: AbortSignal;
  onProgress?: (pct: number) => void;
  onProgressDetail?: (detail: MediaUploadProgressDetail) => void;
}): Promise<{ publicUrl: string; storagePath: string } | null> {
  const { uid, kind, blobOrFile, fileName, mimeType, signal, onProgress, onProgressDetail } = params;
  if (!uid || !blobOrFile || blobOrFile.size === 0 || blobOrFile.size > SUPABASE_DIRECT_UPLOAD_MAX_BYTES) {
    return null;
  }
  if (signal?.aborted) {
    throw new Error('Upload canceled by user.');
  }

  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'user';
  const ext = getSafeChatMediaExtension(kind, fileName, mimeType);
  const objectKey = `${safeUid}/chat_${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const client = getSupabaseClient();

  const bucketOrder: readonly string[] =
    kind === 'aud'
      ? [VOICE_MESSAGES_BUCKET, MEDIA_BUCKET, CHAT_MEDIA_BUCKET, STATUSES_BUCKET]
      : CHAT_MEDIA_STORAGE_BUCKETS;

  for (let bIdx = 0; bIdx < bucketOrder.length; bIdx += 1) {
    const bucket = bucketOrder[bIdx];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (signal?.aborted) {
        throw new Error('Upload canceled by user.');
      }
      const pct = Math.min(90, 22 + bIdx * 14 + attempt * 6);
      onProgress?.(pct);
      onProgressDetail?.({
        pct,
        loadedBytes: Math.round((blobOrFile.size * pct) / 100),
        totalBytes: blobOrFile.size,
      });
      let timeoutId: number | undefined;
      try {
        const uploadPromise = client.storage.from(bucket).upload(objectKey, blobOrFile, {
          contentType: mimeType || 'application/octet-stream',
          cacheControl: '86400',
          upsert: false,
        });
        const timeoutPromise = new Promise<{ error: Error }>((resolve) => {
          timeoutId = window.setTimeout(() => resolve({ error: new Error('Upload timed out') }), 40_000);
        });
        let result: { error?: { message?: string } | Error | null };
        try {
          result = (await Promise.race([uploadPromise, timeoutPromise])) as {
            error?: { message?: string } | Error | null;
          };
        } finally {
          if (timeoutId !== undefined) {
            window.clearTimeout(timeoutId);
          }
        }
        if (result?.error) {
          const errMsg = String(result.error.message || '');
          // If bucket doesn't exist or policy rejects this bucket, immediately try next bucket
          if (/not found|bucket|policy|permission|unauthorized|403|404/i.test(errMsg)) {
            break;
          }
          await waitWithAbort(350 * (attempt + 1), signal);
          continue;
        }
        const { data: signedData, error: signErr } = await client.storage
          .from(bucket)
          .createSignedUrl(objectKey, 60 * 60 * 24 * 7);
        if (!signErr && signedData?.signedUrl && signedData.signedUrl.startsWith('https://')) {
          return {
            publicUrl: signedData.signedUrl,
            storagePath: `${bucket}/${objectKey}`,
          };
        }
        const { data: pubData } = client.storage.from(bucket).getPublicUrl(objectKey);
        if (pubData?.publicUrl && pubData.publicUrl.startsWith('https://')) {
          return {
            publicUrl: pubData.publicUrl,
            storagePath: `${bucket}/${objectKey}`,
          };
        }
      } catch (err) {
        if (signal?.aborted) {
          throw err instanceof Error ? err : new Error('Upload canceled by user.');
        }
        await waitWithAbort(350 * (attempt + 1), signal);
      }
    }
  }
  return null;
}

async function uploadChunkedToServerRelay(params: {
  uid: string;
  kind: 'vid' | 'aud' | 'doc' | 'img';
  blobOrFile: Blob;
  fileName: string;
  mimeType: string;
  onProgress?: (pct: number) => void;
  onProgressDetail?: (detail: MediaUploadProgressDetail) => void;
  signal?: AbortSignal;
}): Promise<{ url: string; mimeType: string; storedInStorage: boolean }> {
  const { uid, kind, blobOrFile, fileName, mimeType, onProgress, onProgressDetail, signal } = params;
  if (signal?.aborted) {
    throw new Error('Upload canceled by user.');
  }

  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  let bearerHeader: Record<string, string> = {};
  try {
    const { data: sessionData } = await getSupabaseClient().auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    if (accessToken) {
      baseHeaders.Authorization = `Bearer ${accessToken}`;
      bearerHeader = { Authorization: `Bearer ${accessToken}` };
    }
  } catch {
    // No active session token available
  }

  if (isStaticHostedWithoutApi()) {
    throw new Error(CHUNKED_RELAY_UNAVAILABLE_CODE);
  }

  onProgress?.(1);
  onProgressDetail?.({ pct: 1, loadedBytes: 0, totalBytes: blobOrFile.size });

  const initRes = await fetchWithTimeout(resolveApiUrl('/api/media/upload/init'), {
    method: 'POST',
    headers: baseHeaders,
    signal,
    body: JSON.stringify({
      uid,
      kind,
      fileName,
      mimeType,
      totalBytes: blobOrFile.size,
    }),
  });

  if (initRes.status === 404 || initRes.status === 405) {
    throw new Error(CHUNKED_RELAY_UNAVAILABLE_CODE);
  }

  const initData = (await initRes.json().catch(() => ({}))) as {
    uploadId?: string;
    uploadToken?: string;
    error?: string;
  };
  if (!initRes.ok || !initData.uploadId || !initData.uploadToken) {
    throw new Error(initData.error || `Unable to start media upload (HTTP ${initRes.status}).`);
  }

  const { uploadId, uploadToken } = initData;
  let offset = 0;

  try {
    while (offset < blobOrFile.size) {
      if (signal?.aborted) {
        throw new Error('Upload canceled by user.');
      }
      const nextEnd = Math.min(blobOrFile.size, offset + CHUNKED_UPLOAD_SLICE_BYTES);
      const sliceBlob = blobOrFile.slice(offset, nextEnd);

      let uploadedChunk = false;
      let lastChunkErr: Error | null = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (signal?.aborted) {
          throw new Error('Upload canceled by user.');
        }
        try {
          const chunkRes = await fetchWithTimeout(
            resolveApiUrl(`/api/media/upload/chunk?uploadId=${encodeURIComponent(uploadId)}&offset=${offset}`),
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'x-upload-token': uploadToken,
              },
              signal,
              body: sliceBlob,
            }
          );
          if (chunkRes.ok) {
            uploadedChunk = true;
            break;
          }
          const errJson = (await chunkRes.json().catch(() => ({}))) as {
            error?: string;
            expectedOffset?: number;
          };
          if (chunkRes.status === 409 && typeof errJson.expectedOffset === 'number') {
            offset = errJson.expectedOffset;
            uploadedChunk = true;
            break;
          }
          lastChunkErr = new Error(errJson.error || `Chunk upload failed (HTTP ${chunkRes.status}).`);
          if (chunkRes.status === 400 || chunkRes.status === 403 || chunkRes.status === 413) {
            throw lastChunkErr;
          }
        } catch (err) {
          if (signal?.aborted) {
            throw new Error('Upload canceled by user.', { cause: err });
          }
          lastChunkErr =
            err instanceof DOMException && err.name === 'AbortError'
              ? new Error('Media chunk timed out — retrying automatically...')
              : err instanceof Error
                ? err
                : new Error('Chunk upload network error.');
        }
        await waitWithAbort(400 * (attempt + 1), signal);
      }

      if (!uploadedChunk) {
        throw lastChunkErr || new Error('Chunked upload interrupted. Retry when connection stabilizes.');
      }

      if (offset < nextEnd) {
        offset = nextEnd;
      }
      const pct = Math.min(96, Math.max(2, Math.round((offset / blobOrFile.size) * 96)));
      onProgress?.(pct);
      onProgressDetail?.({ pct, loadedBytes: offset, totalBytes: blobOrFile.size });
    }

    const completeRes = await fetchWithTimeout(resolveApiUrl('/api/media/upload/complete'), {
      method: 'POST',
      headers: {
        ...baseHeaders,
        'x-upload-token': uploadToken,
      },
      signal,
      body: JSON.stringify({ uploadId }),
    });
    const completeData = (await completeRes.json().catch(() => ({}))) as {
      url?: string;
      mimeType?: string;
      error?: string;
    };
    if (!completeRes.ok || !completeData.url) {
      throw new Error(completeData.error || 'Could not finalize uploaded media.');
    }

    onProgress?.(100);
    onProgressDetail?.({ pct: 100, loadedBytes: blobOrFile.size, totalBytes: blobOrFile.size });
    return {
      url: completeData.url,
      mimeType: completeData.mimeType || mimeType,
      storedInStorage: false,
    };
  } catch (err) {
    fetchWithTimeout(
      resolveApiUrl(`/api/media/upload/${encodeURIComponent(uploadId)}`),
      {
        method: 'DELETE',
        headers: {
          ...bearerHeader,
          'x-upload-token': uploadToken,
        },
      },
      5000
    ).catch(() => {});
    throw err;
  }
}

export async function uploadStatusMedia(params: {
  uid: string;
  mediaType: 'image' | 'video';
  fileOrBlob: File | Blob;
  mimeTypeOverride?: string;
  thumbnailDataUrl?: string;
  onProgress?: (pct: number) => void;
  onProgressDetail?: (detail: MediaUploadProgressDetail) => void;
  onStageChange?: (stage: string) => void;
  signal?: AbortSignal;
}): Promise<{
  mediaUrl: string;
  mediaMimeType: string;
  storagePath: string;
  storedInStorage: boolean;
  thumbnailUrl?: string;
}> {
  const {
    uid,
    mediaType,
    fileOrBlob,
    mimeTypeOverride,
    thumbnailDataUrl,
    onProgress,
    onProgressDetail,
    onStageChange,
    signal,
  } = params;
  if (!uid) {
    throw new Error('User profile required to upload Status updates.');
  }
  if (signal?.aborted) {
    throw new Error('Upload canceled by user.');
  }

  if (mediaType === 'image') {
    onStageChange?.('Optimizing photo for fast delivery...');
    onProgress?.(10);
    const imageFile =
      fileOrBlob instanceof File
        ? fileOrBlob
        : new File([fileOrBlob], `status_${Date.now()}.jpg`, {
            type: mimeTypeOverride || fileOrBlob.type || 'image/jpeg',
          });
    const { dataUrl } = await compressStatusImageFile(imageFile);

    onStageChange?.('Uploading Status photo...');
    onProgress?.(45);
    const { blob, mimeType } = dataUrlToBlob(dataUrl);
    const supabaseUploaded = await uploadStatusMediaToSupabaseStorage({
      uid,
      blob,
      mimeType,
      mediaType: 'image',
      signal,
      onProgress,
    });
    if (supabaseUploaded) {
      onStageChange?.('Finalizing Status photo...');
      onProgress?.(100);
      return {
        mediaUrl: supabaseUploaded.publicUrl,
        mediaMimeType: mimeType,
        storagePath: supabaseUploaded.storagePath,
        storedInStorage: true,
      };
    }

    onStageChange?.('Saving compressed Status photo...');
    onProgress?.(75);
    const localRes = await saveCompressedStatusImageToRtdb({
      uid,
      dataUrl,
      mimeType,
      expiresAtMs: Date.now() + STATUS_TTL_MS,
    });
    onProgress?.(100);
    return {
      mediaUrl: dataUrl,
      mediaMimeType: mimeType,
      storagePath: localRes.rtdbPath,
      storedInStorage: false,
    };
  }

  const maxBytes = 100 * 1024 * 1024;
  if (fileOrBlob.size === 0) {
    throw new Error('Selected video file is empty.');
  }
  if (fileOrBlob.size > maxBytes) {
    throw new Error('Status video exceeds the 100 MB upload limit.');
  }
  const fileNameHint = fileOrBlob instanceof File ? fileOrBlob.name.toLowerCase() : '';
  const rawMime = (mimeTypeOverride || fileOrBlob.type || '').toLowerCase();
  const safeMime =
    rawMime.includes('webm') || fileNameHint.endsWith('.webm')
      ? 'video/webm'
      : rawMime.includes('quicktime') || fileNameHint.endsWith('.mov')
        ? 'video/quicktime'
        : 'video/mp4';
  const ext = safeMime === 'video/webm' ? 'webm' : safeMime === 'video/quicktime' ? 'mov' : 'mp4';

  let resolvedThumbnailUrl =
    thumbnailDataUrl && thumbnailDataUrl.startsWith('data:image/') ? thumbnailDataUrl : '';
  if (!resolvedThumbnailUrl) {
    onStageChange?.('Generating video preview thumbnail...');
    onProgress?.(8);
    const extracted = await extractVideoThumbnailDataUrl(fileOrBlob, { timeoutMs: 3200 });
    resolvedThumbnailUrl = extracted.thumbnailDataUrl;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (fileOrBlob.size <= 185 * 1024) {
      onStageChange?.('Offline — saving small video locally...');
      onProgress?.(55);
      const dataUrl = await readAsDataUrl(fileOrBlob);
      if (dataUrl.length <= SAFE_INLINE_MEDIA_CHARS) {
        const localRes = await saveCompressedStatusImageToRtdb({
          uid,
          dataUrl,
          mimeType: safeMime,
          expiresAtMs: Date.now() + STATUS_TTL_MS,
        });
        onProgress?.(100);
        return {
          mediaUrl: dataUrl,
          mediaMimeType: safeMime,
          storagePath: localRes.rtdbPath,
          storedInStorage: false,
          ...(resolvedThumbnailUrl ? { thumbnailUrl: resolvedThumbnailUrl } : {}),
        };
      }
    }
    throw new Error('You appear to be offline. Reconnect to upload your Status video.');
  }

  onStageChange?.('Uploading Status video...');
  onProgress?.(15);
  onProgressDetail?.({
    pct: 15,
    loadedBytes: Math.round(fileOrBlob.size * 0.15),
    totalBytes: fileOrBlob.size,
  });

  const supabaseVideo = await uploadStatusMediaToSupabaseStorage({
    uid,
    blob: fileOrBlob,
    mimeType: safeMime,
    mediaType: 'video',
    signal,
    onProgress,
  });
  if (supabaseVideo) {
    onStageChange?.('Finalizing Status video...');
    onProgress?.(100);
    onProgressDetail?.({ pct: 100, loadedBytes: fileOrBlob.size, totalBytes: fileOrBlob.size });
    return {
      mediaUrl: supabaseVideo.publicUrl,
      mediaMimeType: safeMime,
      storagePath: supabaseVideo.storagePath,
      storedInStorage: true,
      ...(resolvedThumbnailUrl ? { thumbnailUrl: resolvedThumbnailUrl } : {}),
    };
  }

  onStageChange?.('Retrying Status video upload to Supabase Storage...');
  const retryVideo = await uploadChatMediaToSupabaseStorage({
    uid,
    kind: 'vid',
    blobOrFile: fileOrBlob,
    fileName: `status_${Date.now()}.${ext}`,
    mimeType: safeMime,
    signal,
    onProgress,
    onProgressDetail,
  });
  if (retryVideo) {
    onStageChange?.('Finalizing Status video...');
    onProgress?.(100);
    onProgressDetail?.({ pct: 100, loadedBytes: fileOrBlob.size, totalBytes: fileOrBlob.size });
    return {
      mediaUrl: retryVideo.publicUrl,
      mediaMimeType: safeMime,
      storagePath: retryVideo.storagePath,
      storedInStorage: true,
      ...(resolvedThumbnailUrl ? { thumbnailUrl: resolvedThumbnailUrl } : {}),
    };
  }

  if (fileOrBlob.size <= 185 * 1024) {
    onStageChange?.('Saving compact Status video...');
    onProgress?.(75);
    const dataUrl = await readAsDataUrl(fileOrBlob);
    if (dataUrl.length <= SAFE_INLINE_MEDIA_CHARS) {
      const localRes = await saveCompressedStatusImageToRtdb({
        uid,
        dataUrl,
        mimeType: safeMime,
        expiresAtMs: Date.now() + STATUS_TTL_MS,
      });
      onProgress?.(100);
      onProgressDetail?.({ pct: 100, loadedBytes: fileOrBlob.size, totalBytes: fileOrBlob.size });
      return {
        mediaUrl: dataUrl,
        mediaMimeType: safeMime,
        storagePath: localRes.rtdbPath,
        storedInStorage: false,
        ...(resolvedThumbnailUrl ? { thumbnailUrl: resolvedThumbnailUrl } : {}),
      };
    }
  }

  onStageChange?.('Trying alternate upload relay...');
  try {
    const relay = await uploadChunkedToServerRelay({
      uid,
      kind: 'vid',
      blobOrFile: fileOrBlob,
      fileName: `status_${Date.now()}.${ext}`,
      mimeType: safeMime,
      onProgress,
      onProgressDetail,
      signal,
    });
    onStageChange?.('Finalizing Status video...');
    return {
      mediaUrl: relay.url,
      mediaMimeType: relay.mimeType,
      storagePath: '',
      storedInStorage: false,
      ...(resolvedThumbnailUrl ? { thumbnailUrl: resolvedThumbnailUrl } : {}),
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : '';
    if (/canceled|cancelled/i.test(rawMsg)) {
      throw err instanceof Error ? err : new Error('Video upload canceled.');
    }
    if (rawMsg === CHUNKED_RELAY_UNAVAILABLE_CODE) {
      throw new Error(
        'Status video could not upload to Supabase Storage (verify "statuses" or "media" bucket policies). Try a smaller MP4/WebM video.',
        { cause: err }
      );
    }
    if (/timed out|timeout|network|failed to fetch|offline/i.test(rawMsg)) {
      throw new Error(
        'Video upload failed or timed out on a slow connection. Check your internet signal or try a shorter/smaller MP4 video.',
        { cause: err }
      );
    }
    throw new Error(
      rawMsg || 'Unable to upload Status video right now. Please try an MP4 or WebM video under 100 MB.',
      { cause: err }
    );
  }
}

/**
 * Uploads a Status photo or video at EXACT original quality (ZERO resizing,
 * ZERO downscaling, ZERO JPEG re-encoding, ZERO bitrate reduction) directly to
 * the Supabase `statuses` bucket. Optional video thumbnail extraction runs
 * separately strictly for UI preview without altering the original video file.
 */
export async function uploadOriginalStatusMedia(params: {
  uid: string;
  mediaType: 'image' | 'video';
  fileOrBlob: File | Blob;
  mimeTypeOverride?: string;
  thumbnailDataUrl?: string;
  onProgress?: (pct: number) => void;
  onStageChange?: (stage: string) => void;
  signal?: AbortSignal;
}): Promise<{
  mediaUrl: string;
  mediaMimeType: string;
  storagePath: string;
  storedInStorage: boolean;
  thumbnailUrl?: string;
}> {
  const {
    uid,
    mediaType,
    fileOrBlob,
    mimeTypeOverride,
    thumbnailDataUrl,
    onProgress,
    onStageChange,
    signal,
  } = params;

  if (!uid) {
    throw new Error('User profile required to upload Status updates.');
  }
  if (signal?.aborted) {
    throw new Error('Upload canceled by user.');
  }
  if (!fileOrBlob || fileOrBlob.size === 0) {
    throw new Error(`Selected ${mediaType} file is empty.`);
  }
  const maxBytes = mediaType === 'video' ? 100 * 1024 * 1024 : 25 * 1024 * 1024;
  if (fileOrBlob.size > maxBytes) {
    throw new Error(
      `Status ${mediaType} exceeds the ${mediaType === 'video' ? '100 MB' : '25 MB'} upload limit.`
    );
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You appear to be offline. Tap Retry when connected.');
  }

  // Validate magic bytes on the raw header without mutating or re-encoding the file
  try {
    const headerSlice = await fileOrBlob.slice(0, 64).arrayBuffer();
    const magicResult = inspectMagicBytesBuffer(new Uint8Array(headerSlice), {
      fileName: fileOrBlob instanceof File ? fileOrBlob.name : `status.${mediaType === 'video' ? 'mp4' : 'jpg'}`,
      mimeType: mimeTypeOverride || fileOrBlob.type,
    });
    if (!magicResult.safe) {
      throw new Error(magicResult.blockedReason || 'File blocked by security signature check.');
    }
  } catch (err) {
    if (err instanceof Error && /blocked|signature|executable|corrupt/i.test(err.message)) {
      throw err;
    }
  }

  const fileNameHint = fileOrBlob instanceof File ? fileOrBlob.name.toLowerCase() : '';
  const rawMime = (mimeTypeOverride || fileOrBlob.type || '').split(';')[0].trim().toLowerCase();
  const safeMime =
    mediaType === 'image'
      ? rawMime.startsWith('image/')
        ? rawMime
        : fileNameHint.endsWith('.png')
          ? 'image/png'
          : fileNameHint.endsWith('.webp')
            ? 'image/webp'
            : fileNameHint.endsWith('.gif')
              ? 'image/gif'
              : fileNameHint.endsWith('.avif')
                ? 'image/avif'
                : fileNameHint.endsWith('.heic')
                  ? 'image/heic'
                  : fileNameHint.endsWith('.heif')
                    ? 'image/heif'
                    : fileNameHint.endsWith('.bmp')
                      ? 'image/bmp'
                      : 'image/jpeg'
      : rawMime.startsWith('video/')
        ? rawMime
        : fileNameHint.endsWith('.webm')
          ? 'video/webm'
          : fileNameHint.endsWith('.mov')
            ? 'video/quicktime'
            : fileNameHint.endsWith('.m4v')
              ? 'video/x-m4v'
              : fileNameHint.endsWith('.3gp')
                ? 'video/3gpp'
                : fileNameHint.endsWith('.mkv')
                  ? 'video/x-matroska'
                  : 'video/mp4';

  let resolvedThumbnailUrl =
    thumbnailDataUrl && thumbnailDataUrl.startsWith('data:image/') ? thumbnailDataUrl : '';
  if (mediaType === 'video' && !resolvedThumbnailUrl) {
    try {
      const extracted = await extractVideoThumbnailDataUrl(fileOrBlob, { timeoutMs: 2800 });
      resolvedThumbnailUrl = extracted.thumbnailDataUrl;
    } catch {
      // Non-fatal; original video still uploads untouched
    }
  }

  onStageChange?.(
    mediaType === 'video'
      ? 'Uploading original video to statuses...'
      : 'Uploading original photo to statuses...'
  );
  onProgress?.(12);

  // Upload exact raw original File/Blob directly to Supabase `statuses` bucket (zero compression)
  const uploaded = await uploadStatusMediaToSupabaseStorage({
    uid,
    blob: fileOrBlob,
    mimeType: safeMime,
    mediaType,
    signal,
    onProgress,
  });

  if (uploaded) {
    onProgress?.(100);
    return {
      mediaUrl: uploaded.publicUrl,
      mediaMimeType: safeMime,
      storagePath: uploaded.storagePath,
      storedInStorage: true,
      ...(resolvedThumbnailUrl ? { thumbnailUrl: resolvedThumbnailUrl } : {}),
    };
  }

  throw new Error(
    `Original ${mediaType} upload failed. Tap Retry to upload again.`
  );
}

export async function deleteStatusMediaFromStorage(storagePath?: string): Promise<void> {
  if (!storagePath) return;
  await deleteStatusMediaFromRtdb(storagePath);
}

export async function uploadChatMediaFile(params: {
  uid: string;
  kind: 'img' | 'vid' | 'aud' | 'doc';
  blobOrFile: Blob | File;
  fileName: string;
  mimeType: string;
  onProgress?: (pct: number) => void;
  onProgressDetail?: (detail: MediaUploadProgressDetail) => void;
  signal?: AbortSignal;
}): Promise<{
  url: string;
  mimeType: string;
  storedInStorage: boolean;
  storagePath?: string;
  storageBucket?: string;
}> {
  const { uid, kind, blobOrFile, fileName, mimeType, onProgress, onProgressDetail, signal } = params;
  if (!uid) {
    throw new Error('User profile required.');
  }
  if (signal?.aborted) {
    throw new Error('Upload canceled by user.');
  }

  const cleanMime =
    mimeType.split(';')[0].trim() ||
    (kind === 'img'
      ? 'image/jpeg'
      : kind === 'vid'
        ? 'video/mp4'
        : kind === 'aud'
          ? 'audio/webm'
          : 'application/octet-stream');

  onProgress?.(15);
  onProgressDetail?.({
    pct: 15,
    loadedBytes: Math.round(blobOrFile.size * 0.15),
    totalBytes: blobOrFile.size,
  });

  // 1. For audio clips, try dedicated Supabase voice-messages helper first (with auto-retry across voice-messages/media/chat-media/statuses)
  if (kind === 'aud') {
    const sbUploaded = await uploadVoiceMessageToSupabase({
      uid,
      chatId: 'direct_voice',
      blob: blobOrFile,
      mimeType: cleanMime,
      onProgress,
    });
    if (sbUploaded?.publicUrl) {
      onProgress?.(100);
      onProgressDetail?.({ pct: 100, loadedBytes: blobOrFile.size, totalBytes: blobOrFile.size });
      return {
        url: sbUploaded.publicUrl,
        mimeType: cleanMime,
        storedInStorage: true,
        storagePath: sbUploaded.storagePath,
        storageBucket: sbUploaded.storageBucket,
      };
    }
  }

  // 2. Try cross-server Supabase Storage directly for photos, videos, audio, and documents (up to 50 MB)
  if (blobOrFile.size <= SUPABASE_DIRECT_UPLOAD_MAX_BYTES) {
    const directSb = await uploadChatMediaToSupabaseStorage({
      uid,
      kind,
      blobOrFile,
      fileName,
      mimeType: cleanMime,
      signal,
      onProgress,
      onProgressDetail,
    });
    if (directSb?.publicUrl) {
      onProgress?.(100);
      onProgressDetail?.({ pct: 100, loadedBytes: blobOrFile.size, totalBytes: blobOrFile.size });
      return { url: directSb.publicUrl, mimeType: cleanMime, storedInStorage: true };
    }
  }

  // 3. Inline fallback for compact media (<= 185 KB) when offline or bucket unavailable
  if (blobOrFile.size <= 185 * 1024) {
    onProgress?.(78);
    const dataUrl = await readAsDataUrl(blobOrFile);
    if (dataUrl.length <= SAFE_INLINE_MEDIA_CHARS) {
      if (kind !== 'img') {
        await saveSmallChatMediaToRtdb({
          uid,
          kind,
          dataUrl,
          mimeType: cleanMime,
          fileName,
        });
      }
      onProgress?.(100);
      onProgressDetail?.({ pct: 100, loadedBytes: blobOrFile.size, totalBytes: blobOrFile.size });
      return { url: dataUrl, mimeType: cleanMime, storedInStorage: false };
    }
  }

  // 4. Optional server relay fallback (gracefully skips HTTP 404 when no relay endpoint is mounted)
  try {
    return await uploadChunkedToServerRelay({
      uid,
      kind,
      blobOrFile,
      fileName,
      mimeType: cleanMime,
      onProgress,
      onProgressDetail,
      signal,
    });
  } catch (err) {
    if (err instanceof Error && err.message === CHUNKED_RELAY_UNAVAILABLE_CODE) {
      // Retry direct Supabase Storage once more before surfacing a clear plain message
      const retrySb = await uploadChatMediaToSupabaseStorage({
        uid,
        kind,
        blobOrFile,
        fileName,
        mimeType: cleanMime,
        signal,
        onProgress,
        onProgressDetail,
      });
      if (retrySb?.publicUrl) {
        onProgress?.(100);
        onProgressDetail?.({ pct: 100, loadedBytes: blobOrFile.size, totalBytes: blobOrFile.size });
        return { url: retrySb.publicUrl, mimeType: cleanMime, storedInStorage: true };
      }
      throw new Error(
        'Media could not upload to Supabase Storage (check "media", "chat-media", "voice-messages", or "statuses" bucket policies).',
        { cause: err }
      );
    }
    throw err;
  }
}

export async function uploadEmergencyMedia(params: {
  uid: string;
  mediaType: 'image' | 'video';
  fileOrBlob: File | Blob;
  onProgress?: (pct: number) => void;
}): Promise<{ mediaUrl: string; mediaMimeType: string; storagePath: string; storedInStorage: boolean }> {
  const { uid, mediaType, fileOrBlob, onProgress } = params;
  if (!uid) {
    throw new Error('User profile required to attach emergency media.');
  }

  if (mediaType === 'image') {
    const file =
      fileOrBlob instanceof File
        ? fileOrBlob
        : new File([fileOrBlob], `emergency_${Date.now()}.jpg`, { type: fileOrBlob.type || 'image/jpeg' });
    const compressed = await compressStatusImageFile(file);
    const { mimeType } = dataUrlToBlob(compressed.dataUrl);
    const localRes = await saveCompressedStatusImageToRtdb({
      uid,
      dataUrl: compressed.dataUrl,
      mimeType,
    });
    onProgress?.(100);
    return {
      mediaUrl: compressed.dataUrl,
      mediaMimeType: mimeType,
      storagePath: localRes.rtdbPath,
      storedInStorage: false,
    };
  }

  if (fileOrBlob.size > 25 * 1024 * 1024) {
    throw new Error('Emergency video exceeds 25 MB upload limit.');
  }
  const rawMime = (fileOrBlob.type || 'video/mp4').toLowerCase();
  const safeMime = rawMime.includes('webm')
    ? 'video/webm'
    : rawMime.includes('quicktime')
      ? 'video/quicktime'
      : 'video/mp4';
  const ext = safeMime === 'video/webm' ? 'webm' : safeMime === 'video/quicktime' ? 'mov' : 'mp4';

  try {
    const relay = await uploadChunkedToServerRelay({
      uid,
      kind: 'vid',
      blobOrFile: fileOrBlob,
      fileName: `emg_${Date.now()}.${ext}`,
      mimeType: safeMime,
      onProgress,
    });
    return { mediaUrl: relay.url, mediaMimeType: safeMime, storagePath: '', storedInStorage: false };
  } catch {
    if (fileOrBlob.size <= 230 * 1024) {
      const dataUrl = await readAsDataUrl(fileOrBlob);
      if (dataUrl.length <= SAFE_INLINE_MEDIA_CHARS) {
        onProgress?.(100);
        return { mediaUrl: dataUrl, mediaMimeType: safeMime, storagePath: '', storedInStorage: false };
      }
    }
    throw new Error('Unable to upload emergency video right now.');
  }
}
