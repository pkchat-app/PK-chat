export const SOS_URGENT_PROTECTION_MESSAGE = 'Immediate protection needed — go immediately.';

export const SOS_CHAT_PREFIX = '[PK_SOS_EMERGENCY]';
export const SOS_ACK_PREFIX = '[PK_SOS_ACK]';
export const PENDING_SOS_QUEUE_STORAGE_KEY = 'pk_pending_sos_queue_v1';
export const SOS_ACK_LOG_STORAGE_KEY = 'pk_sos_ack_log_v1';

export type SosRelayContactStatus =
  | 'pending'
  | 'sending'
  | 'delivered'
  | 'offline_unreachable'
  | 'unanswered_relayed'
  | 'acknowledged'
  | 'queued_offline';

export interface SosRelayContactStep {
  order: 1 | 2 | 3;
  contactId: string;
  contactName: string;
  phoneNumber: string;
  linkedUserId?: string;
  status: SosRelayContactStatus;
  attemptedAt?: number;
  deliveredAt?: number;
  acknowledgedAt?: number;
  note?: string;
}

export interface SosRelayChainState {
  alertId: string;
  startedAt: number;
  senderPhone: string;
  urgentMessage: string;
  lat: number | null;
  lng: number | null;
  accuracyMeters?: number;
  mapsUrl?: string;
  liveTrackingUrl?: string;
  steps: SosRelayContactStep[];
  activeStepOrder: 1 | 2 | 3 | 4; // 4 = Inner Emergency Chain / Alert Center
  escalatedToCenter: boolean;
  escalationNote?: string;
  queuedOffline: boolean;
  acknowledgedBy?: string;
  acknowledgedAt?: number;
}

export interface PendingSosQueueItem {
  alertId: string;
  createdAt: number;
  senderUid: string;
  senderName: string;
  senderPhone: string;
  urgentMessage: string;
  lat: number | null;
  lng: number | null;
  accuracyMeters?: number;
  mapsUrl?: string;
  liveTrackingUrl?: string;
  contactIds: string[];
  contactSummary: Array<{
    order: 1 | 2 | 3;
    id: string;
    name: string;
    phone: string;
  }>;
}

export interface ParsedSosEmergencyMessage {
  alertId: string;
  urgentMessage: string;
  senderName: string;
  senderPhone: string;
  telHref: string;
  timestampIso: string;
  lat: number | null;
  lng: number | null;
  mapsUrl: string;
  liveTrackingUrl?: string;
  relayStep?: number;
}

export interface SosAcknowledgementRecord {
  alertId: string;
  acknowledgedBy: string;
  acknowledgedAt: number;
  chatId?: string;
  action: 'opened_message' | 'tap_stop_alarm' | 'on_the_way' | 'direct_call';
}

export function sanitizePhoneForTel(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  const trimmed = rawPhone.trim();
  if (!trimmed) return '';
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 5) return '';
  return hasPlus ? `+${digits}` : digits;
}

export function buildTelHref(rawPhone?: string | null): string {
  const sanitized = sanitizePhoneForTel(rawPhone);
  return sanitized ? `tel:${sanitized}` : '';
}

