import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellPlus,
  Camera,
  CircleDot,
  CreditCard,
  Download,
  Grid,
  HelpCircle,
  Languages,
  Lock,
  MessageSquare,
  MoreVertical,
  Palette,
  Phone,
  QrCode,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  User,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { ALL_SCREENS_META, BRAND_LOGO_URL } from '../data/constants';
import { usePkChat } from '../context/PkChatContext';
import { ScreenId } from '../types/pkchat';
import { GlobalSecurityOverlay } from './GlobalSecurityOverlay';
import { EmergencySosIncomingOverlay } from './EmergencySosIncomingOverlay';
import { IncomingCallOverlay } from './IncomingCallOverlay';
import { QrCodeModal, QrModalInitialTab } from './QrCodeModal';
import { StoreDownloadModal } from './StoreDownloadModal';
import { UserAvatar } from './UserAvatar';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { UiTranslationKey, useAppI18n } from '../lib/i18n';
import { getDisplayNameForUi } from '../lib/pkLocalProfile';
import {
  BRAND_THEME_EVENT,
  LightBrandTheme,
  getLightBrandTheme,
} from '../lib/appearanceTheme';
import { RememberModal, RememberModalDraft } from './RememberModal';
import { RememberDueOverlay } from './RememberDueOverlay';
import {
  REMINDERS_CHANGED_EVENT,
  REMINDERS_CHANNEL,
  getActivePendingRemindersCount,
} from '../lib/rememberReminders';
import { OFFICIAL_READ_CHANGED_EVENT, getReadOfficialIds } from '../lib/officialInboxEngine';
import { SafeRenderBoundary } from './ErrorBoundary';

const PRIMARY_NAV: Array<{
  id: ScreenId;
  navKey: string;
  labelKey: UiTranslationKey;
  fallback: string;
  icon: React.ComponentType<{ className?: string }>;
  isDialPad?: boolean;
}> = [
  { id: 'chat_list', navKey: 'chat_list', labelKey: 'nav.chats', fallback: 'Chats', icon: MessageSquare },
  { id: 'status_updates', navKey: 'status_updates', labelKey: 'nav.updates', fallback: 'Updates', icon: CircleDot },
  { id: 'audio_call', navKey: 'audio_call', labelKey: 'nav.calls', fallback: 'Calls', icon: Phone },
  { id: 'audio_call', navKey: 'dial_pad', labelKey: 'nav.calls', fallback: 'Dial Pad', icon: Grid, isDialPad: true },
  { id: 'contacts', navKey: 'contacts', labelKey: 'nav.contacts', fallback: 'Contacts', icon: Users },
  { id: 'sos_emergency', navKey: 'sos_emergency', labelKey: 'nav.sos', fallback: 'SOS', icon: AlertTriangle },
  { id: 'disaster_alerts', navKey: 'disaster_alerts', labelKey: 'nav.alerts', fallback: 'Alerts', icon: Bell },
];

const SECONDARY_NAV: Array<{
  id: ScreenId;
  labelKey: UiTranslationKey;
  fallback: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'profile', labelKey: 'nav.profile', fallback: 'Profile & Settings', icon: User },
  { id: 'translation_settings', labelKey: 'nav.language', fallback: 'Language & Translation', icon: Languages },
  { id: 'wallpaper_gallery', labelKey: 'nav.appearance', fallback: 'Appearance & Wallpaper', icon: Palette },
  { id: 'subscription', labelKey: 'nav.subscription', fallback: 'Subscription', icon: CreditCard },
  { id: 'privacy_security', labelKey: 'nav.security', fallback: 'Security', icon: Shield },
  { id: 'app_lock', labelKey: 'nav.appLock', fallback: 'App Lock', icon: Lock },
  { id: 'admin_dashboard', labelKey: 'nav.adminConsole', fallback: 'Admin Console', icon: ShieldCheck },
  { id: 'mirror_preview', labelKey: 'nav.mirrorPreview', fallback: 'Mobile Mirror View', icon: Smartphone },
  { id: 'help_support', labelKey: 'nav.helpStores', fallback: 'Help & Stores', icon: HelpCircle },
];

