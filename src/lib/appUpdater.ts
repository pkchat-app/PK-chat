import { registerSW } from 'virtual:pwa-register';
import {
  PK_CHAT_ANDROID_PACKAGE,
  PK_CHAT_CLIENT_VERSION,
  PK_CHAT_PLAY_STORE_URL,
} from './appVersion';
import { isStaticHostedWithoutApi, resolveApiUrl } from './api';
import {
  AndroidRemoteConfig,
  compareAppVersions,
  evaluateRemoteVersionPolicy,
  fetchRemoteAppConfigOnce,
  subscribeRemoteAppConfig,
} from './remoteAppConfig';

export { PK_CHAT_ANDROID_PACKAGE, PK_CHAT_CLIENT_VERSION, PK_CHAT_PLAY_STORE_URL };

export interface NativePlayAppUpdateBridge {
  checkForUpdate?: () => Promise<{ updateAvailable?: boolean; availableVersionCode?: number }>;
  startUpdateFlow?: (options?: { mode?: 'immediate' | 'flexible' }) => Promise<void>;
  getAppUpdateInfo?: () => Promise<{ updateAvailability?: number; availableVersionCode?: number }>;
  performImmediateUpdate?: () => Promise<void>;
  startFlexibleUpdate?: () => Promise<void>;
}

export interface AppUpdateCheckResult {
  updateAvailable: boolean;
  forceUpdate?: boolean;
  majorStoreRelease?: boolean;
  minSupportedVersion?: string;
  source:
    | 'play_store_native'
    | 'pwa_service_worker'
    | 'firestore_remote_config'
    | 'cloud_version'
    | 'up_to_date';
  currentVersion: string;
  latestVersion: string;
  playStoreUrl: string;
  releaseNotes?: string;
  checkedAt: string;
  canApplyInPlace: boolean;
}

type UpdateListener = (state: AppUpdateState) => void;

export interface AppUpdateState {
  checking: boolean;
  updating: boolean;
  updateAvailable: boolean;
  forceUpdate: boolean;
  majorStoreRelease: boolean;
  minSupportedVersion: string;
  playStoreUrl: string;
  source: AppUpdateCheckResult['source'];
  currentVersion: string;
  latestVersion: string;
  releaseNotes: string;
  lastCheckedAt: string | null;
  statusMessage: string | null;
  error: string | null;
}

function getNativePlayUpdateBridge(): NativePlayAppUpdateBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpbAppUpdate?: NativePlayAppUpdateBridge;
    AndroidAppUpdate?: NativePlayAppUpdateBridge;
    Capacitor?: { Plugins?: { AppUpdate?: NativePlayAppUpdateBridge } };
  };
  return win.SpbAppUpdate || win.Capacitor?.Plugins?.AppUpdate || win.AndroidAppUpdate || null;
}