export function formatSosTimestamp(ts: number | string = Date.now()): string {
  const d = typeof ts === 'number' ? new Date(ts) : new Date(ts);
  if (Number.isNaN(d.getTime())) return new Date().toLocaleString();
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function buildSosEmergencyChatMessage(params: {
  alertId: string;
  senderName: string;
  senderPhone: string;
  lat: number | null;
  lng: number | null;
  timestampIso?: string;
  liveTrackingUrl?: string;
  relayStep?: number;
  relayNote?: string;
}): string {
  const iso = params.timestampIso || new Date().toISOString();
  const safeName = (params.senderName || 'PK Chat User').replace(/\|/g, ' ').trim();
  const safePhone = sanitizePhoneForTel(params.senderPhone) || (params.senderPhone || '').replace(/\|/g, ' ').trim() || 'Not provided';
  const hasCoords = typeof params.lat === 'number' && typeof params.lng === 'number' && Number.isFinite(params.lat) && Number.isFinite(params.lng);
  const latStr = hasCoords ? params.lat!.toFixed(6) : '';
  const lngStr = hasCoords ? params.lng!.toFixed(6) : '';
  const mapsUrl = hasCoords ? `https://www.google.com/maps?q=${latStr},${lngStr}` : '';
  const stepStr = params.relayStep ? String(params.relayStep) : '1';
  const liveUrl = (params.liveTrackingUrl || '').replace(/\|/g, '');

  const headerLine = `${SOS_CHAT_PREFIX}|${params.alertId}|${safeName}|${safePhone}|${latStr}|${lngStr}|${iso}|${stepStr}|${liveUrl}`;
  const humanLines = [
    `🚨 SOS EMERGENCY ALERT`,
    SOS_URGENT_PROTECTION_MESSAGE,
    `From: ${safeName}`,
    `Phone (Direct Call): ${safePhone}`,
    `Time: ${formatSosTimestamp(iso)}`,
    hasCoords
      ? `Live GPS: ${latStr}, ${lngStr} (${mapsUrl})`
      : 'Live GPS: Signal pending — tap Direct Call immediately.',
  ];
  if (liveUrl) {
    humanLines.push(`8-Hour Live Location: ${liveUrl}`);
  }
  if (params.relayNote) {
    humanLines.push(params.relayNote);
  }
  return `${headerLine}\n${humanLines.join('\n')}`;
}

export function parseSosEmergencyChatMessage(text?: string | null): ParsedSosEmergencyMessage | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith(`${SOS_CHAT_PREFIX}|`)) return null;
  const firstLine = trimmed.split('\n')[0] || '';
  const parts = firstLine.split('|');
  if (parts.length < 7) return null;

  const alertId = parts[1] || `sos-${Date.now()}`;
  const senderName = parts[2] || 'PK Chat User';
  const senderPhone = parts[3] || '';
  const latNum = parts[4] ? Number(parts[4]) : NaN;
  const lngNum = parts[5] ? Number(parts[5]) : NaN;
  const lat = Number.isFinite(latNum) ? latNum : null;
  const lng = Number.isFinite(lngNum) ? lngNum : null;
  const timestampIso = parts[6] || new Date().toISOString();
  const relayStepNum = parts[7] ? Number(parts[7]) : 1;
  const liveTrackingUrl = parts[8] || undefined;

  const mapsUrl =
    lat !== null && lng !== null
      ? `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`
      : '';

  return {
    alertId,
    urgentMessage: SOS_URGENT_PROTECTION_MESSAGE,
    senderName,
    senderPhone,
    telHref: buildTelHref(senderPhone),
    timestampIso,
    lat,
    lng,
    mapsUrl,
    liveTrackingUrl,
    relayStep: Number.isFinite(relayStepNum) ? relayStepNum : 1,
  };
}

export function buildSosAcknowledgementChatMessage(params: {
  alertId: string;
  responderName: string;
  action: 'opened_message' | 'tap_stop_alarm' | 'on_the_way' | 'direct_call';
}): string {
  const iso = new Date().toISOString();
  const label =
    params.action === 'on_the_way'
      ? 'is on the way to help'
      : params.action === 'direct_call'
      ? 'initiated a direct phone call'
      : 'opened and acknowledged the SOS alert';
  return `${SOS_ACK_PREFIX}|${params.alertId}|${params.responderName.replace(/\|/g, ' ')}|${params.action}|${iso}\n✅ SOS Receipt Confirmed: ${params.responderName} ${label} at ${formatSosTimestamp(iso)}.`;
}

export function parseSosAcknowledgementChatMessage(text?: string | null): {
  alertId: string;
  responderName: string;
  action: string;
  timestampIso: string;
} | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith(`${SOS_ACK_PREFIX}|`)) return null;
  const firstLine = trimmed.split('\n')[0] || '';
  const parts = firstLine.split('|');
  if (parts.length < 5) return null;
  return {
    alertId: parts[1],
    responderName: parts[2] || 'Trusted Contact',
    action: parts[3] || 'opened_message',
    timestampIso: parts[4] || new Date().toISOString(),
  };
}

export function getPendingSosAlerts(): PendingSosQueueItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PENDING_SOS_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function enqueuePendingSosAlert(item: PendingSosQueueItem): PendingSosQueueItem[] {
  const existing = getPendingSosAlerts();
  const filtered = existing.filter((x) => x.alertId !== item.alertId);
  const next = [...filtered, item].slice(-15);
  try {
    window.localStorage.setItem(PENDING_SOS_QUEUE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota
  }
  return next;
}

export function removePendingSosAlert(alertId: string): PendingSosQueueItem[] {
  const existing = getPendingSosAlerts();
  const next = existing.filter((x) => x.alertId !== alertId);
  try {
    window.localStorage.setItem(PENDING_SOS_QUEUE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota
  }
  return next;
}

export function getSosAcknowledgementLog(): Record<string, SosAcknowledgementRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SOS_ACK_LOG_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function isSosAlertAcknowledged(alertId: string): boolean {
  if (!alertId) return false;
  const log = getSosAcknowledgementLog();
  return Boolean(log[alertId]);
}

export function recordSosReceiptAcknowledgement(record: SosAcknowledgementRecord): void {
  if (!record.alertId || typeof window === 'undefined') return;
  try {
    const log = getSosAcknowledgementLog();
    log[record.alertId] = record;
    const keys = Object.keys(log);
    if (keys.length > 60) {
      keys
        .sort((a, b) => (log[a]?.acknowledgedAt || 0) - (log[b]?.acknowledgedAt || 0))
        .slice(0, keys.length - 60)
        .forEach((oldKey) => {
          delete log[oldKey];
        });
    }
    window.localStorage.setItem(SOS_ACK_LOG_STORAGE_KEY, JSON.stringify(log));
  } catch {
    // ignore storage errors
  }
}
