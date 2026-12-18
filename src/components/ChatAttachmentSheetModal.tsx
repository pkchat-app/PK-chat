import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  MapPin,
  Phone,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Store,
  Trash2,
  User,
  X,
  Zap,
} from 'lucide-react';
import { ContactRecord, DirectChat, EmergencyContact, UserProfile } from '../types/pkchat';
import { getSupabaseClient } from '../lib/supabaseClient';

export type ChatAttachModalMode = 'contact' | 'order' | 'catalog' | 'quick_replies' | 'event';

interface ShareableContactEntry {
  id: string;
  name: string;
  phone: string;
  subtitle: string;
  avatar?: string;
}

interface CatalogItem {
  id: string;
  title: string;
  price: string;
  description: string;
}

interface QuickReplyItem {
  id: string;
  shortcut: string;
  text: string;
}

interface SavedEventItem {
  id: string;
  title: string;
  dateTime: string;
  location: string;
  description: string;
  rsvpCount: number;
}

interface SavedOrderItem {
  id: string;
  title: string;
  amount: string;
  status: 'Completed' | 'Pending' | 'Processing' | 'Refunded' | 'Failed';
  date: string;
}

export interface ChatAttachmentSheetModalProps {
  mode: ChatAttachModalMode | null;
  onClose: () => void;
  uid: string;
  contacts: ContactRecord[];
  directoryProfiles: UserProfile[];
  directChats: DirectChat[];
  emergencyContacts: EmergencyContact[];
  onSendMessageText: (text: string) => Promise<void>;
  onInsertDraftText: (text: string) => void;
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocalJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota limits
  }
}

const DEFAULT_CATALOG_ITEMS: CatalogItem[] = [
  {
    id: 'cat_pk_consult',
    title: '1-on-1 Consultation Session',
    price: 'USD 25.00',
    description: 'Direct voice or video consultation over PK Chat.',
  },
  {
    id: 'cat_pk_group',
    title: 'Group Consultation Pass',
    price: 'USD 15.00',
    description: 'Access to interactive group calls with real-time translation.',
  },
];

const DEFAULT_QUICK_REPLIES: QuickReplyItem[] = [
  {
    id: 'qr_thanks',
    shortcut: '/thanks',
    text: 'Thank you for messaging on PK Chat! How can I help you today?',
  },
  {
    id: 'qr_available',
    shortcut: '/available',
    text: 'Yes, this is available right now. Let me know if you would like to confirm.',
  },
  {
    id: 'qr_call',
    shortcut: '/call',
    text: 'I will call you shortly right here on PK Chat.',
  },
  {
    id: 'qr_details',
    shortcut: '/details',
    text: 'Please share your preferred time and details so we can finalize everything.',
  },
];

