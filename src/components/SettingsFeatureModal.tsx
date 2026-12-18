import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  AtSign,
  Briefcase,
  Calendar,
  Check,
  Database,
  Download,
  ExternalLink,
  Globe,
  HelpCircle,
  Laptop,
  MapPin,
  Megaphone,
  MessageSquare,
  Plus,
  QrCode,
  Radio,
  Send,
  ShoppingBag,
  Star,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { DataPackageMode } from '../lib/connectivityAndDnd';
import { PaymentRecord, ScreenId, UserDevice } from '../types/pkchat';
import {
  runPkChatSystemSelfTest,
  type SystemSelfTestReport,
} from '../lib/systemSelfTest';
import {
  downloadLocalBackupFile,
  getLastBackupMeta,
  restoreFromBackupBundle,
  type PkBackupMeta,
} from '../lib/backupRestore';
import { getPublicDeleteAccountUrl, getPublicPrivacyPolicyUrl } from '../lib/appVersion';
import { PkOsmMap, buildGoogleMapsUrl } from './PkOsmMap';

export type SettingsFeaturePanelId =
  | 'reserve_username'
  | 'advertise'
  | 'business_tools'
  | 'live_location'
  | 'business_broadcasts'
  | 'events'
  | 'starred'
  | 'communities'
  | 'linked_devices'
  | 'chats_prefs'
  | 'orders'
  | 'storage_data'
  | 'help_feedback';

interface SavedBroadcastList {
  id: string;
  name: string;
  recipientsCount: number;
  lastMessage?: string;
  createdAt: string;
}

interface SavedEventItem {
  id: string;
  title: string;
  dateTime: string;
  location: string;
  rsvpGoing: boolean;
}

interface SavedCommunityItem {
  id: string;
  name: string;
  description: string;
  membersCount: number;
}

interface SavedStarredItem {
  id: string;
  senderName: string;
  text: string;
  savedAt: string;
}

interface SavedOrderItem {
  id: string;
  title: string;
  amount: string;
  status: 'Completed' | 'Pending' | 'Processing' | 'Refunded' | 'Failed';
  date: string;
}

export interface SettingsFeatureModalProps {
  panel: SettingsFeaturePanelId | null;
  onClose: () => void;
  uid: string;
  reservedUsername: string;
  onSaveUsername: (username: string) => void;
  autoReplyEnabled: boolean;
  autoReplyMsg: string;
  onSaveAutoReply: (enabled: boolean, message: string) => void;
  userDevices: UserDevice[];
  currentDeviceId: string;
  onRevokeDevice: (deviceId: string) => Promise<void>;
  onOpenQrScanner: () => void;
  dataPackageMode: DataPackageMode;
  onChangeDataPackageMode: (mode: DataPackageMode) => void;
  paymentRecords: PaymentRecord[];
  contactsCount: number;
  onNavigateScreen: (screen: ScreenId) => void;
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStorage<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore localStorage quota limits
  }
}

const PANEL_TITLES: Record<SettingsFeaturePanelId, string> = {
  reserve_username: '@ Reserve username',
  advertise: 'Advertise on PK Chat',
  business_tools: 'Business tools',
  live_location: 'Live location',
  business_broadcasts: 'Business broadcasts',
  events: 'Events',
  starred: 'Starred messages',
  communities: 'Communities',
  linked_devices: 'Linked devices',
  chats_prefs: 'Chats',
  orders: 'Orders',
  storage_data: 'Storage and data',
  help_feedback: 'Help and feedback',
};

