import { PK_CHAT_CLIENT_VERSION, PK_CHAT_PLAY_STORE_URL } from './appVersion';

export interface AndroidRemoteConfig {
  platform: 'android' | 'ios' | 'web';
  minSupportedVersion: string;
  latestVersion: string;
  minSupportedVersionCode?: number;
  latestVersionCode?: number;
  forceUpdate: boolean;
  releaseNotes?: string;
  playStoreUrl?: string;
  apiBaseUrl?: string;
  turnUrl?: string;
  turnUsername?: string;
  featureFlags: Record<string, boolean>;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  updatedAt?: string;
}

export interface RemoteVersionPolicyResult {
  updateAvailable: boolean;
  forceUpdate: boolean;
  belowMinSupported: boolean;
  currentVersion: string;
  latestVersion: string;
  minSupportedVersion: string;
  playStoreUrl: string;
  releaseNotes: string;
}

const STORAGE_KEY = 'pkchat_remote_app_config_android_v1';

const DEFAULT_REMOTE_CONFIG: AndroidRemoteConfig = {
  platform: 'android',
  minSupportedVersion: '2026.01.01',
  latestVersion: PK_CHAT_CLIENT_VERSION,
  forceUpdate: false,
  releaseNotes: 'PK Chat is running a supported release.',
  playStoreUrl: PK_CHAT_PLAY_STORE_URL,
  apiBaseUrl: '',
  turnUrl: '',
  turnUsername: '',
  featureFlags: {
    webrtcCallsEnabled: true,
    scheduledWishesEnabled: true,
    sponsoredAdsEnabled: true,
    sosEmergencyEnabled: true,
    predictiveBackEnabled: true,
  },
  maintenanceMode: false,
  maintenanceMessage: '',
};

type RemoteConfigListener = (cfg: AndroidRemoteConfig) => void;

let cachedConfig: AndroidRemoteConfig = loadInitialCachedConfig();
const listeners = new Set<RemoteConfigListener>();

export function compareAppVersions(a: string, b: string): number {
  const pa = String(a || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function sanitizeRemoteHttpsUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '169.254.169.254' ||
      host.endsWith('.local') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return '';
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function sanitizeRemoteTurnUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const validParts = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^(turns?|stuns?):[a-zA-Z0-9._:\-[\]]+(\?[a-zA-Z0-9=&._-]+)?$/i.test(part));
  return validParts.join(',');
}

function normalizeRemoteConfig(raw: unknown): AndroidRemoteConfig {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawFlags =
    data.featureFlags && typeof data.featureFlags === 'object' && !Array.isArray(data.featureFlags)
      ? (data.featureFlags as Record<string, unknown>)
      : {};
  const sanitizedFlags: Record<string, boolean> = { ...DEFAULT_REMOTE_CONFIG.featureFlags };
  for (const [key, val] of Object.entries(rawFlags)) {
    if (typeof val === 'boolean' && key.length <= 64) {
      sanitizedFlags[key] = val;
    }
  }

  const playUrl = sanitizeRemoteHttpsUrl(
    typeof data.playStoreUrl === 'string' ? data.playStoreUrl : ''
  );

  return {
    platform:
      data.platform === 'ios' || data.platform === 'web' || data.platform === 'android'
        ? data.platform
        : 'android',
    minSupportedVersion:
      typeof data.minSupportedVersion === 'string' && data.minSupportedVersion.trim()
        ? data.minSupportedVersion.trim().slice(0, 32)
        : DEFAULT_REMOTE_CONFIG.minSupportedVersion,
    latestVersion:
      typeof data.latestVersion === 'string' && data.latestVersion.trim()
        ? data.latestVersion.trim().slice(0, 32)
        : DEFAULT_REMOTE_CONFIG.latestVersion,
    minSupportedVersionCode:
      typeof data.minSupportedVersionCode === 'number' && Number.isFinite(data.minSupportedVersionCode)
        ? Math.floor(data.minSupportedVersionCode)
        : undefined,
    latestVersionCode:
      typeof data.latestVersionCode === 'number' && Number.isFinite(data.latestVersionCode)
        ? Math.floor(data.latestVersionCode)
        : undefined,
    forceUpdate: Boolean(data.forceUpdate),
    releaseNotes:
      typeof data.releaseNotes === 'string' && data.releaseNotes.trim()
        ? data.releaseNotes.trim().slice(0, 600)
        : DEFAULT_REMOTE_CONFIG.releaseNotes,
    playStoreUrl: playUrl || PK_CHAT_PLAY_STORE_URL,
    apiBaseUrl: sanitizeRemoteHttpsUrl(typeof data.apiBaseUrl === 'string' ? data.apiBaseUrl : ''),
    turnUrl: sanitizeRemoteTurnUrl(typeof data.turnUrl === 'string' ? data.turnUrl : ''),
    turnUsername:
      typeof data.turnUsername === 'string' ? data.turnUsername.trim().slice(0, 128) : '',
    featureFlags: sanitizedFlags,
    maintenanceMode: Boolean(data.maintenanceMode),
    maintenanceMessage:
      typeof data.maintenanceMessage === 'string'
        ? data.maintenanceMessage.trim().slice(0, 300)
        : '',
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
  };
}