export function ScreenNavigator({ children }: { children: React.ReactNode }) {
  const {
    activeScreen,
    setActiveScreen,
    userProfile,
    profileMedia,
    userAccount,
    isAdminUser,
    lockAppNow,
    userSettings,
    consentedLocation,
    selectedCountry,
    unseenStatusCount,
    unreadMessagesCount,
    unseenMissedCallsCount,
    markMissedCallsSeen,
    weatherSnapshot,
    refreshWeatherNow,
    intentionalDataOff,
    emergencyContacts,
    triggerQuickSosOneTap,
    disasterAlerts,
  } = usePkChat();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);
  const [qrModalTab, setQrModalTab] = useState<QrModalInitialTab | null>(null);
  const [rememberModalOpen, setRememberModalOpen] = useState(false);
  const [rememberDraft, setRememberDraft] = useState<RememberModalDraft | null>(null);
  const [pendingRemindersCount, setPendingRemindersCount] = useState<number>(() =>
    getActivePendingRemindersCount(userProfile?.uid)
  );
  const [dialPadModeActive, setDialPadModeActive] = useState<boolean>(false);
  const [sosConfirmModalOpen, setSosConfirmModalOpen] = useState(false);
  const [sosConfirmBusy, setSosConfirmBusy] = useState(false);
  const [sosFeedbackToast, setSosFeedbackToast] = useState<string | null>(null);
  const quickMenuRef = useRef<HTMLDivElement | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const mountedRef = useRef(true);
  const pendingTimersRef = useRef<number[]>([]);
  const isOnline = useOnlineStatus();
  const { t } = useAppI18n();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingTimersRef.current.forEach((id) => window.clearTimeout(id));
      pendingTimersRef.current = [];
    };
  }, []);

  const scheduleSafeTimeout = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      pendingTimersRef.current = pendingTimersRef.current.filter((tId) => tId !== id);
      if (mountedRef.current) fn();
    }, ms);
    pendingTimersRef.current.push(id);
    return id;
  };

  const SWIPEABLE_SCREENS: ScreenId[] = ['chat_list', 'status_updates', 'audio_call'];
  const isFullScreenMobileChat =
    activeScreen === 'individual_chat' || activeScreen === 'group_chat';
  const handleMainTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'input, textarea, select, canvas, [data-no-swipe="true"], .stories-container, .overflow-x-auto'
      )
    ) {
      swipeStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    swipeStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() };
  };

  const handleMainTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    const idx = SWIPEABLE_SCREENS.indexOf(activeScreen);
    if (idx < 0) return;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const elapsed = Date.now() - start.time;
    if (elapsed > 600 || Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    if (dx < 0 && idx < SWIPEABLE_SCREENS.length - 1) {
      setDialPadModeActive(false);
      setActiveScreen(SWIPEABLE_SCREENS[idx + 1]);
    } else if (dx > 0 && idx > 0) {
      setDialPadModeActive(false);
      setActiveScreen(SWIPEABLE_SCREENS[idx - 1]);
    }
  };
  const [lightBrandTheme, setLightBrandThemeState] = useState<LightBrandTheme>(() =>
    getLightBrandTheme()
  );
  const isOceanBlue = lightBrandTheme === 'ocean_blue' || lightBrandTheme === 'sky_glass';
  void consentedLocation;
  void selectedCountry;
  void isOceanBlue;

  const [officialReadTick, setOfficialReadTick] = useState(0);
  const unreadDisasterAlertsCount = React.useMemo(() => {
    void officialReadTick;
    const readSet = new Set(getReadOfficialIds(userProfile?.uid));
    return (Array.isArray(disasterAlerts) ? disasterAlerts : []).filter(
      (a) => a && a.alertId && !readSet.has(`disaster_${a.alertId}`)
    ).length;
  }, [disasterAlerts, officialReadTick, userProfile?.uid]);

  useEffect(() => {
    const syncCount = () => {
      setPendingRemindersCount(getActivePendingRemindersCount(userProfile?.uid));
    };
    const syncOfficialRead = () => setOfficialReadTick((v) => v + 1);
    syncCount();
    const onOpenRemember = (ev: Event) => {
      const detail = (ev as CustomEvent<RememberModalDraft | undefined>).detail || null;
      setRememberDraft(detail);
      setRememberModalOpen(true);
    };
    const onCallsMode = (ev: Event) => {
      const mode = (ev as CustomEvent<'calls' | 'dialer'>).detail;
      setDialPadModeActive(mode === 'dialer');
    };
    const onOpenFullscreenCall = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          targetUid?: string;
          participantIds?: string[];
          callType?: 'audio' | 'video';
          targetName?: string;
          targetPhone?: string;
          startedAtMs?: number;
        }>
      ).detail;
      if (!detail) return;
      const callType: 'audio' | 'video' = detail.callType === 'video' ? 'video' : 'audio';
      const pendingCall = {
        ...detail,
        callType,
        startedAtMs: detail.startedAtMs || Date.now(),
      };
      (window as unknown as { __pkPendingOutgoingCall?: typeof pendingCall }).__pkPendingOutgoingCall =
        pendingCall;
      setDialPadModeActive(false);
      setActiveScreen(callType === 'video' ? 'video_call' : 'audio_call');
      scheduleSafeTimeout(() => {
        window.dispatchEvent(new CustomEvent('pkchat-start-outgoing-call', { detail: pendingCall }));
      }, 40);
    };
    window.addEventListener(REMINDERS_CHANGED_EVENT, syncCount);
    window.addEventListener(OFFICIAL_READ_CHANGED_EVENT, syncOfficialRead);
    window.addEventListener('pkchat-open-remember', onOpenRemember);
    window.addEventListener('pkchat-calls-mode', onCallsMode);
    window.addEventListener('pkchat-open-fullscreen-call', onOpenFullscreenCall);
    let ch: BroadcastChannel | null = null;
    if ('BroadcastChannel' in window) {
      try {
        ch = new BroadcastChannel(REMINDERS_CHANNEL);
        ch.onmessage = syncCount;
      } catch {
        ch = null;
      }
    }
    const win = window as unknown as {
      switchTab?: (tabName: string) => void;
      pressKey?: (val: string) => void;
      backspaceKey?: () => void;
      startCall?: (callType?: 'audio' | 'video' | 'voice') => void;
      startPKCall?: (rawPhone: string, callType?: 'audio' | 'video' | 'voice') => void;
      __pkPendingOutgoingCall?: {
        callType: 'audio' | 'video';
        targetName?: string;
        targetPhone?: string;
        startedAtMs?: number;
      };
    };

    win.switchTab = (tabName: string) => {
      const key = String(tabName || '').trim().toLowerCase();
      setDialPadModeActive(false);
      if (key === 'chats' || key === 'chat_list') {
        setActiveScreen('chat_list');
      } else if (key === 'updates' || key === 'status' || key === 'status_updates') {
        setActiveScreen('status_updates');
      } else if (key === 'calls' || key === 'audio' || key === 'audio_call') {
        setActiveScreen('audio_call');
      } else if (key === 'video' || key === 'video_call') {
        setActiveScreen('video_call');
      }
    };

    win.startPKCall = (rawPhone: string, callType: 'audio' | 'video' | 'voice' = 'audio') => {
      const cleanPhone = String(rawPhone || '').trim();
      const normalizedType: 'audio' | 'video' = callType === 'video' ? 'video' : 'audio';
      if (!cleanPhone) {
        showTemporarySosToast('தொலைபேசி எண்ணை உள்ளிடவும். (Please enter a phone number.)');
        setDialPadModeActive(true);
        setActiveScreen('audio_call');
        return;
      }
      const pendingCall = {
        callType: normalizedType,
        targetName: cleanPhone,
        targetPhone: cleanPhone,
        startedAtMs: Date.now(),
      };
      win.__pkPendingOutgoingCall = pendingCall;
      setDialPadModeActive(false);
      setActiveScreen(normalizedType === 'video' ? 'video_call' : 'audio_call');
      scheduleSafeTimeout(() => {
        window.dispatchEvent(new CustomEvent('pkchat-start-outgoing-call', { detail: pendingCall }));
      }, 40);
    };

    win.pressKey = (val: string) => {
      const digit = String(val || '').replace(/[^\d+*# -]/g, '');
      if (!digit) return;
      window.dispatchEvent(
        new CustomEvent('pkchat-dial-key', { detail: { action: 'append', value: digit } })
      );
    };

    win.backspaceKey = () => {
      window.dispatchEvent(
        new CustomEvent('pkchat-dial-key', { detail: { action: 'backspace' } })
      );
    };

    win.startCall = (callType: 'audio' | 'video' | 'voice' = 'audio') => {
      const inputEl = document.getElementById('dial-input') as HTMLInputElement | null;
      const rawPhone = (inputEl?.value || '').trim();
      if (!rawPhone) {
        window.dispatchEvent(
          new CustomEvent('pkchat-dial-key', { detail: { action: 'empty_error' } })
        );
        showTemporarySosToast('தொலைபேசி எண்ணை உள்ளிடவும். (Please enter a phone number.)');
        return;
      }
      win.startPKCall?.(rawPhone, callType);
    };

    return () => {
      window.removeEventListener(REMINDERS_CHANGED_EVENT, syncCount);
      window.removeEventListener(OFFICIAL_READ_CHANGED_EVENT, syncOfficialRead);
      window.removeEventListener('pkchat-open-remember', onOpenRemember);
      window.removeEventListener('pkchat-calls-mode', onCallsMode);
      window.removeEventListener('pkchat-open-fullscreen-call', onOpenFullscreenCall);
      delete win.switchTab;
      delete win.pressKey;
      delete win.backspaceKey;
      delete win.startCall;
      delete win.startPKCall;
      ch?.close();
    };
  }, [setActiveScreen, userProfile?.uid]);

  useEffect(() => {
    const onBrandTheme = (ev: Event) => {
      const detail = (ev as CustomEvent<LightBrandTheme>).detail;
      if (detail === 'sky_glass' || detail === 'ocean_blue') {
        setLightBrandThemeState(detail);
      } else {
        setLightBrandThemeState(getLightBrandTheme());
      }
    };
    window.addEventListener(BRAND_THEME_EVENT, onBrandTheme);
    return () => {
      window.removeEventListener(BRAND_THEME_EVENT, onBrandTheme);
    };
  }, []);

  useEffect(() => {
    if (!quickMenuOpen) return;
    const handleClickOutside = (ev: MouseEvent) => {
      if (quickMenuRef.current && !quickMenuRef.current.contains(ev.target as Node)) {
        setQuickMenuOpen(false);
      }
    };
    const handleEscape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setQuickMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [quickMenuOpen]);

  const showTemporarySosToast = (msg: string) => {
    if (!mountedRef.current) return;
    setSosFeedbackToast(msg);
    scheduleSafeTimeout(() => {
      setSosFeedbackToast((curr) => (curr === msg ? null : curr));
    }, 5200);
  };

  const handleConfirmOneTapSos = async () => {
    if (sosConfirmBusy) return;
    if (emergencyContacts.length === 0) {
      setSosConfirmModalOpen(false);
      setActiveScreen('sos_emergency');
      showTemporarySosToast('Add up to 3 personal SOS contacts to send an urgent rescue alert.');
      return;
    }
    setSosConfirmBusy(true);
    try {
      const res = await triggerQuickSosOneTap();
      setSosConfirmModalOpen(false);
      const gpsSuffix = res.hasGps
        ? ' with live GPS & direct call number'
        : res.locationError
          ? ` (GPS unavailable: ${res.locationError})`
          : ' with direct call number';
      showTemporarySosToast(
        res.queuedOffline
          ? `🆘 Device offline — SOS alert queued locally and will send automatically when data returns${res.offlineSmsDispatched ? ' · Cellular SIM SMS ready' : ''}.`
          : `🆘 Urgent SOS sent (3-Contact Relay Chain active for ${Math.min(3, Math.max(1, res.sentContacts))} contact(s))${gpsSuffix}${res.offlineSmsDispatched ? ' · SIM SMS ready' : ''}.`
      );
    } catch {
      setSosConfirmModalOpen(false);
      showTemporarySosToast('Unable to dispatch SOS right now. Open SOS Hub to retry.');
    } finally {
      setSosConfirmBusy(false);
    }
  };

  return (
    <div className="relative min-h-[100dvh] w-full flex flex-col bg-[linear-gradient(180deg,#dff3ff_0%,#c4e7ff_55%,#eaf7ff_100%)] dark:bg-[#020617] dark:bg-[radial-gradient(ellipse_at_top,rgba(0,198,255,0.14),rgba(10,25,47,0.92)_45%,#020617_100%)] text-[#0f172a] dark:text-[#f8fafc] overflow-x-clip">
      {/* Ambient Light-Blue Atmospheric Orbs for True Frosted Glass Depth */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden dark:hidden">
        <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-[#7dd3fc]/35 blur-3xl" />
        <div className="absolute top-1/3 -right-24 w-96 h-96 rounded-full bg-[#38bdf8]/25 blur-3xl" />
        <div className="absolute -bottom-24 left-1/3 w-96 h-96 rounded-full bg-[#0ea5e9]/20 blur-3xl" />
      </div>
      {/* Clean Frosted Glass Top App Bar (56px Height + Safe-Area Top Inset; hidden on mobile inside open chat) */}
      <header
        className={`${
          isFullScreenMobileChat ? 'hidden lg:block ' : ''
        }sticky top-0 z-30 pt-[env(safe-area-inset-top,0px)] pk-safe-top pk-safe-x bg-white/58 dark:bg-[#0a192f]/90 backdrop-blur-[14px] text-[#0369a1] dark:text-white border-b border-white/85 dark:border-white/10 shadow-[0_2px_14px_rgba(2,132,199,0.09)]`}
      >
        <div className="h-[56px] min-h-[56px] px-2.5 sm:px-4 lg:px-6 flex items-center justify-between gap-1.5 sm:gap-2 min-w-0">
        {/* Zone 1: Brand + Compact Always-Visible Glass Weather Pill */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
          <button
            onClick={() => setActiveScreen('chat_list')}
            className="flex items-center gap-1.5 sm:gap-2 whitespace-nowrap text-left min-h-[48px] shrink-0 group"
          >
            <span className="relative flex items-center justify-center w-8 h-8 aspect-square rounded-lg overflow-hidden bg-black shadow-[0_2px_10px_rgba(2,132,199,0.28)] group-hover:scale-105 transition-transform shrink-0">
              <img
                src={BRAND_LOGO_URL}
                alt="PK CHAT"
                className="w-full h-full object-contain"
                referrerPolicy="no-referrer"
              />
            </span>
            <span className="text-[18px] sm:text-[20px] font-bold tracking-tight leading-none text-[#0369a1] dark:bg-gradient-to-r dark:from-white dark:to-[#38bdf8] dark:bg-clip-text dark:text-transparent">
              PK Chat
            </span>
          </button>

          {/* Compact Always-Visible Glass Weather Pill in Top Header */}
          <button
            type="button"
            onClick={() => void refreshWeatherNow()}
            title={`${weatherSnapshot.city}: ${weatherSnapshot.condition} (${weatherSnapshot.tempC}°C) · Tap to refresh`}
            aria-label={`Weather: ${weatherSnapshot.tempC} degrees Celsius in ${weatherSnapshot.city}. Tap to refresh.`}
            className="pk-weather-pill hidden min-[380px]:inline-flex items-center gap-1 px-2 py-1 rounded-full bg-[#0284c7]/10 hover:bg-[#0284c7]/18 dark:bg-white/15 dark:hover:bg-white/25 border border-[#0284c7]/16 dark:border-white/20 text-[11px] font-semibold text-[#0369a1] dark:text-white whitespace-nowrap min-w-0 max-w-[96px] sm:max-w-[205px] transition-colors shrink"
          >
            <span aria-hidden="true" className="shrink-0">{weatherSnapshot.icon}</span>
            <span className="tabular-nums font-bold shrink-0">{weatherSnapshot.tempC}°C</span>
            <span className="hidden min-[390px]:inline text-[#0369a1]/80 dark:text-[#e0f2fe] truncate">
              · {weatherSnapshot.city}
            </span>
          </button>
        </div>

        {/* Zone 3: WhatsApp-Clean Header Actions (Camera + Search + More on mobile; full toolbar on sm+) */}
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          {intentionalDataOff && (
            <button
              type="button"
              onClick={() => setActiveScreen('profile')}
              title="Intentional Data-Off Mode active"
              className="hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded-full bg-slate-900/75 border border-white/25 text-[10px] font-bold text-slate-100 whitespace-nowrap"
            >
              <WifiOff className="w-3.5 h-3.5 text-slate-300" />
              <span>Data Off</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (
                activeScreen !== 'individual_chat' &&
                activeScreen !== 'group_chat' &&
                activeScreen !== 'status_updates'
              ) {
                setActiveScreen('status_updates');
              }
              window.setTimeout(() => window.dispatchEvent(new CustomEvent('pkchat-quick-camera')), 80);
            }}
            title="Quick Camera"
            aria-label="Open Quick Camera"
            className="flex w-[48px] h-[48px] min-h-[48px] min-w-[48px] items-center justify-center rounded-full hover:bg-[#0284c7]/12 dark:hover:bg-white/15 text-[#0369a1] dark:text-[#e0f2fe] dark:hover:text-white transition-colors"
          >
            <Camera className="w-[21px] h-[21px]" />
          </button>
          <button
            type="button"
            onClick={() => {
              setRememberDraft({ category: 'task', title: '' });
              setRememberModalOpen(true);
            }}
            title="PK Chat Remember Alerts"
            aria-label="Create Remember Alert"
            className="hidden sm:flex relative w-[48px] h-[48px] min-h-[48px] min-w-[48px] items-center justify-center rounded-full hover:bg-[#0284c7]/12 dark:hover:bg-white/15 text-[#0369a1] dark:text-[#e0f2fe] dark:hover:text-white transition-colors"
          >
            <BellPlus className="w-[21px] h-[21px]" />
            {pendingRemindersCount > 0 && (
              <span className="absolute top-0.5 right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#0284c7] text-white text-[9px] font-extrabold flex items-center justify-center shadow-xs">
                {pendingRemindersCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveScreen('chat_list');
              window.setTimeout(() => window.dispatchEvent(new CustomEvent('pkchat-focus-search')), 60);
            }}
            title="Search Chats"
            aria-label="Search Chats"
            className="flex w-[48px] h-[48px] min-h-[48px] min-w-[48px] items-center justify-center rounded-full hover:bg-[#0284c7]/12 dark:hover:bg-white/15 text-[#0369a1] dark:text-[#e0f2fe] dark:hover:text-white transition-colors"
          >
            <Search className="w-[21px] h-[21px]" />
          </button>
          <button
            type="button"
            onClick={() => setStoreOpen(true)}
            className="hidden lg:flex min-h-[36px] px-2.5 py-1 rounded-xl bg-[#0284c7]/12 hover:bg-[#0284c7]/20 dark:bg-white/18 dark:hover:bg-white/28 border border-[#0284c7]/20 dark:border-white/25 text-[#0369a1] dark:text-white text-xs font-semibold items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>{t('nav.installApp', 'Install App')}</span>
          </button>

          {/* 1-Tap Personal SOS Button: Immediately Opens Cancel / Confirm (No Press-and-Hold Delay) */}
          <button
            type="button"
            onClick={() => setSosConfirmModalOpen(true)}
            title="1-Tap Personal SOS (Opens Cancel / Confirm)"
            aria-label="Personal SOS"
            className="inline-flex relative min-h-[38px] px-2.5 py-1 rounded-full bg-[#FF3333] hover:bg-[#dc2626] border border-white/85 text-white text-xs font-bold whitespace-nowrap shrink-0 transition-all shadow-[0_0_12px_rgba(255,51,51,0.45)] items-center gap-1 select-none"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{t('nav.sos', 'SOS')}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveScreen('profile')}
            title="Settings & Profile"
            aria-label="Open Settings & Profile"
            className="hidden sm:inline-flex rounded-full ring-2 ring-[#0284c7]/30 dark:ring-white/40 hover:ring-[#0284c7] dark:hover:ring-white transition-all shrink-0"
          >
            <UserAvatar
              src={profileMedia?.avatarDataUrl || userProfile?.avatarUrl}
              name={userProfile?.fullName}
              size="sm"
            />
          </button>
          <div ref={quickMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setQuickMenuOpen((v) => !v)}
              title="Settings, Language & More"
              aria-label="Open Quick Menu"
              aria-expanded={quickMenuOpen}
              className="flex w-[48px] h-[48px] min-h-[48px] min-w-[48px] items-center justify-center rounded-full hover:bg-[#0284c7]/12 dark:hover:bg-white/15 text-[#0369a1] dark:text-sky-100 dark:hover:text-white transition-colors"
            >
              <MoreVertical className="w-[21px] h-[21px]" />
            </button>
            {quickMenuOpen && (
              <div
                role="menu"
                aria-label="PK Chat Quick Actions"
                className="absolute right-0 mt-2 w-64 rounded-2xl bg-white/95 dark:bg-[#10263e]/95 backdrop-blur-2xl border border-[#7dd3fc]/70 dark:border-[#2a3942] shadow-2xl py-1.5 z-50 text-[13px] text-slate-900 dark:text-[#e9edef]"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setActiveScreen('profile');
                  }}
                  className="w-full min-h-[42px] px-4 py-2 text-left hover:bg-sky-50/90 dark:hover:bg-[#2a3942] flex items-center gap-3 font-medium transition-colors"
                >
                  <Settings className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8] shrink-0" />
                  <span>Settings</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setActiveScreen('translation_settings');
                  }}
                  className="w-full min-h-[42px] px-4 py-2 text-left hover:bg-sky-50/90 dark:hover:bg-[#2a3942] flex items-center gap-3 font-medium transition-colors"
                >
                  <Languages className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8] shrink-0" />
                  <span>Language &amp; Translation</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setActiveScreen('profile');
                    window.setTimeout(() => {
                      window.dispatchEvent(
                        new CustomEvent('pkchat-open-settings-section', {
                          detail: 'audio-tone-settings-section',
                        })
                      );
                    }, 80);
                  }}
                  className="w-full min-h-[42px] px-4 py-2 text-left hover:bg-sky-50/90 dark:hover:bg-[#2a3942] flex items-center gap-3 font-medium transition-colors"
                >
                  <Bell className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8] shrink-0" />
                  <span>Ringtones &amp; Notifications</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setActiveScreen('wallpaper_gallery');
                  }}
                  className="w-full min-h-[42px] px-4 py-2 text-left hover:bg-sky-50/90 dark:hover:bg-[#2a3942] flex items-center gap-3 font-medium transition-colors"
                >
                  <Palette className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8] shrink-0" />
                  <span>Chat Wallpaper</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setQrModalTab('my_code');
                  }}
                  className="w-full min-h-[42px] px-4 py-2 text-left hover:bg-sky-50/90 dark:hover:bg-[#2a3942] flex items-center gap-3 font-medium transition-colors"
                >
                  <QrCode className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8] shrink-0" />
                  <span>My QR Code &amp; Scanner</span>
                </button>
                <div className="my-1 border-t border-sky-100 dark:border-[#2a3942]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setRememberDraft({ category: 'task', title: '' });
                    setRememberModalOpen(true);
                  }}
                  className="w-full min-h-[42px] px-4 py-2 text-left hover:bg-sky-50/90 dark:hover:bg-[#2a3942] flex items-center justify-between gap-2 font-medium transition-colors"
                >
                  <span className="flex items-center gap-3">
                    <BellPlus className="w-4 h-4 text-[#0284c7] dark:text-[#38bdf8] shrink-0" />
                    <span>Remember Alerts</span>
                  </span>
                  {pendingRemindersCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#0284c7] text-white text-[10px] font-bold tabular-nums">
                      {pendingRemindersCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    void refreshWeatherNow();
                  }}
                  className="w-full min-h-[42px] px-4 py-2 text-left hover:bg-sky-50/90 dark:hover:bg-[#2a3942] flex items-center justify-between gap-2 font-medium transition-colors"
                >
                  <span className="flex items-center gap-3 truncate">
                    <span aria-hidden="true" className="w-4 text-center shrink-0">{weatherSnapshot.icon}</span>
                    <span className="truncate">{weatherSnapshot.city}</span>
                  </span>
                  <span className="tabular-nums text-[12px] font-bold text-[#0284c7] dark:text-[#38bdf8] shrink-0">
                    {weatherSnapshot.tempC}°C
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setActiveScreen('sos_emergency');
                  }}
                  className="w-full min-h-[42px] px-4 py-2 text-left hover:bg-rose-50/90 dark:hover:bg-[#2a3942] text-rose-600 dark:text-rose-400 flex items-center gap-3 font-semibold transition-colors"
                >
                  <Shield className="w-4 h-4 shrink-0" />
                  <span>Emergency SOS</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setActiveScreen('disaster_alerts');
                  }}
                  className="w-full min-h-[42px] px-4 py-2 text-left hover:bg-sky-50/90 dark:hover:bg-[#2a3942] flex items-center gap-3 font-medium transition-colors"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Disaster &amp; Weather Alerts</span>
                </button>
                <div className="hidden sm:block my-1 border-t border-sky-100 dark:border-[#2a3942]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setDrawerOpen(true);
                  }}
                  className="hidden sm:flex w-full min-h-[40px] px-4 py-2 text-left hover:bg-sky-50/90 dark:hover:bg-[#2a3942] text-[#0284c7] dark:text-[#33b3ff] items-center gap-3 font-semibold transition-colors"
                >
                  <Grid className="w-4 h-4 shrink-0" />
                  <span>All App Screens ({ALL_SCREENS_META.length})</span>
                </button>
              </div>
            )}
          </div>
        </div>
        </div>
      </header>

      {/* Immediate 1-Tap Personal SOS Cancel / Confirm Modal */}
      {sosConfirmModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Personal SOS"
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="max-w-sm w-full rounded-3xl bg-[#e3f3ff]/96 dark:bg-slate-900 backdrop-blur-2xl border border-rose-300 dark:border-rose-800 p-5 space-y-4 shadow-2xl text-[#000000] dark:text-slate-100">
            <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="text-base font-bold">Confirm Emergency SOS?</h3>
            </div>
            <p className="text-[13px] leading-relaxed text-[#000000] dark:text-slate-200">
              {emergencyContacts.length > 0
                ? `Tap Confirm to send "Immediate protection needed — go immediately." with your real phone number (tap-to-call), live GPS, and exact timestamp across your 3-contact SOS relay chain (${Math.min(3, emergencyContacts.length)} saved).`
                : 'No personal SOS contacts are configured yet. Tap Confirm to open SOS Hub and add up to 3 trusted personal contacts.'}
            </p>
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                disabled={sosConfirmBusy}
                onClick={() => setSosConfirmModalOpen(false)}
                className="flex-1 min-h-[48px] py-2.5 rounded-xl bg-white/90 dark:bg-slate-800 border border-[#7dd3fc] dark:border-slate-700 text-[#000000] dark:text-slate-100 text-sm font-semibold hover:bg-white transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sosConfirmBusy}
                onClick={() => void handleConfirmOneTapSos()}
                className="flex-1 min-h-[48px] py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold transition-colors"
              >
                {sosConfirmBusy ? 'Sending...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-blocking SOS Dispatch Toast */}
      {sosFeedbackToast && (
        <div
          role="status"
          className="fixed top-16 right-3 left-3 sm:left-auto sm:w-96 z-50 rounded-2xl bg-slate-950/95 border border-red-400/50 text-white px-4 py-3 text-xs shadow-2xl backdrop-blur-xl flex items-center justify-between gap-2"
        >
          <span className="font-medium leading-relaxed">{sosFeedbackToast}</span>
          <button
            type="button"
            onClick={() => {
              setSosFeedbackToast(null);
              setActiveScreen('sos_emergency');
            }}
            className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold shrink-0"
          >
            SOS Hub
          </button>
        </div>
      )}

      {/* Subtle Offline SIM Fallback & Outbox Info Pill (Never shows "Reconnecting...") */}
      {!isOnline && !intentionalDataOff && (
        <div
          role="status"
          className="bg-sky-900/90 text-sky-100 text-[11px] font-medium text-center py-1 px-4 border-b border-sky-400/30"
        >
          Offline Mode — Messages queue locally &amp; Cellular SIM SOS / Carrier Dialer remain ready.
        </div>
      )}

      <SafeRenderBoundary compact label="Security Overlay" fallback={null}>
        <GlobalSecurityOverlay />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="Emergency Alert">
        <EmergencySosIncomingOverlay />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="Incoming Call">
        <IncomingCallOverlay />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="Reminder Alert" fallback={null}>
        <RememberDueOverlay />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="Remember Modal" fallback={null}>
        <RememberModal
          open={rememberModalOpen}
          userId={userProfile?.uid || 'local_user'}
          draft={rememberDraft}
          onClose={() => setRememberModalOpen(false)}
          onSaved={() => setPendingRemindersCount(getActivePendingRemindersCount(userProfile?.uid))}
        />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="Store Download" fallback={null}>
        <StoreDownloadModal open={storeOpen} onClose={() => setStoreOpen(false)} />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="QR Code" fallback={null}>
        <QrCodeModal
          open={Boolean(qrModalTab)}
          initialTab={qrModalTab || 'my_code'}
          onClose={() => setQrModalTab(null)}
        />
      </SafeRenderBoundary>

      {/* Main Workspace with Desktop Sidebar + Viewport (no stacking trap so full-screen overlays cover 100vw x 100vh) */}
      <div className="relative flex-1 flex max-w-[1440px] w-full mx-auto">
        <aside className="hidden lg:flex flex-col w-64 shrink-0 border-r border-[#7dd3fc]/65 dark:border-[#1e3a8a]/70 bg-[#dff1ff]/70 backdrop-blur-2xl dark:bg-[#0a192f]/85 dark:backdrop-blur-xl p-4 justify-between">
          <div className="space-y-6">
            <div>
              <p className="px-3 mb-2 text-xs font-medium text-slate-400 dark:text-slate-500">
                {t('nav.coreWorkspace', 'Core Workspace')}
              </p>
              <div className="space-y-1">
                {PRIMARY_NAV.map((item) => {
                  const Icon = item.icon;
                  const isCallsTab = item.navKey === 'audio_call';
                  const active = item.isDialPad
                    ? (activeScreen === 'audio_call' || activeScreen === 'video_call') && dialPadModeActive
                    : isCallsTab
                      ? (activeScreen === 'audio_call' || activeScreen === 'video_call') && !dialPadModeActive
                      : activeScreen === item.id;
                  return (
                    <button
                      key={item.navKey}
                      onClick={() => {
                        if (item.isDialPad) {
                          setDialPadModeActive(true);
                          setActiveScreen('audio_call');
                          window.setTimeout(
                            () =>
                              window.dispatchEvent(
                                new CustomEvent('pkchat-calls-mode', { detail: 'dialer' })
                              ),
                            40
                          );
                        } else if (isCallsTab) {
                          setDialPadModeActive(false);
                          setActiveScreen('audio_call');
                          window.setTimeout(
                            () =>
                              window.dispatchEvent(
                                new CustomEvent('pkchat-calls-mode', { detail: 'calls' })
                              ),
                            40
                          );
                        } else {
                          setDialPadModeActive(false);
                          setActiveScreen(item.id);
                        }
                      }}
                      className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm transition-all whitespace-nowrap ${
                        active
                          ? 'bg-sky-50 dark:bg-[#00c6ff]/15 dark:border dark:border-[#00c6ff]/40 text-[#0284c7] dark:text-[#00c6ff] font-semibold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-sky-50/70 dark:hover:bg-[#1e3a8a]/35 font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>
                          {item.isDialPad
                            ? 'Dial Pad'
                            : t(item.labelKey, item.fallback)}
                        </span>
                      </span>
                      {item.id === 'chat_list' && unreadMessagesCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#0284c7] text-white text-[10px] font-bold">
                          {unreadMessagesCount > 99 ? '99+' : unreadMessagesCount}
                        </span>
                      )}
                      {item.id === 'status_updates' && unseenStatusCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#0284c7] text-white text-[10px] font-bold">
                          {unseenStatusCount}
                        </span>
                      )}
                      {item.id === 'audio_call' && !item.isDialPad && unseenMissedCallsCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#EA0038] text-white text-[10px] font-bold">
                          {unseenMissedCallsCount > 99 ? '99+' : unseenMissedCallsCount}
                        </span>
                      )}
                      {item.id === 'disaster_alerts' && unreadDisasterAlertsCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                          {unreadDisasterAlertsCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="px-3 mb-2 text-xs font-medium text-slate-400 dark:text-slate-500">
                {t('nav.settingsCloud', 'Settings & Cloud')}
              </p>
              <div className="space-y-1">
                {SECONDARY_NAV.map((item) => {
                  const Icon = item.icon;
                  const active = activeScreen === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => setActiveScreen(item.id)}
                      className={`w-full px-3 py-2 rounded-xl flex items-center justify-between text-sm font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-sky-50 dark:bg-sky-950/60 text-[#0284c7] dark:text-[#38bdf8]'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-sky-50/70 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{t(item.labelKey, item.fallback)}</span>
                      </span>
                      {item.id === 'admin_dashboard' && isAdminUser && (
                        <span className="text-[11px] text-[#0284c7] dark:text-[#38bdf8]">Owner</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <button
              type="button"
              onClick={() => setActiveScreen('profile')}
              className="w-full px-3 py-2 rounded-xl bg-[#cdeaff]/75 dark:bg-slate-950/75 hover:bg-[#bae6fd]/80 dark:hover:bg-slate-800 border border-[#7dd3fc]/65 dark:border-slate-800 flex items-center gap-2.5 text-left transition-colors"
            >
              <UserAvatar
                src={profileMedia?.avatarDataUrl || userProfile?.avatarUrl}
                name={userProfile?.fullName}
                size="sm"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {getDisplayNameForUi(userProfile?.fullName, userAccount?.phoneNumber)}
                </p>
                {userAccount?.phoneNumber && (
                  <p className="text-[11px] font-mono font-medium text-[#0284c7] dark:text-[#38bdf8] truncate">
                    {userAccount.phoneNumber}
                  </p>
                )}
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {userProfile?.country} · {userProfile?.preferredLanguageName}
                </p>
              </div>
            </button>
            {userSettings?.pinLockEnabled && (
              <button
                onClick={lockAppNow}
                className="w-full px-3 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Lock App Now</span>
              </button>
            )}
          </div>
        </aside>

        {/* Active Screen Canvas (supports horizontal swipe across Chats, Updates & Calls) */}
        <main
          onTouchStart={handleMainTouchStart}
          onTouchEnd={handleMainTouchEnd}
          className={`flex-1 min-w-0 ${
            isFullScreenMobileChat
              ? 'pb-0 lg:pb-0'
              : 'pb-[calc(5rem+var(--pk-safe-bottom,env(safe-area-inset-bottom,0px)))] lg:pb-8'
          }`}
        >
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (Exact WhatsApp 64px Height · 3 Tabs: Chats | Updates | Calls · 24px Icons + Light Sky-Blue Glass Active Pills) */}
      {!isFullScreenMobileChat && (
      <nav
        aria-label="Mobile Bottom Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 pb-[env(safe-area-inset-bottom,0px)] pk-safe-bottom pk-safe-x bg-white/58 dark:bg-[#0b141a]/95 backdrop-blur-[14px] border-t border-white/85 dark:border-sky-400/15 shadow-[0_-4px_18px_rgba(2,132,199,0.1)]"
      >
        <div className="h-[64px] min-h-[64px] grid grid-cols-3 items-center px-1.5">
        {[
          {
            key: 'chats',
            label: t('nav.chats', 'Chats'),
            icon: MessageSquare,
            hasBadge: false,
            badgeCount: unreadMessagesCount,
            badgeTone: 'sky' as const,
            isActive:
              activeScreen === 'chat_list' ||
              activeScreen === 'home',
            onSelect: () => {
              setDialPadModeActive(false);
              setActiveScreen('chat_list');
            },
          },
          {
            key: 'updates',
            label: t('nav.updates', 'Updates'),
            icon: CircleDot,
            hasBadge: unseenStatusCount > 0,
            badgeCount: 0,
            badgeTone: 'sky' as const,
            isActive: activeScreen === 'status_updates',
            onSelect: () => {
              setDialPadModeActive(false);
              setActiveScreen('status_updates');
            },
          },
          {
            key: 'calls',
            label: t('nav.calls', 'Calls'),
            icon: Phone,
            hasBadge: false,
            badgeCount: unseenMissedCallsCount,
            badgeTone: 'red' as const,
            isActive: activeScreen === 'audio_call' || activeScreen === 'video_call',
            onSelect: () => {
              setDialPadModeActive(false);
              markMissedCallsSeen();
              setActiveScreen('audio_call');
              window.setTimeout(
                () => window.dispatchEvent(new CustomEvent('pkchat-calls-mode', { detail: 'calls' })),
                50
              );
            },
          },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={tab.onSelect}
              className={`relative h-[64px] flex flex-col items-center justify-center text-[12px] font-medium transition-colors ${
                tab.isActive
                  ? 'text-[#0369a1] dark:text-[#38BDF8] font-bold'
                  : 'text-[#475569] dark:text-slate-400 hover:text-[#0f172a] dark:hover:text-white'
              }`}
            >
              <div
                className={`relative w-[64px] max-w-[92%] h-[32px] rounded-full flex items-center justify-center transition-all ${
                  tab.isActive
                    ? 'pk-sky-glass-pill text-[#0369a1] dark:text-[#38BDF8]'
                    : ''
                }`}
              >
                <Icon className="w-[24px] h-[24px]" />
                {tab.badgeCount > 0 && (
                  <span
                    className={`absolute -top-1 right-2 min-w-[18px] h-[18px] px-1 rounded-full text-white text-[10px] font-bold flex items-center justify-center shadow-sm ${
                      tab.badgeTone === 'red' ? 'bg-[#EA0038]' : 'bg-[#0284c7]'
                    }`}
                  >
                    {tab.badgeCount > 99 ? '99+' : tab.badgeCount}
                  </span>
                )}
              </div>
              {tab.hasBadge && tab.badgeCount === 0 && (
                <span className="absolute top-1.5 right-6 w-2 h-2 rounded-full bg-[#0EA5E9] dark:bg-[#38BDF8]" />
              )}
              <span className="mt-0.5 text-[12px] truncate max-w-full px-0.5 leading-tight">{tab.label}</span>
            </button>
          );
        })}
        </div>
      </nav>
      )}

      {/* Complete Screen Directory Modal */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 bg-sky-950/45 backdrop-blur-md flex items-center justify-center p-4">
          <div className="max-w-3xl w-full max-h-[85vh] flex flex-col rounded-3xl bg-[#e6f4ff]/88 dark:bg-slate-900/95 backdrop-blur-2xl border border-[#7dd3fc] dark:border-slate-800 shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  PK CHAT Screen Directory ({ALL_SCREENS_META.length} Screens)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Navigate directly to any module in the PK CHAT system
                </p>
              </div>
              <button
                onClick={() => setDrawerOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close directory"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto grid sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {ALL_SCREENS_META.map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    setActiveScreen(s.id);
                    setDrawerOpen(false);
                  }}
                  className={`p-3 rounded-2xl border text-left transition-colors ${
                    activeScreen === s.id
                      ? 'border-[#0284c7] bg-sky-50 dark:bg-sky-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-sky-50/60 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <p className="text-xs font-mono text-blue-700 dark:text-blue-400 tabular-nums">
                    {String(s.number).padStart(2, '0')} · {s.group}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white">
                    {s.title}
                  </p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