function openExternalStoreUrl(url: string): void {
  if (typeof document === 'undefined' || !/^https:\/\//i.test(url)) return;
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

class AppUpdateManager {
  private state: AppUpdateState = {
    checking: false,
    updating: false,
    updateAvailable: false,
    forceUpdate: false,
    majorStoreRelease: false,
    minSupportedVersion: '2026.11.01',
    playStoreUrl: PK_CHAT_PLAY_STORE_URL,
    source: 'up_to_date',
    currentVersion: PK_CHAT_CLIENT_VERSION,
    latestVersion: PK_CHAT_CLIENT_VERSION,
    releaseNotes: 'Latest global translation, Security Shield & SOS release active.',
    lastCheckedAt: null,
    statusMessage: null,
    error: null,
  };

  private listeners = new Set<UpdateListener>();
  private swRegistered = false;
  private remoteSubscribed = false;
  private swUpdateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
  private swWaitingAvailable = false;
  private pendingAutoReload = false;
  private reloadingForUpdate = false;
  private lastAutoPollMs = 0;
  private autoPollStarted = false;

  getState(): AppUpdateState {
    return this.state;
  }

  subscribe(listener: UpdateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(patch: Partial<AppUpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => {
      try {
        fn(this.state);
      } catch {
        // Ignore subscriber cleanup errors
      }
    });
  }

  private applyRemoteConfigPolicy(cfg: AndroidRemoteConfig, checkedAt: string): void {
    const policy = evaluateRemoteVersionPolicy(PK_CHAT_CLIENT_VERSION, cfg);
    if (!policy.updateAvailable) return;
    this.setState({
      updateAvailable: true,
      forceUpdate: policy.forceUpdate,
      minSupportedVersion: policy.minSupportedVersion,
      playStoreUrl: policy.playStoreUrl,
      source: 'firestore_remote_config',
      latestVersion: policy.latestVersion,
      releaseNotes: policy.releaseNotes,
      lastCheckedAt: checkedAt,
      statusMessage: policy.forceUpdate
        ? `Update required (min v${policy.minSupportedVersion}). Tap Update Now for v${policy.latestVersion}.`
        : `New PK Chat v${policy.latestVersion} is available.`,
    });
  }

  private triggerSmoothReload(): void {
    if (this.reloadingForUpdate || typeof window === 'undefined' || !window.location?.reload) return;
    this.reloadingForUpdate = true;
    window.location.reload();
  }

  private startBackgroundUpdatePolling(): void {
    if (this.autoPollStarted || typeof window === 'undefined') return;
    this.autoPollStarted = true;
    this.lastAutoPollMs = Date.now();

    // Automatically check every 30 minutes for new releases or SW updates
    window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      this.lastAutoPollMs = Date.now();
      void this.checkForAppUpdates();
    }, 30 * 60_000);

    // Also refresh check when returning to app after >= 10 minutes
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (Date.now() - this.lastAutoPollMs >= 10 * 60_000) {
          this.lastAutoPollMs = Date.now();
          void this.checkForAppUpdates();
        }
      });
    }
  }

  ensureServiceWorkerRegistered(): void {
    if (!this.remoteSubscribed) {
      this.remoteSubscribed = true;
      subscribeRemoteAppConfig((cfg) => {
        this.applyRemoteConfigPolicy(cfg, new Date().toISOString());
      });
    }
    this.startBackgroundUpdatePolling();
    if (this.swRegistered || typeof window === 'undefined') return;
    this.swRegistered = true;
    try {
      if ('serviceWorker' in navigator) {
        const host = (window.location?.hostname || '').toLowerCase();
        const isDevPreviewOrigin =
          Boolean(import.meta.env.DEV) ||
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host.startsWith('ais-dev-');

        if (isDevPreviewOrigin) {
          // Never allow a stale Service Worker cache to blank the dev/preview pane after updates
          void navigator.serviceWorker
            .getRegistrations()
            .then((regs) => Promise.all(regs.map((r) => r.unregister().catch(() => false))))
            .catch(() => undefined);
          if ('caches' in window) {
            void caches
              .keys()
              .then((keys) =>
                Promise.all(
                  keys
                    .filter((k) => k.startsWith('pkchat-'))
                    .map((k) => caches.delete(k).catch(() => false))
                )
              )
              .catch(() => undefined);
          }
          return;
        }

        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (this.pendingAutoReload) {
            this.triggerSmoothReload();
          }
        });
        navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
          const data = event?.data as { type?: string } | undefined;
          if (data?.type === 'PKCHAT_SW_UPDATED' && this.pendingAutoReload) {
            this.triggerSmoothReload();
          }
        });

        const baseUrl = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
        const swUrl = `${baseUrl}sw.js`;
        void navigator.serviceWorker
          .register(swUrl, { scope: baseUrl })
          .then((reg) => {
            const markWaiting = () => {
              this.swWaitingAvailable = true;
              this.setState({
                updateAvailable: true,
                majorStoreRelease: false,
                source: 'pwa_service_worker',
                statusMessage: 'New Update Available — tap Update Now to apply smoothly.',
              });
            };
            if (reg.waiting) {
              markWaiting();
            }
            reg.addEventListener('updatefound', () => {
              const installing = reg.installing;
              if (!installing) return;
              installing.addEventListener('statechange', () => {
                if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                  markWaiting();
                }
              });
            });
            this.swUpdateFn = async (reloadPage = true) => {
              this.pendingAutoReload = reloadPage;
              try {
                if (reg.waiting) {
                  reg.waiting.postMessage({ type: 'SKIP_WAITING' });
                  if (reloadPage) {
                    // Fallback reload if controllerchange does not fire within 1.5s
                    window.setTimeout(() => {
                      this.triggerSmoothReload();
                    }, 1500);
                  }
                  return;
                }
                await reg.update();
              } catch {
                // Non-fatal
              }
              if (reloadPage) {
                this.triggerSmoothReload();
              }
            };
          })
          .catch(() => {
            // Fallback to VitePWA registration when root /sw.js is unavailable (e.g. subpath hosting)
            try {
              const updateSW = registerSW({
                immediate: true,
                onNeedRefresh: () => {
                  this.swWaitingAvailable = true;
                  this.setState({
                    updateAvailable: true,
                    majorStoreRelease: false,
                    source: 'pwa_service_worker',
                    statusMessage: 'New Update Available — tap Update Now to apply smoothly.',
                  });
                },
                onOfflineReady: () => {},
                onRegisterError: () => {},
              });
              this.swUpdateFn = updateSW;
            } catch {
              // Ignore in restricted preview iframes
            }
          });
      }
    } catch {
      // Ignore in restricted preview iframes
    }
  }

  /**
   * Checks:
   * 1. Native Android Play Store In-App Update bridge (Play Core)
   * 2. Firestore remote config (`app_config/android`) minimum-supported-version & feature policy
   * 3. Live PWA Service Worker update status
   * 4. Backend `/api/app/version` endpoint (when an Express backend is reachable)
   */
  async checkForAppUpdates(): Promise<AppUpdateCheckResult> {
    this.ensureServiceWorkerRegistered();
    this.setState({ checking: true, error: null });
    const checkedAt = new Date().toISOString();

    try {
      // 1. Native Android Play Store In-App Update bridge check
      const nativeBridge = getNativePlayUpdateBridge();
      if (nativeBridge) {
        if (nativeBridge.checkForUpdate) {
          const nativeInfo = await nativeBridge.checkForUpdate();
          if (nativeInfo?.updateAvailable) {
            const res: AppUpdateCheckResult = {
              updateAvailable: true,
              source: 'play_store_native',
              currentVersion: PK_CHAT_CLIENT_VERSION,
              latestVersion: nativeInfo.availableVersionCode
                ? `Play build ${nativeInfo.availableVersionCode}`
                : 'New Play Store Release',
              playStoreUrl: PK_CHAT_PLAY_STORE_URL,
              releaseNotes: 'Google Play Store In-App Update ready for installation.',
              checkedAt,
              canApplyInPlace: true,
            };
            this.setState({
              checking: false,
              updateAvailable: true,
              source: 'play_store_native',
              latestVersion: res.latestVersion,
              releaseNotes: res.releaseNotes || '',
              lastCheckedAt: checkedAt,
              statusMessage: 'New version available on Google Play Store.',
            });
            return res;
          }
        } else if (nativeBridge.getAppUpdateInfo) {
          const info = await nativeBridge.getAppUpdateInfo();
          if (info?.updateAvailability === 2) {
            const res: AppUpdateCheckResult = {
              updateAvailable: true,
              source: 'play_store_native',
              currentVersion: PK_CHAT_CLIENT_VERSION,
              latestVersion: info.availableVersionCode
                ? `Play build ${info.availableVersionCode}`
                : 'New Play Store Release',
              playStoreUrl: PK_CHAT_PLAY_STORE_URL,
              releaseNotes: 'Google Play Store update ready.',
              checkedAt,
              canApplyInPlace: true,
            };
            this.setState({
              checking: false,
              updateAvailable: true,
              source: 'play_store_native',
              latestVersion: res.latestVersion,
              releaseNotes: res.releaseNotes || '',
              lastCheckedAt: checkedAt,
              statusMessage: 'New version available on Google Play Store.',
            });
            return res;
          }
        }
      }

      // 2. Dynamic Firestore remote config (`app_config/android`) check — works offline/cached & in APKs
      const remoteCfg = await fetchRemoteAppConfigOnce();
      const remotePolicy = evaluateRemoteVersionPolicy(PK_CHAT_CLIENT_VERSION, remoteCfg);
      if (remotePolicy.updateAvailable) {
        const res: AppUpdateCheckResult = {
          updateAvailable: true,
          forceUpdate: remotePolicy.forceUpdate,
          minSupportedVersion: remotePolicy.minSupportedVersion,
          source: 'firestore_remote_config',
          currentVersion: PK_CHAT_CLIENT_VERSION,
          latestVersion: remotePolicy.latestVersion,
          playStoreUrl: remotePolicy.playStoreUrl,
          releaseNotes: remotePolicy.releaseNotes,
          checkedAt,
          canApplyInPlace: !isStaticHostedWithoutApi(),
        };
        this.setState({
          checking: false,
          updateAvailable: true,
          forceUpdate: remotePolicy.forceUpdate,
          minSupportedVersion: remotePolicy.minSupportedVersion,
          playStoreUrl: remotePolicy.playStoreUrl,
          source: 'firestore_remote_config',
          latestVersion: remotePolicy.latestVersion,
          releaseNotes: remotePolicy.releaseNotes,
          lastCheckedAt: checkedAt,
          statusMessage: remotePolicy.forceUpdate
            ? `Update required (min v${remotePolicy.minSupportedVersion}). Tap Update Now for v${remotePolicy.latestVersion}.`
            : `New version ${remotePolicy.latestVersion} is available.`,
        });
        return res;
      }

      // 3. Live Service Worker check
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) {
            await reg.update();
            if (reg.waiting || this.swWaitingAvailable) {
              this.swWaitingAvailable = true;
              const res: AppUpdateCheckResult = {
                updateAvailable: true,
                source: 'pwa_service_worker',
                currentVersion: PK_CHAT_CLIENT_VERSION,
                latestVersion: `${PK_CHAT_CLIENT_VERSION}+new`,
                playStoreUrl: remotePolicy.playStoreUrl,
                releaseNotes: 'Fresh PK Chat bundle cached in background and ready to apply.',
                checkedAt,
                canApplyInPlace: true,
              };
              this.setState({
                checking: false,
                updateAvailable: true,
                source: 'pwa_service_worker',
                latestVersion: res.latestVersion,
                releaseNotes: res.releaseNotes || '',
                lastCheckedAt: checkedAt,
                statusMessage: 'App update ready — tap Update Now to apply.',
              });
              return res;
            }
          }
        } catch {
          // Non-fatal in iframe dev mode
        }
      }

      // 4. Authoritative backend version check (/api/app-version) when backend API is available
      let latestVersion = PK_CHAT_CLIENT_VERSION;
      let releaseNotes = 'PK Chat is running the latest verified build.';
      let serverSaysUpdate = false;
      let serverForceUpdate = false;
      let serverMajorStoreRelease = false;
      let serverMinSupportedVersion = remotePolicy.minSupportedVersion;
      let serverPlayStoreUrl = remotePolicy.playStoreUrl || PK_CHAT_PLAY_STORE_URL;

      if (typeof fetch !== 'undefined' && !isStaticHostedWithoutApi()) {
        const verController = new AbortController();
        const verTimer = globalThis.setTimeout(() => verController.abort(), 6000);
        try {
          const resp = await fetch(
            resolveApiUrl(`/api/app-version?clientVersion=${encodeURIComponent(PK_CHAT_CLIENT_VERSION)}`),
            { cache: 'no-store', signal: verController.signal }
          );
          const contentType = resp.headers.get('content-type') || '';
          if (resp.ok && contentType.includes('application/json')) {
            const data = (await resp.json()) as {
              latestVersion?: string;
              minSupportedVersion?: string;
              updateAvailable?: boolean;
              forceUpdate?: boolean;
              majorStoreRelease?: boolean;
              playStoreUrl?: string;
              releaseNotes?: string;
            };
            if (data.latestVersion) {
              latestVersion = data.latestVersion;
              serverSaysUpdate =
                Boolean(data.updateAvailable) ||
                compareAppVersions(latestVersion, PK_CHAT_CLIENT_VERSION) > 0;
            }
            if (data.minSupportedVersion) {
              serverMinSupportedVersion = data.minSupportedVersion;
            }
            if (data.playStoreUrl && /^https:\/\//i.test(data.playStoreUrl)) {
              serverPlayStoreUrl = data.playStoreUrl;
            }
            serverForceUpdate = Boolean(data.forceUpdate);
            serverMajorStoreRelease = Boolean(data.majorStoreRelease);
            if (data.releaseNotes) {
              releaseNotes = data.releaseNotes;
            }
          }
        } finally {
          globalThis.clearTimeout(verTimer);
        }
      }

      const result: AppUpdateCheckResult = {
        updateAvailable: serverSaysUpdate,
        forceUpdate: serverForceUpdate,
        majorStoreRelease: serverMajorStoreRelease,
        minSupportedVersion: serverMinSupportedVersion,
        source: serverSaysUpdate ? 'cloud_version' : 'up_to_date',
        currentVersion: PK_CHAT_CLIENT_VERSION,
        latestVersion,
        playStoreUrl: serverPlayStoreUrl,
        releaseNotes,
        checkedAt,
        canApplyInPlace: !serverMajorStoreRelease,
      };

      this.setState({
        checking: false,
        updateAvailable: serverSaysUpdate,
        forceUpdate: serverForceUpdate,
        majorStoreRelease: serverMajorStoreRelease,
        minSupportedVersion: serverMinSupportedVersion,
        playStoreUrl: serverPlayStoreUrl,
        source: result.source,
        latestVersion,
        releaseNotes,
        lastCheckedAt: checkedAt,
        statusMessage: serverSaysUpdate
          ? serverMajorStoreRelease
            ? `New Play Store release ${latestVersion} available — tap Update Now.`
            : `New Update Available (${latestVersion}) — tap Update Now to refresh.`
          : `You are up to date (v${PK_CHAT_CLIENT_VERSION}).`,
      });

      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Auto-update check failed.';
      this.setState({
        checking: false,
        lastCheckedAt: checkedAt,
        error: message,
      });
      return {
        updateAvailable: false,
        source: 'up_to_date',
        currentVersion: PK_CHAT_CLIENT_VERSION,
        latestVersion: PK_CHAT_CLIENT_VERSION,
        playStoreUrl: PK_CHAT_PLAY_STORE_URL,
        checkedAt,
        canApplyInPlace: false,
      };
    }
  }

  /**
   * Executes Immediate or Flexible update flow:
   * - Play Store native bridge when available
   * - Play Store external link when running as native APK with a remote Firestore update
   * - Service Worker activation + clean reload for PWA / Web
   */
  async startUpdateFlow(mode: 'immediate' | 'flexible' = 'immediate'): Promise<void> {
    this.setState({ updating: true, error: null });
    try {
      const nativeBridge = getNativePlayUpdateBridge();
      if (nativeBridge) {
        if (nativeBridge.startUpdateFlow) {
          await nativeBridge.startUpdateFlow({ mode });
          this.setState({ updating: false, statusMessage: 'Play Store update flow started.' });
          return;
        }
        if (mode === 'immediate' && nativeBridge.performImmediateUpdate) {
          await nativeBridge.performImmediateUpdate();
          this.setState({ updating: false, statusMessage: 'Immediate Play Store update started.' });
          return;
        }
        if (nativeBridge.startFlexibleUpdate) {
          await nativeBridge.startFlexibleUpdate();
          this.setState({ updating: false, statusMessage: 'Flexible Play Store update started.' });
          return;
        }
      }

      if (
        this.state.majorStoreRelease ||
        (this.state.source === 'firestore_remote_config' && isStaticHostedWithoutApi())
      ) {
        openExternalStoreUrl(this.state.playStoreUrl || PK_CHAT_PLAY_STORE_URL);
        this.setState({
          updating: false,
          statusMessage: 'Opening Google Play Store to install the latest PK Chat release.',
        });
        return;
      }

      if (this.swUpdateFn && this.swWaitingAvailable) {
        await this.swUpdateFn(true);
        this.setState({
          updating: false,
          updateAvailable: false,
          statusMessage: 'Applying update...',
        });
        return;
      }

      this.triggerSmoothReload();
    } catch (err) {
      this.setState({
        updating: false,
        error: err instanceof Error ? err.message : 'Failed to start update flow.',
      });
    }
  }

  dismissBanner(): void {
    if (this.state.forceUpdate) return;
    this.setState({ updateAvailable: false });
  }
}

export const appUpdater = new AppUpdateManager();
