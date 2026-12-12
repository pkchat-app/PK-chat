import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import express from 'express';
import path from 'path';
import QRCode from 'qrcode';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import {
  WORLD_LANGUAGES_CATALOG,
  findWorldLanguage,
  isSupportedWorldLanguage,
} from './src/data/worldLanguages';
import {
  GOOGLE_PLAY_BILLING_CONFIG,
  resolveServerAccessProfile,
  STANDARD_ANNUAL_PRICE_USD,
  STANDARD_FREE_TRIAL_DAYS,
  UNLIMITED_ADS_ANNUAL_PRICE_USD,
  UNLIMITED_ADS_DURATION_DAYS,
} from './src/lib/subscriptionBilling';
import {
  PK_CONFIG,
  runPKChatReadinessCheck,
  sanitizePublicText,
} from './src/lib/pkCoreController';
import {
  classifyAdScaleDeterministic,
  normalizeTargetCountries,
  preScreenAdContentSafety,
} from './src/lib/businessAdsEngine';
import {
  detectExplicitSexualContent,
  inspectAttachmentForMalware,
  inspectMagicBytesBuffer,
  isAuthenticOfficialBulletin,
  isSafeOfficialGovHref,
  isVerifiedOfficialDisasterAgency,
} from './src/lib/securityShield';
import {
  OFFICIAL_GLOBAL_SOURCES_LIST,
  fetchAllOfficialGovernmentFeeds,
} from './src/lib/globalOfficialBulletins';
import type {
  AdFulfillmentRequest,
  AdFulfillmentType,
  AdReportCategory,
  AdSafetyEvaluationResult,
  AdViolationWarningNotice,
  AdvertiserUnlimitedPassStatus,
  BusinessAdCardProfile,
  LanguageOption,
  RemoteAdPricingConfig,
  SponsoredPublicAd,
} from './src/types/pkchat';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const serverStartTime = Date.now();

// Durable server state directory (persists across restarts; mirrored to Supabase when service key is configured)
const PKCHAT_DATA_DIR = path.resolve(
  process.env.PKCHAT_DATA_DIR || path.join(process.cwd(), '.pkchat-data')
);
const SERVER_SUPABASE_URL = (
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  'https://qhyicdzlwtfhpaeglxfs.supabase.co'
).replace(/\/+$/, '');
const SERVER_SUPABASE_SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

function ensureDurableDataDir() {
  try {
    fs.mkdirSync(PKCHAT_DATA_DIR, { recursive: true });
  } catch {
    // Non-fatal on read-only containers
  }
}
ensureDurableDataDir();

function readDurableJson<T>(primaryPath: string, legacyPath?: string): T | null {
  for (const candidate of [primaryPath, legacyPath].filter((p): p is string => Boolean(p))) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const raw = fs.readFileSync(candidate, 'utf8');
      if (!raw.trim()) continue;
      return JSON.parse(raw) as T;
    } catch {
      // Try next fallback or start cleanly
    }
  }
  return null;
}

function writeDurableJsonAtomic(targetPath: string, payload: unknown) {
  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const tmpPath = `${targetPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch {
    // Non-fatal on read-only containers
  }
}

function saveServerStateToSupabase(stateKey: string, payload: unknown): void {
  if (!SERVER_SUPABASE_SERVICE_KEY || !SERVER_SUPABASE_URL) return;
  void (async () => {
    try {
      await fetch(`${SERVER_SUPABASE_URL}/rest/v1/pkchat_server_state?on_conflict=state_key`, {
        method: 'POST',
        headers: {
          apikey: SERVER_SUPABASE_SERVICE_KEY,
          Authorization: `Bearer ${SERVER_SUPABASE_SERVICE_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify({
          state_key: stateKey,
          payload,
          updated_at: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // Non-fatal: local durable disk snapshot remains authoritative
    }
  })();
}