function loadInitialCachedConfig(): AndroidRemoteConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_REMOTE_CONFIG };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REMOTE_CONFIG };
    const normalized = normalizeRemoteConfig(JSON.parse(raw));
    // Scrub any legacy stored credentials immediately
    try {
      const parsedRaw = JSON.parse(raw) as Record<string, unknown>;
      if (parsedRaw && typeof parsedRaw === 'object' && 'turnCredential' in parsedRaw) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
      }
    } catch {
      // Ignore cleanup failure
    }
    return normalized;
  } catch {
    return { ...DEFAULT_REMOTE_CONFIG };
  }
}

function persistAndNotify(next: AndroidRemoteConfig): void {
  cachedConfig = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  listeners.forEach((fn) => {
    try {
      fn(next);
    } catch {
      // Ignore listener errors
    }
  });
}

export function getCachedRemoteAppConfig(): AndroidRemoteConfig {
  return cachedConfig;
}

export function setRemoteAppConfigForRuntime(raw: Partial<AndroidRemoteConfig>): AndroidRemoteConfig {
  const merged = normalizeRemoteConfig({ ...cachedConfig, ...raw });
  persistAndNotify(merged);
  return merged;
}

export function subscribeRemoteAppConfig(listener: RemoteConfigListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getRemoteApiBaseUrl(): string {
  return cachedConfig.apiBaseUrl || '';
}

export function getRemoteTurnConfig(): {
  turnUrl: string;
  turnUsername: string;
} {
  return {
    turnUrl: cachedConfig.turnUrl || '',
    turnUsername: cachedConfig.turnUsername || '',
  };
}

export function getRemoteFeatureFlags(): Record<string, boolean> {
  return cachedConfig.featureFlags;
}

export function isRemoteFeatureEnabled(flagName: string, defaultValue = true): boolean {
  const val = cachedConfig.featureFlags[flagName];
  return typeof val === 'boolean' ? val : defaultValue;
}

export function evaluateRemoteVersionPolicy(
  currentVersion: string = PK_CHAT_CLIENT_VERSION,
  config: AndroidRemoteConfig = cachedConfig
): RemoteVersionPolicyResult {
  const belowMinSupported = compareAppVersions(currentVersion, config.minSupportedVersion) < 0;
  const newerAvailable = compareAppVersions(config.latestVersion, currentVersion) > 0;
  const forceUpdate = belowMinSupported || (Boolean(config.forceUpdate) && newerAvailable);
  const updateAvailable = belowMinSupported || newerAvailable;

  return {
    updateAvailable,
    forceUpdate,
    belowMinSupported,
    currentVersion,
    latestVersion: config.latestVersion || currentVersion,
    minSupportedVersion: config.minSupportedVersion || currentVersion,
    playStoreUrl: config.playStoreUrl || PK_CHAT_PLAY_STORE_URL,
    releaseNotes:
      config.releaseNotes ||
      (belowMinSupported
        ? `Please update PK Chat to v${config.latestVersion} to keep enjoying calls, messaging, and security fixes.`
        : 'A newer version of PK Chat is available with compatibility and security improvements.'),
  };
}

export async function fetchRemoteAppConfigOnce(): Promise<AndroidRemoteConfig> {
  return cachedConfig;
}

export function initRemoteAppConfigSync(): () => void {
  return () => {};
}