export function ChatAttachmentSheetModal({
  mode,
  onClose,
  uid,
  contacts,
  directoryProfiles,
  directChats,
  emergencyContacts,
  onSendMessageText,
  onInsertDraftText,
}: ChatAttachmentSheetModalProps) {
  const storagePrefix = `pk_settings_${uid || 'local'}_`;
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // 1. Contact sharing state + live Supabase phone enrichment
  const [contactSearch, setContactSearch] = useState('');
  const [showCustomContactForm, setShowCustomContactForm] = useState(false);
  const [customContactName, setCustomContactName] = useState('');
  const [customContactPhone, setCustomContactPhone] = useState('');
  const [supabaseContacts, setSupabaseContacts] = useState<ShareableContactEntry[]>([]);

  useEffect(() => {
    if (mode !== 'contact') return;
    let active = true;
    setFormError(null);
    const loadSupabasePhones = async () => {
      try {
        const client = getSupabaseClient();
        const { data, error } = await client
          .from('public_profiles')
          .select('id, display_name, avatar_url, about, last_seen')
          .limit(80);
        if (!active || error || !Array.isArray(data)) return;
        const mapped: ShareableContactEntry[] = [];
        for (const row of data as Array<Record<string, unknown>>) {
          const rowId = String(row.id || '').trim();
          if (!rowId || rowId === uid) continue;
          const name = String(row.display_name || '').trim();
          if (!name) continue;
          mapped.push({
            id: rowId,
            name,
            phone: '',
            subtitle: String(row.about || 'PK Chat Profile').slice(0, 80),
            avatar: typeof row.avatar_url === 'string' ? row.avatar_url : undefined,
          });
        }
        if (active) setSupabaseContacts(mapped);
      } catch {
        // Non-blocking: local contacts still display cleanly
      }
    };
    void loadSupabasePhones();
    return () => {
      active = false;
    };
  }, [mode, uid]);

  const mergedContacts = useMemo<ShareableContactEntry[]>(() => {
    const byKey = new Map<string, ShareableContactEntry>();

    // Live Supabase profiles (most up-to-date display_name + phone_number)
    supabaseContacts.forEach((sc) => {
      byKey.set(sc.id, sc);
    });

    // Saved PK Chat contacts
    contacts.forEach((c) => {
      if (!c.contactUid || c.contactUid === uid || c.blocked) return;
      const existing = byKey.get(c.contactUid);
      byKey.set(c.contactUid, {
        id: c.contactUid,
        name: c.displayName || existing?.name || 'PK Chat Contact',
        phone: existing?.phone || c.phoneMasked || '',
        subtitle: c.country || existing?.subtitle || 'PK Chat Contact',
        avatar: existing?.avatar,
      });
    });

    // Emergency contacts (always have phone numbers)
    emergencyContacts.forEach((ec) => {
      const key = `em_${ec.id}`;
      byKey.set(key, {
        id: key,
        name: ec.name,
        phone: ec.phone,
        subtitle: ec.relationship ? `${ec.relationship} · Emergency Contact` : 'Emergency Contact',
      });
    });

    // Directory profiles
    directoryProfiles.forEach((p) => {
      if (!p.uid || p.uid === uid) return;
      const existing = byKey.get(p.uid);
      byKey.set(p.uid, {
        id: p.uid,
        name: existing?.name || p.fullName || 'Friend',
        phone: existing?.phone || '',
        subtitle: existing?.subtitle || p.country || 'PK CHAT Contact',
        avatar: existing?.avatar || p.avatarUrl,
      });
    });

    // Direct chat peers
    directChats.forEach((chat) => {
      const otherUid = chat.participantIds.find((id) => id !== uid);
      if (!otherUid || byKey.has(otherUid)) return;
      byKey.set(otherUid, {
        id: otherUid,
        name: chat.title || 'PK Chat Contact',
        phone: '',
        subtitle: 'Recent Chat',
      });
    });

    return Array.from(byKey.values()).sort((a, b) => {
      // Prioritize contacts with phone numbers first, then alphabetical
      const aHas = a.phone ? 0 : 1;
      const bHas = b.phone ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      return a.name.localeCompare(b.name);
    });
  }, [supabaseContacts, contacts, emergencyContacts, directoryProfiles, directChats, uid]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return mergedContacts;
    return mergedContacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q)
    );
  }, [mergedContacts, contactSearch]);

  // 2. Order state
  const [orderItemName, setOrderItemName] = useState('');
  const [orderQty, setOrderQty] = useState('1');
  const [orderCurrency, setOrderCurrency] = useState('USD');
  const [orderUnitPrice, setOrderUnitPrice] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  // 3. Catalog state
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>(() =>
    readLocalJson(`${storagePrefix}chat_catalog`, DEFAULT_CATALOG_ITEMS)
  );
  const [showAddCatalog, setShowAddCatalog] = useState(false);
  const [newCatTitle, setNewCatTitle] = useState('');
  const [newCatPrice, setNewCatPrice] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');

  // 4. Quick replies state
  const [quickReplies, setQuickReplies] = useState<QuickReplyItem[]>(() =>
    readLocalJson(`${storagePrefix}quick_replies`, DEFAULT_QUICK_REPLIES)
  );
  const [newQrShortcut, setNewQrShortcut] = useState('');
  const [newQrText, setNewQrText] = useState('');

  // 5. Event state
  const [eventTitle, setEventTitle] = useState('');
  const [eventDateTime, setEventDateTime] = useState('');
  const [eventLocation, setEventLocation] = useState('');
  const [eventDesc, setEventDesc] = useState('');

  useEffect(() => {
    setCatalogItems(readLocalJson(`${storagePrefix}chat_catalog`, DEFAULT_CATALOG_ITEMS));
    setQuickReplies(readLocalJson(`${storagePrefix}quick_replies`, DEFAULT_QUICK_REPLIES));
  }, [storagePrefix]);

  useEffect(() => {
    setFormError(null);
    setSending(false);
    setShowCustomContactForm(false);
    setShowAddCatalog(false);
  }, [mode, storagePrefix]);

  if (!mode) return null;

  const dispatchText = async (text: string) => {
    setFormError(null);
    setSending(true);
    try {
      await onSendMessageText(text);
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to send message right now.');
    } finally {
      setSending(false);
    }
  };

  const handleShareSelectedContact = async (entry: ShareableContactEntry) => {
    const phoneDisplay = entry.phone.trim() || 'Available on PK Chat';
    const text = [
      '📇 Contact Card',
      `Name: ${entry.name}`,
      `Phone: ${phoneDisplay}`,
    ].join('\n');
    await dispatchText(text);
  };

  const handleShareCustomContact = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = customContactName.trim();
    const cleanPhone = customContactPhone.trim();
    if (!cleanName || !cleanPhone) {
      setFormError('Please enter both the contact name and phone number.');
      return;
    }
    const text = ['📇 Contact Card', `Name: ${cleanName}`, `Phone: ${cleanPhone}`].join('\n');
    setCustomContactName('');
    setCustomContactPhone('');
    setShowCustomContactForm(false);
    await dispatchText(text);
  };

  const handleSendOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanItem = orderItemName.trim();
    const qtyNum = Math.max(1, Number(orderQty) || 1);
    const priceNum = Number(orderUnitPrice);
    if (!cleanItem) {
      setFormError('Please enter an item or service name.');
      return;
    }
    const totalLabel =
      Number.isFinite(priceNum) && priceNum > 0
        ? `${orderCurrency} ${(priceNum * qtyNum).toFixed(2)}`
        : 'Price on request';

    // Persist into PK Chat Orders list so Settings -> Orders stays synced
    const existingOrders = readLocalJson<SavedOrderItem[]>(`${storagePrefix}orders`, []);
    const newOrder: SavedOrderItem = {
      id: `ord_${Date.now()}`,
      title: `${cleanItem} (x${qtyNum})`,
      amount: totalLabel,
      status: 'Pending',
      date: new Date().toLocaleDateString(),
    };
    writeLocalJson(`${storagePrefix}orders`, [newOrder, ...existingOrders].slice(0, 50));

    const lines = [
      '🛍️ PK Chat Order',
      `Item: ${cleanItem}`,
      `Quantity: ${qtyNum}`,
      `Total: ${totalLabel}`,
      ...(orderNotes.trim() ? [`Note: ${orderNotes.trim()}`] : []),
    ];
    setOrderItemName('');
    setOrderQty('1');
    setOrderUnitPrice('');
    setOrderNotes('');
    await dispatchText(lines.join('\n'));
  };

  const handleAddCatalogItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatTitle.trim() || !newCatPrice.trim()) {
      setFormError('Enter both product name and price.');
      return;
    }
    const next: CatalogItem[] = [
      {
        id: `cat_${Date.now()}`,
        title: newCatTitle.trim(),
        price: newCatPrice.trim(),
        description: newCatDesc.trim() || 'Available via PK Chat.',
      },
      ...catalogItems,
    ];
    setCatalogItems(next);
    writeLocalJson(`${storagePrefix}chat_catalog`, next);
    setNewCatTitle('');
    setNewCatPrice('');
    setNewCatDesc('');
    setShowAddCatalog(false);
    setFormError(null);
  };

  const handleShareCatalogItem = async (item: CatalogItem) => {
    const lines = [
      '🏪 PK Chat Catalog Item',
      `Product: ${item.title}`,
      `Price: ${item.price}`,
      ...(item.description ? [`Details: ${item.description}`] : []),
    ];
    await dispatchText(lines.join('\n'));
  };

  const handleAddQuickReply = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQrText.trim()) {
      setFormError('Enter a quick reply message.');
      return;
    }
    const rawShortcut = newQrShortcut.trim().replace(/\s+/g, '') || `reply${quickReplies.length + 1}`;
    const shortcut = rawShortcut.startsWith('/') ? rawShortcut : `/${rawShortcut}`;
    const next: QuickReplyItem[] = [
      { id: `qr_${Date.now()}`, shortcut, text: newQrText.trim() },
      ...quickReplies,
    ];
    setQuickReplies(next);
    writeLocalJson(`${storagePrefix}quick_replies`, next);
    setNewQrShortcut('');
    setNewQrText('');
    setFormError(null);
  };

  const handleDeleteQuickReply = (id: string) => {
    const next = quickReplies.filter((q) => q.id !== id);
    setQuickReplies(next);
    writeLocalJson(`${storagePrefix}quick_replies`, next);
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = eventTitle.trim();
    if (!cleanTitle) {
      setFormError('Please enter an event name.');
      return;
    }
    const formattedDate = eventDateTime
      ? new Date(eventDateTime).toLocaleString([], {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : 'Upcoming';
    const cleanLocation = eventLocation.trim() || 'PK Chat';

    // Sync with Settings -> Events
    const existingEvents = readLocalJson<SavedEventItem[]>(`${storagePrefix}events`, []);
    const savedEvent: SavedEventItem = {
      id: `evt_${Date.now()}`,
      title: cleanTitle,
      dateTime: eventDateTime || new Date().toISOString(),
      location: cleanLocation,
      description: eventDesc.trim(),
      rsvpCount: 1,
    };
    writeLocalJson(`${storagePrefix}events`, [savedEvent, ...existingEvents].slice(0, 50));

    const lines = [
      '📅 PK Chat Event',
      `Event: ${cleanTitle}`,
      `When: ${formattedDate}`,
      `Where: ${cleanLocation}`,
      ...(eventDesc.trim() ? [`Details: ${eventDesc.trim()}`] : []),
    ];
    setEventTitle('');
    setEventDateTime('');
    setEventLocation('');
    setEventDesc('');
    await dispatchText(lines.join('\n'));
  };

  const headerConfig: Record<ChatAttachModalMode, { title: string; icon: React.ReactNode }> = {
    contact: { title: 'Share Contact', icon: <User className="w-5 h-5" /> },
    order: { title: 'Create Order', icon: <ShoppingBag className="w-5 h-5" /> },
    catalog: { title: 'Share from Catalog', icon: <Store className="w-5 h-5" /> },
    quick_replies: { title: 'Quick Replies', icon: <Zap className="w-5 h-5" /> },
    event: { title: 'Create Event', icon: <CalendarDays className="w-5 h-5" /> },
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={headerConfig[mode].title}
      className="fixed inset-0 z-[78] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-md max-h-[86vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#eef8ff]/96 dark:bg-[#111B21]/96 backdrop-blur-2xl border border-sky-200 dark:border-sky-800/60 shadow-2xl overflow-hidden text-slate-900 dark:text-[#E9EDEF]">
        {/* Classic Blue Header */}
        <div className="px-5 py-4 pk-sky-glass-header flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            {headerConfig[mode].icon}
            <h3 className="text-base font-bold">{headerConfig[mode].title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-full hover:bg-white/20 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 overflow-y-auto space-y-3 text-xs flex-1">
          {formError && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 font-semibold">
              {formError}
            </div>
          )}

          {/* 1. CONTACT PICKER */}
          {mode === 'contact' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="Search name or phone number..."
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#0284C7]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setShowCustomContactForm((v) => !v)}
                  className="px-3 py-2.5 rounded-xl pk-sky-glass-btn font-bold whitespace-nowrap flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New
                </button>
              </div>

              {showCustomContactForm && (
                <form
                  onSubmit={handleShareCustomContact}
                  className="p-3 rounded-2xl pk-marble-surface space-y-2.5"
                >
                  <p className="font-bold text-[#0369A1] dark:text-[#38BDF8]">
                    Share Name &amp; Phone Number
                  </p>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={customContactName}
                    onChange={(e) => setCustomContactName(e.target.value)}
                    placeholder="Contact full name"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700 text-xs"
                  />
                  <input
                    type="tel"
                    required
                    maxLength={32}
                    value={customContactPhone}
                    onChange={(e) => setCustomContactPhone(e.target.value)}
                    placeholder="Phone number (e.g. +94 77 123 4567)"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={sending}
                    className="w-full py-2 rounded-xl pk-sky-glass-btn font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send Contact in Chat
                  </button>
                </form>
              )}

              <div className="space-y-1.5">
                {filteredContacts.length === 0 ? (
                  <div className="p-4 rounded-2xl pk-marble-surface text-center space-y-2">
                    <p className="text-slate-600 dark:text-slate-300 font-semibold">
                      No matching contacts found.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowCustomContactForm(true)}
                      className="px-3.5 py-1.5 rounded-xl pk-sky-glass-btn font-bold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Enter Contact Manually
                    </button>
                  </div>
                ) : (
                  filteredContacts.map((entry) => (
                    <div
                      key={entry.id}
                      className="p-3 rounded-2xl pk-marble-surface flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {entry.avatar ? (
                          <img
                            src={entry.avatar}
                            alt={entry.name}
                            className="w-10 h-10 rounded-full object-cover border border-sky-200 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#0284C7] to-[#0369A1] text-white font-bold flex items-center justify-center shrink-0">
                            {(entry.name || 'P').charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 dark:text-white truncate">
                            {entry.name}
                          </p>
                          <p className="text-[11px] text-[#0284C7] dark:text-[#38BDF8] font-medium truncate flex items-center gap-1">
                            <Phone className="w-3 h-3 shrink-0" />
                            <span>{entry.phone || entry.subtitle}</span>
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => void handleShareSelectedContact(entry)}
                        className="px-3 py-1.5 rounded-xl pk-sky-glass-btn font-bold shrink-0 flex items-center gap-1 disabled:opacity-50"
                      >
                        <Send className="w-3 h-3" />
                        Share
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 2. ORDER COMPOSER */}
          {mode === 'order' && (
            <form onSubmit={handleSendOrder} className="space-y-3">
              <div>
                <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">
                  Item or Service Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={orderItemName}
                  onChange={(e) => setOrderItemName(e.target.value)}
                  placeholder="e.g. Premium Package or Product Name"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">
                    Qty
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={orderQty}
                    onChange={(e) => setOrderQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">
                    Currency
                  </label>
                  <select
                    value={orderCurrency}
                    onChange={(e) => setOrderCurrency(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                  >
                    <option value="USD">USD</option>
                    <option value="LKR">LKR</option>
                    <option value="INR">INR</option>
                    <option value="EUR">EUR</option>
                    <option value="GBP">GBP</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">
                    Unit Price
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={orderUnitPrice}
                    onChange={(e) => setOrderUnitPrice(e.target.value)}
                    placeholder="25.00"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">
                  Delivery / Order Note (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={240}
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="Add delivery address, pickup time, or payment note..."
                  className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                />
              </div>
              <button
                type="submit"
                disabled={sending}
                className="w-full py-2.5 rounded-xl pk-sky-glass-btn font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                Send Order to Chat
              </button>
            </form>
          )}

          {/* 3. CATALOG PICKER */}
          {mode === 'catalog' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-bold text-slate-700 dark:text-sky-200">
                  Your PK Chat Catalog ({catalogItems.length})
                </p>
                <button
                  type="button"
                  onClick={() => setShowAddCatalog((v) => !v)}
                  className="px-3 py-1.5 rounded-xl pk-sky-glass-btn font-bold flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Item
                </button>
              </div>

              {showAddCatalog && (
                <form
                  onSubmit={handleAddCatalogItem}
                  className="p-3 rounded-2xl pk-marble-surface space-y-2"
                >
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={newCatTitle}
                    onChange={(e) => setNewCatTitle(e.target.value)}
                    placeholder="Product or service name"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                  />
                  <input
                    type="text"
                    required
                    maxLength={32}
                    value={newCatPrice}
                    onChange={(e) => setNewCatPrice(e.target.value)}
                    placeholder="Price (e.g. USD 19.99)"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                  />
                  <input
                    type="text"
                    maxLength={140}
                    value={newCatDesc}
                    onChange={(e) => setNewCatDesc(e.target.value)}
                    placeholder="Short description (optional)"
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                  />
                  <button
                    type="submit"
                    className="w-full py-2 rounded-xl pk-sky-glass-btn font-bold flex items-center justify-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Save to Catalog
                  </button>
                </form>
              )}

              <div className="space-y-2">
                {catalogItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-2xl pk-marble-surface flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 dark:text-white truncate">
                        {item.title}
                      </p>
                      <p className="text-[11px] font-bold text-[#0284C7] dark:text-[#38BDF8]">
                        {item.price}
                      </p>
                      {item.description && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {item.description}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleShareCatalogItem(item)}
                      className="px-3 py-1.5 rounded-xl pk-sky-glass-btn font-bold shrink-0 flex items-center gap-1 disabled:opacity-50"
                    >
                      <Send className="w-3 h-3" />
                      Send
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. QUICK REPLIES */}
          {mode === 'quick_replies' && (
            <div className="space-y-3">
              <div className="space-y-2">
                {quickReplies.map((qr) => (
                  <div
                    key={qr.id}
                    className="p-3 rounded-2xl pk-marble-surface space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-[#0284C7] dark:text-[#38BDF8]">
                        {qr.shortcut}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteQuickReply(qr.id)}
                        aria-label={`Remove ${qr.shortcut}`}
                        className="p-1 rounded-lg text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-800 dark:text-slate-200">{qr.text}</p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onInsertDraftText(qr.text);
                          onClose();
                        }}
                        className="flex-1 py-1.5 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700 font-bold text-slate-700 dark:text-sky-200 hover:border-[#0284C7]"
                      >
                        Insert
                      </button>
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => void dispatchText(qr.text)}
                        className="flex-1 py-1.5 rounded-xl pk-sky-glass-btn font-bold flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        <Send className="w-3 h-3" />
                        Send Now
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleAddQuickReply}
                className="p-3 rounded-2xl pk-marble-surface space-y-2"
              >
                <p className="font-bold text-[#0369A1] dark:text-[#38BDF8]">Add Quick Reply</p>
                <input
                  type="text"
                  maxLength={24}
                  value={newQrShortcut}
                  onChange={(e) => setNewQrShortcut(e.target.value)}
                  placeholder="Shortcut (e.g. /hours)"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                />
                <input
                  type="text"
                  required
                  maxLength={240}
                  value={newQrText}
                  onChange={(e) => setNewQrText(e.target.value)}
                  placeholder="Reply message..."
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                />
                <button
                  type="submit"
                  className="w-full py-2 rounded-xl pk-sky-glass-btn font-bold flex items-center justify-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save Quick Reply
                </button>
              </form>
            </div>
          )}

          {/* 5. EVENT CREATOR */}
          {mode === 'event' && (
            <form onSubmit={handleCreateEvent} className="space-y-3">
              <div>
                <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">
                  Event Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                  placeholder="e.g. Family Catch-Up or Live Class Session"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">
                  Date &amp; Time
                </label>
                <input
                  type="datetime-local"
                  value={eventDateTime}
                  onChange={(e) => setEventDateTime(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">
                  Location or Call Link
                </label>
                <div className="relative">
                  <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    maxLength={120}
                    value={eventLocation}
                    onChange={(e) => setEventLocation(e.target.value)}
                    placeholder="e.g. PK Chat Call or Address"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 dark:text-sky-200 mb-1">
                  Description (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={240}
                  value={eventDesc}
                  onChange={(e) => setEventDesc(e.target.value)}
                  placeholder="Agenda, notes, or join instructions..."
                  className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-[#202C33] border border-sky-200 dark:border-slate-700"
                />
              </div>
              <button
                type="submit"
                disabled={sending}
                className="w-full py-2.5 rounded-xl pk-sky-glass-btn font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                Send Event to Chat
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