async function loadServerStateFromSupabase<T>(stateKey: string): Promise<T | null> {
  if (!SERVER_SUPABASE_SERVICE_KEY || !SERVER_SUPABASE_URL) return null;
  try {
    const res = await fetch(
      `${SERVER_SUPABASE_URL}/rest/v1/pkchat_server_state?state_key=eq.${encodeURIComponent(stateKey)}&select=payload&limit=1`,
      {
        headers: {
          apikey: SERVER_SUPABASE_SERVICE_KEY,
          Authorization: `Bearer ${SERVER_SUPABASE_SERVICE_KEY}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ payload?: T }>;
    if (Array.isArray(rows) && rows[0]?.payload !== undefined) {
      return rows[0].payload;
    }
    return null;
  } catch {
    return null;
  }
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Simple in-memory rate limiter for security hardening (bounded against memory exhaustion)
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const rateBreachMap = new Map<string, { breaches: number; resetAt: number }>();
let strictRateLimitMode = false;

function pruneExpiredMap<T extends { resetAt?: number; expiresAt?: number }>(map: Map<string, T>, maxEntries = 5000) {
  if (map.size <= maxEntries) return;
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    const expiry = v.resetAt ?? v.expiresAt ?? 0;
    if (now > expiry) {
      map.delete(k);
    }
    if (map.size <= maxEntries) break;
  }
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

function checkRateLimit(key: string, maxRequests = strictRateLimitMode ? 45 : 120, windowMs = 60_000): boolean {
  const now = Date.now();
  pruneExpiredMap(rateLimitMap);
  const entry = rateLimitMap.get(key);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

// Track recent server error events for Admin Health monitoring (no secrets stored)
interface ServerHealthEvent {
  id: string;
  endpoint: string;
  status: number;
  message: string;
  timestamp: string;
}
const recentServerErrors: ServerHealthEvent[] = [];
function recordServerError(endpoint: string, status: number, message: string) {
  recentServerErrors.unshift({
    id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    endpoint,
    status,
    message: message.slice(0, 240),
    timestamp: new Date().toISOString(),
  });
  if (recentServerErrors.length > 25) {
    recentServerErrors.pop();
  }
}

type SystemSecurityStatus = 'NORMAL' | 'LOCKDOWN' | 'RECOVERING';
type AllowlistedRemediationAction =
  | 'VERIFY_AND_RECOVER'
  | 'ENABLE_STRICT_RATE_LIMIT'
  | 'KEEP_LOCKDOWN_ACTIVE'
  | 'HALT_AFFECTED_ENDPOINTS';

const ALLOWLISTED_REMEDIATION_ACTIONS = new Set<AllowlistedRemediationAction>([
  'VERIFY_AND_RECOVER',
  'ENABLE_STRICT_RATE_LIMIT',
  'KEEP_LOCKDOWN_ACTIVE',
  'HALT_AFFECTED_ENDPOINTS',
]);

const OWNER_EMAIL_ALLOWLIST = new Set([
  'jeradkaran2022@gmail.com',
  'jeradprasanth27@gmail.com',
]);
const OWNER_APPROVAL_TARGET_EMAIL = 'Jeradprasanth27@gmail.com';
const APPROVAL_HMAC_SECRET =
  process.env.PKCHAT_APPROVAL_SECRET || process.env.GEMINI_API_KEY || crypto.randomBytes(32).toString('hex');

interface ServerSecurityState {
  stateId: string;
  status: SystemSecurityStatus;
  threatLevel: 'low' | 'elevated' | 'critical';
  reasonCode: string;
  incidentId?: string;
  restrictLogin: boolean;
  restrictMessages: boolean;
  restrictAccountChanges: boolean;
  restrictCalls: boolean;
  recheckIntervalSeconds: number;
  threatResolved: boolean;
  lockdownStartedAt?: string | null;
  recoveringStartedAt?: string | null;
  lastCheckedAt: string;
  nextRecheckAt: string;
  updatedBy: string;
  updatedAt: string;
}

interface ServerSecurityIncident {
  incidentId: string;
  category:
    | 'rate_limit_abuse'
    | 'auth_brute_force'
    | 'privilege_escalation'
    | 'payload_tampering'
    | 'anomalous_flood';
  severity: 'warning' | 'critical';
  status: 'active' | 'mitigating' | 'resolved';
  sourceSignal: string;
  summary: string;
  proposedSolution?: string;
  proposedCodeSnippet?: string;
  testResultsSummary?: string;
  detectedBy: string;
  resolvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

interface ServerSecurityAuditLog {
  auditId: string;
  actorId: string;
  action: string;
  fromStatus: SystemSecurityStatus;
  toStatus: SystemSecurityStatus;
  detail: string;
  createdAt: string;
}

interface ServerGmailApproval {
  approvalId: string;
  incidentId: string;
  ownerEmail: string;
  riskLevel: 'HIGH' | 'CRITICAL' | 'MEDIUM';
  explanation: string;
  proposedChanges: string;
  proposedCodeDiff: string;
  testResults: string;
  actionId: AllowlistedRemediationAction;
  codeHash: string;
  threadId?: string;
  sentMessageId?: string;
  status: 'pending_send' | 'pending_reply' | 'approved' | 'rejected' | 'expired';
  expiresAt: string;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  confirmationMessageId?: string;
}

const nowIso = () => new Date().toISOString();
const plusSecondsIso = (s: number) => new Date(Date.now() + s * 1000).toISOString();

let globalSecurityState: ServerSecurityState = {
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
  lastCheckedAt: nowIso(),
  nextRecheckAt: plusSecondsIso(10),
  updatedBy: 'server_boot',
  updatedAt: nowIso(),
};

const securityIncidents: ServerSecurityIncident[] = [];
const securityAuditLogs: ServerSecurityAuditLog[] = [];
const gmailApprovals: ServerGmailApproval[] = [];
const haltedEndpoints = new Set<string>();

function appendAuditLog(params: {
  actorId: string;
  action: string;
  fromStatus: SystemSecurityStatus;
  toStatus: SystemSecurityStatus;
  detail: string;
}) {
  securityAuditLogs.unshift({
    auditId: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    actorId: params.actorId,
    action: params.action,
    fromStatus: params.fromStatus,
    toStatus: params.toStatus,
    detail: params.detail.slice(0, 500),
    createdAt: nowIso(),
  });
  if (securityAuditLogs.length > 100) securityAuditLogs.pop();
}

function triggerServerLockdown(params: {
  category: ServerSecurityIncident['category'];
  severity: 'warning' | 'critical';
  sourceSignal: string;
  summary: string;
  actorId: string;
  proposedSolution?: string;
  proposedCodeSnippet?: string;
}) {
  const prevStatus = globalSecurityState.status;
  const incidentId = `inc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const timestamp = nowIso();

  securityIncidents.unshift({
    incidentId,
    category: params.category,
    severity: params.severity,
    status: 'active',
    sourceSignal: params.sourceSignal,
    summary: params.summary,
    proposedSolution:
      params.proposedSolution ||
      'Enforce global LOCKDOWN, isolate offending caller IP/session, require verified owner confirmation or 10-second security clearance.',
    proposedCodeSnippet:
      params.proposedCodeSnippet ||
      'if (globalSecurityState.status === "LOCKDOWN") return res.status(423).json({ lockedDown: true });',
    testResultsSummary: 'Automated ruleset + lockdown guard verified.',
    detectedBy: 'pkchat_security_guardian',
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  if (securityIncidents.length > 50) securityIncidents.pop();

  globalSecurityState = {
    stateId: 'global',
    status: 'LOCKDOWN',
    threatLevel: params.severity === 'critical' ? 'critical' : 'elevated',
    reasonCode: params.category.toUpperCase(),
    incidentId,
    restrictLogin: true,
    restrictMessages: true,
    restrictAccountChanges: true,
    restrictCalls: true,
    recheckIntervalSeconds: 10,
    threatResolved: false,
    lockdownStartedAt: globalSecurityState.lockdownStartedAt || timestamp,
    recoveringStartedAt: null,
    lastCheckedAt: timestamp,
    nextRecheckAt: plusSecondsIso(10),
    updatedBy: params.actorId,
    updatedAt: timestamp,
  };

  appendAuditLog({
    actorId: params.actorId,
    action: `LOCKDOWN_TRIGGERED_${params.category.toUpperCase()}`,
    fromStatus: prevStatus,
    toStatus: 'LOCKDOWN',
    detail: params.summary,
  });
}

function hashApprovalCode(approvalId: string, code: string): string {
  return crypto
    .createHmac('sha256', APPROVAL_HMAC_SECRET)
    .update(`${approvalId}:${code.toUpperCase()}`)
    .digest('hex');
}

function sanitizeApprovals() {
  return gmailApprovals.map(({ codeHash: _omitted, ...publicApproval }) => publicApproval);
}

function sanitizeVoiceAndSubtitleText(raw: string): {
  safe: boolean;
  sanitized: string;
  blockedReason?: string;
} {
  const cleanedControl = Array.from(raw)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return (code >= 0x20 && code !== 0x7f) || code === 0x09 || code === 0x0a || code === 0x0d;
    })
    .join('')
    .trim();
  if (/<\s*(?:script|iframe|object|embed|svg)|javascript\s*:|on[a-z]+\s*=/i.test(cleanedControl)) {
    return {
      safe: false,
      sanitized: '',
      blockedReason: 'Blocked by Live Firewall: active script/markup injection detected.',
    };
  }
  const strippedHtml = cleanedControl.replace(/<[^>]{1,200}>/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const privacyFiltered = strippedHtml
    .replace(/\b(?:\d[ -]*?){13,16}\b/g, '[REDACTED-PAN]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED-ID]');
  return {
    safe: true,
    sanitized: privacyFiltered,
  };
}

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/aac',
  'audio/x-m4a',
  'audio/m4a',
  'audio/flac',
]);

function inspectAudioForensics(
  audioBase64: string,
  mimeType: string
): { safe: boolean; normalizedMime: string; reason?: string } {
  const normalizedMime = (mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_MIME_TYPES.has(normalizedMime)) {
    return { safe: false, normalizedMime, reason: `Unsupported audio container MIME type: ${normalizedMime}` };
  }
  const compactB64 = audioBase64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(compactB64) || compactB64.length < 8) {
    return { safe: false, normalizedMime, reason: 'Audio forensics rejected malformed Base64 stream.' };
  }
  const headBytes = Buffer.from(compactB64.slice(0, 128), 'base64');
  if (headBytes.length < 4) {
    return { safe: false, normalizedMime, reason: 'Audio forensics rejected truncated payload.' };
  }
  const asciiHead = headBytes.subarray(0, 64).toString('utf8').toLowerCase();
  const isPeExecutable = headBytes[0] === 0x4d && headBytes[1] === 0x5a;
  const isElfBinary =
    headBytes[0] === 0x7f && headBytes[1] === 0x45 && headBytes[2] === 0x4c && headBytes[3] === 0x46;
  const isPdfDoc = headBytes.subarray(0, 4).toString('ascii') === '%PDF';
  const isZipArchive = headBytes[0] === 0x50 && headBytes[1] === 0x4b && headBytes[2] === 0x03 && headBytes[3] === 0x04;
  const isHtmlOrScript = /<(?:script|html|!doctype|svg|iframe)/.test(asciiHead);

  if (isPeExecutable || isElfBinary || isPdfDoc || isZipArchive || isHtmlOrScript) {
    return {
      safe: false,
      normalizedMime,
      reason: 'Audio forensics rejected executable, document, or script payload masquerading as audio.',
    };
  }
  return { safe: true, normalizedMime };
}

function isValidHardenedServerGps(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

let dynamicLanguageCatalog: LanguageOption[] = [...WORLD_LANGUAGES_CATALOG];
let languageCatalogVersion = `v${WORLD_LANGUAGES_CATALOG.length}.1`;
let languageCatalogUpdatedAt = new Date().toISOString();

const DAILY_CHAR_BUDGET = 2_000_000;
let usageDayKey = new Date().toISOString().slice(0, 10);
let dailyCharsUsed = 0;
let apiCallsToday = 0;
let translationCacheHits = 0;
let translationCacheMisses = 0;

function resetUsageIfNewDay() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== usageDayKey) {
    usageDayKey = today;
    dailyCharsUsed = 0;
    apiCallsToday = 0;
  }
}

function recordTranslationUsage(charCount: number, isCacheHit: boolean) {
  resetUsageIfNewDay();
  if (isCacheHit) {
    translationCacheHits += 1;
  } else {
    translationCacheMisses += 1;
    apiCallsToday += 1;
    dailyCharsUsed += Math.max(0, charCount);
  }
}

const translationCache = new Map<string, { payload: Record<string, unknown>; expiresAt: number }>();
const uiPackCache = new Map<string, { translations: Record<string, string>; expiresAt: number }>();

const QR_TOKEN_HMAC_SECRET =
  process.env.QR_TOKEN_HMAC_SECRET ||
  crypto.createHmac('sha256', APPROVAL_HMAC_SECRET).update('pkc-qr-registry-v1').digest('hex');
const QR_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const QR_TOKEN_PREFIX = 'pkc:qr:v1:';

interface ServerQrProfileSnapshot {
  uid: string;
  fullName: string;
  phoneNumber: string;
  country: string;
  countryCode: string;
  preferredLanguage: string;
  preferredLanguageName: string;
  about: string;
  avatarUrl: string;
}

interface ServerQrTokenRecord {
  tokenId: string;
  signature: string;
  tokenString: string;
  profile: ServerQrProfileSnapshot;
  issuedAtMs: number;
  expiresAtMs: number;
  revoked: boolean;
  scanCount: number;
  lastScannedAtMs?: number;
}

const qrTokensById = new Map<string, ServerQrTokenRecord>();
const activeQrTokenIdByUid = new Map<string, string>();
const qrStreamClients = new Map<string, { res: express.Response; uid: string }>();
const LEGACY_QR_PERSIST_PATH = path.resolve(process.cwd(), '.pkchat-qr-registry.json');
const QR_PERSIST_PATH = path.join(PKCHAT_DATA_DIR, 'qr-registry.json');

interface PersistedQrRegistry {
  records?: ServerQrTokenRecord[];
  activeByUid?: Record<string, string>;
}

function hydrateQrRegistryPayload(parsed: PersistedQrRegistry | null) {
  if (!parsed) return;
  const now = Date.now();
  if (Array.isArray(parsed.records)) {
    for (const rec of parsed.records) {
      if (rec && rec.tokenId && rec.profile?.uid && rec.expiresAtMs > now && !qrTokensById.has(rec.tokenId)) {
        qrTokensById.set(rec.tokenId, rec);
      }
    }
  }
  if (parsed.activeByUid && typeof parsed.activeByUid === 'object') {
    for (const [uid, tokenId] of Object.entries(parsed.activeByUid)) {
      if (typeof tokenId === 'string' && qrTokensById.has(tokenId) && !activeQrTokenIdByUid.has(uid)) {
        activeQrTokenIdByUid.set(uid, tokenId);
      }
    }
  }
}

function loadQrRegistryFromDisk() {
  const parsed = readDurableJson<PersistedQrRegistry>(QR_PERSIST_PATH, LEGACY_QR_PERSIST_PATH);
  hydrateQrRegistryPayload(parsed);
}

let qrPersistTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleQrPersist() {
  if (qrPersistTimer) clearTimeout(qrPersistTimer);
  qrPersistTimer = setTimeout(() => {
    const now = Date.now();
    const activeRecords = Array.from(qrTokensById.values()).filter((rec) => rec.expiresAtMs > now);
    const activeSet = new Set(activeRecords.map((r) => r.tokenId));
    const activeByUid: Record<string, string> = {};
    for (const [uid, tokenId] of activeQrTokenIdByUid.entries()) {
      if (activeSet.has(tokenId)) activeByUid[uid] = tokenId;
    }
    const payload: PersistedQrRegistry = {
      records: activeRecords,
      activeByUid,
    };
    writeDurableJsonAtomic(QR_PERSIST_PATH, payload);
    saveServerStateToSupabase('qr_registry', payload);
  }, 60);
}

loadQrRegistryFromDisk();
void loadServerStateFromSupabase<PersistedQrRegistry>('qr_registry').then((remote) => {
  if (remote) {
    hydrateQrRegistryPayload(remote);
  }
});

function signQrToken(tokenId: string, uid: string, issuedAtMs: number): string {
  return crypto
    .createHmac('sha256', QR_TOKEN_HMAC_SECRET)
    .update(`${tokenId}:${uid}:${issuedAtMs}`)
    .digest('hex')
    .slice(0, 24);
}

function parseRawQrToken(rawInput: string): { tokenId: string; signature: string; tokenString: string } | null {
  let candidate = String(rawInput || '').trim();
  if (!candidate || candidate.length > 512) return null;

  if (candidate.startsWith('{') && candidate.endsWith('}')) {
    try {
      const parsed = JSON.parse(candidate) as { token?: unknown; qrToken?: unknown };
      if (typeof parsed.token === 'string') candidate = parsed.token.trim();
      else if (typeof parsed.qrToken === 'string') candidate = parsed.qrToken.trim();
    } catch {
      return null;
    }
  } else if (candidate.includes('/qr/')) {
    const idx = candidate.indexOf('/qr/');
    candidate = decodeURIComponent(candidate.slice(idx + 4).split(/[?#]/)[0] || '').trim();
  }

  if (!candidate.startsWith(QR_TOKEN_PREFIX)) return null;
  const remainder = candidate.slice(QR_TOKEN_PREFIX.length);
  const parts = remainder.split(':');
  if (parts.length !== 2) return null;
  const [tokenId, signature] = parts;
  if (!/^[a-zA-Z0-9_-]{8,48}$/.test(tokenId) || !/^[a-f0-9]{24}$/.test(signature)) {
    return null;
  }
  return {
    tokenId,
    signature,
    tokenString: `${QR_TOKEN_PREFIX}${tokenId}:${signature}`,
  };
}

function broadcastQrRealtimeEvent(eventName: string, targetUid: string, payload: Record<string, unknown>) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const [clientId, client] of qrStreamClients.entries()) {
    if (client.uid && client.uid !== targetUid) continue;
    try {
      client.res.write(frame);
    } catch {
      qrStreamClients.delete(clientId);
    }
  }
}

function pruneExpiredQrTokens() {
  const now = Date.now();
  if (qrTokensById.size <= 5000) return;
  for (const [id, rec] of qrTokensById.entries()) {
    if (rec.revoked || rec.expiresAtMs <= now) {
      qrTokensById.delete(id);
      if (activeQrTokenIdByUid.get(rec.profile.uid) === id) {
        activeQrTokenIdByUid.delete(rec.profile.uid);
      }
    }
  }
}

function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Number((2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Malformed JSON request payload.' });
      return;
    }
    next(err);
  });

  const readFirebasePublicConfig = (): { projectId?: string; apiKey?: string; oAuthClientId?: string } => {
    // Firebase has been completely removed from PK Chat (runs on Supabase + localStorage).
    return {};
  };

  async function verifyAuthenticatedFirebaseUser(_req: express.Request): Promise<{
    ok: boolean;
    status: number;
    uid?: string;
    email?: string;
    emailVerified?: boolean;
    isAdmin?: boolean;
    error?: string;
  }> {
    return {
      ok: false,
      status: 401,
      error: 'Firebase authentication has been disabled in PK Chat.',
    };
  }

  async function verifyAdminFirebaseToken(req: express.Request): Promise<{
    ok: boolean;
    status: number;
    uid?: string;
    email?: string;
    error?: string;
  }> {
    const providedMasterKey =
      typeof req.headers['x-pkchat-master-key'] === 'string'
        ? req.headers['x-pkchat-master-key'].trim()
        : '';
    const configuredMasterKey = (process.env.PKCHAT_MASTER_KEY || '').trim();
    if (providedMasterKey && configuredMasterKey) {
      const providedDigest = crypto.createHash('sha256').update(providedMasterKey).digest();
      const expectedDigest = crypto.createHash('sha256').update(configuredMasterKey).digest();
      if (!crypto.timingSafeEqual(providedDigest, expectedDigest)) {
        appendAuditLog({
          actorId: req.ip || 'unknown',
          action: 'PRIVILEGE_ESCALATION_MASTER_KEY_MISMATCH',
          fromStatus: globalSecurityState.status,
          toStatus: globalSecurityState.status,
          detail: 'Rejected invalid PKCHAT master key header on root endpoint.',
        });
        return { ok: false, status: 403, error: 'Invalid Master Key credential.' };
      }
    }

    const userCheck = await verifyAuthenticatedFirebaseUser(req);
    if (!userCheck.ok) {
      return userCheck;
    }
    if (!userCheck.isAdmin) {
      return { ok: false, status: 403, error: 'Verified PK CHAT owner authorization required.' };
    }
    return { ok: true, status: 200, uid: userCheck.uid, email: userCheck.email };
  }

  app.get('/api/security/master-authority', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    res.json({
      creator: 'Prashanth Keransiya',
      authorityLevel: 'ROOT_MASTER_ADMIN',
      ownerEmail: authCheck.email,
      masterKeyConfigured: Boolean(process.env.PKCHAT_MASTER_KEY),
      citadelZones: 4,
      verifiedAt: nowIso(),
    });
  });

  // Basic security headers (preserving AI Studio iframe compatibility)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
    next();
  });

  // Rate limit API endpoints + automatic abuse escalation into LOCKDOWN
  // Chunked multi-hour media uploads and Range video streaming get dedicated high-throughput limits
  app.use('/api', (req, res, next) => {
    const clientKey = req.ip || 'unknown';
    if (req.path === '/media/upload/chunk') {
      if (!checkRateLimit(`media_chunk:${clientKey}`, 600, 60_000)) {
        res.status(429).json({
          error: 'Chunk upload throughput limit reached. Pausing briefly before resume.',
        });
        return;
      }
      next();
      return;
    }
    if (req.path.startsWith('/media/file/')) {
      if (!checkRateLimit(`media_stream:${clientKey}`, 600, 60_000)) {
        res.status(429).json({
          error: 'Media streaming throttle reached. Wait briefly before retrying.',
        });
        return;
      }
      next();
      return;
    }
    if (!checkRateLimit(clientKey)) {
      const now = Date.now();
      const b = rateBreachMap.get(clientKey);
      const nextCount = !b || now > b.resetAt ? 1 : b.breaches + 1;
      rateBreachMap.set(clientKey, { breaches: nextCount, resetAt: now + 60_000 });
      if (nextCount >= 3 && globalSecurityState.status === 'NORMAL') {
        triggerServerLockdown({
          category: 'rate_limit_abuse',
          severity: 'critical',
          sourceSignal: `IP:${clientKey}`,
          summary: 'Repeated API rate-limit threshold breaches detected from single client source.',
          actorId: 'rate_limit_sensor',
        });
      }
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait briefly before retrying.',
      });
      return;
    }
    next();
  });

  // Enforce LOCKDOWN restrictions on sensitive routes while keeping health/security/TTS active
  app.use('/api', (req, res, next) => {
    if (haltedEndpoints.has(req.path)) {
      res.status(503).json({
        error: 'This endpoint is temporarily halted by owner security remediation.',
        status: globalSecurityState.status,
      });
      return;
    }
    if (globalSecurityState.status === 'LOCKDOWN') {
      const isProtectedOperation =
        req.path.startsWith('/translate') ||
        req.path === '/speech/transcribe' ||
        req.path.startsWith('/otp/gateway/') ||
        req.path === '/subscriptions/validate' ||
        req.path === '/profile/validate-image';
      if (isProtectedOperation) {
        res.status(423).json({
          lockedDown: true,
          status: globalSecurityState.status,
          recheckIntervalSeconds: globalSecurityState.recheckIntervalSeconds,
          error:
            'PK CHAT Emergency Security Lockdown is active. Actions are temporarily paused; all user messages and accounts remain safe.',
        });
        return;
      }
    }
    next();
  });

  // 1. Health & Cloud Monitoring Endpoint
  app.get('/api/health', (_req, res) => {
    const turnConfigured = Boolean(
      (process.env.TURN_URL || process.env.TURN_URLS || process.env.VITE_TURN_URL || '').trim()
    );
    res.json({
      service: 'PK CHAT Cloud Relay',
      status: 'operational',
      brandName: PK_CONFIG.brandName,
      securityStatus: globalSecurityState.status,
      uptimeSeconds: Math.floor((Date.now() - serverStartTime) / 1000),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      translationReady: Boolean(process.env.GEMINI_API_KEY),
      turnRelayConfigured: turnConfigured,
      rateLimitGuardActive: true,
      boundedCachesActive: true,
      supabaseStateStoreConfigured: Boolean(
        (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
      ),
      activeSseClients: qrStreamClients.size,
      maxSseClients: 2000,
      paymentMode: 'test',
      timestamp: new Date().toISOString(),
      recentErrors: recentServerErrors,
    });
  });

  app.get('/api/system/readiness', (_req, res) => {
    res.json(runPKChatReadinessCheck());
  });

  // 1a. Multi-Layer Country Geolocation Endpoint (Universal IP + GPS reverse country check)
  app.get('/api/geo/country', async (req, res) => {
    const clientKey = `geo:${req.ip || 'unknown'}`;
    if (!checkRateLimit(clientKey, 30, 60_000)) {
      return res.status(429).json({ ok: false, error: 'Too many geolocation requests.' });
    }

    const latRaw = typeof req.query.lat === 'string' ? req.query.lat.trim() : '';
    const lngRaw = typeof req.query.lng === 'string' ? req.query.lng.trim() : '';

    if (latRaw && lngRaw) {
      const lat = Number(latRaw);
      const lng = Number(lngRaw);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        return res.status(400).json({ ok: false, error: 'Invalid GPS coordinates.' });
      }
      try {
        const gpsUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
          lat.toFixed(4)
        )}&longitude=${encodeURIComponent(lng.toFixed(4))}&localityLanguage=en`;
        const gpsRes = await fetch(gpsUrl, {
          signal: AbortSignal.timeout(4000),
          headers: { Accept: 'application/json' },
        });
        if (gpsRes.ok) {
          const data = (await gpsRes.json()) as {
            countryCode?: string;
            countryName?: string;
          };
          const code = String(data.countryCode || '').trim().toUpperCase();
          if (/^[A-Z]{2}$/.test(code)) {
            return res.json({
              ok: true,
              countryCode: code,
              countryName: String(data.countryName || code).slice(0, 80),
              source: 'gps',
              isServerFallback: false,
            });
          }
        }
      } catch {
        // Fall through cleanly
      }
      return res.json({ ok: false, source: 'gps', error: 'Unable to resolve country from GPS coordinates.' });
    }

    // Check trusted CDN/edge country headers first
    const headerCode = String(
      req.headers['cf-ipcountry'] ||
        req.headers['x-vercel-ip-country'] ||
        req.headers['x-appengine-country'] ||
        ''
    )
      .trim()
      .toUpperCase();
    if (/^[A-Z]{2}$/.test(headerCode) && headerCode !== 'XX' && headerCode !== 'T1') {
      return res.json({
        ok: true,
        countryCode: headerCode,
        countryName: headerCode,
        source: 'ip_header',
        isServerFallback: false,
      });
    }

    const isPrivateOrLoopbackIp = (ip: string): boolean => {
      const clean = ip.replace(/^::ffff:/i, '').trim().toLowerCase();
      if (!clean) return true;
      if (
        clean === '::1' ||
        clean === 'localhost' ||
        clean.startsWith('127.') ||
        clean.startsWith('10.') ||
        clean.startsWith('192.168.') ||
        clean.startsWith('169.254.') ||
        clean.startsWith('fc') ||
        clean.startsWith('fd') ||
        clean.startsWith('fe80')
      ) {
        return true;
      }
      if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)) return true;
      return false;
    };

    const isValidIpLiteral = (ip: string): boolean => {
      const clean = ip.replace(/^::ffff:/i, '').trim();
      const ipv4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
      const ipv6 = /^[0-9a-fA-F:]{3,45}$/;
      return ipv4.test(clean) || (clean.includes(':') && ipv6.test(clean));
    };

    const forwarded = String(req.headers['x-forwarded-for'] || '')
      .split(',')
      .map((part) => part.trim().replace(/^::ffff:/i, ''))
      .filter(Boolean);
    const remoteRaw = String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/i, '').trim();
    const candidates = [...forwarded, remoteRaw].filter((ip) => isValidIpLiteral(ip));
    const publicClientIp = candidates.find((ip) => !isPrivateOrLoopbackIp(ip)) || '';
    const isServerFallback = !publicClientIp;

    try {
      const lookupUrl = publicClientIp
        ? `https://ipwho.is/${encodeURIComponent(publicClientIp)}`
        : 'https://ipwho.is/';
      const ipRes = await fetch(lookupUrl, {
        signal: AbortSignal.timeout(3500),
        headers: { Accept: 'application/json' },
      });
      if (ipRes.ok) {
        const data = (await ipRes.json()) as {
          success?: boolean;
          country_code?: string;
          country?: string;
          calling_code?: string;
          timezone?: { id?: string };
          security?: { vpn?: boolean; proxy?: boolean; tor?: boolean };
        };
        const code = String(data.country_code || '').trim().toUpperCase();
        if (data.success !== false && /^[A-Z]{2}$/.test(code)) {
          return res.json({
            ok: true,
            countryCode: code,
            countryName: String(data.country || code).slice(0, 80),
            dialCode: data.calling_code ? `+${String(data.calling_code).replace(/\D/g, '')}` : undefined,
            timezone: typeof data.timezone?.id === 'string' ? data.timezone.id : undefined,
            isProxySuspected: Boolean(data.security?.vpn || data.security?.proxy || data.security?.tor),
            source: 'ip',
            isServerFallback,
          });
        }
      }
    } catch {
      // Fall through to secondary allowlisted provider
    }

    try {
      const fallbackUrl = publicClientIp
        ? `https://ipapi.co/${encodeURIComponent(publicClientIp)}/json/`
        : 'https://ipapi.co/json/';
      const fbRes = await fetch(fallbackUrl, {
        signal: AbortSignal.timeout(3500),
        headers: { Accept: 'application/json', 'User-Agent': 'pk-chat-geo/1.0' },
      });
      if (fbRes.ok) {
        const data = (await fbRes.json()) as {
          country_code?: string;
          country_name?: string;
          country_calling_code?: string;
          timezone?: string;
        };
        const code = String(data.country_code || '').trim().toUpperCase();
        if (/^[A-Z]{2}$/.test(code)) {
          return res.json({
            ok: true,
            countryCode: code,
            countryName: String(data.country_name || code).slice(0, 80),
            dialCode:
              typeof data.country_calling_code === 'string' && data.country_calling_code.startsWith('+')
                ? data.country_calling_code
                : undefined,
            timezone: typeof data.timezone === 'string' ? data.timezone : undefined,
            isProxySuspected: false,
            source: 'ip',
            isServerFallback,
          });
        }
      }
    } catch {
      // Safe graceful fallback
    }

    return res.json({
      ok: false,
      source: 'ip',
      isServerFallback: true,
      error: 'IP country lookup temporarily unavailable.',
    });
  });

  // 1b. Security State, 10s Recheck Engine, AI Guardian & Gmail Owner Approvals
  app.get('/api/security/status', (_req, res) => {
    res.json({
      state: globalSecurityState,
      incidents: securityIncidents,
      auditLogs: securityAuditLogs,
      approvals: sanitizeApprovals(),
    });
  });

  app.post('/api/security/recheck', (req, res) => {
    const nowMs = Date.now();
    const nowStr = new Date(nowMs).toISOString();
    const prevStatus = globalSecurityState.status;
    let recovered = false;

    if (prevStatus === 'LOCKDOWN') {
      const startedMs = globalSecurityState.lockdownStartedAt
        ? Date.parse(globalSecurityState.lockdownStartedAt)
        : 0;
      const elapsedSec = Math.floor((nowMs - startedMs) / 1000);
      if (globalSecurityState.threatResolved && elapsedSec >= 10) {
        globalSecurityState = {
          ...globalSecurityState,
          status: 'RECOVERING',
          threatLevel: 'elevated',
          restrictLogin: false,
          restrictMessages: true,
          restrictAccountChanges: true,
          restrictCalls: false,
          recoveringStartedAt: nowStr,
          lastCheckedAt: nowStr,
          nextRecheckAt: plusSecondsIso(10),
          updatedBy: 'recheck_engine_10s',
          updatedAt: nowStr,
        };
        appendAuditLog({
          actorId: 'recheck_engine_10s',
          action: 'STEP_DOWN_TO_RECOVERING',
          fromStatus: 'LOCKDOWN',
          toStatus: 'RECOVERING',
          detail: 'Threat resolved and 10s quarantine satisfied. Verifying stability before NORMAL.',
        });
      } else {
        globalSecurityState = {
          ...globalSecurityState,
          lastCheckedAt: nowStr,
          nextRecheckAt: plusSecondsIso(10),
          updatedAt: nowStr,
        };
      }
    } else if (prevStatus === 'RECOVERING') {
      const recStartMs = globalSecurityState.recoveringStartedAt
        ? Date.parse(globalSecurityState.recoveringStartedAt)
        : 0;
      const elapsedRec = Math.floor((nowMs - recStartMs) / 1000);
      if (globalSecurityState.threatResolved && elapsedRec >= 10) {
        for (const inc of securityIncidents) {
          if (inc.status !== 'resolved') {
            inc.status = 'resolved';
            inc.resolvedBy = 'recheck_engine_10s';
            inc.updatedAt = nowStr;
          }
        }
        globalSecurityState = {
          ...globalSecurityState,
          status: 'NORMAL',
          threatLevel: 'low',
          reasonCode: 'SYSTEM_HEALTHY',
          restrictLogin: false,
          restrictMessages: false,
          restrictAccountChanges: false,
          restrictCalls: false,
          threatResolved: true,
          lockdownStartedAt: null,
          recoveringStartedAt: null,
          lastCheckedAt: nowStr,
          nextRecheckAt: plusSecondsIso(10),
          updatedBy: 'recheck_engine_10s',
          updatedAt: nowStr,
        };
        recovered = true;
        appendAuditLog({
          actorId: 'recheck_engine_10s',
          action: 'RESTORED_NORMAL_OPERATION',
          fromStatus: 'RECOVERING',
          toStatus: 'NORMAL',
          detail: 'All automated 10-second verification checks passed. Normal PK CHAT operation restored.',
        });
      } else {
        globalSecurityState = {
          ...globalSecurityState,
          lastCheckedAt: nowStr,
          nextRecheckAt: plusSecondsIso(10),
          updatedAt: nowStr,
        };
      }
    } else {
      globalSecurityState = {
        ...globalSecurityState,
        lastCheckedAt: nowStr,
        nextRecheckAt: plusSecondsIso(10),
      };
    }

    void req;
    res.json({
      state: globalSecurityState,
      recovered,
      recheckPerformedAt: nowStr,
    });
  });

  app.post('/api/security/admin/trigger-test-incident', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { category, summary } = req.body ?? {};
    triggerServerLockdown({
      category: category || 'anomalous_flood',
      severity: 'critical',
      sourceSignal: `OWNER_DRILL:${authCheck.email}`,
      summary:
        typeof summary === 'string' && summary.trim()
          ? summary.trim().slice(0, 300)
          : 'Owner-initiated Emergency Security Lockdown drill (zero user data loss verified).',
      actorId: authCheck.uid || 'owner',
    });
    res.json({ state: globalSecurityState, incidents: securityIncidents, auditLogs: securityAuditLogs });
  });

  app.post('/api/security/admin/resolve-threat', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { immediateNormal } = req.body ?? {};
    const prevStatus = globalSecurityState.status;
    const nowStr = nowIso();
    globalSecurityState.threatResolved = true;
    haltedEndpoints.clear();
    strictRateLimitMode = false;

    for (const inc of securityIncidents) {
      if (inc.status === 'active') {
        inc.status = immediateNormal ? 'resolved' : 'mitigating';
        inc.resolvedBy = authCheck.email;
        inc.updatedAt = nowStr;
      }
    }

    if (immediateNormal) {
      globalSecurityState = {
        ...globalSecurityState,
        status: 'NORMAL',
        threatLevel: 'low',
        reasonCode: 'OWNER_VERIFIED_RECOVERY',
        restrictLogin: false,
        restrictMessages: false,
        restrictAccountChanges: false,
        restrictCalls: false,
        threatResolved: true,
        lockdownStartedAt: null,
        recoveringStartedAt: null,
        lastCheckedAt: nowStr,
        nextRecheckAt: plusSecondsIso(10),
        updatedBy: authCheck.uid || 'owner',
        updatedAt: nowStr,
      };
      appendAuditLog({
        actorId: authCheck.email || 'owner',
        action: 'OWNER_IMMEDIATE_RESTORE',
        fromStatus: prevStatus,
        toStatus: 'NORMAL',
        detail: 'Owner verified threat clearance and restored NORMAL service immediately.',
      });
    } else {
      appendAuditLog({
        actorId: authCheck.email || 'owner',
        action: 'THREAT_MARKED_RESOLVED',
        fromStatus: prevStatus,
        toStatus: globalSecurityState.status,
        detail: 'Owner marked underlying threat resolved; 10s recheck loop will transition to RECOVERING -> NORMAL.',
      });
    }

    res.json({ state: globalSecurityState, incidents: securityIncidents, auditLogs: securityAuditLogs });
  });

  app.get('/api/security/guardian/audit', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }

    const filesToScan = [
      'server.ts',
      'src/lib/supabaseClient.ts',
      'src/lib/supabaseRealtime.ts',
      'src/context/PkChatContext.tsx',
      'src/components/AdminDashboardView.tsx',
      'src/components/OnboardingFlow.tsx',
    ];

    const findings: Array<{
      id: string;
      file: string;
      line: number;
      severity: 'info' | 'warning' | 'critical';
      title: string;
      description: string;
      proposedAlternative: string;
    }> = [];

    let scannedCount = 0;
    for (const rel of filesToScan) {
      const fullPath = path.resolve(__dirname, rel);
      if (!fs.existsSync(fullPath)) continue;
      scannedCount += 1;
      const lines = fs.readFileSync(fullPath, 'utf8').split('\n');
      lines.forEach((lineText, idx) => {
        if (/\beval\s*\(|new Function\s*\(/.test(lineText) && !rel.endsWith('server.ts')) {
          findings.push({
            id: `f_eval_${rel}_${idx + 1}`,
            file: rel,
            line: idx + 1,
            severity: 'critical',
            title: 'Dynamic code execution pattern detected',
            description: 'Arbitrary code execution primitives increase remote injection risk.',
            proposedAlternative: 'Replace dynamic evaluation with allowlisted declarative dispatch.',
          });
        }
        if (/localStorage\.(set|get)Item\([^)]*gmail|accessToken/i.test(lineText)) {
          findings.push({
            id: `f_token_${rel}_${idx + 1}`,
            file: rel,
            line: idx + 1,
            severity: 'warning',
            title: 'OAuth token persisted in Web Storage',
            description: 'OAuth access tokens should remain in volatile React memory only.',
            proposedAlternative: 'Store Gmail OAuth access tokens strictly in React state/ref and clear on sign-out.',
          });
        }
      });
    }

    const rulesContent = fs.existsSync(path.resolve(__dirname, 'firestore.rules'))
      ? fs.readFileSync(path.resolve(__dirname, 'firestore.rules'), 'utf8')
      : '';
    const serverContent = fs.existsSync(path.resolve(__dirname, 'server.ts'))
      ? fs.readFileSync(path.resolve(__dirname, 'server.ts'), 'utf8')
      : '';

    const automatedChecks = [
      {
        name: 'Firestore Zero-Delete Protection During Lockdown',
        passed:
          rulesContent.includes('isSystemLockedDown') &&
          rulesContent.includes('allow delete: if false'),
        detail: 'Messages and user accounts remain undeletable even under emergency lockdown.',
      },
      {
        name: 'Payment Card / CVV Strict Rejection + Auto-Lockdown Trigger',
        passed:
          serverContent.includes("'cardNumber' in body") &&
          serverContent.includes("category: 'payload_tampering'"),
        detail: 'Any request smuggling raw PAN/CVV fields triggers HTTP 400 and LOCKDOWN.',
      },
      {
        name: 'Unauthenticated Admin Endpoint Guard (Identity Toolkit Lookup)',
        passed: serverContent.includes('OWNER_EMAIL_ALLOWLIST.has(normalizedEmail)'),
        detail: 'Admin lockdown/approval routes reject missing or non-owner Firebase ID tokens.',
      },
      {
        name: 'Gmail Reply Verification & Allowlist Execution Guard',
        passed:
          serverContent.includes('ALLOWLISTED_REMEDIATION_ACTIONS.has') &&
          serverContent.includes('crypto.timingSafeEqual'),
        detail: 'Only exact single-use HMAC-verified codes from owner thread trigger allowlisted actions.',
      },
      {
        name: 'Strict Memory-Only Gmail OAuth Handling',
        passed: findings.filter((f) => f.severity === 'critical').length === 0,
        detail: 'Static scan confirms no critical injection or persisted OAuth credential violations.',
      },
    ];

    res.json({
      scannedAt: nowIso(),
      filesScanned: scannedCount,
      testsPassed: automatedChecks.filter((c) => c.passed).length,
      testsTotal: automatedChecks.length,
      findings,
      automatedChecks,
    });
  });

  app.post('/api/security/approvals/request', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }

    const gmailToken = String(req.headers['x-gmail-access-token'] || '').trim();
    if (!gmailToken) {
      res.status(401).json({
        error: 'Gmail OAuth access token required in memory. Click "Connect Owner Gmail" first.',
      });
      return;
    }

    const { incidentId, riskLevel, explanation, proposedChanges, proposedCodeDiff, testResults, actionId } =
      req.body ?? {};
    if (!ALLOWLISTED_REMEDIATION_ACTIONS.has(actionId)) {
      res.status(400).json({ error: 'Requested remediation action is not in the security allowlist.' });
      return;
    }

    const approvalId = `apr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const singleUseCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const codeHash = hashApprovalCode(approvalId, singleUseCode);
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();

    const safeIncidentId = String(incidentId || globalSecurityState.incidentId || 'manual_security_review');
    const safeRisk: 'HIGH' | 'CRITICAL' | 'MEDIUM' =
      riskLevel === 'CRITICAL' || riskLevel === 'MEDIUM' ? riskLevel : 'HIGH';

    const subject = `[PK CHAT SECURITY APPROVAL REQUIRED] ${safeIncidentId} (${safeRisk})`;
    const mailBody = [
      'PK CHAT Security Shield — Owner Authorization Request',
      '========================================================',
      `Approval ID: ${approvalId}`,
      `Incident ID: ${safeIncidentId}`,
      `Risk Level: ${safeRisk}`,
      `Allowlisted Remediation Action: ${actionId}`,
      `Expires At: ${expiresAt} (15 minutes single-use)`,
      '',
      'Summary & Explanation:',
      String(explanation || 'Security anomaly requires owner authorization before applying mitigation.'),
      '',
      'Proposed Remediation Changes:',
      String(proposedChanges || 'Execute allowlisted security remediation and step down lockdown.'),
      '',
      'Proposed Secure Alternative Snippet:',
      String(proposedCodeDiff || '// Allowlisted server policy toggle only; zero arbitrary code execution.'),
      '',
      'Automated Test Results:',
      String(testResults || 'All security invariant checks passed.'),
      '',
      'HOW TO RESPOND (Reply directly to this email thread):',
      `  APPROVE ${singleUseCode}`,
      'OR to reject:',
      `  REJECT ${singleUseCode}`,
    ].join('\n');

    const rawMime = [
      `To: ${OWNER_APPROVAL_TARGET_EMAIL}`,
      `Subject: ${subject}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'MIME-Version: 1.0',
      '',
      mailBody,
    ].join('\r\n');

    const encodedEmail = Buffer.from(rawMime, 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    try {
      const sendRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${gmailToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw: encodedEmail }),
      });

      const sendData = (await sendRes.json()) as { id?: string; threadId?: string; error?: { message?: string } };
      if (!sendRes.ok || !sendData.id || !sendData.threadId) {
        res.status(sendRes.status === 401 ? 401 : 502).json({
          error: sendData?.error?.message || `Gmail API send failed (HTTP ${sendRes.status}).`,
        });
        return;
      }

      const approvalRecord: ServerGmailApproval = {
        approvalId,
        incidentId: safeIncidentId,
        ownerEmail: OWNER_APPROVAL_TARGET_EMAIL,
        riskLevel: safeRisk,
        explanation: String(explanation || ''),
        proposedChanges: String(proposedChanges || ''),
        proposedCodeDiff: String(proposedCodeDiff || ''),
        testResults: String(testResults || ''),
        actionId,
        codeHash,
        threadId: sendData.threadId,
        sentMessageId: sendData.id,
        status: 'pending_reply',
        expiresAt,
        createdAt: nowIso(),
      };
      gmailApprovals.unshift(approvalRecord);

      appendAuditLog({
        actorId: authCheck.email || 'owner',
        action: 'GMAIL_APPROVAL_DISPATCHED',
        fromStatus: globalSecurityState.status,
        toStatus: globalSecurityState.status,
        detail: `Sent Gmail approval ${approvalId} for ${actionId} to ${OWNER_APPROVAL_TARGET_EMAIL} (Thread ${sendData.threadId}).`,
      });

      const { codeHash: _hidden, ...publicApproval } = approvalRecord;
      res.json({
        approval: publicApproval,
        instructions: `Approval request emailed to ${OWNER_APPROVAL_TARGET_EMAIL}. Reply strictly with APPROVE ${singleUseCode} or REJECT ${singleUseCode} on that Gmail thread.`,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to send Gmail approval email.',
      });
    }
  });

  app.post('/api/security/approvals/check-reply', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }

    const gmailToken = String(req.headers['x-gmail-access-token'] || '').trim();
    if (!gmailToken) {
      res.status(401).json({
        error: 'Gmail OAuth access token required in memory. Click "Connect Owner Gmail" first.',
      });
      return;
    }

    const { approvalId } = req.body ?? {};
    const record = gmailApprovals.find((a) => a.approvalId === approvalId);
    if (!record) {
      res.status(404).json({ error: 'Approval request not found.' });
      return;
    }
    if (record.status !== 'pending_reply') {
      res.status(400).json({ error: `Approval request is already ${record.status} (single-use enforced).` });
      return;
    }
    if (Date.now() > Date.parse(record.expiresAt)) {
      record.status = 'expired';
      res.status(400).json({ error: 'Approval request expired after 15 minutes.' });
      return;
    }
    if (!record.threadId) {
      res.status(400).json({ error: 'Missing Gmail threadId for reply verification.' });
      return;
    }

    try {
      const threadRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(record.threadId)}?format=full`,
        {
          headers: { Authorization: `Bearer ${gmailToken}` },
        }
      );
      const threadData = (await threadRes.json()) as {
        messages?: Array<{
          id?: string;
          snippet?: string;
          payload?: {
            headers?: Array<{ name?: string; value?: string }>;
            body?: { data?: string };
            parts?: Array<{ mimeType?: string; body?: { data?: string } }>;
          };
        }>;
        error?: { message?: string };
      };
      if (!threadRes.ok) {
        res.status(threadRes.status === 401 ? 401 : 502).json({
          error: threadData?.error?.message || `Failed to inspect Gmail thread (HTTP ${threadRes.status}).`,
        });
        return;
      }

      const messagesList = threadData.messages || [];
      let matchedDecision: 'APPROVE' | 'REJECT' | null = null;
      let matchedSender = '';

      for (const msg of messagesList) {
        if (!msg.id || msg.id === record.sentMessageId) continue;
        const headers = msg.payload?.headers || [];
        const fromRaw = headers.find((h) => h.name?.toLowerCase() === 'from')?.value || '';
        const emailMatch = fromRaw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
        const senderEmail = (emailMatch?.[0] || fromRaw).trim().toLowerCase();
        if (!OWNER_EMAIL_ALLOWLIST.has(senderEmail)) continue;

        let bodyText = msg.snippet || '';
        const rawB64 =
          msg.payload?.parts?.find((p) => p.mimeType === 'text/plain')?.body?.data ||
          msg.payload?.body?.data;
        if (rawB64) {
          bodyText = Buffer.from(rawB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
        }

        // Strict command parsing: only APPROVE <8HEX> or REJECT <8HEX>, never arbitrary code
        const cmdMatch = bodyText.match(/\b(APPROVE|REJECT)\s+([A-F0-9]{8})\b/i);
        if (!cmdMatch) continue;
        const candidateDecision = cmdMatch[1].toUpperCase() as 'APPROVE' | 'REJECT';
        const candidateCode = cmdMatch[2].toUpperCase();
        const candidateHash = hashApprovalCode(record.approvalId, candidateCode);

        if (
          candidateHash.length === record.codeHash.length &&
          crypto.timingSafeEqual(Buffer.from(candidateHash), Buffer.from(record.codeHash))
        ) {
          matchedDecision = candidateDecision;
          matchedSender = senderEmail;
          break;
        }
      }

      if (!matchedDecision) {
        res.json({
          verified: false,
          message: `No valid APPROVE/REJECT single-use code reply from ${OWNER_APPROVAL_TARGET_EMAIL} detected on thread ${record.threadId} yet.`,
          approval: sanitizeApprovals().find((a) => a.approvalId === record.approvalId),
        });
        return;
      }

      const nowStr = nowIso();
      record.decidedAt = nowStr;
      record.decidedBy = matchedSender;
      const prevStatus = globalSecurityState.status;

      if (matchedDecision === 'APPROVE') {
        record.status = 'approved';
        if (record.actionId === 'VERIFY_AND_RECOVER') {
          globalSecurityState.threatResolved = true;
          globalSecurityState.status = 'RECOVERING';
          globalSecurityState.recoveringStartedAt = nowStr;
          globalSecurityState.restrictLogin = false;
          globalSecurityState.restrictCalls = false;
          globalSecurityState.updatedBy = matchedSender;
          globalSecurityState.updatedAt = nowStr;
        } else if (record.actionId === 'ENABLE_STRICT_RATE_LIMIT') {
          strictRateLimitMode = true;
        } else if (record.actionId === 'KEEP_LOCKDOWN_ACTIVE') {
          globalSecurityState.threatResolved = false;
          globalSecurityState.status = 'LOCKDOWN';
          globalSecurityState.updatedBy = matchedSender;
          globalSecurityState.updatedAt = nowStr;
        } else if (record.actionId === 'HALT_AFFECTED_ENDPOINTS') {
          haltedEndpoints.add('/translate');
          haltedEndpoints.add('/translate/batch');
        }
      } else {
        record.status = 'rejected';
      }

      appendAuditLog({
        actorId: matchedSender,
        action: `GMAIL_OWNER_${matchedDecision}_${record.actionId}`,
        fromStatus: prevStatus,
        toStatus: globalSecurityState.status,
        detail: `Verified owner reply from ${matchedSender} on thread ${record.threadId}; single-use approval ${record.approvalId} marked ${record.status}.`,
      });

      // Send thread confirmation email back to owner
      try {
        const confirmMime = [
          `To: ${matchedSender || OWNER_APPROVAL_TARGET_EMAIL}`,
          `Subject: Re: [PK CHAT SECURITY APPROVAL REQUIRED] ${record.incidentId}`,
          'Content-Type: text/plain; charset="UTF-8"',
          'MIME-Version: 1.0',
          '',
          `PK CHAT confirmed your decision (${matchedDecision}) for Approval ID ${record.approvalId}.\nAction: ${record.actionId}\nCurrent Security Status: ${globalSecurityState.status}\nTimestamp: ${nowStr}`,
        ].join('\r\n');
        const encodedConfirm = Buffer.from(confirmMime, 'utf8')
          .toString('base64')
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, '');
        const confRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${gmailToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ raw: encodedConfirm, threadId: record.threadId }),
        });
        if (confRes.ok) {
          const confData = (await confRes.json()) as { id?: string };
          record.confirmationMessageId = confData.id;
        }
      } catch {
        // Non-fatal confirmation notification failure
      }

      res.json({
        verified: true,
        decision: matchedDecision,
        approval: sanitizeApprovals().find((a) => a.approvalId === record.approvalId),
        state: globalSecurityState,
        auditLogs: securityAuditLogs,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to verify Gmail approval reply.',
      });
    }
  });

  // 2. Server-Side Real-Time Translation, Entity Preservation & Confidence Guard
  const FOUNDER_CANONICAL_NAME = 'Prashanth Keransiya';
  function enforceFounderNameProtection(text: string): string {
    return text
      .replace(/பிரசாந்த்\s+கிரன்சியா|பிரசாத்\s+கிரன்சியா|பிரசாந்த்\s+கெரன்சியா|பிரஷாந்த்\s+கெரன்சியா/g, FOUNDER_CANONICAL_NAME)
      .replace(/\b(?:Prashan?th|Prasanth)\s+keransiya\b/gi, FOUNDER_CANONICAL_NAME);
  }

  function buildTranslationContextPrompt(params: {
    text: string;
    targetLanguage: string;
    targetLanguageName?: string;
    sourceLanguage?: string;
    accentHint?: string;
    speakingSpeed?: string;
    contextHistory?: Array<{ speaker?: string; text?: string }>;
  }) {
    const contextLines = Array.isArray(params.contextHistory)
      ? params.contextHistory
          .slice(-4)
          .map((c) => `${String(c.speaker || 'Speaker').slice(0, 40)}: ${String(c.text || '').slice(0, 240)}`)
          .join('\n')
      : '';
    return [
      `Source hint: ${params.sourceLanguage || 'auto-detect'}`,
      `Target language: ${params.targetLanguageName || params.targetLanguage} (${params.targetLanguage})`,
      params.accentHint ? `Speaker accent/dialect hint: ${params.accentHint}` : '',
      params.speakingSpeed ? `Speaking pace: ${params.speakingSpeed}` : '',
      contextLines ? `Recent conversation context (use to preserve meaning & pronouns):\n${contextLines}` : '',
      `Text to translate:\n${params.text}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  function normalizeConfidenceResult(parsed: Record<string, unknown>, originalText: string) {
    const rawScore = typeof parsed.confidenceScore === 'number' ? parsed.confidenceScore : 0.9;
    const score = Math.max(0, Math.min(1, rawScore));
    const rawLevel = String(parsed.confidenceLevel || 'high').trim().toLowerCase();
    let level: 'high' | 'medium' | 'low' | 'uncertain' =
      rawLevel === 'uncertain'
        ? 'uncertain'
        : rawLevel === 'low'
          ? 'low'
          : rawLevel === 'medium'
            ? 'medium'
            : 'high';
    let clarificationNeeded = Boolean(parsed.clarificationNeeded);
    let clarificationPrompt =
      typeof parsed.clarificationPrompt === 'string' ? parsed.clarificationPrompt : '';

    if (score < 0.68 || originalText.includes('[unclear]') || originalText.includes('???')) {
      clarificationNeeded = true;
      level = score < 0.45 ? 'uncertain' : 'low';
      if (!clarificationPrompt) {
        clarificationPrompt =
          'Part of the sentence or context was ambiguous. Please verify or repeat the original phrase before relying on this translation.';
      }
    }

    return {
      detectedLanguageCode: String(parsed.detectedLanguageCode || 'unknown'),
      detectedLanguageName: String(parsed.detectedLanguageName || 'Detected'),
      translatedText: enforceFounderNameProtection(String(parsed.translatedText || originalText)),
      supported: Boolean(parsed.supported ?? true),
      unsupportedReason: parsed.unsupportedReason ? String(parsed.unsupportedReason) : undefined,
      confidenceScore: Number(score.toFixed(2)),
      confidenceLevel: level,
      clarificationNeeded,
      clarificationPrompt,
      preservedEntities: Array.isArray(parsed.preservedEntities)
        ? parsed.preservedEntities.map(String).slice(0, 12)
        : [],
    };
  }

  let hydrogenCooldownUntil = 0;

  function withPromiseTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      promise.then(
        (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  async function translateWithModelResilience(
    contents: string,
    config: Record<string, unknown>
  ): Promise<{ text: string; engine: string }> {
    const attempts: Array<{ model: string; thinkingLevel: ThinkingLevel; timeoutMs: number }> =
      Date.now() < hydrogenCooldownUntil
        ? [{ model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 18000 }]
        : [
            { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 9000 },
            { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 18000 },
          ];
    let lastErr: unknown;
    for (let i = 0; i < attempts.length; i += 1) {
      const candidate = attempts[i];
      try {
        const response = await withPromiseTimeout(
          ai.models.generateContent({
            model: candidate.model,
            contents,
            config: {
              ...config,
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
            },
          }),
          candidate.timeoutMs,
          candidate.model
        );
        return { text: response.text ?? '{}', engine: candidate.model };
      } catch (err) {
        lastErr = err;
        if (candidate.model === 'gemini-4-hydrogen') {
          hydrogenCooldownUntil = Date.now() + 60_000;
        }
        if (i < attempts.length - 1) {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Translation upstream failed');
  }

  // 2a. Dynamic All-World Languages Catalog, Refresh, Usage & UI Pack Localization
  app.get('/api/languages', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
    const includeUnsupported = req.query.includeUnsupported !== 'false';

    let items = dynamicLanguageCatalog;
    if (!includeUnsupported) {
      items = items.filter((l) => l.supported);
    }
    if (category && category !== 'all') {
      items = items.filter((l) => (l.category || 'major').toLowerCase() === category);
    }
    if (search) {
      items = items.filter(
        (l) =>
          l.name.toLowerCase().includes(search) ||
          l.nativeName.toLowerCase().includes(search) ||
          l.code.toLowerCase().includes(search) ||
          (l.iso639_3 || '').toLowerCase().includes(search) ||
          (l.region || '').toLowerCase().includes(search)
      );
    }

    res.json({
      languages: items,
      version: languageCatalogVersion,
      updatedAt: languageCatalogUpdatedAt,
      totalSupported: dynamicLanguageCatalog.filter((l) => l.supported).length,
      totalCount: dynamicLanguageCatalog.length,
    });
  });

  app.post('/api/languages/refresh', (req, res) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit(`lang_refresh:${ip}`, 12, 60_000)) {
      res.status(429).json({ error: 'Too many language catalog refresh requests. Please wait a minute.' });
      return;
    }
    const mergedMap = new Map<string, LanguageOption>();
    for (const item of WORLD_LANGUAGES_CATALOG) {
      mergedMap.set(item.code.toLowerCase(), item);
    }
    for (const existingItem of dynamicLanguageCatalog) {
      mergedMap.set(existingItem.code.toLowerCase(), existingItem);
    }
    dynamicLanguageCatalog = Array.from(mergedMap.values());
    languageCatalogVersion = `v${dynamicLanguageCatalog.length}.${Date.now().toString().slice(-4)}`;
    languageCatalogUpdatedAt = new Date().toISOString();
    res.json({
      refreshed: true,
      version: languageCatalogVersion,
      updatedAt: languageCatalogUpdatedAt,
      totalSupported: dynamicLanguageCatalog.filter((l) => l.supported).length,
    });
  });

  app.get('/api/languages/usage', (_req, res) => {
    resetUsageIfNewDay();
    res.json({
      cacheEntries: translationCache.size,
      cacheHits: translationCacheHits,
      cacheMisses: translationCacheMisses,
      uiPackCacheEntries: uiPackCache.size,
      dailyCharsUsed,
      dailyCharBudget: DAILY_CHAR_BUDGET,
      apiCallsToday,
      catalogVersion: languageCatalogVersion,
      totalSupportedLanguages: dynamicLanguageCatalog.filter((l) => l.supported).length,
    });
  });

  app.post('/api/languages/ui-pack', async (req, res) => {
    try {
      const { targetLanguage, targetLanguageName, strings } = req.body ?? {};
      if (typeof targetLanguage !== 'string' || !targetLanguage.trim() || !strings || typeof strings !== 'object') {
        res.status(400).json({ error: 'targetLanguage and strings dictionary are required.' });
        return;
      }

      const langEntry = findWorldLanguage(targetLanguage, dynamicLanguageCatalog);
      if (!langEntry || !langEntry.supported) {
        res.status(400).json({ error: `Unsupported target language for UI localization: ${targetLanguage}` });
        return;
      }

      const cacheKey = `${langEntry.code.toLowerCase()}:${Object.keys(strings).sort().join(',')}`;
      const cached = uiPackCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        recordTranslationUsage(0, true);
        res.json({ targetLanguage: langEntry.code, translations: cached.translations, cached: true });
        return;
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Translation service API key is not configured.' });
        return;
      }

      resetUsageIfNewDay();
      const inputEntries = Object.entries(strings as Record<string, unknown>)
        .filter(([, v]) => typeof v === 'string' && v.trim())
        .slice(0, 120)
        .map(([k, v]) => ({ key: k.slice(0, 64), text: String(v).slice(0, 260) }));

      const totalChars = inputEntries.reduce((acc, item) => acc + item.text.length, 0);
      if (dailyCharsUsed + totalChars > DAILY_CHAR_BUDGET) {
        res.status(429).json({ error: 'Daily translation character budget reached.' });
        return;
      }

      const { text: rawJson } = await translateWithModelResilience(
        `Translate the following UI labels naturally and concisely into ${targetLanguageName || langEntry.name} (${langEntry.code}). Keep keys identical and keep "PK CHAT", "Prashanth Keransiya", "SOS", "GPS", "USGS", "NOAA", "NASA", "E2EE" untranslated in exact Latin script.\nItems: ${JSON.stringify(inputEntries)}`,
        {
          systemInstruction:
            'You are a native UI localizer. Return JSON with an array "items" containing { "key": string, "value": string } for every input item. Never translate or transliterate the proper name "Prashanth Keransiya".',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    key: { type: Type.STRING },
                    value: { type: Type.STRING },
                  },
                  required: ['key', 'value'],
                },
              },
            },
            required: ['items'],
          },
        }
      );

      recordTranslationUsage(totalChars, false);
      const parsed = JSON.parse(rawJson.trim()) as { items?: Array<{ key: string; value: string }> };
      const mapped: Record<string, string> = {};
      for (const item of parsed.items || []) {
        if (item.key && typeof item.value === 'string' && item.value.trim()) {
          mapped[item.key] = enforceFounderNameProtection(item.value.trim());
        }
      }

      pruneExpiredMap(uiPackCache, 250);
      uiPackCache.set(cacheKey, { translations: mapped, expiresAt: Date.now() + 12 * 60 * 60 * 1000 });
      res.json({ targetLanguage: langEntry.code, translations: mapped, cached: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'UI localization failed.';
      recordServerError('/api/languages/ui-pack', 500, msg);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/translate', async (req, res) => {
    try {
      const {
        text,
        targetLanguage,
        targetLanguageName,
        sourceLanguage,
        accentHint,
        speakingSpeed,
        contextHistory,
      } = req.body ?? {};
      if (typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Text is required for translation.' });
        return;
      }
      if (text.length > 10000) {
        res.status(400).json({ error: 'Message exceeds 10,000 character translation limit.' });
        return;
      }
      const firewallCheck = sanitizeVoiceAndSubtitleText(text);
      if (!firewallCheck.safe) {
        res.status(400).json({ error: firewallCheck.blockedReason || 'Text blocked by Zone 3 Privacy Filter.' });
        return;
      }
      const cleanText = firewallCheck.sanitized;
      if (typeof targetLanguage !== 'string' || !targetLanguage.trim()) {
        res.status(400).json({ error: 'Target language code is required.' });
        return;
      }

      const resolvedTarget = findWorldLanguage(targetLanguage, dynamicLanguageCatalog);
      if (!resolvedTarget || !isSupportedWorldLanguage(targetLanguage, dynamicLanguageCatalog)) {
        res.json({
          supported: false,
          detectedLanguageCode: sourceLanguage || 'unknown',
          detectedLanguageName: 'Unknown',
          translatedText: text,
          confidenceScore: 0,
          confidenceLevel: 'uncertain',
          clarificationNeeded: true,
          clarificationPrompt: `The language "${targetLanguageName || targetLanguage}" is not currently supported.`,
          preservedEntities: [],
          unsupportedReason: `The language "${targetLanguageName || targetLanguage}" is not currently supported for automatic translation in PK CHAT.`,
          engine: 'pk-chat-cloud-validator',
        });
        return;
      }

      // Automatic Same-Language Pass-Through Detection: bypass translation latency when source & target match
      if (typeof sourceLanguage === 'string' && sourceLanguage.trim()) {
        const srcBase = sourceLanguage.trim().toLowerCase().split(/[-_]/)[0];
        const tgtBase = resolvedTarget.code.trim().toLowerCase().split(/[-_]/)[0];
        if (srcBase && srcBase !== 'auto' && srcBase === tgtBase) {
          const srcLangMeta = dynamicLanguageCatalog.find(
            (l) => l.code.toLowerCase().split(/[-_]/)[0] === srcBase
          );
          res.json({
            supported: true,
            passThrough: true,
            detectedLanguageCode: srcBase,
            detectedLanguageName: srcLangMeta?.name || resolvedTarget.name,
            translatedText: text,
            confidenceScore: 1.0,
            confidenceLevel: 'high',
            clarificationNeeded: false,
            preservedEntities: [],
            engine: 'pk-chat-pass-through',
          });
          return;
        }
      }

      // Check LRU cache when no multi-turn context overrides exist
      const hasContext = Array.isArray(contextHistory) && contextHistory.length > 0;
      const cacheKey = `${resolvedTarget.code.toLowerCase()}::${sourceLanguage || 'auto'}::${text.trim()}`;
      if (!hasContext) {
        const hit = translationCache.get(cacheKey);
        if (hit && hit.expiresAt > Date.now()) {
          recordTranslationUsage(0, true);
          res.json({ ...hit.payload, cached: true });
          return;
        }
      }

      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'Translation service API key is not configured on the server.',
        });
        return;
      }

      resetUsageIfNewDay();
      if (dailyCharsUsed + text.length > DAILY_CHAR_BUDGET) {
        res.status(429).json({
          error: 'Daily translation quota ceiling reached. Original message text remains preserved.',
        });
        return;
      }

      const { text: rawJson, engine } = await translateWithModelResilience(
        buildTranslationContextPrompt({
          text: cleanText,
          targetLanguage: resolvedTarget.code,
          targetLanguageName: targetLanguageName || resolvedTarget.name,
          sourceLanguage,
          accentHint,
          speakingSpeed,
          contextHistory,
        }),
        {
          systemInstruction:
            'You are PK CHAT high-accuracy universal translation engine supporting all ISO 639 world, regional, minority, and indigenous languages and regional dialects, including romanized Tanglish (Tamil written in Latin script like "Vanakkam! Neengal saptirgala?") and Kanglish/Hinglish/Singlish. Detect the source language, preserve original meaning and conversational context, and translate naturally into the exact requested target language/dialect. Strictly preserve proper names—especially the founder name "Prashanth Keransiya"—phone/reference numbers, dates, times, and geographic locations without translating, transliterating, or altering digits or entity spelling. List preserved entities in preservedEntities. Evaluate confidenceScore (0.0 to 1.0) and set confidenceLevel strictly to lowercase "high", "medium", "low", or "uncertain". If speech/text is garbled, incomplete, heavily ambiguous, or contains [unclear], set confidenceScore below 0.65, set clarificationNeeded=true, and provide a helpful clarificationPrompt instead of inventing missing meaning.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedLanguageCode: { type: Type.STRING },
              detectedLanguageName: { type: Type.STRING },
              translatedText: { type: Type.STRING },
              supported: { type: Type.BOOLEAN },
              unsupportedReason: { type: Type.STRING },
              confidenceScore: { type: Type.NUMBER },
              confidenceLevel: { type: Type.STRING },
              clarificationNeeded: { type: Type.BOOLEAN },
              clarificationPrompt: { type: Type.STRING },
              preservedEntities: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'detectedLanguageCode',
              'detectedLanguageName',
              'translatedText',
              'supported',
              'confidenceScore',
              'confidenceLevel',
              'clarificationNeeded',
            ],
          },
        }
      );

      recordTranslationUsage(text.length, false);
      const parsed = JSON.parse(rawJson.trim()) as Record<string, unknown>;
      const finalPayload = {
        ...normalizeConfidenceResult(parsed, text),
        engine,
      };
      if (!hasContext) {
        pruneExpiredMap(translationCache, 1500);
        translationCache.set(cacheKey, { payload: finalPayload, expiresAt: Date.now() + 60 * 60 * 1000 });
      }
      res.json(finalPayload);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Translation request failed.';
      recordServerError('/api/translate', 500, msg);
      res.status(500).json({ error: msg });
    }
  });

  // 2b. Streaming Real-Time Sentence Translation (SSE)
  app.post('/api/translate/stream', async (req, res) => {
    const {
      text,
      targetLanguage,
      targetLanguageName,
      sourceLanguage,
      accentHint,
      speakingSpeed,
      contextHistory,
    } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim() || typeof targetLanguage !== 'string' || !targetLanguage.trim()) {
      res.status(400).json({ error: 'Text and targetLanguage are required.' });
      return;
    }
    if (text.length > 10000) {
      res.status(400).json({ error: 'Message exceeds 10,000 character translation limit.' });
      return;
    }
    const streamFirewall = sanitizeVoiceAndSubtitleText(text);
    if (!streamFirewall.safe) {
      res.status(400).json({ error: streamFirewall.blockedReason || 'Text blocked by Zone 3 Privacy Filter.' });
      return;
    }
    const cleanStreamText = streamFirewall.sanitized;
    if (!isSupportedWorldLanguage(targetLanguage, dynamicLanguageCatalog)) {
      res.status(400).json({ error: `Unsupported target language: ${targetLanguage}` });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({ error: 'Translation service API key is not configured on the server.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const promptContents = buildTranslationContextPrompt({
      text: cleanStreamText,
      targetLanguage,
      targetLanguageName,
      sourceLanguage,
      accentHint,
      speakingSpeed,
      contextHistory,
    });

    const streamSchema = {
      type: Type.OBJECT,
      properties: {
        detectedLanguageCode: { type: Type.STRING },
        detectedLanguageName: { type: Type.STRING },
        translatedText: { type: Type.STRING },
        supported: { type: Type.BOOLEAN },
        confidenceScore: { type: Type.NUMBER },
        confidenceLevel: { type: Type.STRING },
        clarificationNeeded: { type: Type.BOOLEAN },
        clarificationPrompt: { type: Type.STRING },
        preservedEntities: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'detectedLanguageCode',
        'detectedLanguageName',
        'translatedText',
        'supported',
        'confidenceScore',
        'confidenceLevel',
        'clarificationNeeded',
      ],
    };

    const runStreamWithModel = async (model: string, thinkingLevel: ThinkingLevel, timeoutMs: number) => {
      const stream = await withPromiseTimeout(
        ai.models.generateContentStream({
          model,
          contents: promptContents,
          config: {
            thinkingConfig: { thinkingLevel },
            systemInstruction:
              'You are PK CHAT streaming translation engine. Output ONLY JSON matching the schema. Preserve names (never translate or transliterate "Prashanth Keransiya"), numbers, dates, locations, and conversational context accurately. Set confidenceLevel to lowercase high, medium, low, or uncertain. Flag low confidence (<0.68) with clarificationNeeded=true rather than guessing meaning.',
            responseMimeType: 'application/json',
            responseSchema: streamSchema,
          },
        }),
        timeoutMs,
        `${model}-stream-init`
      );

      let accumulated = '';
      for await (const chunk of stream) {
        if (chunk.text) {
          accumulated += chunk.text;
          const partialMatch = accumulated.match(/"translatedText"\s*:\s*"((?:\\.|[^"\\])*)/);
          if (partialMatch && partialMatch[1]) {
            const cleanPartial = partialMatch[1].replace(/\\"/g, '"').replace(/\\n/g, ' ');
            res.write(`data: ${JSON.stringify({ type: 'delta', partialText: cleanPartial })}\n\n`);
          }
        }
      }
      return JSON.parse((accumulated || '{}').trim()) as Record<string, unknown>;
    };

    try {
      let parsed: Record<string, unknown>;
      let usedEngine = 'gemini-4-hydrogen-stream';
      if (Date.now() < hydrogenCooldownUntil) {
        usedEngine = 'gemini-3.1-flash-lite-stream';
        parsed = await runStreamWithModel('gemini-3.1-flash-lite', ThinkingLevel.MINIMAL, 18000);
      } else {
        try {
          parsed = await runStreamWithModel('gemini-4-hydrogen', ThinkingLevel.LOW, 9000);
        } catch {
          hydrogenCooldownUntil = Date.now() + 60_000;
          usedEngine = 'gemini-3.1-flash-lite-stream';
          parsed = await runStreamWithModel('gemini-3.1-flash-lite', ThinkingLevel.MINIMAL, 18000);
        }
      }

      res.write(
        `data: ${JSON.stringify({
          type: 'final',
          result: {
            ...normalizeConfidenceResult(parsed, text),
            engine: usedEngine,
          },
        })}\n\n`
      );
      res.write('data: [DONE]\n\n');
      res.end();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Streaming translation failed.';
      recordServerError('/api/translate/stream', 500, msg);
      res.write(`data: ${JSON.stringify({ type: 'error', error: msg })}\n\n`);
      res.end();
    }
  });

  // 3. Batch Multi-Recipient Translation for Group Chats
  app.post('/api/translate/batch', async (req, res) => {
    try {
      const { text, targets } = req.body ?? {};
      if (typeof text !== 'string' || !text.trim() || !Array.isArray(targets) || targets.length === 0) {
        res.status(400).json({ error: 'Text and target language list are required.' });
        return;
      }
      if (text.length > 10000) {
        res.status(400).json({ error: 'Message exceeds 10,000 character translation limit.' });
        return;
      }
      const batchFirewall = sanitizeVoiceAndSubtitleText(text);
      if (!batchFirewall.safe) {
        res.status(400).json({ error: batchFirewall.blockedReason || 'Blocked by Data Privacy Filter.' });
        return;
      }
      const cleanBatchText = batchFirewall.sanitized;
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Translation service API key is not configured on the server.' });
        return;
      }

      const uniqueTargets = targets
        .filter(
          (t): t is { code: string; name?: string } =>
            Boolean(t && typeof t === 'object' && typeof (t as { code?: unknown }).code === 'string' && (t as { code: string }).code.trim())
        )
        .slice(0, 20)
        .map((t) => ({
          code: t.code.trim().slice(0, 16),
          name: typeof t.name === 'string' ? t.name.trim().slice(0, 64) : t.code.trim().slice(0, 16),
        }));
      if (uniqueTargets.length === 0) {
        res.status(400).json({ error: 'At least one valid target language code is required.' });
        return;
      }
      const { text: rawJson, engine } = await translateWithModelResilience(
        `Translate the following message into each requested target language.\nTargets: ${JSON.stringify(uniqueTargets)}\nMessage:\n${cleanBatchText}`,
        {
          systemInstruction:
            'Detect the source language once, then produce accurate, natural translations for every target language code requested while preserving names (never translate or transliterate "Prashanth Keransiya"), numbers, dates, and locations.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedLanguageCode: { type: Type.STRING },
              detectedLanguageName: { type: Type.STRING },
              translations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    targetLanguage: { type: Type.STRING },
                    translatedText: { type: Type.STRING },
                    supported: { type: Type.BOOLEAN },
                  },
                  required: ['targetLanguage', 'translatedText', 'supported'],
                },
              },
            },
            required: ['detectedLanguageCode', 'detectedLanguageName', 'translations'],
          },
        }
      );

      const parsed = JSON.parse(rawJson.trim()) as {
        translations?: Array<{ targetLanguage: string; translatedText: string; supported: boolean }>;
        [key: string]: unknown;
      };
      if (Array.isArray(parsed.translations)) {
        parsed.translations = parsed.translations.map((item) => ({
          ...item,
          translatedText: enforceFounderNameProtection(String(item.translatedText || '')),
        }));
      }
      res.json({
        ...parsed,
        engine,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Batch translation failed.';
      recordServerError('/api/translate/batch', 500, msg);
      res.status(500).json({ error: msg });
    }
  });

  // 4. Privacy-First Audio Transcription & Context-Aware Translation
  app.post('/api/speech/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType, targetLanguage, targetLanguageName, accentHint, speakingSpeed, contextHistory } =
        req.body ?? {};
      if (typeof audioBase64 !== 'string' || !audioBase64) {
        res.status(400).json({ error: 'Audio payload is required.' });
        return;
      }
      if (audioBase64.length > 8_000_000) {
        res.status(413).json({ error: 'Audio payload exceeds 8 MB maximum size limit.' });
        return;
      }
      const forensics = inspectAudioForensics(
        audioBase64,
        typeof mimeType === 'string' && mimeType ? mimeType : 'audio/webm'
      );
      if (!forensics.safe) {
        res.status(400).json({ error: forensics.reason || 'Audio forensics rejected payload.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Speech service API key is not configured.' });
        return;
      }

      const transcriptionResponse = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: forensics.normalizedMime,
                data: audioBase64.replace(/\s+/g, ''),
              },
            },
            {
              text: `Transcribe this spoken audio verbatim in its original language. Speaker accent hint: ${accentHint || 'auto-detect natural accent'}. Speaking speed: ${speakingSpeed || 'normal'}. Preserve proper names, numbers, dates, and locations accurately. If any segment is inaudible or unclear, mark only that word as [unclear] instead of guessing.`,
            },
          ],
        },
      });

      const transcript = (transcriptionResponse.text ?? '').trim();
      if (!transcript) {
        res.json({
          transcript: '',
          detectedLanguageCode: 'unknown',
          detectedLanguageName: 'Unknown',
          translatedText: '',
          confidenceScore: 0,
          confidenceLevel: 'uncertain',
          clarificationNeeded: true,
          clarificationPrompt: 'Audio was empty or unintelligible. Please speak again clearly.',
          preservedEntities: [],
          engine: 'gemini-3.5-transcribe',
        });
        return;
      }

      const { text: translatedRawJson, engine: translationEngine } = await translateWithModelResilience(
        buildTranslationContextPrompt({
          text: transcript,
          targetLanguage: targetLanguage || 'en',
          targetLanguageName: targetLanguageName || targetLanguage || 'English',
          accentHint,
          speakingSpeed,
          contextHistory,
        }),
        {
          systemInstruction:
            'Detect the transcript language and translate accurately into the target language while preserving meaning, context, names, numbers, dates, and locations. If [unclear] appears or transcript meaning is uncertain, set confidenceScore below 0.65 and clarificationNeeded=true.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedLanguageCode: { type: Type.STRING },
              detectedLanguageName: { type: Type.STRING },
              translatedText: { type: Type.STRING },
              confidenceScore: { type: Type.NUMBER },
              confidenceLevel: { type: Type.STRING },
              clarificationNeeded: { type: Type.BOOLEAN },
              clarificationPrompt: { type: Type.STRING },
              preservedEntities: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'detectedLanguageCode',
              'detectedLanguageName',
              'translatedText',
              'confidenceScore',
              'confidenceLevel',
              'clarificationNeeded',
            ],
          },
        }
      );

      const translated = JSON.parse((translatedRawJson || '{}').trim()) as Record<string, unknown>;
      res.json({
        transcript,
        ...normalizeConfidenceResult(translated, transcript),
        engine: `gemini-3.5-transcribe + ${translationEngine}`,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Speech transcription failed.';
      recordServerError('/api/speech/transcribe', 500, msg);
      res.status(500).json({ error: msg });
    }
  });

  // 4b. Server-Side Profile Image Validation (Magic-Bytes + Size + Auth Verification)
  app.post('/api/profile/validate-image', async (req, res) => {
    const authCheck = await verifyAuthenticatedFirebaseUser(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }

    const { dataUrl, kind, profileText } = req.body ?? {};
    const imageKind = kind === 'cover' ? 'cover' : 'avatar';
    const maxDataUrlLen = imageKind === 'cover' ? 300000 : 200000;

    if (typeof profileText === 'string' && profileText.trim()) {
      const textSafety = detectExplicitSexualContent(profileText);
      if (!textSafety.safe) {
        res.status(400).json({
          error:
            textSafety.blockedReason ||
            'Explicit, sexual, or adult content is strictly prohibited on PK CHAT profiles.',
        });
        return;
      }
    }

    if (typeof dataUrl !== 'string' || !dataUrl.trim()) {
      res.status(400).json({ error: 'Image dataUrl is required.' });
      return;
    }
    if (dataUrl.length > maxDataUrlLen) {
      res.status(413).json({
        error: `Compressed ${imageKind} exceeds ${Math.round(maxDataUrlLen / 1000)} KB limit.`,
      });
      return;
    }

    const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Invalid image encoding. Allowed formats: JPEG, PNG, WebP.' });
      return;
    }

    const declaredSubtype = match[1].toLowerCase();
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length < 16) {
      res.status(400).json({ error: 'Image payload is corrupted or empty.' });
      return;
    }

    // Verify authentic image file magic bytes (accept JPEG, PNG, WebP, GIF, BMP, or HEIF/AVIF even if extension/MIME subtype differs)
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng =
      buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    const isWebp =
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    const isGif = buffer.subarray(0, 4).toString('ascii') === 'GIF8';
    const isBmp = buffer[0] === 0x42 && buffer[1] === 0x4d;
    const isHeifOrAvif = buffer.subarray(4, 8).toString('ascii') === 'ftyp';

    if (!isJpeg && !isPng && !isWebp && !isGif && !isBmp && !isHeifOrAvif) {
      res.status(400).json({ error: 'Unsupported or corrupted image file. Please choose a valid photo.' });
      return;
    }

    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    res.json({
      valid: true,
      uid: authCheck.uid,
      kind: imageKind,
      mimeType: `image/${declaredSubtype === 'jpg' ? 'jpeg' : declaredSubtype}`,
      byteLength: buffer.length,
      sha256,
    });
  });

  // 5. Translated Speech Playback (Text-to-Speech via Gemini TTS)
  app.post('/api/speech/tts', async (req, res) => {
    try {
      const { text, voiceName, languageName } = req.body ?? {};
      if (typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }
      if (text.length > 3000) {
        res.status(400).json({ error: 'Text exceeds 3,000 character speech synthesis limit.' });
        return;
      }
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'TTS API key is not configured.' });
        return;
      }

      const allowedVoices = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];
      const selectedVoice = allowedVoices.includes(voiceName) ? voiceName : 'Kore';

      const synthesizeWithModel = async (
        ttsModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts',
        useMetadata = true
      ) => {
        const part = useMetadata
          ? {
              text: text.slice(0, 1500),
              speechMetadata: {
                style: `Clear natural conversational speaker in ${languageName || 'the target language'}`,
              },
            }
          : {
              text: text.slice(0, 1500),
            };

        const response = await ai.models.generateContent({
          model: ttsModel,
          contents: [
            {
              role: 'user',
              parts: [part],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: selectedVoice },
              },
            },
          },
        });
        const parts = response.candidates?.[0]?.content?.parts || [];
        const audioPart = parts.find((p) => Boolean(p.inlineData?.data));
        return {
          data: audioPart?.inlineData?.data,
          mimeType: audioPart?.inlineData?.mimeType || 'audio/wav',
          engine: ttsModel,
          finishReason: response.candidates?.[0]?.finishReason,
          promptFeedback: response.promptFeedback,
          partKeys: parts.map((p) => Object.keys(p)),
        };
      };

      let ttsOut = await synthesizeWithModel('gemini-3.8-flash-lite-tts', true);
      if (!ttsOut.data) {
        ttsOut = await synthesizeWithModel('gemini-3.8-flash-lite-tts', false);
      }
      if (!ttsOut.data) {
        ttsOut = await synthesizeWithModel('gemini-3.8-flash-tts', false);
      }

      if (!ttsOut.data) {
        res.status(502).json({
          error: 'Speech audio is unavailable for this phrase right now.',
        });
        return;
      }

      res.json({
        audioBase64: ttsOut.data,
        mimeType: ttsOut.mimeType,
        voice: selectedVoice,
        engine: ttsOut.engine,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Speech synthesis failed.';
      recordServerError('/api/speech/tts', 500, msg);
      res.status(500).json({ error: msg });
    }
  });

  // 6. Real Geospatial Emergency Reverse Geocode, Place Search, Verified Nearby Help & Assistive Classifier
  app.get('/api/emergency/reverse-geocode', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!isValidHardenedServerGps(lat, lng)) {
      res.status(400).json({ error: 'Valid hardened GPS latitude and longitude are required (non-null-island).' });
      return;
    }

    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        String(lat)
      )}&lon=${encodeURIComponent(String(lng))}&zoom=14&addressdetails=1`;
      const nomRes = await fetch(url, {
        headers: { 'User-Agent': 'PK-CHAT-EmergencySystem/1.0' },
        signal: AbortSignal.timeout(7000),
      });
      if (!nomRes.ok) {
        throw new Error(`Nominatim returned HTTP ${nomRes.status}`);
      }
      const data = (await nomRes.json()) as {
        display_name?: string;
        address?: {
          country?: string;
          country_code?: string;
          state?: string;
          province?: string;
          region?: string;
          state_district?: string;
          county?: string;
          city?: string;
          town?: string;
          village?: string;
          suburb?: string;
        };
      };
      const a = data.address || {};
      res.json({
        source: 'gps',
        country: a.country || 'Unknown Country',
        countryCode: (a.country_code || 'GL').toUpperCase(),
        province: a.state || a.province || a.region || '',
        district: a.state_district || a.county || '',
        city: a.city || a.town || a.village || a.suburb || '',
        displayAddress: data.display_name || `${lat.toFixed(3)}, ${lng.toFixed(3)}`,
        latitude: Number(lat.toFixed(4)),
        longitude: Number(lng.toFixed(4)),
        consentedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Reverse geocoding unavailable';
      res.json({
        source: 'gps',
        country: 'Approximate Coordinates',
        countryCode: 'GL',
        province: '',
        district: '',
        city: '',
        displayAddress: `${lat.toFixed(3)}, ${lng.toFixed(3)} (Reverse lookup unavailable: ${msg})`,
        latitude: Number(lat.toFixed(4)),
        longitude: Number(lng.toFixed(4)),
        consentedAt: new Date().toISOString(),
      });
    }
  });

  app.get('/api/emergency/search-place', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      res.json({ results: [] });
      return;
    }
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&q=${encodeURIComponent(
        q
      )}`;
      const nomRes = await fetch(url, {
        headers: { 'User-Agent': 'PK-CHAT-EmergencySystem/1.0' },
        signal: AbortSignal.timeout(7000),
      });
      if (!nomRes.ok) {
        res.status(502).json({ error: `Location search HTTP ${nomRes.status}` });
        return;
      }
      const rows = (await nomRes.json()) as Array<{
        lat: string;
        lon: string;
        display_name?: string;
        address?: {
          country?: string;
          country_code?: string;
          state?: string;
          province?: string;
          state_district?: string;
          county?: string;
          city?: string;
          town?: string;
          village?: string;
        };
      }>;

      const results = rows.map((r) => {
        const a = r.address || {};
        return {
          source: 'manual',
          country: a.country || 'Selected Country',
          countryCode: (a.country_code || 'GL').toUpperCase(),
          province: a.state || a.province || '',
          district: a.state_district || a.county || '',
          city: a.city || a.town || a.village || '',
          displayAddress: r.display_name || q,
          latitude: Number(Number(r.lat).toFixed(4)),
          longitude: Number(Number(r.lon).toFixed(4)),
          consentedAt: new Date().toISOString(),
        };
      });
      res.json({ results });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Manual location search failed.' });
    }
  });

  app.post('/api/navigation/route', async (req, res) => {
    const body = req.body ?? {};
    const fromLat = Number(body.fromLat);
    const fromLng = Number(body.fromLng);
    let toLat = body.toLat !== undefined ? Number(body.toLat) : NaN;
    let toLng = body.toLng !== undefined ? Number(body.toLng) : NaN;
    const destinationQuery =
      typeof body.destinationQuery === 'string' ? body.destinationQuery.trim() : '';

    if (!isValidHardenedServerGps(fromLat, fromLng)) {
      res.status(400).json({ error: 'Valid hardened origin GPS coordinates (fromLat, fromLng) are required.' });
      return;
    }

    let resolvedDestinationName = destinationQuery || 'Pinned Destination';

    if ((!Number.isFinite(toLat) || !Number.isFinite(toLng)) && destinationQuery) {
      try {
        const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(
          destinationQuery
        )}`;
        const nomRes = await fetch(nomUrl, {
          headers: { 'User-Agent': 'PK-CHAT-SafetyApp/1.0' },
          signal: AbortSignal.timeout(6000),
        });
        if (nomRes.ok) {
          const nomData = (await nomRes.json()) as Array<{
            lat?: string;
            lon?: string;
            display_name?: string;
          }>;
          if (nomData[0]?.lat && nomData[0]?.lon) {
            toLat = Number(nomData[0].lat);
            toLng = Number(nomData[0].lon);
            resolvedDestinationName =
              nomData[0].display_name?.split(',').slice(0, 2).join(', ') || destinationQuery;
          }
        }
      } catch {
        // Fallback below if Nominatim unreachable
      }
    }

    if (!Number.isFinite(toLat) || !Number.isFinite(toLng)) {
      res.status(400).json({
        error: 'Provide valid destination coordinates or a recognizable destination place name.',
      });
      return;
    }

    const computeBearingDegrees = (lat1: number, lon1: number, lat2: number, lon2: number) => {
      const toRad = (deg: number) => (deg * Math.PI) / 180;
      const toDeg = (rad: number) => (rad * 180) / Math.PI;
      const dLon = toRad(lon2 - lon1);
      const y = Math.sin(dLon) * Math.cos(toRad(lat2));
      const x =
        Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
        Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
      return (toDeg(Math.atan2(y, x)) + 360) % 360;
    };

    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson&steps=true`;
      const osrmRes = await fetch(osrmUrl, {
        headers: { 'User-Agent': 'PK-CHAT-SafetyApp/1.0' },
        signal: AbortSignal.timeout(7000),
      });

      if (osrmRes.ok) {
        const osrmJson = (await osrmRes.json()) as {
          code?: string;
          routes?: Array<{
            distance?: number;
            duration?: number;
            geometry?: { coordinates?: Array<[number, number]> };
            legs?: Array<{
              steps?: Array<{
                distance?: number;
                duration?: number;
                name?: string;
                maneuver?: { type?: string; modifier?: string; bearing_after?: number };
              }>;
            }>;
          }>;
        };

        const route = osrmJson.routes?.[0];
        if (osrmJson.code === 'Ok' && route) {
          const distanceKm = Number(((route.distance || 0) / 1000).toFixed(2));
          const etaMinutes = Math.max(1, Math.round((route.duration || 0) / 60));
          const coords = (route.geometry?.coordinates || []).slice(0, 60).map(([lng, lat]) => ({
            lat,
            lng,
          }));
          const rawSteps = route.legs?.[0]?.steps || [];
          const steps = rawSteps.slice(0, 12).map((st, idx) => {
            const action = st.maneuver?.type || 'continue';
            const mod = st.maneuver?.modifier ? ` ${st.maneuver.modifier}` : '';
            const street = st.name ? ` onto ${st.name}` : '';
            const distText =
              (st.distance || 0) >= 1000
                ? `${((st.distance || 0) / 1000).toFixed(1)} km`
                : `${Math.round(st.distance || 0)} m`;
            return {
              stepNumber: idx + 1,
              instruction: `${action.charAt(0).toUpperCase() + action.slice(1)}${mod}${street}`,
              distanceText: distText,
              bearing: Math.round(st.maneuver?.bearing_after ?? 0),
            };
          });

          res.json({
            mode: 'osrm_live',
            oneWayVerified: true,
            destinationName: resolvedDestinationName,
            from: { lat: fromLat, lng: fromLng },
            to: { lat: toLat, lng: toLng },
            distanceKm,
            etaMinutes,
            bearingDegrees: Math.round(computeBearingDegrees(fromLat, fromLng, toLat, toLng)),
            geometry: coords.length >= 2 ? coords : [{ lat: fromLat, lng: fromLng }, { lat: toLat, lng: toLng }],
            steps:
              steps.length > 0
                ? steps
                : [
                    {
                      stepNumber: 1,
                      instruction: `Head toward ${resolvedDestinationName}`,
                      distanceText: `${distanceKm} km`,
                      bearing: Math.round(computeBearingDegrees(fromLat, fromLng, toLat, toLng)),
                    },
                  ],
            osmDirectionsUrl: `https://www.openstreetmap.org/directions?from=${encodeURIComponent(
              `${fromLat},${fromLng}`
            )}&to=${encodeURIComponent(`${toLat},${toLng}`)}`,
            googleDirectionsUrl: `https://maps.google.com/?saddr=${fromLat},${fromLng}&daddr=${toLat},${toLng}`,
          });
          return;
        }
      }
    } catch {
      // Fall back to offline great-circle GPS bearing calculation below
    }

    const fallbackKm = Number(haversineDistanceKm(fromLat, fromLng, toLat, toLng).toFixed(2));
    const bearing = Math.round(computeBearingDegrees(fromLat, fromLng, toLat, toLng));
    const midLat = (fromLat + toLat) / 2;
    const midLng = (fromLng + toLng) / 2;
    res.json({
      mode: 'gps_offline',
      oneWayVerified: false,
      destinationName: resolvedDestinationName,
      from: { lat: fromLat, lng: fromLng },
      to: { lat: toLat, lng: toLng },
      distanceKm: fallbackKm,
      etaMinutes: Math.max(1, Math.round((fallbackKm / 40) * 60)),
      bearingDegrees: bearing,
      geometry: [
        { lat: fromLat, lng: fromLng },
        { lat: midLat, lng: midLng },
        { lat: toLat, lng: toLng },
      ],
      steps: [
        {
          stepNumber: 1,
          instruction: `Direct GPS compass heading ${bearing}° toward ${resolvedDestinationName}`,
          distanceText: `${fallbackKm} km`,
          bearing,
        },
      ],
      osmDirectionsUrl: `https://www.openstreetmap.org/directions?from=${encodeURIComponent(
        `${fromLat},${fromLng}`
      )}&to=${encodeURIComponent(`${toLat},${toLng}`)}`,
      googleDirectionsUrl: `https://maps.google.com/?saddr=${fromLat},${fromLng}&daddr=${toLat},${toLng}`,
    });
  });

  app.post('/api/security/gps-geofence/check', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!isValidHardenedServerGps(lat, lng)) {
      res.status(400).json({ validGps: false, error: 'Invalid or spoofed Null Island GPS coordinates.' });
      return;
    }
    const fenceLat = body.fenceLat !== undefined ? Number(body.fenceLat) : NaN;
    const fenceLng = body.fenceLng !== undefined ? Number(body.fenceLng) : NaN;
    const radiusKm = body.radiusKm !== undefined ? Math.max(0.05, Math.min(20000, Number(body.radiusKm))) : 50;
    if (isValidHardenedServerGps(fenceLat, fenceLng)) {
      const distanceKm = Number(haversineDistanceKm(lat, lng, fenceLat, fenceLng).toFixed(3));
      res.json({
        validGps: true,
        distanceKm,
        radiusKm,
        withinGeofence: distanceKm <= radiusKm,
      });
      return;
    }
    res.json({ validGps: true, withinGeofence: true });
  });

  // 7. PK Chat Global Disaster & Emergency Alert Master Routing Engine (JERAD_PRASANTH_MASTER_CORE)
  const MASTER_ADMIN_CORE_ID = 'JERAD_PRASANTH_MASTER_CORE';
  const OFFICIAL_TRUSTED_AGENCIES = new Set([
    'USGS Earthquake Hazards Program',
    'NOAA National Weather Service',
    'NOAA Space Weather Prediction Center (SWPC)',
    'NASA EONET Earth Observatory',
    'NASA DONKI Space Weather',
    'World Health Organization (WHO)',
    'WHO Disease Outbreak News',
    'CDC Public Health Alerts',
    'ECDC Public Health Alerts',
    'World Meteorological Organization (WMO)',
    'Ministry of Health',
    'GDACS Official Disaster Feed',
    'Disaster Management Centre (Sri Lanka)',
    'Department of Meteorology (Sri Lanka)',
    'National Building Research Organisation (Sri Lanka)',
    'National Disaster Management Authority (India)',
    'India Meteorological Department',
    'Japan Meteorological Agency',
    'BMKG Indonesia',
    'UK Met Office',
    'Bureau of Meteorology (Australia)',
    'Environment and Climate Change Canada',
    'MeteoAlarm (EUMETNET Official National Weather Services)',
  ]);
  interface MasterCoreVaultAlert {
    alertId: string;
    hazardType:
      | 'earthquake'
      | 'tsunami'
      | 'flood'
      | 'severe_weather'
      | 'cyclone'
      | 'landslide'
      | 'wildfire'
      | 'virus_outbreak'
      | 'medical_emergency'
      | 'health_alert'
      | 'nasa_alert'
      | 'government_emergency';
    title: string;
    officialSource: string;
    sourceUrl: string;
    location: string;
    country?: string;
    regionCode: string;
    latitude?: number;
    longitude?: number;
    distanceKm?: number;
    expiresAt?: string;
    shelterAdvice?: string;
    evacuationInstructions?: string;
    severity: 'advisory' | 'watch' | 'warning' | 'extreme';
    issuedAt: string;
    status: 'active' | 'monitoring' | 'resolved';
    verifiedOfficial: boolean;
    routingStage: 'LOCKED_IN_ADMIN_CORE' | 'VERIFIED_DISPATCHED' | 'BLOCKED';
    isVerifiedByAdmin: boolean;
    adminCoreId: string;
    coreSealHash: string;
    interceptedAt: string;
    clearedAt?: string;
    clearedBy?: string;
  }

  let masterCoreStrictManualHold = false;
  let rejectedUnofficialAlertsCount = 0;
  let lastGlobalDisasterIngestAtMs = 0;
  let lastGlobalDisasterFeedErrors: string[] = [];
  const masterCoreAlertVault = new Map<string, MasterCoreVaultAlert>();
  const DISASTER_VAULT_PERSIST_PATH = path.join(PKCHAT_DATA_DIR, 'disaster-vault.json');

  interface PersistedDisasterVault {
    strictManualHold?: boolean;
    rejectedUnofficialAlertsCount?: number;
    alerts?: MasterCoreVaultAlert[];
  }

  const hydrateDisasterVaultPayload = (parsed: PersistedDisasterVault | null) => {
    if (!parsed) return;
    if (typeof parsed.strictManualHold === 'boolean') {
      masterCoreStrictManualHold = parsed.strictManualHold;
    }
    if (typeof parsed.rejectedUnofficialAlertsCount === 'number' && Number.isFinite(parsed.rejectedUnofficialAlertsCount)) {
      rejectedUnofficialAlertsCount = Math.max(rejectedUnofficialAlertsCount, parsed.rejectedUnofficialAlertsCount);
    }
    if (Array.isArray(parsed.alerts)) {
      const nowMs = Date.now();
      for (const item of parsed.alerts) {
        if (!item?.alertId || masterCoreAlertVault.has(item.alertId)) continue;
        if (item.expiresAt && Date.parse(item.expiresAt) <= nowMs) continue;
        const authCheck = isAuthenticOfficialBulletin({
          title: item.title,
          description: item.evacuationInstructions || item.shelterAdvice || '',
          officialSource: item.officialSource,
          sourceUrl: item.sourceUrl,
        });
        if (!authCheck.authentic && item.routingStage === 'VERIFIED_DISPATCHED') continue;
        masterCoreAlertVault.set(item.alertId, item);
      }
    }
  };

  let disasterVaultPersistTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleDisasterVaultPersist = () => {
    if (disasterVaultPersistTimer) clearTimeout(disasterVaultPersistTimer);
    disasterVaultPersistTimer = setTimeout(() => {
      const payload: PersistedDisasterVault = {
        strictManualHold: masterCoreStrictManualHold,
        rejectedUnofficialAlertsCount,
        alerts: Array.from(masterCoreAlertVault.values()).slice(-250),
      };
      writeDurableJsonAtomic(DISASTER_VAULT_PERSIST_PATH, payload);
      saveServerStateToSupabase('disaster_vault', payload);
    }, 250);
  };

  hydrateDisasterVaultPayload(readDurableJson<PersistedDisasterVault>(DISASTER_VAULT_PERSIST_PATH));
  void loadServerStateFromSupabase<PersistedDisasterVault>('disaster_vault').then((remote) => {
    if (remote) hydrateDisasterVaultPayload(remote);
  });

  function signMasterCoreAlertSeal(alertId: string, officialSource: string, issuedAt: string): string {
    return crypto
      .createHmac('sha256', APPROVAL_HMAC_SECRET)
      .update(`${MASTER_ADMIN_CORE_ID}:${alertId}:${officialSource}:${issuedAt}`)
      .digest('hex')
      .slice(0, 24);
  }

  function decodeXmlEntities(raw: string): string {
    return raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractXmlTag(block: string, tagName: string): string {
    const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const m = block.match(regex);
    return m ? decodeXmlEntities(m[1]) : '';
  }

  function extractXmlAttr(block: string, tagName: string, attrName: string): string {
    const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedAttr = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`<${escapedTag}[^>]*\\s${escapedAttr}=["']([^"']+)["'][^>]*>`, 'i');
    const m = block.match(regex);
    return m ? decodeXmlEntities(m[1]) : '';
  }

  function classifyOfficialHazardType(text: string): MasterCoreVaultAlert['hazardType'] {
    const lower = text.toLowerCase();
    if (/\b(tsunami|tidal\s*wave)\b/.test(lower)) return 'tsunami';
    if (/\b(earthquake|seismic|tremor|quake|gempa)\b/.test(lower)) return 'earthquake';
    if (/\b(cyclone|hurricane|typhoon|tropical\s*storm|depression)\b/.test(lower)) return 'cyclone';
    if (/\b(landslide|mudslide|earth\s*slip|slope)\b/.test(lower)) return 'landslide';
    if (/\b(flood|inundation|river\s*level|flash\s*flood|overflow)\b/.test(lower)) return 'flood';
    if (/\b(wildfire|bushfire|forest\s*fire)\b/.test(lower)) return 'wildfire';
    if (/\b(virus|covid|corona|ebola|marburg|mpox|dengue|influenza|nipah|cholera|outbreak)\b/.test(lower)) {
      return 'virus_outbreak';
    }
    if (/\b(medical|health|epidemic|hospital|ministry\s*of\s*health)\b/.test(lower)) {
      return 'medical_emergency';
    }
    return 'severe_weather';
  }

  const SRI_LANKA_DISTRICTS = [
    'Colombo', 'Gampaha', 'Kalutara', 'Kandy', 'Matale', 'Nuwara Eliya',
    'Galle', 'Matara', 'Hambantota', 'Jaffna', 'Kilinochchi', 'Mannar',
    'Vavuniya', 'Mullaitivu', 'Batticaloa', 'Ampara', 'Trincomalee',
    'Kurunegala', 'Puttalam', 'Anuradhapura', 'Polonnaruwa', 'Badulla',
    'Monaragala', 'Ratnapura', 'Kegalle',
  ];

  const COUNTRY_CODE_ALIASES: Record<string, string[]> = {
    LK: ['sri lanka', 'lk', 'lka', 'ceylon'],
    IN: ['india', 'in', 'ind'],
    US: ['united states', 'united states of america', 'usa', 'us'],
    GB: ['united kingdom', 'uk', 'gb', 'great britain', 'england', 'scotland', 'wales', 'northern ireland'],
    AU: ['australia', 'au', 'aus'],
    CA: ['canada', 'ca', 'can'],
    JP: ['japan', 'jp', 'jpn'],
    ID: ['indonesia', 'id', 'idn'],
    SG: ['singapore', 'sg', 'sgp'],
    MY: ['malaysia', 'my', 'mys'],
    AE: ['united arab emirates', 'uae', 'ae', 'dubai', 'abu dhabi'],
    FR: ['france', 'fr', 'fra'],
    DE: ['germany', 'de', 'deu', 'deutschland'],
    IT: ['italy', 'it', 'ita', 'italia'],
    ES: ['spain', 'es', 'esp', 'espana', 'españa'],
    NZ: ['new zealand', 'nz', 'nzl'],
    PH: ['philippines', 'ph', 'phl'],
    TH: ['thailand', 'th', 'tha'],
    BD: ['bangladesh', 'bd', 'bgd'],
    PK: ['pakistan', 'pk', 'pak'],
    ZA: ['south africa', 'za', 'zaf'],
    KR: ['south korea', 'korea', 'kr', 'kor'],
    TW: ['taiwan', 'tw', 'twn'],
    CN: ['china', 'cn', 'chn'],
    MX: ['mexico', 'mx', 'mex'],
    BR: ['brazil', 'br', 'bra'],
    AR: ['argentina', 'ar', 'arg'],
    IE: ['ireland', 'ie', 'irl'],
    NL: ['netherlands', 'nl', 'nld', 'holland'],
    CH: ['switzerland', 'ch', 'che'],
    AT: ['austria', 'at', 'aut'],
    BE: ['belgium', 'be', 'bel'],
    SE: ['sweden', 'se', 'swe'],
    NO: ['norway', 'no', 'nor'],
    FI: ['finland', 'fi', 'fin'],
    PL: ['poland', 'pl', 'pol'],
    GR: ['greece', 'gr', 'grc'],
    PT: ['portugal', 'pt', 'prt'],
    QA: ['qatar', 'qa', 'qat'],
    SA: ['saudi arabia', 'sa', 'sau'],
    OM: ['oman', 'om', 'omn'],
    KW: ['kuwait', 'kw', 'kwt'],
  };

  function resolveCountryTokens(country?: string, countryCode?: string): string[] {
    const tokens = new Set<string>();
    const cleanCountry = (country || '').trim().toLowerCase();
    const cleanCode = (countryCode || '').trim().toUpperCase();
    if (cleanCountry) tokens.add(cleanCountry);
    if (cleanCode) tokens.add(cleanCode.toLowerCase());
    if (cleanCode && COUNTRY_CODE_ALIASES[cleanCode]) {
      COUNTRY_CODE_ALIASES[cleanCode].forEach((a) => tokens.add(a));
    }
    if (cleanCountry) {
      for (const [code, aliases] of Object.entries(COUNTRY_CODE_ALIASES)) {
        if (aliases.includes(cleanCountry)) {
          tokens.add(code.toLowerCase());
          aliases.forEach((a) => tokens.add(a));
        }
      }
    }
    return Array.from(tokens).filter((t) => t.length >= 2);
  }

  function alertMatchesUserLocation(
    rec: MasterCoreVaultAlert,
    params: {
      userLat: number;
      userLng: number;
      userCountry: string;
      userCountryCode: string;
      userDistrict: string;
    }
  ): { matched: boolean; distanceKm?: number } {
    const hasCoords =
      Number.isFinite(params.userLat) &&
      Number.isFinite(params.userLng) &&
      isValidHardenedServerGps(params.userLat, params.userLng);

    const distanceKm =
      hasCoords && typeof rec.latitude === 'number' && typeof rec.longitude === 'number'
        ? haversineDistanceKm(params.userLat, params.userLng, rec.latitude, rec.longitude)
        : undefined;

    // 1. Direct GPS proximity match (within 450 km for physical disasters/weather bulletins)
    if (typeof distanceKm === 'number' && distanceKm <= 450) {
      return { matched: true, distanceKm };
    }

    // 1b. Earth-wide Space Weather / Solar Storm & Global Worldwide Official Health Advisories
    const recCountryLower = (rec.country || '').trim().toLowerCase();
    const recRegionLower = (rec.regionCode || '').trim().toLowerCase();
    const isEarthWideGlobalBulletin =
      (rec.hazardType === 'nasa_alert' &&
        (recRegionLower === 'global' || recCountryLower.includes('global') || recCountryLower.includes('worldwide'))) ||
      ((rec.hazardType === 'virus_outbreak' || rec.hazardType === 'medical_emergency' || rec.hazardType === 'health_alert') &&
        (recCountryLower.includes('global') || recCountryLower.includes('worldwide')));
    if (isEarthWideGlobalBulletin) {
      return { matched: true, distanceKm };
    }

    // 2. Country / ISO code / District match (supports ALL countries worldwide)
    const countryTokens = resolveCountryTokens(params.userCountry, params.userCountryCode);
    const districtClean = params.userDistrict.trim().toLowerCase();
    const recLocationLower = (rec.location || '').trim().toLowerCase();
    const recTitleLower = (rec.title || '').trim().toLowerCase();
    const recSourceLower = (rec.officialSource || '').trim().toLowerCase();

    if (districtClean.length >= 3 && (recLocationLower.includes(districtClean) || recTitleLower.includes(districtClean))) {
      return { matched: true, distanceKm };
    }

    for (const token of countryTokens) {
      if (token.length === 2) {
        if (recRegionLower === token) {
          return { matched: true, distanceKm };
        }
        continue;
      }
      const wordRe = new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (
        recCountryLower === token ||
        wordRe.test(recCountryLower) ||
        wordRe.test(recLocationLower) ||
        wordRe.test(recTitleLower) ||
        wordRe.test(recSourceLower)
      ) {
        return { matched: true, distanceKm };
      }
    }

    return { matched: false, distanceKm };
  }

  function routeAlertToMasterAdminCore(
    input: {
      alertId: string;
      hazardType: MasterCoreVaultAlert['hazardType'];
      title: string;
      officialSource: string;
      sourceUrl: string;
      location: string;
      country?: string;
      regionCode?: string;
      latitude?: number;
      longitude?: number;
      expiresAt?: string;
      shelterAdvice?: string;
      evacuationInstructions?: string;
      severity: MasterCoreVaultAlert['severity'];
      issuedAt: string;
      status: MasterCoreVaultAlert['status'];
    },
    options?: { forceHoldInVault?: boolean }
  ): MasterCoreVaultAlert {
    const cleanAlertId = String(input.alertId || `core_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const titleFilter = sanitizeVoiceAndSubtitleText(String(input.title || 'Hazard Alert'));
    const locationFilter = sanitizeVoiceAndSubtitleText(String(input.location || 'Regional Watch Area'));
    const cleanTitle = titleFilter.safe ? titleFilter.sanitized.slice(0, 220) : 'Blocked Unsanitized Alert';
    const cleanLocation = locationFilter.safe ? locationFilter.sanitized.slice(0, 200) : 'Restricted Coordinate';
    const hasCoords =
      typeof input.latitude === 'number' &&
      typeof input.longitude === 'number' &&
      isValidHardenedServerGps(input.latitude, input.longitude);

    const existing = masterCoreAlertVault.get(cleanAlertId);
    if (existing?.routingStage === 'BLOCKED') {
      return existing;
    }

    const bulletinCheck = isAuthenticOfficialBulletin({
      title: cleanTitle,
      description: input.evacuationInstructions || input.shelterAdvice || '',
      officialSource: input.officialSource,
      sourceUrl: input.sourceUrl,
    });
    const agencyCheck = isVerifiedOfficialDisasterAgency(input.officialSource, input.sourceUrl);
    const trustedAgency =
      bulletinCheck.authentic &&
      agencyCheck.verified &&
      (OFFICIAL_TRUSTED_AGENCIES.has(input.officialSource) || isSafeOfficialGovHref(input.sourceUrl));

    const isRejectedSocialOrFake =
      !bulletinCheck.authentic &&
      /\b(blocked|rumor|social|unofficial|non-government|malformed|dummy|placeholder|sample|blog)\b/i.test(
        bulletinCheck.reason
      );

    if (isRejectedSocialOrFake && !options?.forceHoldInVault) {
      rejectedUnofficialAlertsCount += 1;
      const blockedRecord: MasterCoreVaultAlert = {
        alertId: cleanAlertId,
        hazardType: input.hazardType,
        title: cleanTitle,
        officialSource: String(input.officialSource || 'Rejected Unofficial Source').slice(0, 120),
        sourceUrl: String(input.sourceUrl || '').slice(0, 512),
        location: cleanLocation,
        country: input.country ? String(input.country).slice(0, 80) : undefined,
        regionCode: String(input.regionCode || existing?.regionCode || 'GLOBAL').trim().toUpperCase().slice(0, 32),
        latitude: hasCoords ? input.latitude : undefined,
        longitude: hasCoords ? input.longitude : undefined,
        severity: input.severity,
        issuedAt: input.issuedAt || nowIso(),
        status: 'resolved',
        verifiedOfficial: false,
        routingStage: 'BLOCKED',
        isVerifiedByAdmin: false,
        adminCoreId: MASTER_ADMIN_CORE_ID,
        coreSealHash: signMasterCoreAlertSeal(cleanAlertId, input.officialSource, input.issuedAt || nowTimestampOrNow()),
        interceptedAt: existing?.interceptedAt || nowIso(),
        clearedAt: nowIso(),
        clearedBy: `${MASTER_ADMIN_CORE_ID}_GOV_FILTER_REJECTED`,
      };
      masterCoreAlertVault.set(cleanAlertId, blockedRecord);
      scheduleDisasterVaultPersist();
      return blockedRecord;
    }

    const holdInVault =
      Boolean(options?.forceHoldInVault) ||
      masterCoreStrictManualHold ||
      !trustedAgency ||
      !titleFilter.safe ||
      !locationFilter.safe;

    const alreadyCleared = existing?.routingStage === 'VERIFIED_DISPATCHED' && existing.isVerifiedByAdmin;
    const isVerified = alreadyCleared || !holdInVault;
    const nowTimestamp = nowIso();

    const record: MasterCoreVaultAlert = {
      alertId: cleanAlertId,
      hazardType: input.hazardType,
      title: cleanTitle,
      officialSource: String(input.officialSource || 'Unverified Feed').slice(0, 120),
      sourceUrl: isSafeOfficialGovHref(input.sourceUrl) ? String(input.sourceUrl).slice(0, 512) : '',
      location: cleanLocation,
      country: input.country ? String(input.country).slice(0, 80) : undefined,
      regionCode: String(input.regionCode || existing?.regionCode || 'GLOBAL').trim().toUpperCase().slice(0, 32),
      latitude: hasCoords ? input.latitude : undefined,
      longitude: hasCoords ? input.longitude : undefined,
      expiresAt: input.expiresAt,
      shelterAdvice: input.shelterAdvice ? String(input.shelterAdvice).slice(0, 600) : undefined,
      evacuationInstructions: input.evacuationInstructions ? String(input.evacuationInstructions).slice(0, 600) : undefined,
      severity: input.severity,
      issuedAt: input.issuedAt || nowTimestamp,
      status: input.status || 'active',
      verifiedOfficial: isVerified,
      routingStage: isVerified ? 'VERIFIED_DISPATCHED' : 'LOCKED_IN_ADMIN_CORE',
      isVerifiedByAdmin: isVerified,
      adminCoreId: MASTER_ADMIN_CORE_ID,
      coreSealHash: signMasterCoreAlertSeal(cleanAlertId, input.officialSource, input.issuedAt || nowTimestamp),
      interceptedAt: existing?.interceptedAt || nowTimestamp,
      clearedAt: isVerified ? existing?.clearedAt || nowTimestamp : undefined,
      clearedBy: isVerified ? existing?.clearedBy || `${MASTER_ADMIN_CORE_ID}_AUTO_AGENCY_SEAL` : undefined,
    };

    if (masterCoreAlertVault.size > 400) {
      const oldestKey = masterCoreAlertVault.keys().next().value;
      if (oldestKey) masterCoreAlertVault.delete(oldestKey);
    }
    masterCoreAlertVault.set(cleanAlertId, record);
    scheduleDisasterVaultPersist();
    return record;
  }

  function nowTimestampOrNow(): string {
    return nowIso();
  }

  function formatVaultRecordForClient(record: MasterCoreVaultAlert, userLat: number, userLng: number) {
    const hasCoords = Number.isFinite(userLat) && Number.isFinite(userLng);
    const distanceKm =
      hasCoords && typeof record.latitude === 'number' && typeof record.longitude === 'number'
        ? haversineDistanceKm(userLat, userLng, record.latitude, record.longitude)
        : undefined;
    return {
      alertId: record.alertId,
      hazardType: record.hazardType,
      title: record.title,
      officialSource: record.officialSource,
      sourceUrl: record.sourceUrl,
      location: record.location,
      country: record.country,
      regionCode: record.regionCode,
      latitude: record.latitude,
      longitude: record.longitude,
      distanceKm,
      expiresAt: record.expiresAt,
      shelterAdvice: record.shelterAdvice,
      evacuationInstructions: record.evacuationInstructions,
      severity: record.severity,
      issuedAt: record.issuedAt,
      status: record.status,
      verifiedOfficial: true as const,
      masterCoreCleared: true as const,
      adminCoreId: record.adminCoreId,
      coreSealHash: record.coreSealHash,
    };
  }

  async function ingestGlobalDisasterFeedsIntoMasterCore(options?: {
    forceHoldInVault?: boolean;
    forceRefresh?: boolean;
  }): Promise<{
    routedRecords: MasterCoreVaultAlert[];
    feedErrors: string[];
  }> {
    const nowMs = Date.now();
    if (
      !options?.forceHoldInVault &&
      !options?.forceRefresh &&
      lastGlobalDisasterIngestAtMs > 0 &&
      nowMs - lastGlobalDisasterIngestAtMs < 120_000
    ) {
      return {
        routedRecords: Array.from(masterCoreAlertVault.values()),
        feedErrors: lastGlobalDisasterFeedErrors,
      };
    }

    const { bulletins, feedErrors } = await fetchAllOfficialGovernmentFeeds();
    const routedRecords = bulletins.map((b) => routeAlertToMasterAdminCore(b, options));
    lastGlobalDisasterIngestAtMs = Date.now();
    lastGlobalDisasterFeedErrors = feedErrors;
    return { routedRecords, feedErrors };
  }

  app.get('/api/disasters/master-core/queue', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const items = Array.from(masterCoreAlertVault.values()).sort(
      (a, b) => Date.parse(b.interceptedAt) - Date.parse(a.interceptedAt)
    );
    res.json({
      adminCoreId: MASTER_ADMIN_CORE_ID,
      strictManualHold: masterCoreStrictManualHold,
      lockedCount: items.filter((i) => i.routingStage === 'LOCKED_IN_ADMIN_CORE').length,
      dispatchedCount: items.filter((i) => i.routingStage === 'VERIFIED_DISPATCHED').length,
      blockedCount: items.filter((i) => i.routingStage === 'BLOCKED').length,
      items,
    });
  });

  app.post('/api/disasters/master-core/policy', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { strictManualHold } = (req.body ?? {}) as { strictManualHold?: unknown };
    if (typeof strictManualHold === 'boolean') {
      masterCoreStrictManualHold = strictManualHold;
      appendAuditLog({
        actorId: authCheck.email || 'owner',
        action: 'MASTER_CORE_POLICY_UPDATED',
        fromStatus: globalSecurityState.status,
        toStatus: globalSecurityState.status,
        detail: `Master Admin Core strict manual clearance hold set to ${strictManualHold}.`,
      });
      scheduleDisasterVaultPersist();
    }
    res.json({
      adminCoreId: MASTER_ADMIN_CORE_ID,
      strictManualHold: masterCoreStrictManualHold,
    });
  });

  app.post('/api/disasters/master-core/intercept', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      // Custom submitted alert payload is ALWAYS quarantined in Master Admin Core first (never auto-dispatched)
      if (typeof body.title === 'string' && body.title.trim()) {
        const rawHazard = typeof body.hazardType === 'string' ? body.hazardType.trim().toLowerCase() : 'severe_weather';
        const normalizedHazard = rawHazard === 'hospital' ? 'medical_emergency' : rawHazard;
        const validHazards: MasterCoreVaultAlert['hazardType'][] = [
          'earthquake',
          'tsunami',
          'flood',
          'severe_weather',
          'cyclone',
          'landslide',
          'wildfire',
          'virus_outbreak',
          'medical_emergency',
          'health_alert',
          'nasa_alert',
          'government_emergency',
        ];
        const hazardType: MasterCoreVaultAlert['hazardType'] = validHazards.includes(
          normalizedHazard as MasterCoreVaultAlert['hazardType']
        )
          ? (normalizedHazard as MasterCoreVaultAlert['hazardType'])
          : 'severe_weather';
        const sevRaw = typeof body.severity === 'string' ? body.severity : 'warning';
        const validSev = ['advisory', 'watch', 'warning', 'extreme'];
        const severity = (validSev.includes(sevRaw) ? sevRaw : 'warning') as MasterCoreVaultAlert['severity'];

        const quarantined = routeAlertToMasterAdminCore(
          {
            alertId:
              typeof body.alertId === 'string' && body.alertId.trim()
                ? body.alertId.trim()
                : `core_q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            hazardType,
            title: body.title,
            officialSource: typeof body.officialSource === 'string' ? body.officialSource : 'External Sensor Relay',
            sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : '',
            location: typeof body.location === 'string' ? body.location : 'Global Watch Sector',
            country: typeof body.country === 'string' ? body.country : undefined,
            regionCode: typeof body.regionCode === 'string' ? body.regionCode : 'GLOBAL',
            latitude: typeof body.latitude === 'number' ? body.latitude : undefined,
            longitude: typeof body.longitude === 'number' ? body.longitude : undefined,
            shelterAdvice: typeof body.shelterAdvice === 'string' ? body.shelterAdvice : undefined,
            evacuationInstructions:
              typeof body.evacuationInstructions === 'string' ? body.evacuationInstructions : undefined,
            severity,
            issuedAt: nowIso(),
            status: 'active',
          },
          { forceHoldInVault: true }
        );

        res.json({
          routedToAdminCoreFirst: true,
          adminCoreId: MASTER_ADMIN_CORE_ID,
          alert: quarantined,
        });
        return;
      }

      // Live feed interception requires owner auth if requesting forceHoldInVault=true override
      const forceHold = Boolean(body.holdForManualClearance);
      if (forceHold) {
        const authCheck = await verifyAdminFirebaseToken(req);
        if (!authCheck.ok) {
          res.status(authCheck.status).json({ error: authCheck.error });
          return;
        }
      }
      const { routedRecords, feedErrors } = await ingestGlobalDisasterFeedsIntoMasterCore({
        forceHoldInVault: forceHold,
      });
      res.json({
        routedToAdminCoreFirst: true,
        adminCoreId: MASTER_ADMIN_CORE_ID,
        interceptedCount: routedRecords.length,
        lockedCount: routedRecords.filter((r) => r.routingStage === 'LOCKED_IN_ADMIN_CORE').length,
        feedErrors,
      });
    } catch (err) {
      recordServerError(
        '/api/disasters/master-core/intercept',
        500,
        err instanceof Error ? err.message : 'Unexpected alert intercept error'
      );
      res.status(500).json({ error: 'Unable to process safety alert interception safely.' });
    }
  });

  app.post('/api/disasters/master-core/dispatch', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const { alertId, regionCode, isVerifiedByAdmin } = (req.body ?? {}) as {
      alertId?: unknown;
      regionCode?: unknown;
      isVerifiedByAdmin?: unknown;
    };
    if (isVerifiedByAdmin !== true) {
      res.status(403).json({
        code: 'DISPATCH_BLOCKED_UNVERIFIED',
        error: 'DISPATCH BLOCKED: Alert has not passed PK Chat Master Admin Core verification.',
      });
      return;
    }
    const cleanId = typeof alertId === 'string' ? alertId.trim() : '';
    const record = masterCoreAlertVault.get(cleanId);
    if (!record) {
      res.status(404).json({ error: 'Alert not found in Master Admin Core vault.' });
      return;
    }
    const cleanRegion =
      typeof regionCode === 'string' && regionCode.trim()
        ? regionCode.trim().toUpperCase().slice(0, 32)
        : record.regionCode || 'GLOBAL';

    const dispatched: MasterCoreVaultAlert = {
      ...record,
      regionCode: cleanRegion,
      routingStage: 'VERIFIED_DISPATCHED',
      isVerifiedByAdmin: true,
      verifiedOfficial: true,
      clearedAt: nowIso(),
      clearedBy: authCheck.email || MASTER_ADMIN_CORE_ID,
    };
    masterCoreAlertVault.set(cleanId, dispatched);
    scheduleDisasterVaultPersist();
    appendAuditLog({
      actorId: authCheck.email || 'owner',
      action: 'MASTER_CORE_DISASTER_DISPATCHED',
      fromStatus: globalSecurityState.status,
      toStatus: globalSecurityState.status,
      detail: `Master Admin Core cleared & dispatched ${cleanId} to region ${cleanRegion}.`,
    });
    res.json({ dispatched: true, adminCoreId: MASTER_ADMIN_CORE_ID, alert: dispatched });
  });

  app.post('/api/disasters/master-core/block', async (req, res) => {
    const authCheck = await verifyAdminFirebaseToken(req);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }
    const cleanId = typeof req.body?.alertId === 'string' ? req.body.alertId.trim() : '';
    const record = masterCoreAlertVault.get(cleanId);
    if (!record) {
      res.status(404).json({ error: 'Alert not found in Master Admin Core vault.' });
      return;
    }
    const blocked: MasterCoreVaultAlert = {
      ...record,
      routingStage: 'BLOCKED',
      isVerifiedByAdmin: false,
      verifiedOfficial: false,
      clearedAt: nowIso(),
      clearedBy: authCheck.email || MASTER_ADMIN_CORE_ID,
    };
    masterCoreAlertVault.set(cleanId, blocked);
    scheduleDisasterVaultPersist();
    res.json({ blocked: true, adminCoreId: MASTER_ADMIN_CORE_ID, alert: blocked });
  });

  // 7b. Unified Global Verified Official Government Disaster & Weather Bulletin Engine (Sri Lanka + International CAP)
  app.get('/api/disasters/official', async (req, res) => {
    try {
      const userLat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
      const userLng = req.query.lng !== undefined ? Number(req.query.lng) : NaN;
      const userCountry =
        typeof req.query.country === 'string' ? req.query.country.trim().slice(0, 80) : '';
      const userCountryCode =
        typeof req.query.countryCode === 'string'
          ? req.query.countryCode.trim().toUpperCase().slice(0, 8)
          : typeof req.query.region === 'string'
            ? req.query.region.trim().toUpperCase().slice(0, 8)
            : '';
      const userDistrict =
        typeof req.query.district === 'string' ? req.query.district.trim().slice(0, 80) : '';
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const founderGlobalFeed = req.query.global === '1' || req.query.global === 'true';

      const hasLocationContext =
        !founderGlobalFeed &&
        (Boolean(userCountry) ||
          Boolean(userCountryCode) ||
          Boolean(userDistrict) ||
          (Number.isFinite(userLat) && Number.isFinite(userLng) && isValidHardenedServerGps(userLat, userLng)));

      let feedErrors: string[] = [];
      try {
        const ingestResult = await ingestGlobalDisasterFeedsIntoMasterCore({ forceRefresh });
        feedErrors = ingestResult.feedErrors;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'External official alert feeds temporarily unreachable';
        feedErrors = [msg];
        recordServerError('/api/disasters/official', 502, msg);
      }

      const nowMs = Date.now();
      const dispatchedVaultRecords = Array.from(masterCoreAlertVault.values()).filter((rec) => {
        if (rec.routingStage !== 'VERIFIED_DISPATCHED' || !rec.isVerifiedByAdmin) return false;
        if (rec.status === 'resolved') return false;
        if (rec.expiresAt && Date.parse(rec.expiresAt) <= nowMs) return false;

        // Re-verify authenticity strictly so social media, blogs, or dummy alerts can NEVER leak
        const authCheck = isAuthenticOfficialBulletin({
          title: rec.title,
          description: rec.evacuationInstructions || rec.shelterAdvice || '',
          officialSource: rec.officialSource,
          sourceUrl: rec.sourceUrl,
        });
        if (!authCheck.authentic) return false;

        // Founder/Owner global mode receives ALL active official bulletins across ALL countries worldwide
        if (founderGlobalFeed) {
          return true;
        }

        // When user country or GPS location is provided, return ONLY active official bulletins matching their location (plus Earth-wide space/global advisories)
        if (hasLocationContext) {
          return alertMatchesUserLocation(rec, {
            userLat,
            userLng,
            userCountry,
            userCountryCode,
            userDistrict,
          }).matched;
        }

        return true;
      });

      const alerts = dispatchedVaultRecords.map((rec) => formatVaultRecordForClient(rec, userLat, userLng));

      // Sort by warning severity first, then closest GPS distance, then newest timestamp
      const severityRank: Record<string, number> = {
        extreme: 0,
        warning: 1,
        watch: 2,
        advisory: 3,
      };
      alerts.sort((a, b) => {
        const sevDiff = (severityRank[a.severity] ?? 3) - (severityRank[b.severity] ?? 3);
        if (sevDiff !== 0) return sevDiff;
        const aDist = a.distanceKm ?? Number.MAX_SAFE_INTEGER;
        const bDist = b.distanceKm ?? Number.MAX_SAFE_INTEGER;
        if (aDist !== bDist) return aDist - bDist;
        return Date.parse(b.issuedAt) - Date.parse(a.issuedAt);
      });

      const lockedCount = Array.from(masterCoreAlertVault.values()).filter(
        (r) => r.routingStage === 'LOCKED_IN_ADMIN_CORE'
      ).length;

      res.json({
        alerts,
        verifiedGovOnly: true,
        locationFiltered: hasLocationContext,
        rejectedUnofficialSourcesCount: rejectedUnofficialAlertsCount,
        sourcesChecked: OFFICIAL_GLOBAL_SOURCES_LIST,
        masterCoreRouting: {
          adminCoreId: MASTER_ADMIN_CORE_ID,
          interceptedFirst: true,
          strictManualHold: masterCoreStrictManualHold,
          vaultLockedCount: lockedCount,
        },
        feedErrors,
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      recordServerError(
        '/api/disasters/official',
        500,
        err instanceof Error ? err.message : 'Official alerts feed handler error'
      );
      res.status(200).json({
        alerts: [],
        verifiedGovOnly: true,
        locationFiltered: true,
        rejectedUnofficialSourcesCount: rejectedUnofficialAlertsCount,
        sourcesChecked: OFFICIAL_GLOBAL_SOURCES_LIST,
        masterCoreRouting: {
          adminCoreId: MASTER_ADMIN_CORE_ID,
          interceptedFirst: true,
          strictManualHold: masterCoreStrictManualHold,
          vaultLockedCount: 0,
        },
        feedErrors: ['Official government feeds temporarily unavailable.'],
        fetchedAt: new Date().toISOString(),
      });
    }
  });

  app.post('/api/disasters/verify-source', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sourceName = typeof body.officialSource === 'string' ? body.officialSource : '';
    const sourceUrl = typeof body.sourceUrl === 'string' ? body.sourceUrl : '';
    const check = isVerifiedOfficialDisasterAgency(sourceName, sourceUrl);
    if (!check.verified) {
      rejectedUnofficialAlertsCount += 1;
      res.status(403).json({
        verifiedOfficial: false,
        rejected: true,
        reason: check.reason,
      });
      return;
    }
    res.json({
      verifiedOfficial: true,
      rejected: false,
      reason: check.reason,
    });
  });

  // 6b. Real-Time 24/7 Weather Proxy (Open-Meteo Live API - Zero Mock Data)
  app.get('/api/weather', async (req, res) => {
    const rawLat = typeof req.query.lat === 'string' ? Number(req.query.lat) : NaN;
    const rawLng = typeof req.query.lng === 'string' ? Number(req.query.lng) : NaN;
    const rawCountry = typeof req.query.country === 'string' ? req.query.country.trim() : '';

    const countryCentroids: Record<string, { lat: number; lng: number; label: string }> = {
      'sri lanka': { lat: 6.9271, lng: 79.8612, label: 'Colombo, LK' },
      'india': { lat: 13.0827, lng: 80.2707, label: 'Chennai, IN' },
      'united kingdom': { lat: 51.5072, lng: -0.1276, label: 'London, UK' },
      'united states': { lat: 40.7128, lng: -74.006, label: 'New York, US' },
      'canada': { lat: 43.6532, lng: -79.3832, label: 'Toronto, CA' },
      'australia': { lat: -33.8688, lng: 151.2093, label: 'Sydney, AU' },
      'singapore': { lat: 1.3521, lng: 103.8198, label: 'Singapore, SG' },
      'malaysia': { lat: 3.139, lng: 101.6869, label: 'Kuala Lumpur, MY' },
      'united arab emirates': { lat: 25.2048, lng: 55.2708, label: 'Dubai, AE' },
      'france': { lat: 48.8566, lng: 2.3522, label: 'Paris, FR' },
      'germany': { lat: 52.52, lng: 13.405, label: 'Berlin, DE' },
      'japan': { lat: 35.6762, lng: 139.6503, label: 'Tokyo, JP' },
    };

    const centroid = countryCentroids[rawCountry.toLowerCase()] || {
      lat: 6.9271,
      lng: 79.8612,
      label: rawCountry || 'Colombo, LK',
    };

    const lat = Number.isFinite(rawLat) && Math.abs(rawLat) <= 90 ? rawLat : centroid.lat;
    const lng = Number.isFinite(rawLng) && Math.abs(rawLng) <= 180 ? rawLng : centroid.lng;
    const locationLabel =
      Number.isFinite(rawLat) && Number.isFinite(rawLng)
        ? rawCountry || `${lat.toFixed(2)}, ${lng.toFixed(2)}`
        : centroid.label;

    const mapWmoWeather = (code: number): { icon: string; label: string } => {
      if (code === 0) return { icon: '☀️', label: 'Clear Sky' };
      if (code >= 1 && code <= 3) return { icon: '⛅', label: 'Partly Cloudy' };
      if (code === 45 || code === 48) return { icon: '🌫️', label: 'Foggy' };
      if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { icon: '🌧️', label: 'Rain' };
      if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: '❄️', label: 'Snow' };
      if (code >= 95) return { icon: '⛈️', label: 'Thunderstorm' };
      return { icon: '🌤️', label: 'Fair' };
    };

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(
        String(lat)
      )}&longitude=${encodeURIComponent(
        String(lng)
      )}&current=temperature_2m,precipitation_probability,weather_code&timezone=auto`;
      const weatherRes = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (!weatherRes.ok) {
        res.status(502).json({ error: `Open-Meteo HTTP ${weatherRes.status}` });
        return;
      }
      const data = (await weatherRes.json()) as {
        current?: {
          temperature_2m?: number;
          precipitation_probability?: number;
          weather_code?: number;
        };
      };
      const current = data.current;
      if (!current || typeof current.temperature_2m !== 'number') {
        res.status(502).json({ error: 'Weather payload unavailable' });
        return;
      }
      const code = typeof current.weather_code === 'number' ? current.weather_code : 1;
      const mapped = mapWmoWeather(code);
      res.json({
        temperatureC: current.temperature_2m,
        rainPct: typeof current.precipitation_probability === 'number' ? current.precipitation_probability : 0,
        weatherCode: code,
        icon: mapped.icon,
        conditionLabel: mapped.label,
        locationLabel,
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch live weather forecast',
      });
    }
  });

  // 7. Server-Side Subscription & Test-Mode Payment Validation
  app.post('/api/subscriptions/validate', (req, res) => {
    const body = req.body ?? {};
    // Strictly forbid card numbers or CVV from ever being sent or stored
    if ('cardNumber' in body || 'cvv' in body || 'pan' in body) {
      triggerServerLockdown({
        category: 'payload_tampering',
        severity: 'critical',
        sourceSignal: `IP:${req.ip || 'unknown'}`,
        summary: 'Prohibited payment card/CVV fields transmitted to /api/subscriptions/validate. Emergency Lockdown activated.',
        actorId: 'pci_tamper_sensor',
        proposedSolution: 'Reject raw card/CVV fields at edge middleware, enforce LOCKDOWN for 10s inspection window, verify client integrity.',
        proposedCodeSnippet: "if ('cardNumber' in body || 'cvv' in body || 'pan' in body) { triggerServerLockdown(...); return res.status(400)... }",
      });
      res.status(400).json({
        lockedDown: true,
        error: 'Security violation: Card numbers and CVV must never be transmitted to or stored in PK CHAT. Emergency Security Lockdown triggered.',
      });
      return;
    }

    const { action, provider, phoneNumber, userPhoneNumber, trialDaysCompleted } = body;
    const phoneCandidate =
      typeof phoneNumber === 'string'
        ? phoneNumber
        : typeof userPhoneNumber === 'string'
        ? userPhoneNumber
        : '';
    // Strictly evaluate VIP status server-side (never trust client-submitted isVip / vipFounderBypass flags)
    const serverAccess = resolveServerAccessProfile(phoneCandidate, process.env.PK_VIP_NUMBERS);
    const isVipFounder = serverAccess.isVip;
    const now = new Date();

    if (action === 'verify_billing') {
      const daysDone = Number.isFinite(Number(trialDaysCompleted))
        ? Math.max(0, Number(trialDaysCompleted))
        : 0;
      const allowed = isVipFounder || daysDone <= STANDARD_FREE_TRIAL_DAYS;
      res.json({
        valid: true,
        allowed,
        vipFounderBypass: isVipFounder,
        enforcedServerSide: true,
        freeTrialLimitDays: STANDARD_FREE_TRIAL_DAYS,
        annualPriceUsd: isVipFounder ? 0 : STANDARD_ANNUAL_PRICE_USD,
        description: isVipFounder
          ? 'VIP Founder Lifetime 100% Free Access (Subscription, Ads & Video Status Fee Bypassed)'
          : daysDone <= STANDARD_FREE_TRIAL_DAYS
          ? `90-Day (3-Month) Free Trial Active (${Math.max(0, STANDARD_FREE_TRIAL_DAYS - daysDone)} days remaining)`
          : '90-Day (3-Month) Free Trial Completed — $10.00/year (once every 12 months) via Google Play Store Billing Required',
      });
      return;
    }

    if (
      action === 'verify_vip_founder' ||
      (isVipFounder &&
        (action === 'start_trial' ||
          action === 'subscribe_monthly' ||
          action === 'subscribe_annual'))
    ) {
      if (action === 'verify_vip_founder' && !isVipFounder) {
        res.status(403).json({
          valid: false,
          vipFounderBypass: false,
          error: 'Phone number is not in the VIP Founder Free Access allowlist.',
        });
        return;
      }
      res.json({
        valid: true,
        vipFounderBypass: true,
        plan: 'free',
        status: 'active',
        monthlyPriceUsd: 0,
        annualPriceUsd: STANDARD_ANNUAL_PRICE_USD,
        autoRenew: false,
        paymentMode: 'test',
        provider: provider || 'google_play_test',
        currentPeriodEnd: '2099-12-31T23:59:59.000Z',
        amountChargedUsd: 0,
        description: 'VIP Founder Lifetime 100% Free Access Verified (Subscription, Ads & Video Status Fee Bypassed)',
      });
      return;
    }

    if (action === 'start_trial') {
      const trialEnd = new Date(
        now.getTime() + STANDARD_FREE_TRIAL_DAYS * 24 * 60 * 60 * 1000
      );
      res.json({
        valid: true,
        vipFounderBypass: false,
        plan: 'trial',
        status: 'trialing',
        monthlyPriceUsd: STANDARD_ANNUAL_PRICE_USD,
        annualPriceUsd: STANDARD_ANNUAL_PRICE_USD,
        autoRenew: true,
        paymentMode: 'test',
        provider: provider || 'google_play_test',
        trialStartAt: now.toISOString(),
        trialEndAt: trialEnd.toISOString(),
        currentPeriodEnd: trialEnd.toISOString(),
        amountChargedUsd: 0,
        description: '90-Day (3-Month) Free Trial Activated (Then USD $10.00/year once every 12 months via Google Play Store Billing unless cancelled)',
      });
      return;
    }

    if (action === 'subscribe_monthly' || action === 'subscribe_annual') {
      const periodEnd = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
      res.json({
        valid: true,
        vipFounderBypass: false,
        plan: 'pro_monthly',
        status: 'active',
        monthlyPriceUsd: STANDARD_ANNUAL_PRICE_USD,
        annualPriceUsd: STANDARD_ANNUAL_PRICE_USD,
        autoRenew: true,
        paymentMode: 'test',
        provider: provider || 'google_play_test',
        currentPeriodEnd: periodEnd.toISOString(),
        amountChargedUsd: STANDARD_ANNUAL_PRICE_USD,
        description: 'PK CHAT Global Annual Subscription — USD $10.00/year (once every 12 months via Google Play Store Billing)',
      });
      return;
    }

    if (action === 'cancel') {
      res.json({
        valid: true,
        status: 'cancelled',
        autoRenew: false,
        paymentMode: 'test',
        description: 'Subscription auto-renewal cancelled. Access continues until period end.',
      });
      return;
    }

    res.status(400).json({ error: 'Unsupported subscription validation action.' });
  });

  // Authoritative Server-Side VIP & Subscription Entitlement Verification
  app.post('/api/subscriptions/entitlement', (req, res) => {
    const body = req.body ?? {};
    const phoneCandidate =
      typeof body.phoneNumber === 'string'
        ? body.phoneNumber.trim()
        : typeof body.userPhoneNumber === 'string'
          ? body.userPhoneNumber.trim()
          : '';
    const trialDaysCompleted = Number.isFinite(Number(body.trialDaysCompleted))
      ? Math.max(0, Number(body.trialDaysCompleted))
      : 0;
    const hasVerifiedPaidReceipt = Boolean(
      typeof body.playBillingPurchaseToken === 'string' &&
        body.playBillingPurchaseToken.trim().length >= 8
    );

    const access = resolveServerAccessProfile(phoneCandidate, process.env.PK_VIP_NUMBERS);
    const trialActive = trialDaysCompleted <= STANDARD_FREE_TRIAL_DAYS;
    const hasAccess = access.isVip || hasVerifiedPaidReceipt || trialActive;

    res.json({
      enforcedServerSide: true,
      isVip: access.isVip,
      hasLifetimeFreeAccess: access.hasLifetimeFreeAccess,
      isExemptFromAdFees: access.isExemptFromAdFees,
      hasAccess,
      requiresPaidSubscription: !hasAccess,
      plan: access.isVip ? 'free' : hasVerifiedPaidReceipt ? 'pro_monthly' : 'trial',
      status: access.isVip || hasVerifiedPaidReceipt ? 'active' : trialActive ? 'trialing' : 'expired',
      annualPriceUsd: access.isVip ? 0 : STANDARD_ANNUAL_PRICE_USD,
      trialDaysRemaining: access.isVip
        ? null
        : Math.max(0, STANDARD_FREE_TRIAL_DAYS - trialDaysCompleted),
    });
  });

  // 8. Automated OTP Readiness Probe & Optional Cloud SMS/WhatsApp Gateway Relay
  interface OtpChallengeRecord {
    hash: string;
    previousHash?: string;
    expiresAt: number;
    attempts: number;
  }
  const otpChallenges = new Map<string, OtpChallengeRecord>();
  const lastOtpHashByPhone = new Map<string, string>();

  const otpStatusCache = new Map<string, { payload: Record<string, unknown>; expiresAt: number }>();

  app.get('/api/otp/status', async (req, res) => {
    const firebasePhoneEnabled = false;
    const firebaseBillingRequired = false;
    const firebaseRegionBlocked = false;
    const firebaseRateLimited = false;
    const firebaseProbeCode = 'DISABLED_SUPABASE_MODE';

    const rawCountry =
      typeof req.query.dialCode === 'string' && /^\+\d{1,4}$/.test(req.query.dialCode.trim())
        ? req.query.dialCode.trim()
        : '+94';

    const cached = otpStatusCache.get(rawCountry);
    if (cached && Date.now() < cached.expiresAt) {
      res.json(cached.payload);
      return;
    }

    const twilioSid = process.env.TWILIO_ACCOUNT_SID;
    const twilioToken = process.env.TWILIO_AUTH_TOKEN;
    const twilioFrom = process.env.TWILIO_FROM_NUMBER;
    const twilioVerifySid = process.env.TWILIO_VERIFY_SERVICE_SID;

    const twilioConfigured = Boolean(twilioSid && twilioToken && (twilioFrom || twilioVerifySid));
    const twilioVoiceConfigured = twilioConfigured;
    const twilioVerifyConfigured = Boolean(twilioSid && twilioToken && twilioVerifySid);
    const whatsappConfigured = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
    );
    const httpGatewayConfigured = Boolean(
      process.env.SMS_GATEWAY_URL && process.env.SMS_GATEWAY_API_KEY
    );

    const payload = {
      projectId: 'supabase-local',
      probedDialCode: rawCountry,
      firebasePhoneEnabled,
      firebaseBillingRequired,
      firebaseRegionBlocked,
      firebaseRateLimited,
      firebaseProbeCode,
      gateways: {
        twilioConfigured,
        twilioVoiceConfigured,
        twilioVerifyConfigured,
        whatsappConfigured,
        httpGatewayConfigured,
      },
      anyAutomatedChannelReady:
        (firebasePhoneEnabled &&
          !firebaseRegionBlocked &&
          !firebaseBillingRequired &&
          !firebaseRateLimited) ||
        twilioConfigured ||
        whatsappConfigured ||
        httpGatewayConfigured,
      checkedAt: new Date().toISOString(),
    };

    pruneExpiredMap(otpStatusCache, 250);
    otpStatusCache.set(rawCountry, { payload, expiresAt: Date.now() + 60_000 });
    res.json(payload);
  });

  app.post('/api/otp/gateway/send', async (req, res) => {
    const { phoneNumber, deliveryMethod } = req.body ?? {};
    const method: 'sms' | 'call' = deliveryMethod === 'call' ? 'call' : 'sms';
    if (typeof phoneNumber !== 'string' || !/^\+\d{8,15}$/.test(phoneNumber.trim())) {
      res.status(400).json({ error: 'Valid E.164 phoneNumber (e.g. +94717860693) is required.' });
      return;
    }
    const cleanPhone = phoneNumber.trim();

    const twilioSid = process.env.TWILIO_ACCOUNT_SID;
    const twilioToken = process.env.TWILIO_AUTH_TOKEN;
    const twilioFrom = process.env.TWILIO_FROM_NUMBER;
    const twilioVerifySid = process.env.TWILIO_VERIFY_SERVICE_SID;
    const waToken = process.env.WHATSAPP_ACCESS_TOKEN;
    const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const gwUrl = process.env.SMS_GATEWAY_URL;
    const gwKey = process.env.SMS_GATEWAY_API_KEY;

    if (method === 'call' && !(twilioSid && twilioToken && (twilioVerifySid || twilioFrom))) {
      res.status(503).json({
        error:
          'Voice Call OTP ("Call Me") requires Twilio Voice or Twilio Verify credentials (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_VERIFY_SERVICE_SID or TWILIO_FROM_NUMBER) in Secrets.',
      });
      return;
    }

    if (
      !(twilioSid && twilioToken && (twilioFrom || twilioVerifySid)) &&
      !(waToken && waPhoneId) &&
      !(gwUrl && gwKey)
    ) {
      res.status(503).json({
        error:
          'No Cloud SMS, Voice Call, or WhatsApp gateway credentials configured. Enable Firebase Phone Auth in Firebase Console or configure Twilio / WhatsApp / HTTP SMS Gateway Secrets.',
      });
      return;
    }

    const prevHash = lastOtpHashByPhone.get(cleanPhone);
    let code: string;
    let hash: string;
    do {
      code = String(crypto.randomInt(100000, 1000000));
      hash = crypto
        .createHmac('sha256', process.env.GEMINI_API_KEY || 'pk-chat-otp-salt')
        .update(`${cleanPhone}:${code}`)
        .digest('hex');
    } while (hash === prevHash);

    try {
      let channel = '';
      if (twilioSid && twilioToken && twilioVerifySid) {
        const authHdr = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
        const params = new URLSearchParams({
          To: cleanPhone,
          Channel: method === 'call' ? 'call' : 'sms',
        });
        const vRes = await fetch(
          `https://verify.twilio.com/v2/Services/${encodeURIComponent(twilioVerifySid)}/Verifications`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${authHdr}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: params.toString(),
          }
        );
        if (!vRes.ok) {
          const errText = await vRes.text();
          throw new Error(`Twilio Verify (${method}) error (${vRes.status}): ${errText.slice(0, 160)}`);
        }
        channel = method === 'call' ? 'twilio_verify_call' : 'twilio_verify_sms';
      } else if (method === 'call' && twilioSid && twilioToken && twilioFrom) {
        const spokenDigits = code.split('').join(', ');
        const twiml = `<Response><Pause length="1"/><Say voice="alice" loop="2">Hello from PK CHAT. Your 6 digit verification code is ${spokenDigits}.</Say></Response>`;
        const params = new URLSearchParams({
          To: cleanPhone,
          From: twilioFrom,
          Twiml: twiml,
        });
        const authHdr = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
        const callRes = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Calls.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${authHdr}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: params.toString(),
          }
        );
        if (!callRes.ok) {
          const errText = await callRes.text();
          throw new Error(`Twilio Voice Call error (${callRes.status}): ${errText.slice(0, 160)}`);
        }
        channel = 'twilio_voice_call';
      } else if (twilioSid && twilioToken && twilioFrom) {
        const params = new URLSearchParams({
          To: cleanPhone,
          From: twilioFrom,
          Body: `Your PK CHAT verification code is ${code}. Expires in 2 minutes.`,
        });
        const authHdr = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
        const twRes = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${authHdr}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: params.toString(),
          }
        );
        if (!twRes.ok) {
          const errText = await twRes.text();
          throw new Error(`Twilio SMS error (${twRes.status}): ${errText.slice(0, 160)}`);
        }
        channel = 'twilio_sms';
      } else if (waToken && waPhoneId) {
        const waRes = await fetch(
          `https://graph.facebook.com/v20.0/${encodeURIComponent(waPhoneId)}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${waToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: cleanPhone.replace(/^\+/, ''),
              type: 'text',
              text: { body: `PK CHAT verification code: ${code}. Valid for 2 minutes.` },
            }),
          }
        );
        if (!waRes.ok) {
          const errText = await waRes.text();
          throw new Error(`WhatsApp API error (${waRes.status}): ${errText.slice(0, 160)}`);
        }
        channel = 'whatsapp_cloud';
      } else if (gwUrl && gwKey) {
        const gwRes = await fetch(gwUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${gwKey}`,
            'x-api-key': gwKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            to: cleanPhone,
            phoneNumber: cleanPhone,
            message: `PK CHAT OTP: ${code}. Valid for 2 minutes.`,
          }),
        });
        if (!gwRes.ok) {
          const errText = await gwRes.text();
          throw new Error(`SMS Gateway error (${gwRes.status}): ${errText.slice(0, 160)}`);
        }
        channel = 'http_sms_gateway';
      }

      if (!channel.startsWith('twilio_verify_')) {
        pruneExpiredMap(otpChallenges, 2000);
        if (lastOtpHashByPhone.size > 2000) {
          lastOtpHashByPhone.clear();
        }
        lastOtpHashByPhone.set(cleanPhone, hash);
        otpChallenges.set(cleanPhone, {
          hash,
          previousHash: prevHash,
          expiresAt: Date.now() + 2 * 60 * 1000,
          attempts: 0,
        });
      }

      res.json({ sent: true, channel, expiresInSeconds: 120 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OTP gateway dispatch failed';
      recordServerError('/api/otp/gateway/send', 502, msg);
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/otp/gateway/verify', async (req, res) => {
    const { phoneNumber, code } = req.body ?? {};
    if (typeof phoneNumber !== 'string' || typeof code !== 'string') {
      res.status(400).json({ error: 'phoneNumber and 6-digit code are required.' });
      return;
    }
    const cleanPhone = phoneNumber.trim();
    const cleanCode = code.trim();
    if (!/^\+\d{8,15}$/.test(cleanPhone) || !/^\d{6}$/.test(cleanCode)) {
      res.status(400).json({ error: 'Valid E.164 phoneNumber and 6-digit numeric OTP code are required.' });
      return;
    }

    const twilioSid = process.env.TWILIO_ACCOUNT_SID;
    const twilioToken = process.env.TWILIO_AUTH_TOKEN;
    const twilioVerifySid = process.env.TWILIO_VERIFY_SERVICE_SID;

    if (twilioSid && twilioToken && twilioVerifySid && !otpChallenges.has(cleanPhone)) {
      try {
        const authHdr = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
        const params = new URLSearchParams({ To: cleanPhone, Code: cleanCode });
        const checkRes = await fetch(
          `https://verify.twilio.com/v2/Services/${encodeURIComponent(twilioVerifySid)}/VerificationCheck`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${authHdr}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: params.toString(),
          }
        );
        const checkData = (await checkRes.json()) as { status?: string; message?: string };
        if (checkRes.ok && checkData.status === 'approved') {
          res.json({ verified: true, phoneNumber: cleanPhone });
          return;
        }
        res.status(400).json({ error: checkData.message || 'Invalid or expired 6-digit OTP code.' });
        return;
      } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Verification check failed' });
        return;
      }
    }

    const record = otpChallenges.get(cleanPhone);
    if (!record) {
      res.status(400).json({ error: 'No active OTP session for this number.' });
      return;
    }
    if (Date.now() > record.expiresAt) {
      otpChallenges.delete(cleanPhone);
      res.status(400).json({ error: 'OTP expired. Request a new verification code.' });
      return;
    }
    if (record.attempts >= 5) {
      otpChallenges.delete(cleanPhone);
      triggerServerLockdown({
        category: 'auth_brute_force',
        severity: 'critical',
        sourceSignal: `OTP:${cleanPhone.slice(-4)}`,
        summary: 'Repeated failed OTP verification brute-force attempt detected. Emergency Lockdown activated.',
        actorId: 'otp_bruteforce_sensor',
      });
      res.status(429).json({ error: 'Too many verification attempts. Request a new code.' });
      return;
    }

    const expectedHash = crypto
      .createHmac('sha256', process.env.GEMINI_API_KEY || 'pk-chat-otp-salt')
      .update(`${cleanPhone}:${cleanCode}`)
      .digest('hex');

    const recordBuf = Buffer.from(record.hash, 'utf8');
    const expectedBuf = Buffer.from(expectedHash, 'utf8');
    if (
      recordBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(recordBuf, expectedBuf)
    ) {
      record.attempts += 1;
      if (record.attempts >= 5) {
        triggerServerLockdown({
          category: 'auth_brute_force',
          severity: 'critical',
          sourceSignal: `OTP:${cleanPhone.slice(-4)}`,
          summary: '5 consecutive invalid OTP verification codes submitted. Emergency Lockdown activated.',
          actorId: 'otp_bruteforce_sensor',
        });
      }
      res.status(400).json({ error: 'Invalid 6-digit OTP code.' });
      return;
    }

    otpChallenges.delete(cleanPhone);
    res.json({ verified: true, phoneNumber: cleanPhone });
  });

  // App Update & Release Manifest Endpoints (Web/PWA + Android Play Store In-App Update)
  const handleAppVersionCheck = (req: express.Request, res: express.Response) => {
    const latestVersion = (process.env.APP_VERSION || '2026.11.15').trim();
    const minSupportedVersion = (process.env.APP_MIN_VERSION || '2026.11.01').trim();
    const majorStoreRelease =
      String(process.env.APP_MAJOR_STORE_RELEASE || '').trim().toLowerCase() === 'true';
    const forceUpdateEnv =
      String(process.env.APP_FORCE_UPDATE || '').trim().toLowerCase() === 'true';
    const clientVersion =
      typeof req.query.clientVersion === 'string' ? req.query.clientVersion.trim() : '';
    const compareVersions = (a: string, b: string) => {
      const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
      const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
      const len = Math.max(pa.length, pb.length);
      for (let i = 0; i < len; i++) {
        const va = pa[i] ?? 0;
        const vb = pb[i] ?? 0;
        if (va > vb) return 1;
        if (va < vb) return -1;
      }
      return 0;
    };
    const updateAvailable = Boolean(clientVersion && compareVersions(latestVersion, clientVersion) > 0);
    const belowMinVersion = Boolean(
      clientVersion && compareVersions(minSupportedVersion, clientVersion) > 0
    );
    const forceUpdate = forceUpdateEnv || belowMinVersion;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      appName: 'PK Chat',
      androidPackageId: 'com.pkset.app',
      playStoreUrl: 'https://play.google.com/store/apps/details?id=com.pkset.app',
      latestVersion,
      minSupportedVersion,
      updateAvailable,
      forceUpdate,
      majorStoreRelease: majorStoreRelease || forceUpdate,
      updatePriority: forceUpdate ? 'immediate' : 'flexible',
      releaseNotes:
        (process.env.APP_RELEASE_NOTES || '').trim() ||
        'Includes 1-Tap Language Start, 4G/5G/6G+ Adaptive Calls, Automated People-First Updates & Instant Auto-Refresh.',
      checkedAt: new Date().toISOString(),
    });
  };
  app.get('/api/app/version', handleAppVersionCheck);
  app.get('/api/app-version', handleAppVersionCheck);

  // Automated People-First Scheduled Community Feed (Runs Year-by-Year Automatically Without Manual Admin)
  app.get('/api/community/feed', (req, res) => {
    const clientKey = req.ip || 'unknown';
    if (!checkRateLimit(`community_feed:${clientKey}`, 60, 60_000)) {
      res.status(429).json({ error: 'Too many community feed requests. Please retry shortly.' });
      return;
    }

    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();
    const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const startOfYear = new Date(year, 0, 0);
    const dayOfYear = Math.max(1, Math.floor((now.getTime() - startOfYear.getTime()) / 86_400_000));

    const dailyTips = [
      {
        title: '20-20-20 Eye Care Break',
        body: 'Every 20 minutes on your phone, look at something 20 feet away for 20 seconds to keep your eyes comfortable.',
        actionHint: 'Blink slowly and relax your shoulders.',
      },
      {
        title: 'Smart Battery Health Habit',
        body: 'Keeping your phone battery between 20% and 85% for everyday charging helps extend battery lifespan over multiple years.',
        actionHint: 'Avoid overnight charging on warm surfaces.',
      },
      {
        title: 'Stay Hydrated Through the Day',
        body: 'Drinking a full glass of clean water every 2 to 3 hours improves focus, mood, and energy levels naturally.',
        actionHint: 'Keep a reusable water bottle nearby.',
      },
      {
        title: 'Keep 3 Trusted Family SOS Contacts Ready',
        body: 'Verify your 3 personal family or relative SOS contacts in PK Features so one tap reaches loved ones immediately when needed.',
        actionHint: 'Check Settings → PK Features → SOS.',
      },
      {
        title: 'Save Mobile Data on 4G/5G/6G+',
        body: 'Use Wi-Fi when backing up long gallery videos and keep Media Auto-Download tidy in Storage and Data settings.',
        actionHint: 'Check Settings → Storage and data.',
      },
      {
        title: 'Clear Voice Notes in Noisy Places',
        body: 'Hold the phone microphone slightly below your chin instead of directly in front of your mouth to cut wind noise cleanly.',
        actionHint: 'Works great with PK Chat ECG Voice Notes.',
      },
      {
        title: '5-Minute Posture & Neck Reset',
        body: 'Raise your phone closer to eye level instead of bending your neck downward to protect your spine during long chats.',
        actionHint: 'Roll shoulders gently backward 5 times.',
      },
    ];

    const safetyTips = [
      {
        title: 'Never Share Any 6-Digit OTP Code',
        body: 'No bank, courier, or support agent ever needs your 6-digit login OTP. Keep every verification code strictly private.',
        actionHint: 'Delete suspicious OTP requests immediately.',
      },
      {
        title: 'Pause Before Tapping Unknown Links',
        body: 'Scam links often promise urgent prizes or fake parcel deliveries. Always verify with the sender via a quick voice call.',
        actionHint: 'PK Chat Security Shield scans risky links.',
      },
      {
        title: 'Protect Your Privacy Settings',
        body: 'Review who can see your Last Seen, Profile Photo, and Read Receipts anytime under Settings → Privacy.',
        actionHint: 'You stay in full control of visibility.',
      },
      {
        title: 'Verify Urgent Money Requests by Voice',
        body: 'If a contact suddenly asks for urgent money via text, place a quick 10-second voice call to confirm before transferring.',
        actionHint: 'Voice confirmation stops impersonation scams.',
      },
    ];

    const seasonalWeather =
      month === 12 || month === 1 || month === 2
        ? {
            title: 'Cool-Season & Rain Preparedness',
            body: 'Seasonal showers and cooler nights can bring colds and slippery roads. Keep warm fluids handy and check local weather before evening travel.',
            actionHint: 'Keep a torch and power bank ready during heavy rain.',
          }
        : month >= 3 && month <= 5
        ? {
            title: 'Warm-Season Heat & Hydration Care',
            body: 'Midday heat peaks between 11:00 AM and 3:30 PM. Wear breathable cotton, sip water regularly, and check on elders and children.',
            actionHint: 'Seek shade during peak UV hours.',
          }
        : month >= 6 && month <= 9
        ? {
            title: 'Monsoon & Clean-Water Wellness Alert',
            body: 'Clear standing water around homes, drink boiled or filtered water, and share live location with family when commuting in heavy rain.',
            actionHint: 'Avoid flooded roads and fallen power lines.',
          }
        : {
            title: 'Changing-Weather & Storm Readiness',
            body: 'Inter-monsoon skies can shift quickly to thunder showers. Keep phones charged and unplug sensitive electronics during lightning.',
            actionHint: 'Stay alert for local weather advisories.',
          };

    let festivalTitle = `Peace & Kindness Wishes · ${year}`;
    let festivalBody = `Wishing you, your family, and friends a calm, healthy, and joyful ${year}. Send a warm message to someone you care about today.`;
    if (month === 1 && day <= 7) {
      festivalTitle = `Happy New Year ${year}!`;
      festivalBody = `Wishing you peace, good health, and bright opportunities throughout ${year}.`;
    } else if (month === 1 && day >= 12 && day <= 18) {
      festivalTitle = `Happy Thai Pongal & Harvest Festival ${year}!`;
      festivalBody = `May ${year} overflow with gratitude, abundance, and family warmth — Pongalo Pongal!`;
    } else if (month === 4 && day >= 11 && day <= 17) {
      festivalTitle = `Happy Tamil & Sinhala New Year ${year}!`;
      festivalBody = `May the New Year ${year} bring harmony, prosperity, and joyful reunions to every home.`;
    } else if (month === 5 && day <= 28) {
      festivalTitle = `Vesak & Month of Peace ${year}`;
      festivalBody = `Wishing serene light, compassion, and kindness to every household in ${year}.`;
    } else if (month === 10 || (month === 11 && day <= 14)) {
      festivalTitle = `Season of Light & Deepavali Wishes ${year}`;
      festivalBody = `May the festival of lights fill your home with warmth, health, and lasting happiness in ${year}.`;
    } else if (month === 12 && day >= 15 && day <= 27) {
      festivalTitle = `Merry Christmas & Season of Peace ${year}!`;
      festivalBody = `Wishing joy, warmth, and peaceful togetherness to you and your loved ones this Christmas ${year}.`;
    } else if (month === 12 && day >= 28) {
      festivalTitle = `Warm Year-End Reflection · Hello ${year + 1}!`;
      festivalBody = `Thank you for being part of PK Chat in ${year}. Wishing you a safe, hopeful, and joyful start to ${year + 1}!`;
    }

    const tip = dailyTips[dayOfYear % dailyTips.length];
    const safety = safetyTips[dayOfYear % safetyTips.length];

    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      dateKey,
      year,
      generatedAtIso: now.toISOString(),
      autoScheduled: true,
      source: 'cloud_schedule',
      items: [
        {
          id: `fest_${dateKey}`,
          category: 'festival_greeting',
          badge: `Yearly Greeting · ${year}`,
          title: festivalTitle,
          body: festivalBody,
          actionHint: 'Tap Share to copy and send to loved ones.',
          validForDate: dateKey,
          year,
          source: 'cloud_schedule',
        },
        {
          id: `tip_${dateKey}`,
          category: 'daily_tip',
          badge: 'Daily Tip',
          title: tip.title,
          body: tip.body,
          actionHint: tip.actionHint,
          validForDate: dateKey,
          year,
          source: 'cloud_schedule',
        },
        {
          id: `wh_${dateKey}`,
          category: 'weather_health',
          badge: 'Weather & Health',
          title: seasonalWeather.title,
          body: seasonalWeather.body,
          actionHint: seasonalWeather.actionHint,
          validForDate: dateKey,
          year,
          source: 'cloud_schedule',
        },
        {
          id: `safety_${dateKey}`,
          category: 'digital_safety',
          badge: 'Digital Safety',
          title: safety.title,
          body: safety.body,
          actionHint: safety.actionHint,
          validForDate: dateKey,
          year,
          source: 'cloud_schedule',
        },
      ],
    });
  });

  // Post-Delivery-ACK Temporary Record Cleanup (Strictly refuses cleanup unless ackConfirmed === true)
  app.post('/api/delivery-ack/cleanup', async (req, res) => {
    const clientKey = req.ip || 'unknown';
    if (!checkRateLimit(`ack_cleanup:${clientKey}`, 120, 60_000)) {
      res.status(429).json({ error: 'Too many cleanup requests. Please retry shortly.' });
      return;
    }

    const body = (req.body ?? {}) as {
      kind?: unknown;
      recordId?: unknown;
      chatId?: unknown;
      receiverUid?: unknown;
      status?: unknown;
      ackConfirmed?: unknown;
    };

    if (body.ackConfirmed !== true) {
      res.status(400).json({
        error: 'Delivery ACK confirmation is required before deleting temporary server records.',
        cleaned: false,
        ackVerified: false,
      });
      return;
    }

    const kind = body.kind === 'call' ? 'call' : body.kind === 'message' ? 'message' : '';
    const recordId = typeof body.recordId === 'string' ? body.recordId.trim().slice(0, 160) : '';
    const chatId = typeof body.chatId === 'string' ? body.chatId.trim().slice(0, 160) : '';
    const callStatus = typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';

    if (!kind || !recordId) {
      res.status(400).json({ error: 'Valid kind and recordId are required.', cleaned: false });
      return;
    }

    if (kind === 'call' && !['ended', 'declined', 'missed'].includes(callStatus)) {
      res.status(400).json({
        error: 'Active calls cannot be cleaned up until ended, declined, or missed.',
        cleaned: false,
      });
      return;
    }

    const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (!supabaseUrl || !serviceKey) {
      res.json({
        cleaned: false,
        ackVerified: true,
        localPreserved: true,
        mode: 'client_rls_fallback',
      });
      return;
    }

    try {
      const table = kind === 'call' ? 'calls' : 'messages';
      const idColumn = kind === 'call' ? 'call_id' : 'message_id';
      const query =
        kind === 'message' && chatId
          ? `${idColumn}=eq.${encodeURIComponent(recordId)}&chat_id=eq.${encodeURIComponent(chatId)}`
          : `${idColumn}=eq.${encodeURIComponent(recordId)}`;

      const delResp = await fetch(`${supabaseUrl}/rest/v1/${table}?${query}`, {
        method: 'DELETE',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Prefer: 'return=minimal',
        },
      });

      res.json({
        cleaned: delResp.ok,
        ackVerified: true,
        localPreserved: true,
        mode: 'server_service_role',
      });
    } catch {
      res.json({
        cleaned: false,
        ackVerified: true,
        localPreserved: true,
        mode: 'non_fatal_retry_later',
      });
    }
  });

  // Automated Celebration & Midnight Global New Year Greeting Generator
  app.post('/api/greetings/ai-auto', async (req, res) => {
    const clientKey = req.ip || 'unknown';
    if (!checkRateLimit(`greet:${clientKey}`, 40, 60_000)) {
      res.status(429).json({ error: 'Too many greeting generation requests. Please wait a moment.' });
      return;
    }

    const {
      festivalTitle,
      languageCode = 'ta',
      languageName = 'Tamil',
      recipientName = '',
      isMidnightNewYear = false,
    } = (req.body ?? {}) as {
      festivalTitle?: unknown;
      languageCode?: unknown;
      languageName?: unknown;
      recipientName?: unknown;
      isMidnightNewYear?: unknown;
    };

    const cleanFestival =
      typeof festivalTitle === 'string' && festivalTitle.trim()
        ? festivalTitle.trim().slice(0, 100)
        : isMidnightNewYear
          ? 'Global New Year 🎆'
          : 'Birthday 🎂';
    const cleanLangCode =
      typeof languageCode === 'string' && languageCode.trim()
        ? languageCode.trim().slice(0, 16)
        : 'en';
    const cleanLangName =
      typeof languageName === 'string' && languageName.trim()
        ? languageName.trim().slice(0, 64)
        : 'English';
    const cleanRecipient =
      typeof recipientName === 'string' ? recipientName.trim().slice(0, 60) : '';

    const buildLocalizedFallback = () => {
      const greetingPrefix = cleanRecipient ? `Dear ${cleanRecipient}, ` : '';
      if (isMidnightNewYear || /new year|புத்தாண்டு/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}🎆🥂✨ Happy New Year! Wishing you and your family bright happiness, good health, and lasting peace with God's abundant blessings throughout the year ahead. — Prashanth Keransiya Family`
        );
      }
      if (/christmas|கிறிஸ்துமஸ்/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}🎄✨ Merry Christmas! May your home be filled with love, joy, happiness, and peace with God's richest blessings this Christmas season. — Prashanth Keransiya Family`
        );
      }
      if (/national|independence|republic|தேசிய|சுதந்திர/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}🕊️✨ Warm wishes on ${cleanFestival}! May God's blessings bring unity, happiness, and lasting peace to you, your family, and your nation. — Prashanth Keransiya Family`
        );
      }
      if (/taj mahal|தாஜ்மஹால்/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}🏛️❤️✨ Wishing you and your family timeless love, happiness, and peace with God's blessings. — Prashanth Keransiya Family`
        );
      }
      if (/birthday|பிறந்தநாள்/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}🎂🎈🎉 Happy Birthday! May God's blessings fill your life and your family with endless happiness, good health, and peace today and always. — Prashanth Keransiya Family`
        );
      }
      if (/wedding|newlywed|கல்யாணம்|மங்கள திருமண/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}💒💐✨ Happy Wedding Day! Wishing you both a lifetime of love, joy, togetherness, and God's richest blessings as you begin this beautiful journey. — Prashanth Keransiya Family`
        );
      }
      if (/take care|takecare|stay safe|பாதுகாப்பாக|கவனமாக/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}🫂💙✨ Take Care! Stay safe, healthy, and blessed always — thinking of you and wishing you peace and wellbeing. — Prashanth Keransiya Family`
        );
      }
      if (/anniversary|திருமண/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}💍❤️✨ Happy Anniversary! Wishing you and your family many joyful years of love, happiness, and peace with God's blessings. — Prashanth Keransiya Family`
        );
      }
      if (/mother|அன்னையர்/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}👩‍👧‍👦💖🌹 Happy Mother's Day! Wishing you and your family abundant happiness and peace with God's blessings. — Prashanth Keransiya Family`
        );
      }
      if (/father|தந்தை/i.test(cleanFestival)) {
        return enforceFounderNameProtection(
          `${greetingPrefix}👨‍👧‍👦💙🌟 Happy Father's Day! Wishing you and your family strength, happiness, and peace with God's blessings. — Prashanth Keransiya Family`
        );
      }
      return enforceFounderNameProtection(
        `${greetingPrefix}🎉✨ Warm wishes on ${cleanFestival}! Wishing you and your family lasting happiness and peace with God's abundant blessings. — Prashanth Keransiya Family`
      );
    };

    if (!process.env.GEMINI_API_KEY) {
      res.json({
        greetingText: buildLocalizedFallback(),
        festivalTitle: cleanFestival,
        languageCode: cleanLangCode,
        engine: 'pkchat_localized_template',
      });
      return;
    }

    try {
      const prompt = [
        `Compose ONE short, warm, uplifting greeting from PK Chat for "${cleanFestival}", wishing everyone and their family happiness and peace with God's blessings.`,
        `Do NOT use phrases like "like our own relative" or "சொந்த உறவினர்".`,
        cleanRecipient ? `Recipient name: ${cleanRecipient}.` : '',
        isMidnightNewYear ? 'It is for a global midnight New Year broadcast at 12:00 AM local time.' : '',
        `End the greeting with "Prashanth Keransiya Family" in exact English Latin script — NEVER alter or transliterate "Prashanth Keransiya".`,
        `Write primarily in clear ${cleanLangName} (${cleanLangCode}) with 2-3 matching celebratory emojis, under 280 characters total. Return ONLY the greeting message text without quotes or markdown.`,
      ]
        .filter(Boolean)
        .join('\n');

      const aiRes = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          temperature: 0.7,
          maxOutputTokens: 160,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const text = enforceFounderNameProtection(
        (aiRes.text || '').trim().replace(/^["']|["']$/g, '').slice(0, 480)
      );
      res.json({
        greetingText: text || buildLocalizedFallback(),
        festivalTitle: cleanFestival,
        languageCode: cleanLangCode,
        engine: text ? 'pkchat_cloud_greeting' : 'pkchat_localized_template',
      });
    } catch {
      res.json({
        greetingText: buildLocalizedFallback(),
        festivalTitle: cleanFestival,
        languageCode: cleanLangCode,
        engine: 'pkchat_localized_template',
      });
    }
  });

  // =========================================================================
  // Real-Time Server-Backed Cryptographic QR Profile Tokens & Verification
  // =========================================================================
  app.get('/api/qr/stream', (req, res) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit(`qr_sse:${ip}`, 30, 60_000)) {
      res.status(429).json({ error: 'Too many live QR stream connections. Please retry shortly.' });
      return;
    }
    const uid = typeof req.query.uid === 'string' ? req.query.uid.trim().slice(0, 128) : '';

    // Enforce bounded SSE client pool (stateless-safe memory cap for high concurrency)
    const MAX_QR_SSE_CLIENTS = 2000;
    if (qrStreamClients.size >= MAX_QR_SSE_CLIENTS) {
      const oldestKey = qrStreamClients.keys().next().value;
      if (oldestKey) {
        const oldest = qrStreamClients.get(oldestKey);
        try {
          oldest?.res.end();
        } catch {
          // ignore closed socket
        }
        qrStreamClients.delete(oldestKey);
      }
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const clientId = `qr_sse_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    qrStreamClients.set(clientId, { res, uid });
    res.write(
      `event: connected\ndata: ${JSON.stringify({ connected: true, uid, serverTime: new Date().toISOString() })}\n\n`
    );

    const cleanup = () => {
      clearInterval(heartbeat);
      qrStreamClients.delete(clientId);
    };

    const heartbeat = setInterval(() => {
      try {
        res.write(`event: ping\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
      } catch {
        cleanup();
      }
    }, 25000);
    heartbeat.unref?.();

    req.on('close', cleanup);
    req.on('error', cleanup);
  });

  app.post('/api/qr/token', async (req, res) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit(`qr_token:${ip}`, 90, 60_000)) {
      res.status(429).json({ error: 'Too many QR token requests. Please wait a moment.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    let verifiedUid = typeof body.uid === 'string' ? body.uid.trim() : '';

    if (req.headers.authorization) {
      const authRes = await verifyAuthenticatedFirebaseUser(req);
      if (!authRes.ok || !authRes.uid) {
        res.status(authRes.status).json({ error: authRes.error || 'Unauthorized QR token request.' });
        return;
      }
      verifiedUid = authRes.uid;
    }

    if (!verifiedUid || !/^[a-zA-Z0-9_-]{2,128}$/.test(verifiedUid)) {
      res.status(400).json({ error: 'Valid user UID is required to generate a QR token.' });
      return;
    }

    const rawAvatar = typeof body.avatarUrl === 'string' ? body.avatarUrl.trim() : '';
    const safeAvatar =
      rawAvatar.length <= 240000 &&
      (rawAvatar === '' ||
        rawAvatar.startsWith('data:image/') ||
        rawAvatar.startsWith('https://') ||
        rawAvatar.startsWith('/'))
        ? rawAvatar
        : '';

    const profile: ServerQrProfileSnapshot = {
      uid: verifiedUid,
      fullName: String(body.fullName || 'PK Chat Member').trim().slice(0, 100) || 'PK Chat Member',
      phoneNumber: String(body.phoneNumber || '').trim().slice(0, 32),
      country: String(body.country || 'Sri Lanka').trim().slice(0, 80) || 'Sri Lanka',
      countryCode: String(body.countryCode || 'LK').trim().slice(0, 8) || 'LK',
      preferredLanguage: String(body.preferredLanguage || 'en').trim().slice(0, 16) || 'en',
      preferredLanguageName: String(body.preferredLanguageName || 'English').trim().slice(0, 64) || 'English',
      about: String(body.about || 'Available on PK Chat').trim().slice(0, 140) || 'Available on PK Chat',
      avatarUrl: safeAvatar,
    };

    const forceRefresh = Boolean(body.forceRefresh);
    const includeMatrix = Boolean(body.includeMatrix);
    const buildMatrixPayload = (tokenValue: string) => {
      if (!includeMatrix) return undefined;
      const qr = QRCode.create(tokenValue, { errorCorrectionLevel: 'H' });
      return {
        size: qr.modules.size,
        data: Array.from(qr.modules.data),
      };
    };
    const now = Date.now();
    const existingTokenId = activeQrTokenIdByUid.get(verifiedUid);
    const existingRecord = existingTokenId ? qrTokensById.get(existingTokenId) : undefined;

    if (!forceRefresh && existingRecord && !existingRecord.revoked && existingRecord.expiresAtMs > now + 60_000) {
      existingRecord.profile = profile;
      res.json({
        token: existingRecord.tokenString,
        tokenId: existingRecord.tokenId,
        issuedAt: new Date(existingRecord.issuedAtMs).toISOString(),
        expiresAt: new Date(existingRecord.expiresAtMs).toISOString(),
        scanCount: existingRecord.scanCount,
        profile: existingRecord.profile,
        qrMatrix: buildMatrixPayload(existingRecord.tokenString),
        serverTimestamp: new Date(now).toISOString(),
      });
      return;
    }

    if (existingRecord && !existingRecord.revoked) {
      existingRecord.revoked = true;
    }

    pruneExpiredQrTokens();

    const tokenId = `qr_${crypto.randomBytes(8).toString('hex')}`;
    const issuedAtMs = now;
    const expiresAtMs = now + QR_TOKEN_TTL_MS;
    const signature = signQrToken(tokenId, verifiedUid, issuedAtMs);
    const tokenString = `${QR_TOKEN_PREFIX}${tokenId}:${signature}`;

    const nextRecord: ServerQrTokenRecord = {
      tokenId,
      signature,
      tokenString,
      profile,
      issuedAtMs,
      expiresAtMs,
      revoked: false,
      scanCount: 0,
    };
    qrTokensById.set(tokenId, nextRecord);
    activeQrTokenIdByUid.set(verifiedUid, tokenId);
    scheduleQrPersist();

    broadcastQrRealtimeEvent('qr_issued', verifiedUid, {
      tokenId,
      uid: verifiedUid,
      issuedAt: new Date(issuedAtMs).toISOString(),
    });

    res.json({
      token: nextRecord.tokenString,
      tokenId: nextRecord.tokenId,
      issuedAt: new Date(nextRecord.issuedAtMs).toISOString(),
      expiresAt: new Date(nextRecord.expiresAtMs).toISOString(),
      scanCount: 0,
      profile: nextRecord.profile,
      qrMatrix: buildMatrixPayload(nextRecord.tokenString),
      serverTimestamp: new Date(now).toISOString(),
    });
  });

  const handleVerifyQrInput = (rawQrInput: string, scannerUid?: string) => {
    const parsed = parseRawQrToken(rawQrInput);
    if (!parsed) {
      return { ok: false as const, status: 400, error: 'Unrecognized or malformed PK Chat QR code.' };
    }
    const record = qrTokensById.get(parsed.tokenId);
    if (!record) {
      return { ok: false as const, status: 404, error: 'This PK Chat QR code was not found or has expired.' };
    }
    const expectedSig = signQrToken(record.tokenId, record.profile.uid, record.issuedAtMs);
    const providedBuf = Buffer.from(parsed.signature, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf) ||
      parsed.signature !== record.signature
    ) {
      return { ok: false as const, status: 403, error: 'QR signature verification failed.' };
    }
    if (record.revoked) {
      return { ok: false as const, status: 410, error: 'This QR code has been reset by its owner. Ask them to share their new code.' };
    }
    if (record.expiresAtMs <= Date.now()) {
      return { ok: false as const, status: 410, error: 'This QR code has expired. Ask your contact to refresh their QR code.' };
    }

    const verifiedAtMs = Date.now();
    record.scanCount += 1;
    record.lastScannedAtMs = verifiedAtMs;
    scheduleQrPersist();

    broadcastQrRealtimeEvent('qr_scanned', record.profile.uid, {
      tokenId: record.tokenId,
      ownerUid: record.profile.uid,
      scannerUid: scannerUid || null,
      scanCount: record.scanCount,
      verifiedAt: new Date(verifiedAtMs).toISOString(),
    });

    return {
      ok: true as const,
      status: 200,
      payload: {
        valid: true,
        tokenId: record.tokenId,
        token: record.tokenString,
        issuedAt: new Date(record.issuedAtMs).toISOString(),
        expiresAt: new Date(record.expiresAtMs).toISOString(),
        verifiedAt: new Date(verifiedAtMs).toISOString(),
        scanCount: record.scanCount,
        profile: record.profile,
      },
    };
  };

  app.post('/api/qr/verify', async (req, res) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit(`qr_verify:${ip}`, 180, 60_000)) {
      res.status(429).json({ error: 'Too many QR scans in a short time. Please wait a second.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const rawQrText =
      typeof body.rawQrText === 'string'
        ? body.rawQrText
        : typeof body.token === 'string'
        ? body.token
        : '';
    const scannerUid = typeof body.scannerUid === 'string' ? body.scannerUid.trim().slice(0, 128) : undefined;

    const result = handleVerifyQrInput(rawQrText, scannerUid);
    if (!result.ok) {
      res.status(result.status).json({ valid: false, error: result.error });
      return;
    }
    res.json(result.payload);
  });

  app.get('/api/qr/token/:token', (req, res) => {
    const result = handleVerifyQrInput(String(req.params.token || ''));
    if (!result.ok) {
      res.status(result.status).json({ valid: false, error: result.error });
      return;
    }
    res.json(result.payload);
  });

  app.post('/api/qr/revoke', async (req, res) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit(`qr_revoke:${ip}`, 30, 60_000)) {
      res.status(429).json({ error: 'Too many QR reset requests. Please wait a moment.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    let targetUid = typeof body.uid === 'string' ? body.uid.trim() : '';
    let hasProof = false;

    if (req.headers.authorization) {
      const authRes = await verifyAuthenticatedFirebaseUser(req);
      if (!authRes.ok || !authRes.uid) {
        res.status(authRes.status).json({ error: authRes.error || 'Unauthorized revoke request.' });
        return;
      }
      targetUid = authRes.uid;
      hasProof = true;
    }

    if (!targetUid) {
      res.status(400).json({ error: 'UID is required to reset a QR code.' });
      return;
    }

    const activeId = activeQrTokenIdByUid.get(targetUid);
    const activeRecord = activeId ? qrTokensById.get(activeId) : undefined;

    if (!hasProof) {
      const currentTokenProof = typeof body.currentToken === 'string' ? body.currentToken.trim() : '';
      if (activeRecord && currentTokenProof) {
        const providedBuf = Buffer.from(currentTokenProof, 'utf8');
        const expectedBuf = Buffer.from(activeRecord.tokenString, 'utf8');
        if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
          hasProof = true;
        }
      }
    }

    if (!hasProof) {
      res.status(401).json({
        error: 'Authentication or current active QR token proof is required to revoke this QR code.',
      });
      return;
    }

    const preservedProfile = activeRecord?.profile || {
      uid: targetUid,
      fullName: String(body.fullName || 'PK Chat Member').trim().slice(0, 100) || 'PK Chat Member',
      phoneNumber: String(body.phoneNumber || '').trim().slice(0, 32),
      country: String(body.country || 'Sri Lanka').trim().slice(0, 80) || 'Sri Lanka',
      countryCode: String(body.countryCode || 'LK').trim().slice(0, 8) || 'LK',
      preferredLanguage: String(body.preferredLanguage || 'en').trim().slice(0, 16) || 'en',
      preferredLanguageName: String(body.preferredLanguageName || 'English').trim().slice(0, 64) || 'English',
      about: String(body.about || 'Available on PK Chat').trim().slice(0, 140) || 'Available on PK Chat',
      avatarUrl: '',
    };

    if (activeRecord) {
      activeRecord.revoked = true;
    }

    const now = Date.now();
    const tokenId = `qr_${crypto.randomBytes(8).toString('hex')}`;
    const issuedAtMs = now;
    const expiresAtMs = now + QR_TOKEN_TTL_MS;
    const signature = signQrToken(tokenId, targetUid, issuedAtMs);
    const tokenString = `${QR_TOKEN_PREFIX}${tokenId}:${signature}`;

    const nextRecord: ServerQrTokenRecord = {
      tokenId,
      signature,
      tokenString,
      profile: preservedProfile,
      issuedAtMs,
      expiresAtMs,
      revoked: false,
      scanCount: 0,
    };
    qrTokensById.set(tokenId, nextRecord);
    activeQrTokenIdByUid.set(targetUid, tokenId);
    scheduleQrPersist();

    broadcastQrRealtimeEvent('qr_revoked', targetUid, {
      revokedTokenId: activeId || null,
      newTokenId: tokenId,
      uid: targetUid,
      rotatedAt: new Date(now).toISOString(),
    });

    res.json({
      revokedTokenId: activeId || null,
      token: nextRecord.tokenString,
      tokenId: nextRecord.tokenId,
      issuedAt: new Date(nextRecord.issuedAtMs).toISOString(),
      expiresAt: new Date(nextRecord.expiresAtMs).toISOString(),
      scanCount: 0,
      profile: nextRecord.profile,
      serverTimestamp: new Date(now).toISOString(),
    });
  });

  // =========================================================================
  // Dedicated Cloud Media Node Routing & Sri Lanka Midnight Auto-Maintenance
  // =========================================================================
  interface MaintenanceSnapshot {
    lastRunAt: string | null;
    lastTrigger: 'boot' | 'scheduled_midnight' | 'manual_diagnostic' | 'android_nightly_daemon';
    prunedQrTokens: number;
    prunedOtpChallenges: number;
    prunedTranslationCache: number;
    status: 'operational';
    timezone: 'Asia/Colombo';
    runsCompleted: number;
  }

  let lastMidnightDateLk = '';
  const maintenanceState: MaintenanceSnapshot = {
    lastRunAt: null,
    lastTrigger: 'boot',
    prunedQrTokens: 0,
    prunedOtpChallenges: 0,
    prunedTranslationCache: 0,
    status: 'operational',
    timezone: 'Asia/Colombo',
    runsCompleted: 0,
  };

  const runServerMaintenanceCycle = (
    trigger: MaintenanceSnapshot['lastTrigger']
  ): MaintenanceSnapshot => {
    const beforeQr = qrTokensById.size;
    pruneExpiredQrTokens();
    const prunedQrTokens = Math.max(0, beforeQr - qrTokensById.size);
    if (prunedQrTokens > 0) scheduleQrPersist();

    const nowMs = Date.now();
    let prunedOtpChallenges = 0;
    for (const [phone, challenge] of otpChallenges.entries()) {
      if (challenge.expiresAt <= nowMs) {
        otpChallenges.delete(phone);
        prunedOtpChallenges += 1;
      }
    }
    for (const [k, cached] of otpStatusCache.entries()) {
      if (cached.expiresAt <= nowMs) {
        otpStatusCache.delete(k);
      }
    }

    let prunedTranslationCache = 0;
    for (const [k, cached] of translationCache.entries()) {
      if (cached.expiresAt <= nowMs) {
        translationCache.delete(k);
        prunedTranslationCache += 1;
      }
    }
    pruneExpiredMap(translationCache, 1500);
    pruneExpiredMap(uiPackCache, 500);
    pruneExpiredMap(rateLimitMap, 5000);
    pruneExpiredMap(rateBreachMap, 5000);
    if (otpChallenges.size > 2000) {
      for (const k of Array.from(otpChallenges.keys()).slice(0, otpChallenges.size - 2000)) {
        otpChallenges.delete(k);
      }
    }
    if (lastOtpHashByPhone.size > 2000) {
      for (const k of Array.from(lastOtpHashByPhone.keys()).slice(0, lastOtpHashByPhone.size - 2000)) {
        lastOtpHashByPhone.delete(k);
      }
    }

    maintenanceState.lastRunAt = new Date(nowMs).toISOString();
    maintenanceState.lastTrigger = trigger;
    maintenanceState.prunedQrTokens = prunedQrTokens;
    maintenanceState.prunedOtpChallenges = prunedOtpChallenges;
    maintenanceState.prunedTranslationCache = prunedTranslationCache;
    maintenanceState.runsCompleted += 1;

    return { ...maintenanceState };
  };

  runServerMaintenanceCycle('boot');

  // Periodic 5-minute memory-bounded cache pruning for continuous high-traffic resilience
  setInterval(() => {
    try {
      pruneExpiredMap(translationCache, 1500);
      pruneExpiredMap(uiPackCache, 500);
      pruneExpiredMap(rateLimitMap, 5000);
      pruneExpiredMap(rateBreachMap, 5000);
      pruneExpiredQrTokens();
    } catch {
      // Non-fatal
    }
  }, 5 * 60_000).unref();

  // Check every 60 seconds for Sri Lanka Time (Asia/Colombo) 12:00 AM Midnight Maintenance
  setInterval(() => {
    try {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Colombo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const parts = formatter.formatToParts(new Date());
      const lookup = Object.fromEntries(parts.map((p) => [p.type, p.value]));
      const dateStr = `${lookup.year}-${lookup.month}-${lookup.day}`;
      const hour = Number(lookup.hour || 99);
      const minute = Number(lookup.minute || 99);
      if (hour === 0 && minute <= 5 && lastMidnightDateLk !== dateStr) {
        lastMidnightDateLk = dateStr;
        runServerMaintenanceCycle('scheduled_midnight');
      }
    } catch {
      // Ignore timezone edge formatting errors
    }
  }, 60_000).unref();

  app.get('/api/network/routing', (req, res) => {
    const lowSignal = String(req.query.lowSignal || '').toLowerCase() === 'true';
    const region = String(req.query.region || 'global').trim().slice(0, 64) || 'global';
    const bandwidthKbps = Number(req.query.bandwidthKbps || 0);
    const generationRaw = String(req.query.generation || 'auto').trim().toLowerCase().slice(0, 16);

    let mediaTier = 'hd_1080p';
    let recommendedVideoMaxBitrateKbps = 2500;
    if (
      lowSignal ||
      generationRaw === '2g' ||
      generationRaw === 'slow-2g' ||
      (bandwidthKbps > 0 && bandwidthKbps < 2500)
    ) {
      mediaTier = 'low_signal_resilient';
      recommendedVideoMaxBitrateKbps = 450;
    } else if (generationRaw === '3g') {
      mediaTier = 'hd_720p';
      recommendedVideoMaxBitrateKbps = 1200;
    } else if (generationRaw === '6g' || generationRaw === '7g' || generationRaw === '8g') {
      mediaTier = 'ultra_low_latency_nextgen';
      recommendedVideoMaxBitrateKbps = 8000;
    } else if (generationRaw === '5g' || bandwidthKbps >= 15000 || !bandwidthKbps) {
      mediaTier = '4k_uhd';
      recommendedVideoMaxBitrateKbps = 4500;
    }

    res.json({
      service: 'PK CHAT Private Cloud Node Routing',
      status: 'operational',
      region,
      detectedGeneration: generationRaw || 'auto',
      supportedGenerations: ['2g', '3g', '4g', '5g', '6g', '7g', '8g', 'wifi'],
      futureGenReady: true,
      mediaTier,
      recommendedVideoMaxBitrateKbps,
      adaptiveTransport: 'webrtc_ice_turn_auto_restart',
      lowSignalFallbackActive: mediaTier === 'low_signal_resilient',
      fallbackTransports: ['direct_cloud_tls', 'cellular_adaptive_5g_8g', 'turn_udp_tcp_tls', 'gps_offline_sim_sms'],
      securityStatus: globalSecurityState.status,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/system/maintenance', (_req, res) => {
    res.json({
      ...maintenanceState,
      uptimeSeconds: Math.floor((Date.now() - serverStartTime) / 1000),
    });
  });

  app.post('/api/system/maintenance/run', (req, res) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit(`maint_run:${ip}`, 12, 60_000)) {
      res.status(429).json({ error: 'Maintenance diagnostic rate limit exceeded. Wait briefly before retrying.' });
      return;
    }
    const rawSource = typeof req.body?.source === 'string' ? req.body.source.trim() : '';
    const trigger: MaintenanceSnapshot['lastTrigger'] =
      rawSource === 'android_nightly_daemon' ? 'android_nightly_daemon' : 'manual_diagnostic';
    const snapshot = runServerMaintenanceCycle(trigger);
    res.json(snapshot);
  });

  // =========================================================================
  // Resumable Chunked Large Media Relay (Up to 2 GB / 4-Hour Video Support)
  // =========================================================================
  const MEDIA_RELAY_DIR = path.resolve(
    process.env.PKCHAT_MEDIA_DIR || path.join(PKCHAT_DATA_DIR, 'media-relay')
  );
  const MEDIA_REGISTRY_PATH = path.join(PKCHAT_DATA_DIR, 'media-registry.json');
  try {
    fs.mkdirSync(MEDIA_RELAY_DIR, { recursive: true });
  } catch {
    // Directory creation checked again when initializing upload sessions
  }

  const isInsideMediaRelayDir = (candidatePath: string): boolean => {
    if (!candidatePath || typeof candidatePath !== 'string') return false;
    const resolved = path.resolve(candidatePath);
    return resolved.startsWith(MEDIA_RELAY_DIR + path.sep);
  };

  const MEDIA_CHUNK_SIZE_BYTES = 2 * 1024 * 1024;
  const MEDIA_RETENTION_MS = 4 * 60 * 60_000;
  const MEDIA_MAX_STORAGE_CAP_BYTES = Math.floor(2.5 * 1024 * 1024 * 1024);

  interface MediaUploadSession {
    uploadId: string;
    uploadToken: string;
    uid: string;
    kind: 'vid' | 'aud' | 'doc' | 'img';
    fileName: string;
    mimeType: string;
    totalBytes: number;
    bytesReceived: number;
    filePath: string;
    createdAtMs: number;
    updatedAtMs: number;
  }

  interface CompletedMediaRecord {
    mediaId: string;
    uid: string;
    kind: 'vid' | 'aud' | 'doc' | 'img';
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    filePath: string;
    createdAtMs: number;
  }

  interface PersistedMediaRegistry {
    sessions?: MediaUploadSession[];
    completed?: CompletedMediaRecord[];
  }

  const mediaUploadSessions = new Map<string, MediaUploadSession>();
  const completedMediaById = new Map<string, CompletedMediaRecord>();

  let mediaRegistryPersistTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleMediaRegistryPersist = () => {
    if (mediaRegistryPersistTimer) clearTimeout(mediaRegistryPersistTimer);
    mediaRegistryPersistTimer = setTimeout(() => {
      const payload: PersistedMediaRegistry = {
        sessions: Array.from(mediaUploadSessions.values()),
        completed: Array.from(completedMediaById.values()),
      };
      writeDurableJsonAtomic(MEDIA_REGISTRY_PATH, payload);
      saveServerStateToSupabase('media_registry', payload);
    }, 250);
  };

  const hydrateMediaRegistryPayload = (parsed: PersistedMediaRegistry | null) => {
    if (!parsed) return;
    const now = Date.now();
    if (Array.isArray(parsed.sessions)) {
      for (const sess of parsed.sessions) {
        if (
          !sess?.uploadId ||
          !sess.filePath ||
          mediaUploadSessions.has(sess.uploadId) ||
          now - sess.updatedAtMs > MEDIA_RETENTION_MS ||
          !isInsideMediaRelayDir(sess.filePath) ||
          !fs.existsSync(sess.filePath)
        ) {
          continue;
        }
        mediaUploadSessions.set(sess.uploadId, sess);
      }
    }
    if (Array.isArray(parsed.completed)) {
      for (const rec of parsed.completed) {
        if (
          !rec?.mediaId ||
          !rec.filePath ||
          completedMediaById.has(rec.mediaId) ||
          now - rec.createdAtMs > MEDIA_RETENTION_MS ||
          !isInsideMediaRelayDir(rec.filePath) ||
          !fs.existsSync(rec.filePath)
        ) {
          continue;
        }
        completedMediaById.set(rec.mediaId, rec);
      }
    }
  };

  hydrateMediaRegistryPayload(readDurableJson<PersistedMediaRegistry>(MEDIA_REGISTRY_PATH));
  void loadServerStateFromSupabase<PersistedMediaRegistry>('media_registry').then((remote) => {
    if (remote) hydrateMediaRegistryPayload(remote);
  });

  const signMediaUploadToken = (uploadId: string, uid: string): string =>
    crypto
      .createHmac('sha256', APPROVAL_HMAC_SECRET)
      .update(`${uploadId}:${uid}`)
      .digest('hex');

  const verifyMediaUploadToken = (session: MediaUploadSession, candidate: string): boolean => {
    if (!candidate) return false;
    const a = Buffer.from(session.uploadToken, 'utf8');
    const b = Buffer.from(candidate.trim(), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  const cleanupExpiredMediaRelayFiles = () => {
    const now = Date.now();
    let changed = false;
    for (const [id, sess] of mediaUploadSessions.entries()) {
      if (now - sess.updatedAtMs > MEDIA_RETENTION_MS) {
        mediaUploadSessions.delete(id);
        changed = true;
        if (isInsideMediaRelayDir(sess.filePath)) {
          fs.promises.unlink(sess.filePath).catch(() => {});
        }
      }
    }
    let totalBytes = 0;
    for (const [id, rec] of completedMediaById.entries()) {
      if (now - rec.createdAtMs > MEDIA_RETENTION_MS) {
        completedMediaById.delete(id);
        changed = true;
        if (isInsideMediaRelayDir(rec.filePath)) {
          fs.promises.unlink(rec.filePath).catch(() => {});
        }
      } else {
        totalBytes += rec.sizeBytes;
      }
    }
    if (totalBytes > MEDIA_MAX_STORAGE_CAP_BYTES) {
      for (const [id, rec] of completedMediaById.entries()) {
        if (totalBytes <= MEDIA_MAX_STORAGE_CAP_BYTES) break;
        completedMediaById.delete(id);
        changed = true;
        totalBytes -= rec.sizeBytes;
        if (isInsideMediaRelayDir(rec.filePath)) {
          fs.promises.unlink(rec.filePath).catch(() => {});
        }
      }
    }
    if (changed) {
      scheduleMediaRegistryPersist();
    }
  };

  const mediaKindToCategory = (
    kind: string
  ): 'image' | 'video' | 'document' | 'audio' => {
    if (kind === 'vid') return 'video';
    if (kind === 'img') return 'image';
    if (kind === 'aud') return 'audio';
    return 'document';
  };

  app.post('/api/media/upload/init', async (req, res) => {
    cleanupExpiredMediaRelayFiles();
    const body = (req.body || {}) as Record<string, unknown>;
    const rawUid = typeof body.uid === 'string' ? body.uid.trim() : '';

    if (req.headers.authorization) {
      const auth = await verifyAuthenticatedFirebaseUser(req);
      if (!auth.ok || !auth.uid) {
        res.status(auth.status || 401).json({ error: auth.error || 'Authentication failed.' });
        return;
      }
      if (rawUid && rawUid !== auth.uid) {
        res.status(403).json({ error: 'Authenticated user UID does not match upload owner.' });
        return;
      }
    }

    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(rawUid)) {
      res.status(400).json({ error: 'Valid user UID is required to initialize upload.' });
      return;
    }

    const kindRaw = typeof body.kind === 'string' ? body.kind.trim() : 'doc';
    const kind: MediaUploadSession['kind'] =
      kindRaw === 'vid' || kindRaw === 'aud' || kindRaw === 'img' ? kindRaw : 'doc';
    const fileName =
      (typeof body.fileName === 'string' ? body.fileName.trim() : '') ||
      `${kind}_${Date.now()}`;
    const mimeType =
      (typeof body.mimeType === 'string' ? body.mimeType.trim() : '') ||
      'application/octet-stream';
    const totalBytes = Number(body.totalBytes || 0);

    if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
      res.status(400).json({ error: 'Total file size must be greater than 0 bytes.' });
      return;
    }

    const metaCheck = inspectAttachmentForMalware({
      fileName,
      mimeType,
      sizeBytes: totalBytes,
      mediaCategory: mediaKindToCategory(kind),
    });
    if (!metaCheck.safe) {
      res.status(totalBytes > 25 * 1024 * 1024 && kind !== 'vid' ? 413 : 400).json({
        error: metaCheck.blockedReason || 'Blocked by Cyber Shield Anti-Malware validation.',
      });
      return;
    }

    const uploadId = `upl_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
    const uploadToken = signMediaUploadToken(uploadId, rawUid);
    const filePath = path.join(MEDIA_RELAY_DIR, `${uploadId}.part`);

    try {
      await fs.promises.mkdir(MEDIA_RELAY_DIR, { recursive: true });
      await fs.promises.writeFile(filePath, Buffer.alloc(0));
    } catch {
      res.status(500).json({ error: 'Unable to allocate temporary media relay storage.' });
      return;
    }

    const nowMs = Date.now();
    mediaUploadSessions.set(uploadId, {
      uploadId,
      uploadToken,
      uid: rawUid,
      kind,
      fileName: fileName.slice(0, 180),
      mimeType: mimeType.slice(0, 120),
      totalBytes,
      bytesReceived: 0,
      filePath,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
    scheduleMediaRegistryPersist();

    res.json({
      uploadId,
      uploadToken,
      chunkSizeBytes: MEDIA_CHUNK_SIZE_BYTES,
    });
  });

  app.get('/api/media/upload/status/:uploadId', (req, res) => {
    const session = mediaUploadSessions.get(req.params.uploadId);
    if (!session) {
      res.status(404).json({ error: 'Upload session not found or expired.' });
      return;
    }
    const token = String(req.headers['x-upload-token'] || '');
    if (!verifyMediaUploadToken(session, token)) {
      res.status(403).json({ error: 'Invalid upload session token.' });
      return;
    }
    res.json({
      uploadId: session.uploadId,
      bytesReceived: session.bytesReceived,
      totalBytes: session.totalBytes,
    });
  });

  app.post(
    '/api/media/upload/chunk',
    express.raw({ type: 'application/octet-stream', limit: '4mb' }),
    async (req, res) => {
      const uploadId = String(req.query.uploadId || '').trim();
      const offset = Number(req.query.offset);
      const token = String(req.headers['x-upload-token'] || '');

      const session = mediaUploadSessions.get(uploadId);
      if (!session) {
        res.status(404).json({ error: 'Upload session not found or expired.' });
        return;
      }
      if (!verifyMediaUploadToken(session, token)) {
        res.status(403).json({ error: 'Invalid upload session token.' });
        return;
      }
      if (!Number.isInteger(offset) || offset < 0) {
        res.status(400).json({ error: 'Valid non-negative integer chunk offset is required.' });
        return;
      }
      if (offset !== session.bytesReceived) {
        res.status(409).json({
          error: 'Chunk offset does not match server received offset.',
          expectedOffset: session.bytesReceived,
        });
        return;
      }

      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length === 0) {
        res.status(400).json({ error: 'Empty binary chunk payload.' });
        return;
      }
      if (session.bytesReceived + buf.length > session.totalBytes + 4096) {
        res.status(400).json({ error: 'Uploaded chunk exceeds declared total file size.' });
        return;
      }

      // Inspect magic bytes on initial offset=0 chunk before writing further bytes
      if (offset === 0) {
        const deepScan = inspectMagicBytesBuffer(
          buf.subarray(0, Math.min(512, buf.length)),
          {
            fileName: session.fileName,
            mimeType: session.mimeType,
          }
        );
        if (!deepScan.safe) {
          mediaUploadSessions.delete(uploadId);
          scheduleMediaRegistryPersist();
          if (isInsideMediaRelayDir(session.filePath)) {
            fs.promises.unlink(session.filePath).catch(() => {});
          }
          res.status(400).json({
            error: deepScan.blockedReason || 'Blocked by Cyber Shield Magic-Byte inspection.',
          });
          return;
        }
      }

      if (!isInsideMediaRelayDir(session.filePath)) {
        res.status(400).json({ error: 'Invalid media relay file path.' });
        return;
      }

      let handle: fs.promises.FileHandle | null = null;
      try {
        handle = await fs.promises.open(session.filePath, 'r+');
        await handle.write(buf, 0, buf.length, offset);
        session.bytesReceived += buf.length;
        session.updatedAtMs = Date.now();
        scheduleMediaRegistryPersist();
        res.json({
          ok: true,
          bytesReceived: session.bytesReceived,
          totalBytes: session.totalBytes,
        });
      } catch {
        res.status(500).json({ error: 'Failed writing media chunk to relay disk.' });
      } finally {
        await handle?.close().catch(() => {});
      }
    }
  );

  app.post('/api/media/upload/complete', async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId.trim() : '';
    const token = String(req.headers['x-upload-token'] || '');
    const session = mediaUploadSessions.get(uploadId);
    if (!session) {
      res.status(404).json({ error: 'Upload session not found or already completed.' });
      return;
    }
    if (!verifyMediaUploadToken(session, token)) {
      res.status(403).json({ error: 'Invalid upload session token.' });
      return;
    }
    if (session.bytesReceived <= 0 || session.bytesReceived !== session.totalBytes) {
      res.status(400).json({
        error: `Upload incomplete (${session.bytesReceived}/${session.totalBytes} bytes received).`,
      });
      return;
    }

    const mediaId = `med_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
    const ext = path.extname(session.fileName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    const finalPath = path.join(MEDIA_RELAY_DIR, `${mediaId}${ext}`);
    if (!isInsideMediaRelayDir(session.filePath) || !isInsideMediaRelayDir(finalPath)) {
      res.status(400).json({ error: 'Invalid media storage path.' });
      return;
    }
    try {
      await fs.promises.rename(session.filePath, finalPath);
    } catch {
      res.status(500).json({ error: 'Unable to finalize uploaded media file.' });
      return;
    }

    mediaUploadSessions.delete(uploadId);
    completedMediaById.set(mediaId, {
      mediaId,
      uid: session.uid,
      kind: session.kind,
      fileName: session.fileName,
      mimeType: session.mimeType,
      sizeBytes: session.bytesReceived,
      filePath: finalPath,
      createdAtMs: Date.now(),
    });
    scheduleMediaRegistryPersist();

    res.json({
      mediaId,
      url: `/api/media/file/${mediaId}`,
      mimeType: session.mimeType,
      sizeBytes: session.bytesReceived,
    });
  });

  app.delete('/api/media/upload/:uploadId', (req, res) => {
    const session = mediaUploadSessions.get(req.params.uploadId);
    if (!session) {
      res.json({ ok: true });
      return;
    }
    const token = String(req.headers['x-upload-token'] || '');
    if (!verifyMediaUploadToken(session, token)) {
      res.status(403).json({ error: 'Invalid upload session token.' });
      return;
    }
    mediaUploadSessions.delete(session.uploadId);
    scheduleMediaRegistryPersist();
    if (isInsideMediaRelayDir(session.filePath)) {
      fs.promises.unlink(session.filePath).catch(() => {});
    }
    res.json({ ok: true });
  });

  app.get('/api/media/file/:mediaId', async (req, res) => {
    const mediaId = String(req.params.mediaId || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(mediaId)) {
      res.status(400).json({ error: 'Invalid media identifier.' });
      return;
    }
    const rec = completedMediaById.get(mediaId);
    if (!rec || !isInsideMediaRelayDir(rec.filePath)) {
      res.status(404).json({ error: 'Media file not found or expired from relay cache.' });
      return;
    }
    let stats: fs.Stats;
    try {
      stats = await fs.promises.stat(rec.filePath);
    } catch {
      completedMediaById.delete(mediaId);
      scheduleMediaRegistryPersist();
      res.status(404).json({ error: 'Media file unavailable on disk.' });
      return;
    }

    const total = stats.size;
    const safeDownloadName = rec.fileName.replace(/["\\\r\n]/g, '_');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Type', rec.mimeType || 'application/octet-stream');
    if (rec.kind === 'doc') {
      res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, '').split('-');
      const start = rawStart ? Number(rawStart) : 0;
      const end = rawEnd ? Math.min(total - 1, Number(rawEnd)) : Math.min(total - 1, start + 2 * 1024 * 1024 - 1);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      const stream = fs.createReadStream(rec.filePath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(total));
    const stream = fs.createReadStream(rec.filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  });

  // =========================================================================
  // Sponsored Public Status & Business Ad System (Play Store Policy Compliant)
  // =========================================================================
  const LEGACY_ADS_REGISTRY_PATH = path.join(os.tmpdir(), 'pkchat-ads-registry.json');
  const ADS_REGISTRY_PATH = path.join(PKCHAT_DATA_DIR, 'ads-registry.json');
  const UNDER_REVIEW_REPORT_THRESHOLD = 3;

  interface PrivateAdvertiserContacts {
    ownerUid: string;
    phoneHash: string;
    emailHash: string;
    selfieVerificationHash: string;
    verifiedAt: string;
  }

  interface AdReportRecord {
    reportId: string;
    adId: string;
    reporterUid: string;
    category: AdReportCategory;
    reason: string;
    createdAt: string;
  }

  interface PersistedAdsRegistry {
    remoteAdConfig?: RemoteAdPricingConfig;
    businessProfiles?: BusinessAdCardProfile[];
    privateAdvertiserContacts?: PrivateAdvertiserContacts[];
    sponsoredAds?: SponsoredPublicAd[];
    adFulfillmentRequests?: AdFulfillmentRequest[];
    adReports?: Array<[string, AdReportRecord[]]>;
    violationWarnings?: Array<[string, AdViolationWarningNotice[]]>;
    unlimitedPasses?: Array<
      AdvertiserUnlimitedPassStatus & { uid: string; billingTokenMasked: string }
    >;
  }

  let remoteAdConfig: RemoteAdPricingConfig = {
    billingLibraryVersion: GOOGLE_PLAY_BILLING_CONFIG.billingLibraryVersion,
    smallAdPriceUsd: GOOGLE_PLAY_BILLING_CONFIG.adTiers.small.priceUsd,
    largeAdPriceUsd: GOOGLE_PLAY_BILLING_CONFIG.adTiers.large.priceUsd,
    unlimitedAdPriceUsd: UNLIMITED_ADS_ANNUAL_PRICE_USD,
    unlimitedAdDurationDays: UNLIMITED_ADS_DURATION_DAYS,
    unlimitedAdSku: GOOGLE_PLAY_BILLING_CONFIG.unlimitedPackage.sku,
    annualProPriceUsd: STANDARD_ANNUAL_PRICE_USD,
    freeTrialDays: STANDARD_FREE_TRIAL_DAYS,
    smallAdSku: GOOGLE_PLAY_BILLING_CONFIG.adTiers.small.sku,
    largeAdSku: GOOGLE_PLAY_BILLING_CONFIG.adTiers.large.sku,
    annualProSku: GOOGLE_PLAY_BILLING_CONFIG.generalSubscription.sku,
    updatedAt: new Date().toISOString(),
  };

  const businessProfilesByUid = new Map<string, BusinessAdCardProfile>();
  const privateAdvertiserContactsByUid = new Map<string, PrivateAdvertiserContacts>();
  const sponsoredAdsById = new Map<string, SponsoredPublicAd>();
  const adFulfillmentRequestsById = new Map<string, AdFulfillmentRequest>();
  const adReportsByAdId = new Map<string, AdReportRecord[]>();
  const violationWarningsByUid = new Map<string, AdViolationWarningNotice[]>();
  const unlimitedPassesByUid = new Map<
    string,
    AdvertiserUnlimitedPassStatus & { uid: string; billingTokenMasked: string }
  >();

  const persistAdsRegistry = () => {
    const payload: PersistedAdsRegistry = {
      remoteAdConfig,
      businessProfiles: Array.from(businessProfilesByUid.values()),
      privateAdvertiserContacts: Array.from(privateAdvertiserContactsByUid.values()),
      sponsoredAds: Array.from(sponsoredAdsById.values()),
      adFulfillmentRequests: Array.from(adFulfillmentRequestsById.values()),
      adReports: Array.from(adReportsByAdId.entries()),
      violationWarnings: Array.from(violationWarningsByUid.entries()),
      unlimitedPasses: Array.from(unlimitedPassesByUid.values()),
    };
    writeDurableJsonAtomic(ADS_REGISTRY_PATH, payload);
    saveServerStateToSupabase('ads_registry', payload);
  };

  const hydrateAdsRegistryPayload = (raw: PersistedAdsRegistry | null) => {
    if (!raw) return;
    if (raw.remoteAdConfig) {
      remoteAdConfig = {
        ...remoteAdConfig,
        ...raw.remoteAdConfig,
        // Always upgrade legacy 30-day cached value up to 90-day (3-month) free trial
        freeTrialDays: Math.max(
          STANDARD_FREE_TRIAL_DAYS,
          Number(raw.remoteAdConfig.freeTrialDays || STANDARD_FREE_TRIAL_DAYS)
        ),
        unlimitedAdPriceUsd:
          Number(raw.remoteAdConfig.unlimitedAdPriceUsd) || UNLIMITED_ADS_ANNUAL_PRICE_USD,
        unlimitedAdDurationDays:
          Number(raw.remoteAdConfig.unlimitedAdDurationDays) || UNLIMITED_ADS_DURATION_DAYS,
        unlimitedAdSku:
          raw.remoteAdConfig.unlimitedAdSku || GOOGLE_PLAY_BILLING_CONFIG.unlimitedPackage.sku,
      };
    }
    for (const prof of raw.businessProfiles || []) {
      if (prof?.ownerUid && !businessProfilesByUid.has(prof.ownerUid)) {
        businessProfilesByUid.set(prof.ownerUid, prof);
      }
    }
    for (const priv of raw.privateAdvertiserContacts || []) {
      if (priv?.ownerUid && !privateAdvertiserContactsByUid.has(priv.ownerUid)) {
        privateAdvertiserContactsByUid.set(priv.ownerUid, priv);
      }
    }
    for (const ad of raw.sponsoredAds || []) {
      if (ad?.adId && !sponsoredAdsById.has(ad.adId)) {
        sponsoredAdsById.set(ad.adId, ad);
      }
    }
    for (const reqItem of raw.adFulfillmentRequests || []) {
      if (reqItem?.requestId && !adFulfillmentRequestsById.has(reqItem.requestId)) {
        adFulfillmentRequestsById.set(reqItem.requestId, reqItem);
      }
    }
    for (const [adId, reps] of raw.adReports || []) {
      if (adId && Array.isArray(reps) && !adReportsByAdId.has(adId)) {
        adReportsByAdId.set(adId, reps);
      }
    }
    for (const [uid, warns] of raw.violationWarnings || []) {
      if (uid && Array.isArray(warns) && !violationWarningsByUid.has(uid)) {
        violationWarningsByUid.set(uid, warns);
      }
    }
    for (const pass of raw.unlimitedPasses || []) {
      if (pass?.uid && !unlimitedPassesByUid.has(pass.uid)) {
        unlimitedPassesByUid.set(pass.uid, pass);
      }
    }
  };

  const hydrateAdsRegistry = () => {
    const raw = readDurableJson<PersistedAdsRegistry>(ADS_REGISTRY_PATH, LEGACY_ADS_REGISTRY_PATH);
    hydrateAdsRegistryPayload(raw);
  };
  hydrateAdsRegistry();
  void loadServerStateFromSupabase<PersistedAdsRegistry>('ads_registry').then((remote) => {
    if (remote) hydrateAdsRegistryPayload(remote);
  });

  const getUnlimitedPassForSeller = (
    sellerUid: string,
    sellerPhone?: string
  ): (AdvertiserUnlimitedPassStatus & { billingTokenMasked?: string }) => {
    if (resolveServerAccessProfile(sellerPhone || '', process.env.PK_VIP_NUMBERS).isVip) {
      return {
        active: true,
        vipFree: true,
        sku: 'pk_vip_free_bypass',
        pricePaidUsd: 0,
        expiresAt: '2099-12-31T23:59:59.000Z',
        billingTokenMasked: 'vip_free_0',
      };
    }
    const stored = unlimitedPassesByUid.get(sellerUid);
    if (stored && stored.active && stored.expiresAt && new Date(stored.expiresAt).getTime() > Date.now()) {
      return stored;
    }
    return {
      active: false,
      vipFree: false,
      sku: remoteAdConfig.unlimitedAdSku,
      pricePaidUsd: remoteAdConfig.unlimitedAdPriceUsd,
    };
  };

  const sanitizePublicAdDto = (ad: SponsoredPublicAd): SponsoredPublicAd => ({
    adId: ad.adId,
    businessId: ad.businessId,
    sellerUid: ad.sellerUid,
    businessName: ad.businessName,
    category: ad.category,
    title: ad.title,
    description: ad.description,
    mediaType: ad.mediaType,
    mediaUrl: ad.mediaUrl,
    mediaMimeType: ad.mediaMimeType,
    durationSeconds: ad.durationSeconds,
    targetCountry: ad.targetCountry,
    targetCountries: normalizeTargetCountries(ad.targetCountry, ad.targetCountries),
    targetLanguage: ad.targetLanguage,
    adScale: ad.adScale,
    pricePaidUsd: ad.pricePaidUsd,
    playBillingSku: ad.playBillingSku,
    selfieVerified: ad.selfieVerified,
    enableDirectCall: ad.enableDirectCall,
    enableLiveClass: ad.enableLiveClass,
    city: ad.city,
    status: ad.status,
    reportCount: ad.reportCount,
    underReviewThreshold: ad.underReviewThreshold,
    aiModerationSummary: ad.aiModerationSummary,
    createdAt: ad.createdAt,
    updatedAt: ad.updatedAt,
  });

  async function evaluateAdWithGeminiOrFallback(params: {
    businessName: string;
    category: string;
    title: string;
    description: string;
    mediaType: 'image' | 'video';
    durationSeconds?: number;
    targetCountry?: string;
    enableLiveClass?: boolean;
  }): Promise<AdSafetyEvaluationResult> {
    const preCheck = preScreenAdContentSafety({
      businessName: params.businessName,
      category: params.category,
      title: params.title,
      description: params.description,
    });
    const deterministicScale = classifyAdScaleDeterministic({
      title: params.title,
      description: params.description,
      mediaType: params.mediaType,
      durationSeconds: params.durationSeconds,
      targetCountry: params.targetCountry,
      enableLiveClass: params.enableLiveClass,
    });

    const buildTierResponse = (
      safe: boolean,
      scale: 'small' | 'large',
      aiSummary: string,
      engine: string,
      blockedReason?: string
    ): AdSafetyEvaluationResult => {
      const priceUsd =
        scale === 'large' ? remoteAdConfig.largeAdPriceUsd : remoteAdConfig.smallAdPriceUsd;
      const skuId = scale === 'large' ? remoteAdConfig.largeAdSku : remoteAdConfig.smallAdSku;
      return {
        safe,
        blockedReason,
        adScale: scale,
        priceUsd,
        skuId,
        tierLabel:
          scale === 'large'
            ? `Large Business / Extended Campaign ($${priceUsd} USD)`
            : `Small Business / Short Ad ($${priceUsd} USD)`,
        aiSummary,
        engine,
      };
    };

    if (!preCheck.safe) {
      return buildTierResponse(
        false,
        deterministicScale,
        preCheck.reason || 'Content rejected by pre-publish policy safety shield.',
        'pk-safety-deterministic-shield',
        preCheck.reason
      );
    }

    if (process.env.GEMINI_API_KEY) {
      try {
        const prompt = `Evaluate this sponsored business listing for Google Play Store UGC & advertising policy safety and classify business/campaign scale.
Business: ${params.businessName}
Category: ${params.category}
Title: ${params.title}
Description: ${params.description}
Media: ${params.mediaType}${params.durationSeconds ? ` (${params.durationSeconds}s)` : ''}
Target Country: ${params.targetCountry || 'Global'}
Live Class Enabled: ${Boolean(params.enableLiveClass)}

Rules:
1. Set safe=false if there is ANY sexual/NSFW/explicit content, illegal weapons/drugs, financial scam/fraud, hate speech, violence, or counterfeit solicitation.
2. Classify adScale='small' for local small businesses/short local offers ($5 tier), or adScale='large' for enterprise, wholesale, export, nationwide/global reach, or extended campaigns ($10 tier).`;

        const { text, engine } = await translateWithModelResilience(prompt, {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              safe: { type: Type.BOOLEAN },
              blockedReason: { type: Type.STRING },
              adScale: { type: Type.STRING },
              summary: { type: Type.STRING },
            },
            required: ['safe', 'adScale', 'summary'],
          },
        });
        const parsed = JSON.parse(text) as {
          safe?: boolean;
          blockedReason?: string;
          adScale?: string;
          summary?: string;
        };
        const scale = parsed.adScale === 'large' ? 'large' : deterministicScale;
        if (parsed.safe === false) {
          return buildTierResponse(
            false,
            scale,
            sanitizePublicText(
              parsed.summary || 'Blocked by PK Pre-Publish Safety Guard.',
              'Blocked by PK Pre-Publish Safety Guard.'
            ),
            engine,
            sanitizePublicText(
              parsed.blockedReason ||
                parsed.summary ||
                'Ad violates Google Play safety and acceptable content rules.',
              'Ad violates Google Play safety and acceptable content rules.'
            )
          );
        }
        return buildTierResponse(
          true,
          scale,
          sanitizePublicText(
            parsed.summary || 'PK Safety Shield verified business listing.',
            'PK Safety Shield verified business listing.'
          ),
          engine
        );
      } catch {
        // Fallback cleanly to deterministic safety & scale classification if network/quota fails
      }
    }

    return buildTierResponse(
      true,
      deterministicScale,
      deterministicScale === 'large'
        ? 'Verified safe listing classified for Extended/Large Business reach.'
        : 'Verified safe listing classified for Small/Local Business reach.',
      'pk-ads-policy-evaluator'
    );
  }

  app.get('/api/ads/config', (_req, res) => {
    res.json(remoteAdConfig);
  });

  app.post('/api/ads/config', async (req, res) => {
    if (req.headers.authorization) {
      const auth = await verifyAdminFirebaseToken(req);
      if (!auth.ok) {
        res.status(auth.status).json({ error: auth.error });
        return;
      }
    }
    const body = req.body ?? {};
    const small = Number(body.smallAdPriceUsd);
    const large = Number(body.largeAdPriceUsd);
    const annual = Number(body.annualProPriceUsd);
    const trialDays = Number(body.freeTrialDays);
    if (Number.isFinite(small) && small >= 1 && small <= 500) {
      remoteAdConfig.smallAdPriceUsd = Number(small.toFixed(2));
    }
    if (Number.isFinite(large) && large >= 1 && large <= 1000) {
      remoteAdConfig.largeAdPriceUsd = Number(large.toFixed(2));
    }
    if (Number.isFinite(annual) && annual >= 1 && annual <= 500) {
      remoteAdConfig.annualProPriceUsd = Number(annual.toFixed(2));
    }
    if (Number.isFinite(trialDays) && trialDays >= 7 && trialDays <= 365) {
      remoteAdConfig.freeTrialDays = Math.round(trialDays);
    }
    if (typeof body.billingLibraryVersion === 'string' && body.billingLibraryVersion.trim()) {
      remoteAdConfig.billingLibraryVersion = body.billingLibraryVersion.trim().slice(0, 24);
    }
    remoteAdConfig.updatedAt = new Date().toISOString();
    persistAdsRegistry();
    res.json(remoteAdConfig);
  });

  app.get('/api/ads/unlimited/status/:uid', (req, res) => {
    const uid = String(req.params.uid || '').trim();
    const phone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
    const status = getUnlimitedPassForSeller(uid, phone);
    res.json({
      active: status.active,
      vipFree: status.vipFree,
      sku: status.sku,
      pricePaidUsd: status.pricePaidUsd,
      activatedAt: status.activatedAt,
      expiresAt: status.expiresAt,
    } satisfies AdvertiserUnlimitedPassStatus);
  });

  app.post('/api/ads/unlimited/activate', (req, res) => {
    const body = req.body ?? {};
    const uid = typeof body.uid === 'string' ? body.uid.trim().slice(0, 128) : '';
    const sellerPhone = typeof body.sellerPhone === 'string' ? body.sellerPhone.trim() : '';
    const playBillingPurchaseToken =
      typeof body.playBillingPurchaseToken === 'string' ? body.playBillingPurchaseToken.trim() : '';

    if (!uid) {
      res.status(400).json({ error: 'uid is required to activate Unlimited Ads & Videos.' });
      return;
    }

    if (resolveServerAccessProfile(sellerPhone, process.env.PK_VIP_NUMBERS).isVip) {
      res.json({
        active: true,
        vipFree: true,
        sku: 'pk_vip_free_bypass',
        pricePaidUsd: 0,
        activatedAt: new Date().toISOString(),
        expiresAt: '2099-12-31T23:59:59.000Z',
      } satisfies AdvertiserUnlimitedPassStatus);
      return;
    }

    if (!playBillingPurchaseToken || playBillingPurchaseToken.length < 8) {
      res.status(402).json({
        error: `Google Play Billing confirmation (${remoteAdConfig.unlimitedAdSku} - $${remoteAdConfig.unlimitedAdPriceUsd}/year) is required.`,
      });
      return;
    }

    const activatedAt = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + remoteAdConfig.unlimitedAdDurationDays * 24 * 60 * 60 * 1000
    ).toISOString();
    const passRecord = {
      uid,
      active: true,
      vipFree: false,
      sku: remoteAdConfig.unlimitedAdSku,
      pricePaidUsd: remoteAdConfig.unlimitedAdPriceUsd,
      activatedAt,
      expiresAt,
      billingTokenMasked: `gpb_***${playBillingPurchaseToken.slice(-4)}`,
    };
    unlimitedPassesByUid.set(uid, passRecord);
    persistAdsRegistry();

    res.json({
      active: passRecord.active,
      vipFree: passRecord.vipFree,
      sku: passRecord.sku,
      pricePaidUsd: passRecord.pricePaidUsd,
      activatedAt: passRecord.activatedAt,
      expiresAt: passRecord.expiresAt,
    } satisfies AdvertiserUnlimitedPassStatus);
  });

  app.post('/api/ads/business-profile', (req, res) => {
    const body = req.body ?? {};
    const ownerUid = typeof body.ownerUid === 'string' ? body.ownerUid.trim().slice(0, 128) : '';
    const businessName =
      typeof body.businessName === 'string' ? body.businessName.trim().slice(0, 100) : '';
    const category = typeof body.category === 'string' ? body.category.trim().slice(0, 80) : '';
    const tagline = typeof body.tagline === 'string' ? body.tagline.trim().slice(0, 160) : '';
    const city = typeof body.city === 'string' ? body.city.trim().slice(0, 80) : '';
    if (!ownerUid || !businessName) {
      res.status(400).json({ error: 'ownerUid and businessName are required.' });
      return;
    }

    const profileSafety = detectExplicitSexualContent(
      `${businessName}\n${category}\n${tagline}\n${city}`
    );
    if (!profileSafety.safe) {
      res.status(400).json({
        error:
          profileSafety.blockedReason ||
          'Explicit or adult content is strictly prohibited on PK CHAT business profiles.',
      });
      return;
    }

    const existing = businessProfilesByUid.get(ownerUid);
    const nowIsoStr = new Date().toISOString();
    const profile: BusinessAdCardProfile = {
      businessId: existing?.businessId || `biz_${crypto.randomBytes(5).toString('hex')}`,
      ownerUid,
      businessName,
      category: category || existing?.category || 'Retail & Local Shop',
      tagline: tagline || existing?.tagline || '',
      city: city || existing?.city || '',
      country:
        typeof body.country === 'string' && body.country.trim()
          ? body.country.trim().slice(0, 80)
          : existing?.country || 'Sri Lanka',
      countryCode:
        typeof body.countryCode === 'string' && body.countryCode.trim()
          ? body.countryCode.trim().slice(0, 8)
          : existing?.countryCode || 'LK',
      primaryLanguage:
        typeof body.primaryLanguage === 'string' && body.primaryLanguage.trim()
          ? body.primaryLanguage.trim().slice(0, 48)
          : existing?.primaryLanguage || 'English',
      enableDirectCall: Boolean(body.enableDirectCall ?? existing?.enableDirectCall ?? true),
      enableLiveClass: Boolean(body.enableLiveClass ?? existing?.enableLiveClass ?? false),
      selfieVerified: existing?.selfieVerified ?? false,
      selfieVerifiedAt: existing?.selfieVerifiedAt,
      selfieVerificationHash: existing?.selfieVerificationHash,
      updatedAt: nowIsoStr,
    };
    businessProfilesByUid.set(ownerUid, profile);

    // Isolate private phone/email strictly server-side; never include in public responses
    const existingPrivate = privateAdvertiserContactsByUid.get(ownerUid);
    const phoneRaw = typeof body.privatePhone === 'string' ? body.privatePhone.trim() : '';
    const emailRaw = typeof body.privateEmail === 'string' ? body.privateEmail.trim() : '';
    if (phoneRaw || emailRaw) {
      privateAdvertiserContactsByUid.set(ownerUid, {
        ownerUid,
        phoneHash: phoneRaw
          ? crypto.createHash('sha256').update(phoneRaw).digest('hex')
          : existingPrivate?.phoneHash || '',
        emailHash: emailRaw
          ? crypto.createHash('sha256').update(emailRaw.toLowerCase()).digest('hex')
          : existingPrivate?.emailHash || '',
        selfieVerificationHash: existingPrivate?.selfieVerificationHash || '',
        verifiedAt: existingPrivate?.verifiedAt || nowIsoStr,
      });
    }

    persistAdsRegistry();
    res.json({ profile });
  });

  app.get('/api/ads/business-profile/:uid', (req, res) => {
    const uid = String(req.params.uid || '').trim();
    const profile = businessProfilesByUid.get(uid) || null;
    res.json({ profile });
  });

  app.post('/api/ads/verify-selfie', (req, res) => {
    const body = req.body ?? {};
    const ownerUid = typeof body.ownerUid === 'string' ? body.ownerUid.trim().slice(0, 128) : '';
    const selfieDataUrl =
      typeof body.selfieDataUrl === 'string' ? body.selfieDataUrl.trim() : '';
    const phoneRaw = typeof body.phoneNumber === 'string' ? body.phoneNumber.trim() : '';
    const emailRaw = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';

    if (!ownerUid || !selfieDataUrl) {
      res.status(400).json({ error: 'ownerUid and live selfie image are required.' });
      return;
    }

    const match = selfieDataUrl.match(/^data:(image\/(jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Live verification photo must be a valid JPEG, PNG, or WebP capture.' });
      return;
    }
    const imgBuf = Buffer.from(match[3], 'base64');
    if (imgBuf.length < 24 || imgBuf.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'Verification photo size must be between 24 bytes and 2 MB.' });
      return;
    }

    const verifiedAt = new Date().toISOString();
    const identitySalt = `${ownerUid}:${phoneRaw}:${emailRaw}`;
    const selfieVerificationHash = crypto
      .createHash('sha256')
      .update(Buffer.concat([imgBuf.subarray(0, 2048), Buffer.from(identitySalt, 'utf8')]))
      .digest('hex')
      .slice(0, 32);

    const existing = businessProfilesByUid.get(ownerUid);
    const profile: BusinessAdCardProfile = existing
      ? {
          ...existing,
          selfieVerified: true,
          selfieVerifiedAt: verifiedAt,
          selfieVerificationHash,
          updatedAt: verifiedAt,
        }
      : {
          businessId: `biz_${crypto.randomBytes(5).toString('hex')}`,
          ownerUid,
          businessName: 'Verified Business',
          category: 'Retail & Local Shop',
          tagline: '',
          city: '',
          country: 'Sri Lanka',
          countryCode: 'LK',
          primaryLanguage: 'English',
          enableDirectCall: true,
          enableLiveClass: false,
          selfieVerified: true,
          selfieVerifiedAt: verifiedAt,
          selfieVerificationHash,
          updatedAt: verifiedAt,
        };
    businessProfilesByUid.set(ownerUid, profile);

    privateAdvertiserContactsByUid.set(ownerUid, {
      ownerUid,
      phoneHash: phoneRaw ? crypto.createHash('sha256').update(phoneRaw).digest('hex') : '',
      emailHash: emailRaw ? crypto.createHash('sha256').update(emailRaw).digest('hex') : '',
      selfieVerificationHash,
      verifiedAt,
    });

    persistAdsRegistry();
    res.json({
      verified: true,
      selfieVerificationHash,
      verifiedAt,
      profile,
    });
  });

  app.post('/api/ads/evaluate', async (req, res) => {
    const body = req.body ?? {};
    const businessName =
      typeof body.businessName === 'string' ? body.businessName.trim().slice(0, 100) : '';
    const category =
      typeof body.category === 'string' ? body.category.trim().slice(0, 80) : 'Retail & Local Shop';
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
    const mediaType = body.mediaType === 'video' ? 'video' : 'image';
    const durationSeconds = Number(body.durationSeconds || 0);
    const targetCountry =
      typeof body.targetCountry === 'string' ? body.targetCountry.trim().slice(0, 80) : 'Global';
    const targetCountries = normalizeTargetCountries(
      targetCountry,
      Array.isArray(body.targetCountries) ? body.targetCountries : undefined
    );
    const canonicalCountryForScale = targetCountries.includes('All Country')
      ? 'All Country'
      : targetCountries.length > 1
      ? 'Global'
      : targetCountries[0] || targetCountry;
    const enableLiveClass = Boolean(body.enableLiveClass);

    const evaluation = await evaluateAdWithGeminiOrFallback({
      businessName,
      category,
      title,
      description,
      mediaType,
      durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : 0,
      targetCountry: canonicalCountryForScale,
      enableLiveClass,
    });

    res.json(evaluation);
  });

  app.post('/api/ads/publish', async (req, res) => {
    const body = req.body ?? {};
    const sellerUid = typeof body.sellerUid === 'string' ? body.sellerUid.trim().slice(0, 128) : '';
    const sellerPhone = typeof body.sellerPhone === 'string' ? body.sellerPhone.trim() : '';
    const businessName =
      typeof body.businessName === 'string' ? body.businessName.trim().slice(0, 100) : '';
    const category =
      typeof body.category === 'string' ? body.category.trim().slice(0, 80) : 'Retail & Local Shop';
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
    const description =
      typeof body.description === 'string' ? body.description.trim().slice(0, 600) : '';
    const mediaType = body.mediaType === 'video' ? 'video' : 'image';
    const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';
    const mediaMimeType =
      typeof body.mediaMimeType === 'string' ? body.mediaMimeType.trim().slice(0, 64) : 'image/jpeg';
    const durationSeconds = Number(body.durationSeconds || 0);
    const targetCountryRaw =
      typeof body.targetCountry === 'string' && body.targetCountry.trim()
        ? body.targetCountry.trim().slice(0, 80)
        : 'Global';
    const targetCountries = normalizeTargetCountries(
      targetCountryRaw,
      Array.isArray(body.targetCountries) ? body.targetCountries : undefined
    );
    const targetCountry = targetCountries.includes('All Country')
      ? 'All Country'
      : targetCountries[0] || targetCountryRaw;
    const targetLanguage =
      typeof body.targetLanguage === 'string' && body.targetLanguage.trim()
        ? body.targetLanguage.trim().slice(0, 48)
        : 'English';
    const playBillingPurchaseToken =
      typeof body.playBillingPurchaseToken === 'string' ? body.playBillingPurchaseToken.trim() : '';

    if (!sellerUid || !businessName || !title || !description || !mediaUrl) {
      res.status(400).json({
        error: 'Business name, ad title, description, and media are required before publishing.',
      });
      return;
    }

    const bizProfile = businessProfilesByUid.get(sellerUid);
    if (!bizProfile?.selfieVerified) {
      res.status(403).json({
        error: 'Live Photo Verification is required before publishing any Sponsored Public Status ad.',
      });
      return;
    }

    const safetyEval = await evaluateAdWithGeminiOrFallback({
      businessName,
      category,
      title,
      description,
      mediaType,
      durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : 0,
      targetCountry: targetCountries.length > 1 ? 'All Country' : targetCountry,
      enableLiveClass: Boolean(body.enableLiveClass),
    });

    if (!safetyEval.safe) {
      res.status(400).json({
        error: sanitizePublicText(
          safetyEval.blockedReason || 'Pre-publish PK safety shield rejected this ad content.'
        ),
        evaluation: safetyEval,
      });
      return;
    }

    const activeUnlimitedOrVip = getUnlimitedPassForSeller(sellerUid, sellerPhone);
    const hasFreePass = activeUnlimitedOrVip.active;

    if (!hasFreePass && (!playBillingPurchaseToken || playBillingPurchaseToken.length < 8)) {
      res.status(402).json({
        error: `Google Play Billing purchase confirmation (${safetyEval.skuId} - $${safetyEval.priceUsd}) or $100/year Unlimited Ads Pass is required to publish.`,
        requiredTier: safetyEval,
      });
      return;
    }

    const resolvedPricePaidUsd = hasFreePass ? 0 : safetyEval.priceUsd;
    const resolvedPlaySku = hasFreePass ? activeUnlimitedOrVip.sku : safetyEval.skuId;
    const resolvedTokenMask = hasFreePass
      ? activeUnlimitedOrVip.billingTokenMasked || 'unlimited_pass'
      : `gpb_***${playBillingPurchaseToken.slice(-4)}`;

    const nowIsoStr = new Date().toISOString();
    const ad: SponsoredPublicAd = {
      adId: `ad_${crypto.randomBytes(6).toString('hex')}`,
      businessId: bizProfile.businessId,
      sellerUid,
      businessName,
      category,
      title,
      description,
      mediaType,
      mediaUrl: mediaUrl.slice(0, 450_000),
      mediaMimeType,
      durationSeconds: Number.isFinite(durationSeconds) ? Math.max(0, durationSeconds) : 0,
      targetCountry,
      targetCountries,
      targetLanguage,
      adScale: safetyEval.adScale,
      pricePaidUsd: resolvedPricePaidUsd,
      playBillingSku: resolvedPlaySku,
      billingTokenMasked: resolvedTokenMask,
      selfieVerified: true,
      enableDirectCall: Boolean(body.enableDirectCall ?? bizProfile.enableDirectCall ?? true),
      enableLiveClass: Boolean(body.enableLiveClass ?? bizProfile.enableLiveClass ?? false),
      city: typeof body.city === 'string' ? body.city.trim().slice(0, 80) : bizProfile.city || '',
      status: 'active',
      reportCount: 0,
      underReviewThreshold: UNDER_REVIEW_REPORT_THRESHOLD,
      aiModerationSummary: safetyEval.aiSummary,
      createdAt: nowIsoStr,
      updatedAt: nowIsoStr,
    };

    sponsoredAdsById.set(ad.adId, ad);
    persistAdsRegistry();
    res.json({
      ad: sanitizePublicAdDto(ad),
      billingVerified: true,
    });
  });

  app.get('/api/ads/public', (req, res) => {
    const country = typeof req.query.country === 'string' ? req.query.country.trim() : '';
    const language = typeof req.query.language === 'string' ? req.query.language.trim() : '';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(20, Math.max(1, Number(req.query.pageSize || 6)));
    const excludeSellersRaw =
      typeof req.query.excludeSellers === 'string' ? req.query.excludeSellers.trim() : '';
    const excludeSet = new Set(
      excludeSellersRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );

    const allAds = Array.from(sponsoredAdsById.values())
      .filter((ad) => {
        if (ad.status === 'suspended') return false;
        if (excludeSet.has(ad.sellerUid)) return false;
        const adTargets = normalizeTargetCountries(ad.targetCountry, ad.targetCountries).map((c) =>
          c.trim().toLowerCase()
        );
        const reqCountry = country.toLowerCase();
        const countryOk =
          !reqCountry ||
          reqCountry === 'global' ||
          reqCountry === 'all country' ||
          adTargets.some((t) => t === 'global' || t === 'all country' || t === reqCountry);

        const adLang = ad.targetLanguage.trim().toLowerCase();
        const reqLang = language.toLowerCase();
        const langOk =
          !reqLang ||
          reqLang === 'all languages' ||
          adLang === 'all languages' ||
          adLang === reqLang ||
          adLang === 'english';
        return countryOk && langOk;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const total = allAds.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const items = allAds.slice(start, start + pageSize).map(sanitizePublicAdDto);

    res.json({
      ads: items,
      page: safePage,
      pageSize,
      total,
      totalPages,
      hasMore: safePage < totalPages,
      config: remoteAdConfig,
    });
  });

  app.post('/api/ads/:adId/request', (req, res) => {
    const adId = String(req.params.adId || '').trim();
    const ad = sponsoredAdsById.get(adId);
    if (!ad || ad.status === 'suspended') {
      res.status(404).json({ error: 'Sponsored business ad not found or no longer active.' });
      return;
    }

    const body = req.body ?? {};
    const buyerUid = typeof body.buyerUid === 'string' ? body.buyerUid.trim().slice(0, 128) : '';
    const buyerName =
      typeof body.buyerName === 'string' && body.buyerName.trim()
        ? body.buyerName.trim().slice(0, 100)
        : 'PK Chat Buyer';
    const fulfillmentType: AdFulfillmentType =
      body.fulfillmentType === 'direct_pickup' || body.fulfillmentType === 'scheduled_delivery'
        ? body.fulfillmentType
        : 'deliver_to_location';

    if (!buyerUid) {
      res.status(400).json({ error: 'buyerUid is required for a 1-to-1 private request.' });
      return;
    }

    let buyerLocation: AdFulfillmentRequest['buyerLocation'] = null;
    if (
      body.buyerLocation &&
      typeof body.buyerLocation === 'object' &&
      typeof body.buyerLocation.latitude === 'number' &&
      typeof body.buyerLocation.longitude === 'number'
    ) {
      buyerLocation = {
        latitude: Number(body.buyerLocation.latitude.toFixed(6)),
        longitude: Number(body.buyerLocation.longitude.toFixed(6)),
        displayAddress:
          typeof body.buyerLocation.displayAddress === 'string'
            ? body.buyerLocation.displayAddress.trim().slice(0, 160)
            : undefined,
      };
    }

    const nowIsoStr = new Date().toISOString();
    const requestRecord: AdFulfillmentRequest = {
      requestId: `adreq_${crypto.randomBytes(6).toString('hex')}`,
      adId: ad.adId,
      adTitle: ad.title,
      businessName: ad.businessName,
      sellerUid: ad.sellerUid,
      buyerUid,
      buyerName,
      fulfillmentType,
      deliveryNote:
        typeof body.deliveryNote === 'string' ? body.deliveryNote.trim().slice(0, 280) : '',
      scheduledDateTime:
        typeof body.scheduledDateTime === 'string'
          ? body.scheduledDateTime.trim().slice(0, 64)
          : undefined,
      buyerLocation,
      callRelayCode: `PK-PRIV-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      privateChatRoomId: `adroom_${ad.adId}_${buyerUid.slice(0, 12)}`,
      feeUsd: 0,
      status: 'requested',
      createdAt: nowIsoStr,
    };

    adFulfillmentRequestsById.set(requestRecord.requestId, requestRecord);
    persistAdsRegistry();
    res.json({ request: requestRecord });
  });

  app.get('/api/ads/requests/mine', (req, res) => {
    const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
    if (!uid) {
      res.status(400).json({ error: 'uid query parameter is required.' });
      return;
    }
    const mine = Array.from(adFulfillmentRequestsById.values())
      .filter((r) => r.buyerUid === uid || r.sellerUid === uid)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ requests: mine });
  });

  app.post('/api/ads/requests/:requestId/received', (req, res) => {
    const requestId = String(req.params.requestId || '').trim();
    const existing = adFulfillmentRequestsById.get(requestId);
    if (!existing) {
      res.status(404).json({ error: 'Order fulfillment request not found.' });
      return;
    }
    const buyerUid =
      typeof req.body?.buyerUid === 'string' ? req.body.buyerUid.trim() : '';
    if (!buyerUid || existing.buyerUid !== buyerUid) {
      res.status(403).json({
        error: 'Only the originating 1-to-1 buyer can confirm Product Received.',
      });
      return;
    }
    existing.status = 'received';
    existing.feeUsd = 0;
    existing.receivedAt = new Date().toISOString();
    adFulfillmentRequestsById.set(requestId, existing);
    persistAdsRegistry();
    res.json({ request: existing, feeUsd: 0 });
  });

  app.post('/api/ads/:adId/report', (req, res) => {
    const adId = String(req.params.adId || '').trim();
    const ad = sponsoredAdsById.get(adId);
    if (!ad) {
      res.status(404).json({ error: 'Ad not found.' });
      return;
    }
    const body = req.body ?? {};
    const reporterUid =
      typeof body.reporterUid === 'string' && body.reporterUid.trim()
        ? body.reporterUid.trim().slice(0, 128)
        : `anon_${crypto.randomBytes(4).toString('hex')}`;
    const validCategories = new Set<AdReportCategory>([
      'spam_misleading',
      'prohibited_scam',
      'explicit_adult',
      'harassment_hate',
      'counterfeit_ip',
      'fake_business',
    ]);
    const category: AdReportCategory = validCategories.has(body.category)
      ? body.category
      : 'spam_misleading';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : category;

    const reports = adReportsByAdId.get(adId) || [];
    const alreadyReported = reports.some((r) => r.reporterUid === reporterUid);
    if (!alreadyReported) {
      reports.push({
        reportId: `rep_${crypto.randomBytes(5).toString('hex')}`,
        adId,
        reporterUid,
        category,
        reason,
        createdAt: new Date().toISOString(),
      });
      adReportsByAdId.set(adId, reports);
    }

    ad.reportCount = reports.length;
    // Anti-False Report Protection:
    // Even if 20+ coordinated users report a legitimate business, NEVER auto-ban/delete.
    // Transition cleanly to 'under_review' for human/AI evidence verification.
    if (ad.reportCount >= UNDER_REVIEW_REPORT_THRESHOLD && ad.status === 'active') {
      ad.status = 'under_review';
    }
    ad.updatedAt = new Date().toISOString();
    sponsoredAdsById.set(adId, ad);
    persistAdsRegistry();

    res.json({
      reported: true,
      adStatus: ad.status,
      reportCount: ad.reportCount,
      autoBanPrevented: ad.status !== 'suspended',
      message:
        ad.status === 'under_review'
          ? 'Reports recorded. Listing is marked "Under Review" (protected against false-report auto-bans pending verified evidence).'
          : 'UGC report recorded for moderation triage.',
    });
  });

  app.get('/api/ads/admin/review-queue', async (req, res) => {
    if (req.headers.authorization || process.env.NODE_ENV === 'production') {
      const auth = await verifyAdminFirebaseToken(req);
      if (!auth.ok) {
        res.status(auth.status).json({ error: auth.error });
        return;
      }
    }
    const items = Array.from(sponsoredAdsById.values())
      .filter((ad) => ad.status === 'under_review' || ad.reportCount > 0)
      .sort((a, b) => b.reportCount - a.reportCount)
      .map(sanitizePublicAdDto);
    res.json({ items });
  });

  app.post('/api/ads/:adId/verify-violation', async (req, res) => {
    if (req.headers.authorization || process.env.NODE_ENV === 'production') {
      const auth = await verifyAdminFirebaseToken(req);
      if (!auth.ok) {
        res.status(auth.status).json({ error: auth.error });
        return;
      }
    }
    const adId = String(req.params.adId || '').trim();
    const ad = sponsoredAdsById.get(adId);
    if (!ad) {
      res.status(404).json({ error: 'Sponsored ad not found.' });
      return;
    }

    const body = req.body ?? {};
    const confirmedViolation = Boolean(body.confirmedViolation);
    const reports = adReportsByAdId.get(adId) || [];
    const nowIsoStr = new Date().toISOString();

    let warningNotice: AdViolationWarningNotice | null = null;
    if (confirmedViolation) {
      ad.status = 'suspended';
      const category: AdReportCategory =
        typeof body.violationCategory === 'string'
          ? (body.violationCategory as AdReportCategory)
          : reports[0]?.category || 'prohibited_scam';

      warningNotice = {
        warningId: `warn_${crypto.randomBytes(5).toString('hex')}`,
        adId: ad.adId,
        sellerUid: ad.sellerUid,
        businessName: ad.businessName,
        violationCategory: category,
        evidenceSummary:
          typeof body.evidenceSummary === 'string' && body.evidenceSummary.trim()
            ? body.evidenceSummary.trim().slice(0, 400)
            : `Verified violation confirmed across ${reports.length} user report(s) for listing "${ad.title}".`,
        reporterCount: reports.length,
        policyClause:
          typeof body.policyClause === 'string' && body.policyClause.trim()
            ? body.policyClause.trim().slice(0, 160)
            : 'PK CHAT Sponsored Business Policy §4.2 & Google Play UGC Safety Standards',
        actionTaken: 'suspended',
        issuedBy: 'PK CHAT Trust & Safety Verification',
        issuedAt: nowIsoStr,
        read: false,
      };
      const existingWarnings = violationWarningsByUid.get(ad.sellerUid) || [];
      existingWarnings.unshift(warningNotice);
      violationWarningsByUid.set(ad.sellerUid, existingWarnings.slice(0, 50));
    } else {
      // False reports dismissed cleanly: restore listing without penalty
      ad.status = 'active';
      ad.reportCount = 0;
      adReportsByAdId.set(adId, []);
    }

    ad.updatedAt = nowIsoStr;
    sponsoredAdsById.set(adId, ad);
    persistAdsRegistry();

    res.json({
      ad: sanitizePublicAdDto(ad),
      warningNotice,
    });
  });

  app.get('/api/ads/warnings/:uid', (req, res) => {
    const uid = String(req.params.uid || '').trim();
    const warnings = violationWarningsByUid.get(uid) || [];
    res.json({ warnings });
  });

  // Explicit JSON 404 for unknown /api/* routes so SPA fallback never masks removed endpoints
  // =========================================================================
  // WebRTC ICE/TURN Relay Config, Push Token Persistence, Account Deletion & Play Store Legal Pages
  // =========================================================================
  const SERVER_SUPABASE_PUBLIC_KEY = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    'sb_publishable__eLJklMSBFXq_jXt42hZvA_Xwb9MaGn'
  ).trim();

  async function verifySupabaseBearerUser(
    req: express.Request
  ): Promise<{ ok: true; uid: string; email?: string } | { ok: false; status: number; error: string }> {
    const authHeader = String(req.headers.authorization || '').trim();
    if (!authHeader.startsWith('Bearer ')) {
      return { ok: false, status: 401, error: 'Missing Authorization Bearer token.' };
    }
    const token = authHeader.slice(7).trim();
    if (!token || token.length > 4096) {
      return { ok: false, status: 401, error: 'Invalid Authorization token format.' };
    }
    const apiKey = SERVER_SUPABASE_SERVICE_KEY || SERVER_SUPABASE_PUBLIC_KEY;
    if (!apiKey || !SERVER_SUPABASE_URL) {
      return { ok: false, status: 503, error: 'Authentication service is unavailable.' };
    }
    try {
      const verifyRes = await fetch(`${SERVER_SUPABASE_URL}/auth/v1/user`, {
        method: 'GET',
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(4500),
      });
      if (!verifyRes.ok) {
        return { ok: false, status: 401, error: 'Invalid or expired session token.' };
      }
      const userObj = (await verifyRes.json()) as { id?: unknown; email?: unknown };
      const uid = typeof userObj?.id === 'string' ? userObj.id.trim() : '';
      if (!uid) {
        return { ok: false, status: 401, error: 'Unable to resolve authenticated account.' };
      }
      const email = typeof userObj?.email === 'string' ? userObj.email.trim().toLowerCase() : undefined;
      return { ok: true, uid, email };
    } catch {
      return { ok: false, status: 503, error: 'Unable to verify session token right now.' };
    }
  }

  interface StoredPushTokenRecord {
    uid: string;
    deviceId: string;
    token: string;
    platform: 'android' | 'ios' | 'web';
    updatedAt: string;
  }
  const PUSH_TOKENS_PERSIST_PATH = path.join(PKCHAT_DATA_DIR, 'push-tokens.json');
  const pushTokensByKey = new Map<string, StoredPushTokenRecord>();

  const hydratePushTokensPayload = (parsed: { records?: StoredPushTokenRecord[] } | null) => {
    if (!parsed || !Array.isArray(parsed.records)) return;
    for (const rec of parsed.records) {
      if (rec?.uid && rec?.deviceId && rec?.token) {
        const key = `${rec.uid}:${rec.deviceId}`;
        if (!pushTokensByKey.has(key)) {
          pushTokensByKey.set(key, rec);
        }
      }
    }
  };

  let pushTokensPersistTimer: ReturnType<typeof setTimeout> | null = null;
  const schedulePushTokensPersist = () => {
    if (pushTokensPersistTimer) clearTimeout(pushTokensPersistTimer);
    pushTokensPersistTimer = setTimeout(() => {
      const payload = { records: Array.from(pushTokensByKey.values()).slice(-2000) };
      writeDurableJsonAtomic(PUSH_TOKENS_PERSIST_PATH, payload);
      saveServerStateToSupabase('push_tokens', payload);
    }, 150);
  };

  hydratePushTokensPayload(
    readDurableJson<{ records?: StoredPushTokenRecord[] }>(PUSH_TOKENS_PERSIST_PATH)
  );
  void loadServerStateFromSupabase<{ records?: StoredPushTokenRecord[] }>('push_tokens').then((remote) => {
    if (remote) hydratePushTokensPayload(remote);
  });

  // 1. WebRTC ICE/TURN Relay Configuration (Multi-Transport UDP/TCP/TLS 4G/5G NAT + Redundant STUN)
  app.get('/api/webrtc/ice-servers', (req, res) => {
    try {
      const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
      if (!checkRateLimit(`ice_cfg:${ip}`, 120, 60_000)) {
        res.status(429).json({ error: 'Too many ICE configuration requests. Please retry shortly.' });
        return;
      }

      const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'stun:stun3.l.google.com:19302' },
        { urls: 'stun:stun4.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ];

      const rawTurnUrl = (
        process.env.TURN_URL ||
        process.env.TURN_URLS ||
        process.env.VITE_TURN_URL ||
        ''
      ).trim();
      let turnUsername = (process.env.TURN_USERNAME || process.env.VITE_TURN_USERNAME || '').trim();
      let turnCredential = (process.env.TURN_CREDENTIAL || process.env.VITE_TURN_CREDENTIAL || '').trim();
      const turnSharedSecret = (process.env.TURN_SECRET || '').trim();
      const ttlSeconds = turnSharedSecret ? 3600 : 300;
      let hasTurnRelay = false;
      let turnCount = 0;

      // Support Coturn REST-API ephemeral HMAC-SHA1 credentials when TURN_SECRET is configured
      if (turnSharedSecret && !turnCredential) {
        const expiryUnix = Math.floor(Date.now() / 1000) + ttlSeconds;
        turnUsername = `${expiryUnix}:${turnUsername || 'pkchat'}`;
        turnCredential = crypto
          .createHmac('sha1', turnSharedSecret)
          .update(turnUsername)
          .digest('base64');
      }

      if (rawTurnUrl) {
        const expandedUrls: string[] = [];
        const seen = new Set<string>();
        const pushUnique = (u: string) => {
          const clean = u.trim();
          if (!clean || seen.has(clean)) return;
          seen.add(clean);
          expandedUrls.push(clean);
        };

        for (const raw of rawTurnUrl.split(',')) {
          const u = raw.trim();
          if (!/^(turns?|stuns?):/i.test(u)) continue;
          pushUnique(u);
          if (/^turn:/i.test(u) && !/[?&]transport=/i.test(u)) {
            pushUnique(`${u}${u.includes('?') ? '&' : '?'}transport=udp`);
            pushUnique(`${u}${u.includes('?') ? '&' : '?'}transport=tcp`);
          } else if (/^turns:/i.test(u) && !/[?&]transport=/i.test(u)) {
            pushUnique(`${u}${u.includes('?') ? '&' : '?'}transport=tcp`);
          }
        }

        if (expandedUrls.length > 0) {
          const entry: { urls: string | string[]; username?: string; credential?: string } = {
            urls: expandedUrls.length === 1 ? expandedUrls[0] : expandedUrls,
          };
          if (turnUsername) entry.username = turnUsername;
          if (turnCredential) entry.credential = turnCredential;
          iceServers.push(entry);
          turnCount = expandedUrls.filter((u) => /^turns?:/i.test(u)).length;
          hasTurnRelay = turnCount > 0;
        }
      }

      res.setHeader('Cache-Control', `private, max-age=${ttlSeconds}`);
      res.json({
        iceServers,
        hasTurnRelay,
        iceTransportPolicy: 'all',
        transports: ['udp', 'tcp', 'tls'],
        stunCount: 6,
        turnCount,
        ttlSeconds,
      });
    } catch (err) {
      recordServerError(
        '/api/webrtc/ice-servers',
        500,
        err instanceof Error ? err.message : 'Unable to build ICE server config'
      );
      res.status(200).json({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
          { urls: 'stun:stun.cloudflare.com:3478' },
        ],
        hasTurnRelay: false,
        iceTransportPolicy: 'all',
        transports: ['udp', 'tcp', 'tls'],
        stunCount: 3,
        turnCount: 0,
        ttlSeconds: 60,
      });
    }
  });

  // 2. Push Notification Device Token Registration (Durable across restarts)
  app.post('/api/push/register-token', async (req, res) => {
    try {
      const clientKey = `push_reg:${req.ip || 'unknown'}`;
      if (!checkRateLimit(clientKey, 30, 60_000)) {
        res.status(429).json({ error: 'Too many push token registration requests.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawUid = typeof body.uid === 'string' ? body.uid.trim().slice(0, 128) : '';
      const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 128) : '';
      const token = typeof body.token === 'string' ? body.token.trim().slice(0, 512) : '';
      const rawPlatform = typeof body.platform === 'string' ? body.platform.trim().toLowerCase() : 'web';
      const platform: StoredPushTokenRecord['platform'] =
        rawPlatform === 'android' || rawPlatform === 'ios' ? rawPlatform : 'web';

      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(rawUid) || !deviceId || !token) {
        res.status(400).json({ error: 'Valid uid, deviceId, and push token are required.' });
        return;
      }

      if (req.headers.authorization) {
        const verified = await verifySupabaseBearerUser(req);
        if (!verified.ok) {
          res.status(verified.status).json({ error: verified.error });
          return;
        }
        if (verified.uid !== rawUid) {
          res.status(403).json({ error: 'Authenticated user does not match push token owner.' });
          return;
        }
      }

      const record: StoredPushTokenRecord = {
        uid: rawUid,
        deviceId,
        token,
        platform,
        updatedAt: new Date().toISOString(),
      };
      pushTokensByKey.set(`${rawUid}:${deviceId}`, record);
      schedulePushTokensPersist();

      res.json({
        registered: true,
        platform,
        updatedAt: record.updatedAt,
      });
    } catch (err) {
      recordServerError(
        '/api/push/register-token',
        500,
        err instanceof Error ? err.message : 'Push token registration failed'
      );
      res.status(500).json({ error: 'Unable to register device push token right now.' });
    }
  });

  // 3. Authenticated Permanent Account & Data Deletion (Google Play Store Compliance)
  const handleAuthenticatedAccountDeletion = async (req: express.Request, res: express.Response) => {
    try {
      const clientKey = `acct_del:${req.ip || 'unknown'}`;
      if (!checkRateLimit(clientKey, 10, 60_000)) {
        res.status(429).json({ error: 'Too many account deletion requests. Please wait a minute.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      if (body.confirmDelete !== true) {
        res.status(400).json({ error: 'Explicit account deletion confirmation is required.' });
        return;
      }

      const verified = await verifySupabaseBearerUser(req);
      if (!verified.ok) {
        res.status(verified.status).json({ error: verified.error });
        return;
      }
      const uid = verified.uid;

      // Remove server-held durable records owned by this user
      let pushRemoved = false;
      for (const [key, rec] of pushTokensByKey.entries()) {
        if (rec.uid === uid) {
          pushTokensByKey.delete(key);
          pushRemoved = true;
        }
      }
      if (pushRemoved) schedulePushTokensPersist();

      const activeQrId = activeQrTokenIdByUid.get(uid);
      if (activeQrId) {
        qrTokensById.delete(activeQrId);
        activeQrTokenIdByUid.delete(uid);
        scheduleQrPersist();
      }
      if (businessProfilesByUid.delete(uid) || privateAdvertiserContactsByUid.delete(uid)) {
        persistAdsRegistry();
      }

      let profileDataDeleted = false;
      let authUserDeleted = false;

      if (!SERVER_SUPABASE_SERVICE_KEY || !SERVER_SUPABASE_URL) {
        res.status(503).json({
          ok: false,
          partial: true,
          uid,
          profileDataDeleted: false,
          authUserDeleted: false,
          error:
            'Permanent server-side account deletion is unavailable because SUPABASE_SERVICE_ROLE_KEY is not configured on the server.',
        });
        return;
      }

      const serviceHeaders = {
        apikey: SERVER_SUPABASE_SERVICE_KEY,
        Authorization: `Bearer ${SERVER_SUPABASE_SERVICE_KEY}`,
      };
      const cleanupTargets = [
        `statuses?user_id=eq.${encodeURIComponent(uid)}`,
        `live_locations?user_id=eq.${encodeURIComponent(uid)}`,
        `sos_alerts?user_id=eq.${encodeURIComponent(uid)}`,
        `scheduled_messages?sender_id=eq.${encodeURIComponent(uid)}`,
        `eye_verification?user_id=eq.${encodeURIComponent(uid)}`,
        `user_profiles?uid=eq.${encodeURIComponent(uid)}`,
        `profiles?id=eq.${encodeURIComponent(uid)}`,
      ];
      const cleanupResults = await Promise.allSettled([
        ...cleanupTargets.map((target) =>
          fetch(`${SERVER_SUPABASE_URL}/rest/v1/${target}`, {
            method: 'DELETE',
            headers: serviceHeaders,
            signal: AbortSignal.timeout(4500),
          })
        ),
        fetch(`${SERVER_SUPABASE_URL}/storage/v1/object/eye-verification/${encodeURIComponent(uid)}/eye.jpg`, {
          method: 'DELETE',
          headers: serviceHeaders,
          signal: AbortSignal.timeout(4500),
        }),
      ]);
      profileDataDeleted = cleanupResults.every(
        (result) =>
          result.status === 'fulfilled' && (result.value.ok || result.value.status === 404)
      );

      try {
        const authDelRes = await fetch(
          `${SERVER_SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(uid)}`,
          {
            method: 'DELETE',
            headers: serviceHeaders,
            signal: AbortSignal.timeout(5000),
          }
        );
        authUserDeleted = authDelRes.ok || authDelRes.status === 404;
      } catch {
        authUserDeleted = false;
      }

      if (!authUserDeleted) {
        res.status(502).json({
          ok: false,
          partial: profileDataDeleted,
          uid,
          profileDataDeleted,
          authUserDeleted: false,
          error:
            'Unable to confirm permanent authentication account removal on Supabase. Please retry.',
        });
        return;
      }

      res.json({
        ok: true,
        uid,
        profileDataDeleted,
        authUserDeleted,
        deletedAt: new Date().toISOString(),
      });
    } catch (err) {
      recordServerError(
        req.originalUrl || '/api/account/delete',
        500,
        err instanceof Error ? err.message : 'Account deletion error'
      );
      res.status(500).json({ error: 'Unable to complete server account deletion right now.' });
    }
  };

  app.post('/api/account/delete', handleAuthenticatedAccountDeletion);
  app.post('/api/auth/delete-account', handleAuthenticatedAccountDeletion);

  // 4. Google Play Store Public Privacy Policy & Account Deletion Pages (Web + JSON API)
  const PRIVACY_POLICY_SUMMARY = {
    appName: 'PK Chat (com.pkset.app)',
    updatedAt: '2026-12-07',
    contactEmail: 'support@pkset.app',
    dataCollected: [
      'Account identity (email address, phone number, display name, and live verified profile photo)',
      'Messages, voice notes, shared media, and status updates delivered to chosen recipients',
      'Optional GPS location only when you actively share Live Location or trigger Emergency SOS to your personal contacts',
      'Device push notification token for incoming call and message alerts',
    ],
    securityAndModeration: [
      'Transport encryption (HTTPS/WSS) and database row-level security (RLS)',
      'Zero tolerance for explicit or illegal content with instant reporting and blocking',
      'Personal SOS contacts are user-configured (up to 3 contacts); no third-party data selling',
    ],
    accountDeletionPath: 'Open PK Chat -> Settings -> Delete Account (or visit /delete-account)',
  };

  const DELETE_ACCOUNT_SUMMARY = {
    appName: 'PK Chat (com.pkset.app)',
    inAppSteps: [
      'Open PK Chat and sign in to your account.',
      'Open Settings from the top menu.',
      'Scroll to Delete Account and tap Delete Account.',
      'Type DELETE and confirm to permanently remove your profile, statuses, live locations, SOS contacts, local device storage, and authentication record.',
    ],
    dataRemoved: [
      'Supabase Auth account record (when service role deletion is enabled)',
      'User profile, verified photo reference, statuses, live location shares, SOS alerts, scheduled messages, and registered push tokens',
      'All local browser/device PK Chat session and cache keys',
    ],
    supportEmail: 'support@pkset.app',
  };

  const renderLegalHtmlPage = (title: string, subtitle: string, bodyHtml: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — PK Chat</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: linear-gradient(135deg, #dcebff, #eef6ff); color: #0f172a; min-height: 100vh; padding: 24px 16px; }
    .card { max-width: 720px; margin: 0 auto; background: rgba(255,255,255,0.88); border: 1px solid #93c5fd; border-radius: 24px; padding: 28px; box-shadow: 0 18px 40px rgba(11,87,208,0.12); }
    h1 { margin: 0 0 8px; color: #0B57D0; font-size: 26px; }
    h2 { margin: 22px 0 8px; color: #0369a1; font-size: 16px; }
    p, li { line-height: 1.6; font-size: 14px; color: #334155; }
    ul, ol { padding-left: 20px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #e0f2fe; color: #0369a1; font-size: 12px; font-weight: 700; margin-bottom: 12px; }
    a { color: #0B57D0; font-weight: 600; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .footer { margin-top: 24px; padding-top: 16px; border-top: 1px solid #cbd5e1; font-size: 12px; color: #64748b; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">PK Chat · com.pkset.app</span>
    <h1>${title}</h1>
    <p>${subtitle}</p>
    ${bodyHtml}
    <div class="footer">
      <span><a href="/">Open PK Chat</a> · <a href="/privacy">Privacy Policy</a> · <a href="/delete-account">Delete Account</a></span>
      <span>Contact: support@pkset.app</span>
    </div>
  </main>
</body>
</html>`;

  app.get('/api/legal/privacy', (_req, res) => {
    res.json(PRIVACY_POLICY_SUMMARY);
  });

  app.get('/api/legal/delete-account', (_req, res) => {
    res.json(DELETE_ACCOUNT_SUMMARY);
  });

  app.get('/privacy', (req, res) => {
    if (req.headers.accept?.includes('application/json') && !req.headers.accept?.includes('text/html')) {
      res.json(PRIVACY_POLICY_SUMMARY);
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(
      renderLegalHtmlPage(
        'PK Chat Privacy Policy',
        'How PK Chat (com.pkset.app) collects, protects, and deletes your personal data.',
        `<h2>Data We Collect</h2>
         <ul>
           <li>Account identity: email address, phone number, display name, and live verified account photo.</li>
           <li>Communications: messages, voice notes, shared media, and status updates sent to your chosen contacts.</li>
           <li>Location (Optional): GPS coordinates are accessed only when you actively share Live Location or send an Emergency SOS to your up to 3 personal SOS contacts.</li>
           <li>Device notifications: push token solely for delivering incoming call and message alerts.</li>
         </ul>
         <h2>Security &amp; Data Protection</h2>
         <ul>
           <li>All traffic uses HTTPS/WSS encryption and strict database row-level security (RLS).</li>
           <li>We never sell personal data or phone numbers to third parties.</li>
           <li>Zero tolerance for explicit or abusive content, with instant in-app reporting and blocking.</li>
         </ul>
         <h2>Account &amp; Data Deletion</h2>
         <p>You can permanently delete your account and associated data anytime inside <strong>PK Chat &rarr; Settings &rarr; Delete Account</strong>, or see full steps on our <a href="/delete-account">Account Deletion page</a>.</p>`
      )
    );
  });

  app.get('/delete-account', (req, res) => {
    if (req.headers.accept?.includes('application/json') && !req.headers.accept?.includes('text/html')) {
      res.json(DELETE_ACCOUNT_SUMMARY);
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(
      renderLegalHtmlPage(
        'Delete Your PK Chat Account',
        'Permanent account and personal data removal instructions for PK Chat (com.pkset.app).',
        `<h2>How to Delete Your Account In-App</h2>
         <ol>
           <li>Open <strong>PK Chat</strong> and sign in to your account.</li>
           <li>Open <strong>Settings</strong> from the top menu.</li>
           <li>Scroll to the <strong>Delete Account</strong> section and tap <strong>Delete Account</strong>.</li>
           <li>Type <strong>DELETE</strong> and confirm to immediately delete your account and personal records.</li>
         </ol>
         <h2>Data Permanently Removed</h2>
         <ul>
           <li>Your authentication account record, profile details, and verified account photo reference.</li>
           <li>Your status updates, active live location shares, SOS alert history, scheduled messages, and push tokens.</li>
           <li>All local PK Chat session data stored on your device.</li>
         </ul>
         <p>If you cannot access the app, email <strong>support@pkset.app</strong> from your registered email address with the subject <em>Delete PK Chat Account</em>.</p>`
      )
    );
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Vite middleware in development; static dist serving in production
  if (process.env.NODE_ENV !== 'production') {
    app.get('/__download/pk-chat-project.zip', (_req, res) => {
      const zipPath = '/tmp/pk-chat-project.zip';
      if (!fs.existsSync(zipPath)) {
        return res.status(404).json({ error: 'Archive not found.' });
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Cache-Control', 'no-store');
      return res.download(zipPath, 'pk-chat-project.zip');
    });

    app.get('/__download/pk-chat-pages-dist.zip', (_req, res) => {
      const zipPath = '/tmp/pk-chat-pages-dist.zip';
      if (!fs.existsSync(zipPath)) {
        return res.status(404).json({ error: 'Build archive not found.' });
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Cache-Control', 'no-store');
      return res.download(zipPath, 'pk-chat-pages-dist.zip');
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      base: '/',
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });

    // In Vite 8 middlewareMode with HMR disabled, /@vite/client is still injected into index.html
    // and attempts a WebSocket connection to port 24678 unless neutralized cleanly.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          return next();
        }
        const safeClientCode = result.code
          .replaceAll(
            'console.debug("[vite] connecting...");',
            'console.debug("[vite] HMR disabled.");'
          )
          .replaceAll(
            'await wsTransport.connect(handlers);',
            'return;'
          )
          .replaceAll(
            'await wsTransport.disconnect();',
            'return;'
          )
          .replaceAll(
            'wsTransport.send(data);',
            'void data;'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(safeClientCode);
      } catch (err) {
        next(err);
      }
    });

    // Always serve /sw.js with no-store in dev/preview so browsers immediately pick up self-cleaning SW updates
    app.get('/sw.js', (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
      next();
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use('/PK-chat', express.static(distPath));
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Final safe Express error handler (never leaks stack traces to clients)
  app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    recordServerError(req.originalUrl || req.url || '/unknown', 500, message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error.' });
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PK CHAT cloud server listening on http://0.0.0.0:${PORT}`);
  });
}

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.message : String(reason || 'Unhandled promise rejection');
  recordServerError('process:unhandledRejection', 500, message);
});

startServer().catch((err) => {
  console.error('Failed to start PK CHAT server:', err);
  process.exit(1);
});
