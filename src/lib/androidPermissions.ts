import { Capacitor } from '@capacitor/core';

export type AndroidPermissionFeature =
  | 'notifications'
  | 'camera'
  | 'microphone'
  | 'call_audio'
  | 'call_video';

export interface AndroidPermissionStatus {
  sdkInt: number;
  notifications: boolean;
  camera: boolean;
  microphone: boolean;
  bluetoothConnect: boolean;
  fullScreenIntent: boolean;
  canUseFullScreenIntent?: boolean;
}

export interface FeaturePermissionCheckResult {
  granted: boolean;
  nativeAndroid: boolean;
  status: AndroidPermissionStatus | null;
  deniedMessage?: string;
}

interface PkAndroidPermissionsNativeBridge {
  getPermissionStatusJson?: () => string;
  requestNotificationPermission?: () => void;
  requestCameraPermission?: () => void;
  requestAudioPermission?: () => void;
  requestCallPermissions?: (includeVideo: boolean) => void;
  setCallAudioMode?: (active: boolean, speakerOn: boolean) => void;
  startCallForegroundService?: (title: string, body: string, isVideo: boolean) => void;
  stopCallForegroundService?: () => void;
  openFullScreenIntentSettings?: () => void;
  openAppSettings?: () => void;
}

declare global {
  interface Window {
    PkAndroidPermissions?: PkAndroidPermissionsNativeBridge;
    __PK_ANDROID_RUNTIME__?: AndroidPermissionStatus;
  }
}

export function isNativeAndroidBridgeAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'android' &&
      Boolean(window.PkAndroidPermissions)
    );
  } catch {
    return Boolean(window.PkAndroidPermissions);
  }
}

export function getAndroidPermissionStatus(): AndroidPermissionStatus | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.PkAndroidPermissions?.getPermissionStatusJson?.();
    if (raw) {
      const parsed = JSON.parse(raw) as AndroidPermissionStatus;
      window.__PK_ANDROID_RUNTIME__ = parsed;
      return parsed;
    }
  } catch {
    // Fall back to cached runtime object
  }
  return window.__PK_ANDROID_RUNTIME__ || null;
}

export function needsFullScreenIntentApproval(): boolean {
  if (!isNativeAndroidBridgeAvailable()) return false;
  const st = getAndroidPermissionStatus();
  if (!st) return false;
  const allowed = st.fullScreenIntent ?? st.canUseFullScreenIntent ?? true;
  return st.sdkInt >= 34 && !allowed;
}

export function openAndroidFullScreenIntentSettings(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.PkAndroidPermissions?.openFullScreenIntentSettings) {
    window.PkAndroidPermissions.openFullScreenIntentSettings();
    return true;
  }
  return false;
}

export function openAndroidAppSettings(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.PkAndroidPermissions?.openAppSettings) {
    window.PkAndroidPermissions.openAppSettings();
    return true;
  }
  return false;
}

/**
 * Configures native Android AudioManager (MODE_IN_COMMUNICATION + speaker/earpiece routing)
 * so audio/video calls connect cleanly without requiring manual phone settings.
 */
export function setAndroidCallAudioMode(active: boolean, speakerOn: boolean): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.PkAndroidPermissions?.setCallAudioMode) {
      window.PkAndroidPermissions.setCallAudioMode(Boolean(active), Boolean(speakerOn));
      return true;
    }
  } catch {
    // Non-fatal on web or restricted OEM ROMs
  }
  return false;
}

export function startAndroidCallForegroundService(
  title: string,
  body: string,
  isVideo: boolean
): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.PkAndroidPermissions?.startCallForegroundService) {
      window.PkAndroidPermissions.startCallForegroundService(title, body, Boolean(isVideo));
      return true;
    }
  } catch {
    // Non-fatal
  }
  return false;
}

export function stopAndroidCallForegroundService(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.PkAndroidPermissions?.stopCallForegroundService) {
      window.PkAndroidPermissions.stopCallForegroundService();
      return true;
    }
  } catch {
    // Non-fatal
  }
  return false;
}

function buildDeniedMessage(
  feature: AndroidPermissionFeature,
  status: AndroidPermissionStatus | null
): string {
  switch (feature) {
    case 'camera':
      return 'Camera permission was denied. Tap "Open App Settings" to enable Camera for PK Chat.';
    case 'microphone':
      return 'Microphone permission was denied. Tap "Open App Settings" to enable Microphone for voice notes.';
    case 'notifications':
      return 'Notification permission is off. Enable Notifications in App Settings so incoming calls and messages alert you.';
    case 'call_video':
      if (status && !status.microphone && !status.camera) {
        return 'Microphone and Camera permissions were denied. Tap "Open App Settings" to enable them for video calls.';
      }
      if (status && !status.camera) {
        return 'Camera permission was denied. You can continue with audio or enable Camera in App Settings.';
      }
      return 'Microphone permission was denied. Tap "Open App Settings" to talk on PK Chat calls.';
    case 'call_audio':
    default:
      return 'Microphone permission was denied. Tap "Open App Settings" to talk on PK Chat calls.';
  }
}

function isFeatureSatisfied(
  feature: AndroidPermissionFeature,
  status: AndroidPermissionStatus | null
): boolean {
  if (!status) return true;
  switch (feature) {
    case 'notifications':
      return status.notifications;
    case 'camera':
      return status.camera;
    case 'microphone':
      return status.microphone;
    case 'call_audio':
      return status.microphone;
    case 'call_video':
      return status.microphone && status.camera;
    default:
      return true;
  }
}

/**
 * Requests Android runtime permissions gracefully right when a feature is used,
 * never blocking first launch. On standard web browsers, returns granted: true so
 * the browser's own getUserMedia / Notification prompt runs directly.
 */
