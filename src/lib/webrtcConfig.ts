/**
 * Shared WebRTC ICE / TURN configuration, ICE gathering helper,
 * and trickle ICE candidate types used by PK Chat audio & video calls (CallsView).
 */

import { getRemoteTurnConfig } from './remoteAppConfig';
import { isStaticHostedWithoutApi, resolveApiUrl } from './api';
import { SERVICE_ENDPOINT_PATHS } from './serviceEndpoints';
import { getSupabaseClient } from './supabaseClient';

export interface CallIceCandidateRecord {
  candidateId: string;
  callId: string;
  senderId: string;
  candidate: string;
  createdAt?: unknown;
}

function readTurnEnv(
  overrideEnv?: Record<string, string | undefined>
): Record<string, string | undefined> {
  if (overrideEnv) return overrideEnv;
  const metaEnv =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
  const remoteTurn = getRemoteTurnConfig();
  return {
    VITE_TURN_URL: metaEnv.VITE_TURN_URL || remoteTurn.turnUrl || undefined,
    VITE_TURN_USERNAME: metaEnv.VITE_TURN_USERNAME || remoteTurn.turnUsername || undefined,
  };
}

export function expandTurnTransportUrls(rawUrls: string[]): string[] {
  const expanded: string[] = [];
  const seen = new Set<string>();
  const add = (u: string) => {
    const trimmed = u.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    expanded.push(trimmed);
  };

  for (const raw of rawUrls) {
    const u = raw.trim();
    if (!/^(turns?|stuns?):/i.test(u)) continue;
    add(u);
    // For bare turn: URLs without an explicit transport query, add TCP fallback for strict 4G/5G NATs
    if (/^turn:/i.test(u) && !/[?&]transport=/i.test(u)) {
      add(`${u}${u.includes('?') ? '&' : '?'}transport=udp`);
      add(`${u}${u.includes('?') ? '&' : '?'}transport=tcp`);
    } else if (/^turns:/i.test(u) && !/[?&]transport=/i.test(u)) {
      add(`${u}${u.includes('?') ? '&' : '?'}transport=tcp`);
    }
  }
  return expanded;
}

export function buildRtcIceServers(
  overrideEnv?: Record<string, string | undefined>
): RTCIceServer[] {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];

  const env = readTurnEnv(overrideEnv);
  const turnUrl = env.VITE_TURN_URL?.trim();
  const turnUsername = env.VITE_TURN_USERNAME?.trim();

  if (turnUrl && overrideEnv?.VITE_TURN_CREDENTIAL) {
    const urls = expandTurnTransportUrls(turnUrl.split(','));
    if (urls.length > 0) {
      const turnEntry: RTCIceServer = {
        urls: urls.length === 1 ? urls[0] : urls,
      };
      if (turnUsername) turnEntry.username = turnUsername;
      turnEntry.credential = overrideEnv.VITE_TURN_CREDENTIAL;
      iceServers.push(turnEntry);
    }
  }

  return iceServers;
}

export function buildRtcPeerConfiguration(
  overrideEnv?: Record<string, string | undefined>
): RTCConfiguration {
  return {
    iceServers: buildRtcIceServers(overrideEnv),
    iceCandidatePoolSize: 6,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  };
}

export function hasConfiguredTurnRelay(
  overrideEnv?: Record<string, string | undefined>
): boolean {
  const servers = buildRtcIceServers(overrideEnv);
  return servers.some((s) => {
    const list = Array.isArray(s.urls) ? s.urls : [s.urls];
    return list.some((u) => /^turns?:/i.test(u));
  });
}

let cachedServerIceServers: { servers: RTCIceServer[]; fetchedAtMs: number } | null = null;
const SERVER_ICE_CACHE_TTL_MS = 5 * 60_000;

export function clearServerIceCache(): void {
  cachedServerIceServers = null;
}

/**
 * Fetches server-provisioned WebRTC ICE/TURN configuration from `/api/webrtc/ice-servers`
 * (ephemeral TURN HMAC credentials generated strictly on the server over UDP/TCP/TLS)
 * with retry backoff and merges with built-in STUN configuration.
 */
export async function fetchServerRtcPeerConfiguration(
  overrideEnv?: Record<string, string | undefined>
): Promise<RTCConfiguration> {
  const baseConfig = buildRtcPeerConfiguration(overrideEnv);
  if (overrideEnv || isStaticHostedWithoutApi() || typeof fetch !== 'function') {
    return baseConfig;
  }

  const now = Date.now();
  if (cachedServerIceServers && now - cachedServerIceServers.fetchedAtMs < SERVER_ICE_CACHE_TTL_MS) {
    return {
      ...baseConfig,
      iceServers: cachedServerIceServers.servers,
    };
  }

  let authHeaders: Record<string, string> = { Accept: 'application/json' };
  try {
    const { data: sessionData } = await getSupabaseClient().auth.getSession();
    const token = sessionData?.session?.access_token;
    if (token) {
      authHeaders = {
        ...authHeaders,
        Authorization: `Bearer ${token}`,
      };
    }
  } catch {
    // Non-fatal: ICE config request still works with STUN fallback
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const controller = new AbortController();
      const timer = globalThis.setTimeout(() => controller.abort(), 3000);
      let res: Response;
      try {
        res = await fetch(resolveApiUrl(SERVICE_ENDPOINT_PATHS.webrtcIceServers), {
          method: 'GET',
          headers: authHeaders,
          signal: controller.signal,
        });
      } finally {
        globalThis.clearTimeout(timer);
      }
      if (!res.ok) {
        if (attempt === 0 && res.status >= 500) {
          await new Promise((r) => globalThis.setTimeout(r, 300));
          continue;
        }
        return baseConfig;
      }
      const data = (await res.json()) as { iceServers?: RTCIceServer[] };
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        const merged: RTCIceServer[] = [...data.iceServers];
        for (const localServer of baseConfig.iceServers || []) {
          const localKey = JSON.stringify(localServer.urls);
          if (!merged.some((s) => JSON.stringify(s.urls) === localKey)) {
            merged.push(localServer);
          }
        }
        cachedServerIceServers = { servers: merged, fetchedAtMs: Date.now() };
        return {
          ...baseConfig,
          iceServers: merged,
        };
      }
      break;
    } catch {
      if (attempt === 0) {
        await new Promise((r) => globalThis.setTimeout(r, 300));
        continue;
      }
    }
  }
  return baseConfig;
}

export function waitForIceGatheringComplete(
  pc: RTCPeerConnection,
  timeoutMs = 1200
): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      pc.removeEventListener('icegatheringstatechange', onState);
      globalThis.clearTimeout(timer);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = globalThis.setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onState);
  });
}