export function SettingsFeatureModal({
  panel,
  onClose,
  uid,
  reservedUsername,
  onSaveUsername,
  autoReplyEnabled,
  autoReplyMsg,
  onSaveAutoReply,
  userDevices,
  currentDeviceId,
  onRevokeDevice,
  onOpenQrScanner,
  dataPackageMode,
  onChangeDataPackageMode,
  paymentRecords,
  contactsCount,
  onNavigateScreen,
}: SettingsFeatureModalProps) {
  const storagePrefix = `pk_settings_${uid || 'local'}_`;

  // 1. Reserve Username
  const [usernameInput, setUsernameInput] = useState(reservedUsername.replace(/^@/, ''));
  const [usernameStatus, setUsernameStatus] = useState<string | null>(null);

  // 2. Advertise
  const [adTitle, setAdTitle] = useState('');
  const [adBudget, setAdBudget] = useState('15');
  const [adDrafts, setAdDrafts] = useState<Array<{ id: string; title: string; budget: string; status: string }>>(() =>
    readJsonStorage(`${storagePrefix}ad_drafts`, [])
  );

  // 3. Business Tools
  const [bizCategory, setBizCategory] = useState<string>(() =>
    readJsonStorage(`${storagePrefix}biz_category`, 'Education & Live Classes')
  );
  const [bizHours, setBizHours] = useState<string>(() =>
    readJsonStorage(`${storagePrefix}biz_hours`, 'Mon – Sat · 09:00 AM – 08:00 PM')
  );
  const [bizGreetingEnabled, setBizGreetingEnabled] = useState<boolean>(() =>
    readJsonStorage(`${storagePrefix}biz_greeting_on`, true)
  );
  const [bizGreetingText, setBizGreetingText] = useState<string>(() =>
    readJsonStorage(
      `${storagePrefix}biz_greeting_text`,
      'Welcome to our PK Chat Business account! How can we help you today?'
    )
  );
  const [draftAutoReplyOn, setDraftAutoReplyOn] = useState<boolean>(autoReplyEnabled);
  const [draftAutoReplyText, setDraftAutoReplyText] = useState<string>(autoReplyMsg);
  const [bizSavedNotice, setBizSavedNotice] = useState<string | null>(null);

  // 4. Live Location
  const [liveLocActive, setLiveLocActive] = useState<boolean>(() =>
    readJsonStorage(`${storagePrefix}live_loc_active`, false)
  );
  const [liveLocDuration, setLiveLocDuration] = useState<'15m' | '1h' | '8h'>('1h');
  const [liveLocCoords, setLiveLocCoords] = useState<{ lat: number; lng: number; updatedAt: string } | null>(() =>
    readJsonStorage(`${storagePrefix}live_loc_coords`, null)
  );
  const [liveLocBusy, setLiveLocBusy] = useState(false);
  const [liveLocError, setLiveLocError] = useState<string | null>(null);

  // 5. Business Broadcasts
  const [broadcasts, setBroadcasts] = useState<SavedBroadcastList[]>(() =>
    readJsonStorage(`${storagePrefix}broadcasts`, [])
  );
  const [newBroadcastName, setNewBroadcastName] = useState('');
  const [newBroadcastMsg, setNewBroadcastMsg] = useState('');

  // 6. Events
  const [events, setEvents] = useState<SavedEventItem[]>(() =>
    readJsonStorage(`${storagePrefix}events`, [])
  );
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventDate, setNewEventDate] = useState('');
  const [newEventLoc, setNewEventLoc] = useState('PK Chat Group Call');

  // 7. Starred
  const [starredItems, setStarredItems] = useState<SavedStarredItem[]>(() =>
    readJsonStorage(`${storagePrefix}starred`, [])
  );
  const [newStarNote, setNewStarNote] = useState('');

  // 8. Communities
  const [communities, setCommunities] = useState<SavedCommunityItem[]>(() =>
    readJsonStorage(`${storagePrefix}communities`, [
      {
        id: 'comm_pk_announcements',
        name: 'PK Chat Announcements & Updates',
        description: 'Official community updates, global events, and live class schedules.',
        membersCount: Math.max(1, contactsCount + 1),
      },
    ])
  );
  const [newCommName, setNewCommName] = useState('');
  const [newCommDesc, setNewCommDesc] = useState('');

  // 9. Chats Preferences
  const [enterIsSend, setEnterIsSend] = useState<boolean>(() =>
    readJsonStorage(`${storagePrefix}enter_is_send`, true)
  );
  const [mediaVisibility, setMediaVisibility] = useState<boolean>(() =>
    readJsonStorage(`${storagePrefix}media_visibility`, true)
  );
  const [chatFontSize, setChatFontSize] = useState<'small' | 'medium' | 'large'>(() =>
    readJsonStorage(`${storagePrefix}chat_font_size`, 'medium')
  );
  const [chatPrefsSaved, setChatPrefsSaved] = useState(false);

  // Step 5: Backup & Restore (messages, voice notes, and call logs — zero duplicates)
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [backupRestoreNotice, setBackupRestoreNotice] = useState<string | null>(null);
  const [backupRestoreError, setBackupRestoreError] = useState<string | null>(null);
  const [lastBackupMeta, setLastBackupMeta] = useState<PkBackupMeta | null>(() => getLastBackupMeta(uid));
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLastBackupMeta(getLastBackupMeta(uid));
    setBackupRestoreNotice(null);
    setBackupRestoreError(null);
    setAdDrafts(readJsonStorage(`${storagePrefix}ad_drafts`, []));
    setBizCategory(readJsonStorage(`${storagePrefix}biz_category`, 'Education & Live Classes'));
    setBizHours(readJsonStorage(`${storagePrefix}biz_hours`, 'Mon – Sat · 09:00 AM – 08:00 PM'));
    setBizGreetingEnabled(readJsonStorage(`${storagePrefix}biz_greeting_on`, true));
    setBizGreetingText(
      readJsonStorage(
        `${storagePrefix}biz_greeting_text`,
        'Welcome to our PK Chat Business account! How can we help you today?'
      )
    );
    setLiveLocActive(readJsonStorage(`${storagePrefix}live_loc_active`, false));
    setLiveLocCoords(readJsonStorage(`${storagePrefix}live_loc_coords`, null));
    setBroadcasts(readJsonStorage(`${storagePrefix}broadcasts`, []));
    setEvents(readJsonStorage(`${storagePrefix}events`, []));
    setStarredItems(readJsonStorage(`${storagePrefix}starred`, []));
    setEnterIsSend(readJsonStorage(`${storagePrefix}enter_is_send`, true));
    setMediaVisibility(readJsonStorage(`${storagePrefix}media_visibility`, true));
    setChatFontSize(readJsonStorage(`${storagePrefix}chat_font_size`, 'medium'));
    setMobileAutoPhoto(readJsonStorage(`${storagePrefix}dl_mobile_photo`, true));
    setMobileAutoVideo(readJsonStorage(`${storagePrefix}dl_mobile_video`, false));
    setWifiAutoAll(readJsonStorage(`${storagePrefix}dl_wifi_all`, true));
  }, [uid, storagePrefix]);

  const handleExportLocalBackup = async () => {
    setBackupBusy(true);
    setBackupRestoreError(null);
    setBackupRestoreNotice(null);
    try {
      const bundle = await downloadLocalBackupFile({ ownerUid: uid });
      setLastBackupMeta(getLastBackupMeta(uid));
      setBackupRestoreNotice(
        `Backup exported cleanly: ${bundle.counts.messages} messages (${bundle.counts.voiceNotes} voice notes) & ${bundle.counts.calls} call logs.`
      );
    } catch {
      setBackupRestoreError('Unable to export backup right now. Please try again.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoreBusy(true);
    setBackupRestoreError(null);
    setBackupRestoreNotice(null);
    try {
      const text = await file.text();
      const summary = await restoreFromBackupBundle(text, { ownerUid: uid });
      if (!summary.ok) {
        setBackupRestoreError(
          summary.reason === 'OWNER_MISMATCH'
            ? 'This backup belongs to a different PK CHAT account. Sign in with that account to restore it safely.'
            : 'Please choose a valid PK Chat backup (.json) file.'
        );
      } else {
        const skippedTotal = summary.skippedExistingMessages + summary.skippedExistingCalls;
        setBackupRestoreNotice(
          `Restored ${summary.restoredMessages} messages (${summary.restoredVoiceNotes} voice notes) & ${summary.restoredCalls} call logs · Skipped ${skippedTotal} existing records (0 duplicates).`
        );
      }
    } catch {
      setBackupRestoreError('Could not read the selected backup file.');
    } finally {
      setRestoreBusy(false);
    }
  };

  // 10. Storage & Data Auto-download toggles
  const [mobileAutoPhoto, setMobileAutoPhoto] = useState<boolean>(() =>
    readJsonStorage(`${storagePrefix}dl_mobile_photo`, true)
  );
  const [mobileAutoVideo, setMobileAutoVideo] = useState<boolean>(() =>
    readJsonStorage(`${storagePrefix}dl_mobile_video`, false)
  );
  const [wifiAutoAll, setWifiAutoAll] = useState<boolean>(() =>
    readJsonStorage(`${storagePrefix}dl_wifi_all`, true)
  );
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  // 11. Orders
  const [customOrders, setCustomOrders] = useState<SavedOrderItem[]>(() =>
    readJsonStorage(`${storagePrefix}orders`, [])
  );
  const formatSafeDate = (raw: unknown, fallback: string): string => {
    if (typeof raw === 'string' || typeof raw === 'number') {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) return parsed.toLocaleDateString();
    }
    return fallback;
  };

  const allOrders = useMemo(() => {
    const mappedPayments: SavedOrderItem[] = paymentRecords.map((p) => ({
      id: p.paymentId,
      title: `${p.provider} · ${p.description || 'PK Chat Plan'}`,
      amount: `${p.currency || 'USD'} ${Number(p.amountUsd ?? 0).toFixed(2)}`,
      status:
        p.status === 'succeeded_test'
          ? 'Completed'
          : p.status === 'refunded_test'
            ? 'Refunded'
            : 'Failed',
      date: formatSafeDate(p.createdAt, 'Recent'),
    }));
    return [...mappedPayments, ...customOrders];
  }, [paymentRecords, customOrders]);

  // 12. Help & Feedback
  const [feedbackCategory, setFeedbackCategory] = useState('Feature Feedback');
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSent, setFeedbackSent] = useState(false);

  // Built-in A-to-Z Live System Self-Test (Settings -> Help)
  const [selfTestRunning, setSelfTestRunning] = useState(false);
  const [selfTestReport, setSelfTestReport] = useState<SystemSelfTestReport | null>(null);

  const handleRunSystemSelfTest = async () => {
    if (selfTestRunning) return;
    setSelfTestRunning(true);
    try {
      const report = await runPkChatSystemSelfTest();
      setSelfTestReport(report);
    } finally {
      setSelfTestRunning(false);
    }
  };

  if (!panel) return null;

  const handleSaveUsernameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = usernameInput.trim().toLowerCase().replace(/^@+/, '').replace(/[^a-z0-9._]/g, '');
    if (cleaned.length < 3 || cleaned.length > 28) {
      setUsernameStatus('Username must be 3–28 characters using letters, numbers, dots, or underscores.');
      return;
    }
    const formatted = `@${cleaned}`;
    onSaveUsername(formatted);
    setUsernameInput(cleaned);
    setUsernameStatus(`Reserved ${formatted} on PK Chat!`);
  };

  const handleRequestLiveLocation = () => {
    setLiveLocError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLiveLocError('GPS location is unavailable on this browser/device.');
      return;
    }
    setLiveLocBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
          updatedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
        setLiveLocCoords(coords);
        setLiveLocActive(true);
        writeJsonStorage(`${storagePrefix}live_loc_coords`, coords);
        writeJsonStorage(`${storagePrefix}live_loc_active`, true);
        setLiveLocBusy(false);
      },
      (err) => {
        setLiveLocBusy(false);
        setLiveLocError(err.message || 'Location permission was denied. Enable GPS in device settings.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleStopLiveLocation = () => {
    setLiveLocActive(false);
    writeJsonStorage(`${storagePrefix}live_loc_active`, false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={PANEL_TITLES[panel]}
      className="fixed inset-0 z-50 bg-sky-950/55 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-xl max-h-[88dvh] flex flex-col rounded-t-[28px] sm:rounded-[28px] pk-glass-marble overflow-hidden shadow-2xl">
        {/* Classic Blue & Marble Header */}
        <div className="h-[56px] min-h-[56px] px-4 bg-[#edf7ff]/92 dark:bg-[#111b21]/95 border-b border-sky-200/70 dark:border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to Settings"
              className="w-9 h-9 rounded-full hover:bg-sky-200/50 dark:hover:bg-white/10 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-[17px] font-bold text-[#0C2D48] dark:text-white truncate">
              {PANEL_TITLES[panel]}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="w-9 h-9 rounded-full hover:bg-sky-200/50 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Panel Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-sm text-slate-900 dark:text-slate-100">
          {/* 1. @ Reserve username */}
          {panel === 'reserve_username' && (
            <form onSubmit={handleSaveUsernameSubmit} className="space-y-4">
              <div className="p-4 rounded-2xl pk-marble-surface space-y-2">
                <div className="flex items-center gap-2 text-[#0284C7] dark:text-[#38BDF8] font-bold">
                  <AtSign className="w-4 h-4" />
                  <span>Unique PK Chat Handle</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Reserve your unique @username so contacts can find and message you on PK Chat without sharing your phone number.
                </p>
                {reservedUsername && (
                  <p className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                    Currently reserved: <span className="font-mono">{reservedUsername}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc] dark:border-slate-700">
                <span className="text-base font-bold text-[#0284C7] dark:text-[#38BDF8]">@</span>
                <input
                  type="text"
                  value={usernameInput}
                  onChange={(e) => {
                    setUsernameInput(e.target.value.replace(/[^a-zA-Z0-9._]/g, '').slice(0, 28));
                    setUsernameStatus(null);
                  }}
                  placeholder="your.pkchat.handle"
                  className="flex-1 min-w-0 bg-transparent text-sm font-mono text-slate-900 dark:text-white focus:outline-none"
                />
              </div>

              {usernameStatus && (
                <p className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                  {usernameStatus}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="flex-1 py-2.5 px-4 rounded-2xl pk-sky-glass-btn text-xs font-bold"
                >
                  Reserve Username
                </button>
                {reservedUsername && (
                  <button
                    type="button"
                    onClick={() => {
                      onSaveUsername('');
                      setUsernameInput('');
                      setUsernameStatus('Reserved username cleared.');
                    }}
                    className="py-2.5 px-4 rounded-2xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Clear
                  </button>
                )}
              </div>
            </form>
          )}

          {/* 2. Advertise */}
          {panel === 'advertise' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl pk-marble-surface space-y-2">
                <div className="flex items-center gap-2 font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  <Megaphone className="w-4 h-4" />
                  <span>Grow with PK Chat Status &amp; Marketplace Ads</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Create targeted promotions that appear in PK Chat Updates with direct Click-to-Chat links.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateScreen('status_updates');
                    }}
                    className="px-3.5 py-2 rounded-xl pk-sky-glass-btn text-xs font-bold"
                  >
                    Open Ad Studio in Updates
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateScreen('subscription');
                    }}
                    className="px-3.5 py-2 rounded-xl border border-[#0284C7]/40 text-[#0284C7] dark:text-[#38BDF8] text-xs font-semibold hover:bg-sky-50 dark:hover:bg-sky-950/40"
                  >
                    Advertiser Pass &amp; Plans
                  </button>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!adTitle.trim()) return;
                  const next = [
                    {
                      id: `ad_${Date.now()}`,
                      title: adTitle.trim(),
                      budget: `$${adBudget || '10'}/day`,
                      status: 'Draft Ready',
                    },
                    ...adDrafts,
                  ].slice(0, 10);
                  setAdDrafts(next);
                  writeJsonStorage(`${storagePrefix}ad_drafts`, next);
                  setAdTitle('');
                }}
                className="p-4 rounded-2xl pk-marble-surface space-y-2.5"
              >
                <p className="text-xs font-bold text-[#0C2D48] dark:text-white">Quick Campaign Draft</p>
                <input
                  type="text"
                  value={adTitle}
                  onChange={(e) => setAdTitle(e.target.value)}
                  placeholder="Headline (e.g., Weekend Spoken English Live Class)"
                  className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={adBudget}
                    onChange={(e) => setAdBudget(e.target.value)}
                    className="w-28 px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs font-mono"
                    aria-label="Daily budget USD"
                  />
                  <span className="text-xs text-slate-500">USD / day</span>
                  <button
                    type="submit"
                    className="ml-auto px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold"
                  >
                    Save Draft
                  </button>
                </div>
              </form>

              {adDrafts.length > 0 && (
                <div className="space-y-2">
                  {adDrafts.map((ad) => (
                    <div
                      key={ad.id}
                      className="px-3.5 py-2.5 rounded-2xl pk-marble-surface flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{ad.title}</p>
                        <p className="text-[11px] text-[#0284C7] dark:text-[#38BDF8]">
                          {ad.budget} · {ad.status}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = adDrafts.filter((x) => x.id !== ad.id);
                          setAdDrafts(next);
                          writeJsonStorage(`${storagePrefix}ad_drafts`, next);
                        }}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        aria-label="Delete draft"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 3. Business tools */}
          {panel === 'business_tools' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl pk-marble-surface space-y-3">
                <div className="flex items-center gap-2 font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  <Briefcase className="w-4 h-4" />
                  <span>Business Profile &amp; Messaging Automation</span>
                </div>
                <div className="grid sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      Business Category
                    </label>
                    <input
                      type="text"
                      value={bizCategory}
                      onChange={(e) => setBizCategory(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      Business Hours
                    </label>
                    <input
                      type="text"
                      value={bizHours}
                      onChange={(e) => setBizHours(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                    />
                  </div>
                </div>

                <label className="flex items-center justify-between pt-1 cursor-pointer">
                  <span className="text-xs font-semibold">Greeting Message (New Chats)</span>
                  <input
                    type="checkbox"
                    checked={bizGreetingEnabled}
                    onChange={(e) => setBizGreetingEnabled(e.target.checked)}
                  />
                </label>
                {bizGreetingEnabled && (
                  <textarea
                    rows={2}
                    value={bizGreetingText}
                    onChange={(e) => setBizGreetingText(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                  />
                )}

                <label className="flex items-center justify-between pt-1 cursor-pointer">
                  <span className="text-xs font-semibold">Away Auto-Reply</span>
                  <input
                    type="checkbox"
                    checked={draftAutoReplyOn}
                    onChange={(e) => setDraftAutoReplyOn(e.target.checked)}
                  />
                </label>
                <textarea
                  rows={2}
                  value={draftAutoReplyText}
                  onChange={(e) => setDraftAutoReplyText(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                />

                {bizSavedNotice && (
                  <p className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                    {bizSavedNotice}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    writeJsonStorage(`${storagePrefix}biz_category`, bizCategory);
                    writeJsonStorage(`${storagePrefix}biz_hours`, bizHours);
                    writeJsonStorage(`${storagePrefix}biz_greeting_on`, bizGreetingEnabled);
                    writeJsonStorage(`${storagePrefix}biz_greeting_text`, bizGreetingText);
                    onSaveAutoReply(draftAutoReplyOn, draftAutoReplyText);
                    setBizSavedNotice('Business tools & auto-reply settings saved!');
                  }}
                  className="w-full py-2.5 rounded-2xl pk-sky-glass-btn text-xs font-bold"
                >
                  Save Business Tools
                </button>
              </div>
            </div>
          )}

          {/* 4. Live location */}
          {panel === 'live_location' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl pk-marble-surface space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-[#0284C7] dark:text-[#38BDF8]">
                    <MapPin className="w-4 h-4" />
                    <span>Real-Time GPS Location Sharing</span>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      liveLocActive
                        ? 'bg-[#0284C7] text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {liveLocActive ? 'Sharing Active' : 'Paused'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Control your live GPS sharing duration across PK Chat conversations. You can stop sharing anytime.
                </p>
                <div className="flex items-center gap-2">
                  {(['15m', '1h', '8h'] as const).map((dur) => (
                    <button
                      key={dur}
                      type="button"
                      onClick={() => setLiveLocDuration(dur)}
                      className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-colors ${
                        liveLocDuration === dur
                          ? 'bg-[#0284C7] text-white border-[#0284C7]'
                          : 'bg-white/70 dark:bg-slate-900 border-sky-200 dark:border-slate-700'
                      }`}
                    >
                      {dur === '15m' ? '15 min' : dur === '1h' ? '1 hour' : '8 hours'}
                    </button>
                  ))}
                </div>
                {liveLocCoords && (
                  <div className="space-y-2.5">
                    <PkOsmMap
                      lat={Number(liveLocCoords.lat)}
                      lng={Number(liveLocCoords.lng)}
                      mode="live"
                      heightClass="h-36"
                      interactive={false}
                    />
                    <div className="p-3 rounded-xl bg-sky-50/90 dark:bg-slate-900 border border-sky-200/80 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono">
                        GPS: {liveLocCoords.lat}, {liveLocCoords.lng} · Updated {liveLocCoords.updatedAt}
                      </span>
                      <a
                        href={buildGoogleMapsUrl(
                          Number(liveLocCoords.lat),
                          Number(liveLocCoords.lng)
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <span>Open in Google Maps</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>
                  </div>
                )}
                {liveLocError && (
                  <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{liveLocError}</p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={liveLocBusy}
                    onClick={handleRequestLiveLocation}
                    className="flex-1 py-2.5 rounded-2xl pk-sky-glass-btn text-xs font-bold disabled:opacity-50"
                  >
                    {liveLocBusy ? 'Locating GPS...' : liveLocActive ? 'Refresh Live Location' : 'Share Live Location'}
                  </button>
                  {liveLocActive && (
                    <button
                      type="button"
                      onClick={handleStopLiveLocation}
                      className="px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
                    >
                      Stop
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 5. Business broadcasts */}
          {panel === 'business_broadcasts' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newBroadcastName.trim()) return;
                  const next: SavedBroadcastList[] = [
                    {
                      id: `bc_${Date.now()}`,
                      name: newBroadcastName.trim(),
                      recipientsCount: Math.max(1, contactsCount),
                      lastMessage: newBroadcastMsg.trim() || undefined,
                      createdAt: new Date().toLocaleDateString(),
                    },
                    ...broadcasts,
                  ];
                  setBroadcasts(next);
                  writeJsonStorage(`${storagePrefix}broadcasts`, next);
                  setNewBroadcastName('');
                  setNewBroadcastMsg('');
                }}
                className="p-4 rounded-2xl pk-marble-surface space-y-2.5"
              >
                <div className="flex items-center gap-2 font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  <Radio className="w-4 h-4" />
                  <span>Create Business Broadcast List</span>
                </div>
                <input
                  type="text"
                  value={newBroadcastName}
                  onChange={(e) => setNewBroadcastName(e.target.value)}
                  placeholder="List name (e.g., VIP Customers, Parents Updates)"
                  className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                />
                <input
                  type="text"
                  value={newBroadcastMsg}
                  onChange={(e) => setNewBroadcastMsg(e.target.value)}
                  placeholder="Broadcast announcement message (optional)"
                  className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                />
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-2xl pk-sky-glass-btn text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Broadcast List</span>
                </button>
              </form>

              {broadcasts.length === 0 ? (
                <p className="text-center text-xs text-slate-500 py-4">
                  No business broadcast lists yet. Create one above to message multiple contacts privately.
                </p>
              ) : (
                <div className="space-y-2">
                  {broadcasts.map((bc) => (
                    <div key={bc.id} className="p-3.5 rounded-2xl pk-marble-surface flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{bc.name}</p>
                        <p className="text-[11px] text-[#0284C7] dark:text-[#38BDF8]">
                          {bc.recipientsCount} recipients · {bc.createdAt}
                        </p>
                        {bc.lastMessage && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                            {bc.lastMessage}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = broadcasts.filter((x) => x.id !== bc.id);
                          setBroadcasts(next);
                          writeJsonStorage(`${storagePrefix}broadcasts`, next);
                        }}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        aria-label="Delete broadcast list"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 6. Events */}
          {panel === 'events' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newEventTitle.trim()) return;
                  const next: SavedEventItem[] = [
                    {
                      id: `ev_${Date.now()}`,
                      title: newEventTitle.trim(),
                      dateTime: newEventDate || new Date().toLocaleDateString(),
                      location: newEventLoc.trim() || 'PK Chat',
                      rsvpGoing: true,
                    },
                    ...events,
                  ];
                  setEvents(next);
                  writeJsonStorage(`${storagePrefix}events`, next);
                  setNewEventTitle('');
                  setNewEventDate('');
                }}
                className="p-4 rounded-2xl pk-marble-surface space-y-2.5"
              >
                <div className="flex items-center gap-2 font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  <Calendar className="w-4 h-4" />
                  <span>Schedule a PK Chat Event</span>
                </div>
                <input
                  type="text"
                  value={newEventTitle}
                  onChange={(e) => setNewEventTitle(e.target.value)}
                  placeholder="Event title (e.g., Team Sync Call)"
                  className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                />
                <div className="grid sm:grid-cols-2 gap-2">
                  <input
                    type="datetime-local"
                    value={newEventDate}
                    onChange={(e) => setNewEventDate(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                  />
                  <input
                    type="text"
                    value={newEventLoc}
                    onChange={(e) => setNewEventLoc(e.target.value)}
                    placeholder="Location or Call Link"
                    className="px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-2xl pk-sky-glass-btn text-xs font-bold"
                >
                  Create Event
                </button>
              </form>

              {events.length === 0 ? (
                <p className="text-center text-xs text-slate-500 py-4">
                  No upcoming events yet. Create an event for your group or contacts.
                </p>
              ) : (
                <div className="space-y-2">
                  {events.map((ev) => (
                    <div key={ev.id} className="p-3.5 rounded-2xl pk-marble-surface flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{ev.title}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {ev.dateTime} · {ev.location}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const next = events.map((x) =>
                              x.id === ev.id ? { ...x, rsvpGoing: !x.rsvpGoing } : x
                            );
                            setEvents(next);
                            writeJsonStorage(`${storagePrefix}events`, next);
                          }}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                            ev.rsvpGoing
                              ? 'bg-[#0284C7] text-white'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {ev.rsvpGoing ? 'Going' : 'RSVP'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = events.filter((x) => x.id !== ev.id);
                            setEvents(next);
                            writeJsonStorage(`${storagePrefix}events`, next);
                          }}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          aria-label="Delete event"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 7. Starred */}
          {panel === 'starred' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newStarNote.trim()) return;
                  const next: SavedStarredItem[] = [
                    {
                      id: `star_${Date.now()}`,
                      senderName: 'Saved Note',
                      text: newStarNote.trim(),
                      savedAt: new Date().toLocaleDateString(),
                    },
                    ...starredItems,
                  ];
                  setStarredItems(next);
                  writeJsonStorage(`${storagePrefix}starred`, next);
                  setNewStarNote('');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={newStarNote}
                  onChange={(e) => setNewStarNote(e.target.value)}
                  placeholder="Save a quick starred note or message..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-2xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-2xl pk-sky-glass-btn text-xs font-bold shrink-0"
                >
                  Star
                </button>
              </form>

              {starredItems.length === 0 ? (
                <div className="p-6 rounded-2xl pk-marble-surface text-center space-y-2">
                  <Star className="w-8 h-8 text-[#0284C7] dark:text-[#38BDF8] mx-auto" />
                  <p className="text-xs font-bold">No starred messages yet</p>
                  <p className="text-xs text-slate-500">
                    Tap and hold any message in a chat to star it, or save a quick note above.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {starredItems.map((item) => (
                    <div key={item.id} className="p-3.5 rounded-2xl pk-marble-surface flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-[#0284C7] dark:text-[#38BDF8]">
                          ★ {item.senderName} · {item.savedAt}
                        </p>
                        <p className="text-xs mt-1 break-words">{item.text}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = starredItems.filter((x) => x.id !== item.id);
                          setStarredItems(next);
                          writeJsonStorage(`${storagePrefix}starred`, next);
                        }}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        aria-label="Unstar message"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 8. Communities */}
          {panel === 'communities' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl pk-marble-surface flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[#0284C7] dark:text-[#38BDF8]">
                    PK Chat Communities
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Organize announcement groups and topic communities below.
                  </p>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newCommName.trim()) return;
                  const next: SavedCommunityItem[] = [
                    {
                      id: `comm_${Date.now()}`,
                      name: newCommName.trim(),
                      description: newCommDesc.trim() || 'PK Chat Community',
                      membersCount: 1,
                    },
                    ...communities,
                  ];
                  setCommunities(next);
                  writeJsonStorage(`${storagePrefix}communities`, next);
                  setNewCommName('');
                  setNewCommDesc('');
                }}
                className="p-4 rounded-2xl pk-marble-surface space-y-2.5"
              >
                <p className="text-xs font-bold">New Community</p>
                <input
                  type="text"
                  value={newCommName}
                  onChange={(e) => setNewCommName(e.target.value)}
                  placeholder="Community name (e.g., Global Tamil Learners)"
                  className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                />
                <input
                  type="text"
                  value={newCommDesc}
                  onChange={(e) => setNewCommDesc(e.target.value)}
                  placeholder="Short description"
                  className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                />
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-2xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold"
                >
                  Create Community
                </button>
              </form>

              <div className="space-y-2">
                {communities.map((comm) => (
                  <div key={comm.id} className="p-3.5 rounded-2xl pk-marble-surface flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-950/60 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center shrink-0">
                        <Users className="w-5 h-5" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{comm.name}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {comm.membersCount} member{comm.membersCount === 1 ? '' : 's'} · {comm.description}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 9. Linked devices */}
          {panel === 'linked_devices' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl pk-marble-surface space-y-3 text-center">
                <Laptop className="w-9 h-9 text-[#0284C7] dark:text-[#38BDF8] mx-auto" />
                <div>
                  <p className="text-sm font-bold">Use PK Chat on other devices</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Link web, desktop, or tablet browsers securely with End-to-End Encryption.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenQrScanner();
                  }}
                  className="w-full py-2.5 rounded-2xl pk-sky-glass-btn text-xs font-bold inline-flex items-center justify-center gap-2"
                >
                  <QrCode className="w-4 h-4" />
                  <span>Link a Device (Scan QR)</span>
                </button>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider px-1">
                  Active Devices ({Math.max(1, userDevices.length)})
                </p>
                {userDevices.length === 0 ? (
                  <div className="p-3.5 rounded-2xl pk-marble-surface flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold">This Device (Active Now)</p>
                      <p className="text-[11px] text-[#0284C7] dark:text-[#38BDF8]">PK Chat App · Primary Session</p>
                    </div>
                    <Check className="w-4 h-4 text-[#0284C7]" />
                  </div>
                ) : (
                  userDevices.map((dev) => {
                    const isCurrent = dev.deviceId === currentDeviceId;
                    return (
                      <div key={dev.deviceId} className="p-3.5 rounded-2xl pk-marble-surface flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate">
                            {dev.deviceName} {isCurrent ? '(This device)' : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {dev.platform} · Last active {formatSafeDate(dev.lastActiveAt, 'Today')}
                          </p>
                        </div>
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => void onRevokeDevice(dev.deviceId)}
                            className="px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold shrink-0"
                          >
                            Log Out
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* 10. Chats Preferences */}
          {panel === 'chats_prefs' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl pk-marble-surface space-y-3">
                <div className="flex items-center gap-2 font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  <MessageSquare className="w-4 h-4" />
                  <span>Chat Display &amp; Sending Controls</span>
                </div>
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold">Enter is send</p>
                    <p className="text-[11px] text-slate-500">Press Enter key to send chat messages immediately</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={enterIsSend}
                    onChange={(e) => {
                      setEnterIsSend(e.target.checked);
                      writeJsonStorage(`${storagePrefix}enter_is_send`, e.target.checked);
                      setChatPrefsSaved(true);
                    }}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold">Media visibility</p>
                    <p className="text-[11px] text-slate-500">Show newly downloaded photos &amp; videos in gallery</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={mediaVisibility}
                    onChange={(e) => {
                      setMediaVisibility(e.target.checked);
                      writeJsonStorage(`${storagePrefix}media_visibility`, e.target.checked);
                      setChatPrefsSaved(true);
                    }}
                  />
                </label>
                <div>
                  <p className="text-xs font-semibold mb-1.5">Font size</p>
                  <div className="grid grid-cols-3 gap-2">
                    {(['small', 'medium', 'large'] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => {
                          setChatFontSize(sz);
                          writeJsonStorage(`${storagePrefix}chat_font_size`, sz);
                          setChatPrefsSaved(true);
                        }}
                        className={`py-2 rounded-xl text-xs font-bold capitalize border ${
                          chatFontSize === sz
                            ? 'bg-[#0284C7] text-white border-[#0284C7]'
                            : 'bg-white/75 dark:bg-slate-900 border-sky-200 dark:border-slate-700'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
                {chatPrefsSaved && (
                  <p className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                    Chat preferences saved!
                  </p>
                )}
              </div>
              <div className="p-4 rounded-2xl pk-marble-surface space-y-3">
                <div className="flex items-center gap-2 font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  <Database className="w-4 h-4" />
                  <span>Chat, Voice Notes &amp; Call Log Backup</span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  Export your local messages, voice notes, and call history cleanly. Restoring matches unique record IDs so existing records on your device are never duplicated.
                </p>
                {lastBackupMeta && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Last backup: {formatSafeDate(lastBackupMeta.lastBackupAt, lastBackupMeta.lastBackupAt)} ·{' '}
                    {lastBackupMeta.messagesCount} msgs ({lastBackupMeta.voiceNotesCount} voice) ·{' '}
                    {lastBackupMeta.callsCount} calls
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={backupBusy || restoreBusy}
                    onClick={() => void handleExportLocalBackup()}
                    className="w-full py-2.5 px-3 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{backupBusy ? 'Exporting...' : 'Backup Now'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={backupBusy || restoreBusy}
                    onClick={() => restoreInputRef.current?.click()}
                    className="w-full py-2.5 px-3 rounded-xl bg-white/85 dark:bg-slate-900 hover:bg-sky-50 dark:hover:bg-slate-800 disabled:opacity-60 text-[#0284C7] dark:text-[#38BDF8] border border-[#7dd3fc]/80 dark:border-slate-700 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{restoreBusy ? 'Restoring...' : 'Restore Backup'}</span>
                  </button>
                </div>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => void handleRestoreBackupFile(e)}
                />
                {backupRestoreNotice && (
                  <p className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                    {backupRestoreNotice}
                  </p>
                )}
                {backupRestoreError && (
                  <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                    {backupRestoreError}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateScreen('wallpaper_gallery');
                }}
                className="w-full py-2.5 rounded-2xl pk-sky-glass-btn text-xs font-bold"
              >
                Open Wallpapers, Theme &amp; Bubble Colors
              </button>
            </div>
          )}

          {/* 11. Orders */}
          {panel === 'orders' && (
            <div className="space-y-4">
              {allOrders.length === 0 ? (
                <div className="p-6 rounded-2xl pk-marble-surface text-center space-y-2">
                  <ShoppingBag className="w-8 h-8 text-[#0284C7] dark:text-[#38BDF8] mx-auto" />
                  <p className="text-xs font-bold">No orders yet</p>
                  <p className="text-xs text-slate-500">
                    Your PK Chat subscriptions, advertiser passes, and business catalog orders appear here.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {allOrders.map((ord) => (
                    <div key={ord.id} className="p-3.5 rounded-2xl pk-marble-surface flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{ord.title}</p>
                        <p className="text-[11px] text-slate-500">{ord.date} · {ord.amount}</p>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/60 text-[#0284C7] dark:text-[#38BDF8] text-[11px] font-bold shrink-0">
                        {ord.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateScreen('payment_status');
                }}
                className="w-full py-2.5 rounded-2xl pk-sky-glass-btn text-xs font-bold"
              >
                View Payment History &amp; Subscriptions
              </button>
            </div>
          )}

          {/* 12. Storage and data */}
          {panel === 'storage_data' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl pk-marble-surface space-y-3">
                <div className="flex items-center gap-2 font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  <Database className="w-4 h-4" />
                  <span>Network &amp; Media Auto-Download</span>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Data Package Mode</label>
                  <select
                    value={dataPackageMode}
                    onChange={(e) => {
                      onChangeDataPackageMode(e.target.value as DataPackageMode);
                      setStorageNotice('Data package mode updated.');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs font-semibold"
                  >
                    <option value="standard">Standard HD Quality (Full Media)</option>
                    <option value="social_saver">Low-Data Saver Mode</option>
                    <option value="zero_data_continuity">Ultra-Light Continuity Mode</option>
                  </select>
                </div>

                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-medium">Auto-download Photos on Mobile Data</span>
                  <input
                    type="checkbox"
                    checked={mobileAutoPhoto}
                    onChange={(e) => {
                      setMobileAutoPhoto(e.target.checked);
                      writeJsonStorage(`${storagePrefix}dl_mobile_photo`, e.target.checked);
                      setStorageNotice('Media auto-download preference saved.');
                    }}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-medium">Auto-download Videos on Mobile Data</span>
                  <input
                    type="checkbox"
                    checked={mobileAutoVideo}
                    onChange={(e) => {
                      setMobileAutoVideo(e.target.checked);
                      writeJsonStorage(`${storagePrefix}dl_mobile_video`, e.target.checked);
                      setStorageNotice('Media auto-download preference saved.');
                    }}
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-medium">Auto-download All Media on Wi-Fi</span>
                  <input
                    type="checkbox"
                    checked={wifiAutoAll}
                    onChange={(e) => {
                      setWifiAutoAll(e.target.checked);
                      writeJsonStorage(`${storagePrefix}dl_wifi_all`, e.target.checked);
                      setStorageNotice('Wi-Fi auto-download preference saved.');
                    }}
                  />
                </label>
                {storageNotice && (
                  <p className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">{storageNotice}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateScreen('privacy_security');
                }}
                className="w-full py-2.5 rounded-2xl border border-[#0284C7]/40 text-[#0284C7] dark:text-[#38BDF8] text-xs font-bold hover:bg-sky-50 dark:hover:bg-sky-950/40"
              >
                Open Privacy &amp; Storage Controls
              </button>
            </div>
          )}

          {/* 13. Help and feedback */}
          {panel === 'help_feedback' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl pk-marble-surface space-y-2">
                <div className="flex items-center gap-2 font-bold text-[#0284C7] dark:text-[#38BDF8]">
                  <HelpCircle className="w-4 h-4" />
                  <span>PK Chat Help Center &amp; Feedback</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Send feedback directly to the PK Chat team or visit the full Help Center &amp; Privacy Policy.
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateScreen('help_support');
                    }}
                    className="px-3.5 py-2 rounded-xl border border-[#0284C7]/40 text-[#0284C7] dark:text-[#38BDF8] text-xs font-bold hover:bg-sky-50 dark:hover:bg-sky-950/40 inline-flex items-center gap-1.5"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Open Full Help Center</span>
                  </button>
                  <a
                    href={getPublicPrivacyPolicyUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl border border-[#0284C7]/35 bg-white/75 dark:bg-slate-900/70 text-[#0284C7] dark:text-[#38BDF8] text-xs font-bold hover:bg-sky-50 dark:hover:bg-sky-950/40 inline-flex items-center gap-1.5"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Privacy Policy</span>
                  </a>
                  <a
                    href={getPublicDeleteAccountUrl()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl border border-rose-300/70 dark:border-rose-700/60 bg-rose-50/75 dark:bg-rose-950/35 text-rose-600 dark:text-rose-300 text-xs font-bold hover:bg-rose-100/80 dark:hover:bg-rose-950/60 inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Account</span>
                  </a>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!feedbackText.trim()) return;
                  const existing = readJsonStorage<Array<{ id: string; category: string; text: string; at: string }>>(
                    `${storagePrefix}feedback`,
                    []
                  );
                  writeJsonStorage(`${storagePrefix}feedback`, [
                    { id: `fb_${Date.now()}`, category: feedbackCategory, text: feedbackText.trim(), at: new Date().toISOString() },
                    ...existing,
                  ]);
                  setFeedbackText('');
                  setFeedbackSent(true);
                }}
                className="p-4 rounded-2xl pk-marble-surface space-y-2.5"
              >
                <p className="text-xs font-bold">Send Feedback</p>
                <select
                  value={feedbackCategory}
                  onChange={(e) => setFeedbackCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                >
                  <option value="Feature Feedback">Feature Feedback</option>
                  <option value="Call / Audio Quality">Call &amp; Audio Quality</option>
                  <option value="Translation Feedback">Translation Quality</option>
                  <option value="Bug Report">Report a Problem</option>
                </select>
                <textarea
                  rows={3}
                  value={feedbackText}
                  onChange={(e) => {
                    setFeedbackText(e.target.value);
                    setFeedbackSent(false);
                  }}
                  placeholder="Tell us how we can make PK Chat even better..."
                  className="w-full px-3 py-2 rounded-xl bg-white/85 dark:bg-slate-900 border border-[#7dd3fc]/70 dark:border-slate-700 text-xs"
                />
                {feedbackSent && (
                  <p className="text-xs font-semibold text-[#0284C7] dark:text-[#38BDF8]">
                    Thank you! Your feedback has been saved for PK Chat support.
                  </p>
                )}
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-2xl pk-sky-glass-btn text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Submit Feedback</span>
                </button>
              </form>

              {/* Built-in One-Tap A-to-Z Live System Self-Test (Supabase + Realtime + Storage + WebRTC/TURN) */}
              <div className="p-4 rounded-2xl pk-marble-surface border border-sky-200/80 dark:border-sky-800/50 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#0284C7] dark:text-[#38BDF8]">
                      A-to-Z System Check
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Live ping: Supabase DB, Auth, Realtime, Storage &amp; WebRTC/TURN
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={selfTestRunning}
                    onClick={() => void handleRunSystemSelfTest()}
                    className="px-3 py-1.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-60 text-white text-[11px] font-bold shadow-xs shrink-0 transition-colors"
                  >
                    {selfTestRunning
                      ? 'Testing...'
                      : selfTestReport
                        ? 'Re-run Self-Test'
                        : 'Run A-to-Z Self-Test'}
                  </button>
                </div>

                {selfTestReport && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-xl bg-white/80 dark:bg-slate-900/75 border border-sky-100 dark:border-slate-700">
                      <span className="text-slate-600 dark:text-slate-300 font-medium">
                        Project: <strong className="font-mono">{selfTestReport.supabaseProjectRef}</strong>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md font-bold uppercase tracking-wide text-[10px] ${
                          selfTestReport.overallStatus === 'pass'
                            ? 'bg-sky-100/90 text-[#0369a1] border border-sky-300/70 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800/70'
                            : selfTestReport.overallStatus === 'partial'
                              ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                              : 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                        }`}
                      >
                        {selfTestReport.overallStatus === 'pass'
                          ? 'ALL PASS'
                          : selfTestReport.overallStatus === 'partial'
                            ? 'PARTIAL'
                            : 'FAIL'}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {selfTestReport.checks.map((item) => (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-xl bg-white/85 dark:bg-slate-900/80 border border-sky-100/90 dark:border-slate-800 flex items-start justify-between gap-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-[12px] font-semibold text-slate-900 dark:text-white leading-tight">
                              {item.label}
                            </p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 break-words">
                              {item.detail}
                            </p>
                          </div>
                          <div className="flex flex-col items-end shrink-0 gap-0.5">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ${
                                item.status === 'pass'
                                  ? 'bg-[#0284c7] text-white'
                                  : item.status === 'partial'
                                    ? 'bg-amber-500 text-white'
                                    : 'bg-rose-600 text-white'
                              }`}
                            >
                              {item.status === 'pass'
                                ? 'PASS'
                                : item.status === 'partial'
                                  ? 'PARTIAL'
                                  : 'FAIL'}
                            </span>
                            <span className="text-[10px] text-slate-400 tabular-nums">
                              {item.latencyMs}ms
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