export async function ensureFeaturePermissions(
  feature: AndroidPermissionFeature
): Promise<FeaturePermissionCheckResult> {
  if (!isNativeAndroidBridgeAvailable() || typeof window === 'undefined') {
    return { granted: true, nativeAndroid: false, status: null };
  }

  const bridge = window.PkAndroidPermissions!;
  const current = getAndroidPermissionStatus();
  if (current && isFeatureSatisfied(feature, current)) {
    return { granted: true, nativeAndroid: true, status: current };
  }

  return new Promise<FeaturePermissionCheckResult>((resolve) => {
    let settled = false;
    const finish = (status: AndroidPermissionStatus | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('pkchat-android-permissions-result', onResult as EventListener);
      window.clearTimeout(timer);
      const granted = isFeatureSatisfied(feature, status);
      resolve({
        granted,
        nativeAndroid: true,
        status,
        deniedMessage: granted ? undefined : buildDeniedMessage(feature, status),
      });
    };

    const onResult = (ev: CustomEvent<{ granted?: boolean; status?: AndroidPermissionStatus }>) => {
      const nextStatus = ev.detail?.status || getAndroidPermissionStatus();
      finish(nextStatus);
    };

    window.addEventListener('pkchat-android-permissions-result', onResult as EventListener);
    const timer = window.setTimeout(() => {
      finish(getAndroidPermissionStatus());
    }, 25000);

    try {
      if (feature === 'notifications') {
        bridge.requestNotificationPermission?.();
      } else if (feature === 'camera') {
        bridge.requestCameraPermission?.();
      } else if (feature === 'microphone') {
        bridge.requestAudioPermission?.();
      } else if (feature === 'call_audio') {
        bridge.requestCallPermissions?.(false);
      } else {
        bridge.requestCallPermissions?.(true);
      }
    } catch {
      finish(getAndroidPermissionStatus());
    }
  });
}

/**
 * Converts WebView / browser getUserMedia exceptions into clear, user-actionable messages
 * instead of raw DOMException strings or silent failures.
 */
export function formatMediaPermissionError(
  err: unknown,
  kind: 'microphone' | 'camera' | 'camera_and_mic'
): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : '';
  const label =
    kind === 'microphone'
      ? 'Microphone'
      : kind === 'camera'
        ? 'Camera'
        : 'Camera & Microphone';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /denied|permission/i.test(msg)) {
    return `${label} permission is denied. Allow ${label.toLowerCase()} access in your device settings to continue.`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return `No ${label.toLowerCase()} was detected on this device.`;
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return `${label} is currently in use by another app. Close the other app and try again.`;
  }
  if (msg) {
    return `${label} unavailable: ${msg}`;
  }
  return `${label} permission is required. Allow access in your device settings and try again.`;
}

export type PermissionPreflightState = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface CallPermissionPreflightResult {
  microphone: PermissionPreflightState;
  camera: PermissionPreflightState;
  mediaDevicesAvailable: boolean;
  canProceedAudio: boolean;
  canProceedVideo: boolean;
  warningMessage: string | null;
}

async function queryBrowserPermission(name: 'microphone' | 'camera'): Promise<PermissionPreflightState> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unknown';
  }
  try {
    const status = await navigator.permissions.query({ name: name as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
  } catch {
    // Some browsers/WebViews do not expose camera/microphone via Permissions API
  }
  return 'unknown';
}

export async function checkCallMediaPermissions(
  wantVideo: boolean
): Promise<CallPermissionPreflightResult> {
  const mediaDevicesAvailable =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');

  if (!mediaDevicesAvailable) {
    return {
      microphone: 'denied',
      camera: wantVideo ? 'denied' : 'unknown',
      mediaDevicesAvailable: false,
      canProceedAudio: false,
      canProceedVideo: false,
      warningMessage: wantVideo
        ? 'Camera & microphone are unavailable in this browser context. Open PK Chat over HTTPS or on Android.'
        : 'Microphone is unavailable in this browser context. Open PK Chat over HTTPS or on Android.',
    };
  }

  if (isNativeAndroidBridgeAvailable()) {
    const nativeStatus = getAndroidPermissionStatus();
    if (nativeStatus) {
      const mic: PermissionPreflightState = nativeStatus.microphone ? 'granted' : 'prompt';
      const cam: PermissionPreflightState = wantVideo
        ? nativeStatus.camera
          ? 'granted'
          : 'prompt'
        : 'unknown';
      return {
        microphone: mic,
        camera: cam,
        mediaDevicesAvailable: true,
        canProceedAudio: true,
        canProceedVideo: wantVideo,
        warningMessage: null,
      };
    }
  }

  const [microphone, camera] = await Promise.all([
    queryBrowserPermission('microphone'),
    wantVideo ? queryBrowserPermission('camera') : Promise.resolve<PermissionPreflightState>('unknown'),
  ]);

  let warningMessage: string | null = null;
  if (microphone === 'denied' && wantVideo && camera === 'denied') {
    warningMessage =
      'Microphone and Camera permissions are blocked. Allow access in browser/app settings to place your video call.';
  } else if (microphone === 'denied') {
    warningMessage =
      'Microphone permission is blocked. Allow microphone access in browser/app settings to talk on calls.';
  } else if (wantVideo && camera === 'denied') {
    warningMessage =
      'Camera permission is blocked — call can continue in voice-only mode or after enabling Camera.';
  }

  return {
    microphone,
    camera,
    mediaDevicesAvailable: true,
    canProceedAudio: microphone !== 'denied',
    canProceedVideo: microphone !== 'denied' && camera !== 'denied',
    warningMessage,
  };
}
