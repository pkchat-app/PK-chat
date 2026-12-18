import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChatItem,
  PKChatSoundEngine,
  VerifiedDisasterAlert,
  getVerifiedLocationAlerts,
  resolveFestivalGreetings,
} from '../lib/pkMirrorEngine';
import { usePkChat } from '../context/PkChatContext';
import { renderMonogramAvatarDataUrl } from '../lib/chatMediaUtils';

export {
  PKChatSoundEngine,
  resolveFestivalGreetings,
  getVerifiedLocationAlerts,
  type ChatItem,
  type VerifiedDisasterAlert,
};

const INITIAL_MIRROR_FILTER = 'All' as const;

// 4. Mirror UI Component matching the uploaded PK Chat mobile preview
export const PKChatMirrorApp: React.FC = () => {
  const pkCtx = usePkChat();
  const soundEngineRef = useRef<PKChatSoundEngine | null>(null);
  if (!soundEngineRef.current) {
    soundEngineRef.current = new PKChatSoundEngine();
  }

  const [activeFilter, setActiveFilter] = useState<'All' | 'Groups' | 'Calls' | 'SOS'>(INITIAL_MIRROR_FILTER);
  const [activeTab, setActiveTab] = useState<'Chats' | 'Status' | 'Calls' | 'SOS & Safety'>('Chats');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isRinging, setIsRinging] = useState(false);

  const makeLocalAvatar = (label: string, bgStart: string, bgEnd: string) =>
    renderMonogramAvatarDataUrl(label, { bgStart, bgEnd, accent: '#38BDF8' });

  const statuses = useMemo(
    () => [
      { name: 'Your Status', avatar: makeLocalAvatar('Your Status', '#0284C7', '#0369A1'), ring: true },
      { name: 'Anish', avatar: makeLocalAvatar('Anish', '#0369A1', '#0C4A6E'), ring: true },
      { name: 'Kavi', avatar: makeLocalAvatar('Kavi', '#0EA5E9', '#0284C7'), ring: true },
      { name: 'App Updates', avatar: makeLocalAvatar('PK Updates', '#01123A', '#0284C7'), ring: true },
      { name: 'Community', avatar: makeLocalAvatar('Community', '#0284C7', '#1D4ED8'), ring: true },
    ],
    []
  );

  const chats: ChatItem[] = useMemo(
    () => [
      {
        id: '1',
        name: 'Priya',
        avatar: makeLocalAvatar('Priya', '#0284C7', '#0369A1'),
        lastMessage: "We're checking how your message delivery is running.",
        time: '10:08 AM',
        badgeText: '1-3',
        category: 'All',
        online: true,
      },
      {
        id: '2',
        name: 'PK Support',
        avatar: makeLocalAvatar('PK Support', '#01123A', '#0284C7'),
        lastMessage: 'We can receive messaging and live conversation.',
        time: '10:08 AM',
        badgeText: '1-3',
        category: 'All',
        online: true,
        verified: true,
      },
      {
        id: '3',
        name: 'Aadhil',
        avatar: makeLocalAvatar('Aadhil', '#0369A1', '#075985'),
        lastMessage: 'You are now connected in PK Chat.',
        time: '10:08 AM',
        badgeText: '1-3',
        category: 'All',
        online: true,
      },
      {
        id: '4',
        name: 'Devinrannil',
        avatar: makeLocalAvatar('Devinrannil', '#0EA5E9', '#0369A1'),
        lastMessage: 'Heyo minna 😊 Thanks for sending that update.',
        time: '11:09 AM',
        badgeText: '1-3',
        category: 'All',
        online: true,
      },
      {
        id: '5',
        name: 'PK Chat Study Group',
        avatar: makeLocalAvatar('PK Group', '#0284C7', '#1E3A8A'),
        lastMessage: 'Today 7:00 PM Group Call · Multi-Language Notes Ready',
        time: '11:15 AM',
        badgeText: 'Group',
        category: 'Groups',
        online: true,
        verified: true,
      },
      {
        id: '6',
        name: 'PK Voice & Video Desk',
        avatar: makeLocalAvatar('PK Calls', '#0369A1', '#0284C7'),
        lastMessage: 'HD Audio & Video translation enabled · Tap ringtone test',
        time: '11:20 AM',
        badgeText: 'HD',
        category: 'Calls',
        online: true,
      },
      {
        id: '7',
        name: 'Trusted Family SOS Circle',
        avatar: makeLocalAvatar('SOS Circle', '#0F172A', '#0284C7'),
        lastMessage: 'Verified local government safety & GPS emergency relay ready.',
        time: 'Active',
        badgeText: 'SOS',
        category: 'SOS',
        online: true,
        verified: true,
      },
    ],
    []
  );

  useEffect(() => {
    return () => soundEngineRef.current?.stopIncomingRingtone();
  }, []);

  const visibleChats = chats.filter((c) => {
    const matchesFilter = activeFilter === 'All' ? c.category === 'All' : c.category === activeFilter;
    const matchesSearch =
      !searchQuery.trim() ||
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.lastMessage.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesFilter && matchesSearch;
  });

  const toggleRingtone = () => {
    if (!soundEngineRef.current) return;
    if (isRinging) {
      soundEngineRef.current.stopIncomingRingtone();
      setIsRinging(false);
    } else {
      soundEngineRef.current.startIncomingRingtone();
      setIsRinging(true);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#041326] text-white flex flex-col justify-center items-center p-3">
      {/* Mirror Phone Frame */}
      <div className="w-full max-w-[420px] rounded-[42px] border-[3px] border-cyan-400/40 bg-gradient-to-b from-[#082952] via-[#061c38] to-[#030e1d] shadow-[0_0_50px_rgba(0,180,255,0.25)] overflow-hidden flex flex-col">
        {/* Top Header */}
        <header className="px-4 pt-5 pb-3 flex items-center justify-between border-b border-cyan-400/15">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-cyan-500/20 border border-cyan-300/60 flex items-center justify-center shadow-[0_0_12px_rgba(34,211,238,0.6)]">
              🌐
            </div>
            <span className="text-xl font-bold tracking-wide text-white">PK Chat</span>
          </div>
          <div className="flex items-center gap-2 text-cyan-200">
            <button
              type="button"
              aria-label="Search"
              onClick={() => setSearchOpen((prev) => !prev)}
              className="p-1.5 rounded-full hover:bg-white/10"
              title="Search Mirror Chats"
            >
              🔍
            </button>
            <button
              type="button"
              aria-label="Ringtone Test"
              onClick={toggleRingtone}
              className="p-1.5 rounded-full hover:bg-white/10"
              title={isRinging ? 'Stop PK Chat Ringtone' : 'Test PK Chat Ringtone'}
            >
              {isRinging ? '🔕' : '🔔'}
            </button>
            <button
              type="button"
              aria-label="Open Full PK Chat Workspace"
              onClick={() => pkCtx.setActiveScreen('chat_list')}
              className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-cyan-500/20 border border-cyan-300/40 text-cyan-100 hover:bg-cyan-500/30"
              title="Return to Main PK Chat Workspace"
            >
              Full App
            </button>
          </div>
        </header>

        {/* Search Bar */}
        {searchOpen && (
          <div className="px-4 py-2 bg-[#061d3a] border-b border-cyan-400/15">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search contacts or messages..."
              className="w-full px-3 py-1.5 rounded-xl bg-white/10 border border-cyan-400/30 text-xs text-white placeholder:text-cyan-200/60 focus:outline-none focus:border-cyan-300"
            />
          </div>
        )}

        {/* Status Strip */}
        <section className="px-3 py-3">
          <div className="flex items-start justify-between gap-2 overflow-x-auto no-scrollbar">
            {statuses.map((st) => (
              <div key={st.name} className="flex flex-col items-center min-w-[64px]">
                <div className="relative w-14 h-14 rounded-full p-[2px] bg-gradient-to-tr from-cyan-400 to-sky-200 shadow-[0_0_14px_rgba(56,189,248,0.55)]">
                  <img
                    src={st.avatar}
                    alt={st.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full rounded-full object-cover bg-[#0a2a52]"
                  />
                  <span className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-cyan-400 border-2 border-[#061c38]" />
                </div>
                <span className="mt-1.5 text-[11px] text-cyan-100/90 truncate max-w-[66px]">
                  {st.name}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-center">
            <span className="w-8 h-1 rounded-full bg-cyan-400/70" />
          </div>
        </section>

        {/* Filter Pills: All | Groups | Calls | SOS */}
        <div className="px-4 pb-3 flex items-center justify-between gap-2">
          {(['All', 'Groups', 'Calls', 'SOS'] as const).map((pill) => {
            const active = activeFilter === pill;
            return (
              <button
                key={pill}
                type="button"
                onClick={() => {
                  setActiveFilter(pill);
                  soundEngineRef.current?.playNotificationTone();
                }}
                className={`flex-1 py-1.5 rounded-full text-xs font-semibold transition border ${
                  active
                    ? 'bg-cyan-400/25 border-cyan-300 text-white shadow-[0_0_12px_rgba(34,211,238,0.5)]'
                    : 'bg-white/5 border-cyan-400/25 text-cyan-100/80 hover:bg-white/10'
                }`}
              >
                {pill}
              </button>
            );
          })}
        </div>

        {/* Chat Cards List */}
        <main className="px-4 space-y-2.5 flex-1 overflow-y-auto pb-3">
          {visibleChats.map((chat) => (
            <div
              key={chat.id}
              className="relative rounded-2xl bg-gradient-to-r from-[#0e3869]/75 to-[#082242]/75 border border-cyan-400/35 p-3 shadow-[inset_0_0_14px_rgba(56,189,248,0.18)]"
            >
              {/* Top-right Security Secured Tag */}
              <div className="flex justify-end mb-1">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-[#061a33] border border-cyan-400/40 text-cyan-200">
                  🔒 Security Secured
                </span>
              </div>

              <div className="flex items-center gap-3">
                <div className="relative w-12 h-12 rounded-full p-[2px] bg-cyan-400/70 shrink-0">
                  <img
                    src={chat.avatar}
                    alt={chat.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full rounded-full object-cover bg-[#071c36]"
                  />
                  {chat.online && (
                    <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#38BDF8] border-2 border-[#082242]" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 truncate">
                      <span className="font-semibold text-sm text-white truncate">{chat.name}</span>
                      {chat.verified && (
                        <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#38BDF8] text-[#041326] text-[10px] font-bold">
                          ✓
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-cyan-200/80 shrink-0">{chat.time}</span>
                  </div>

                  <div className="mt-1 flex items-center justify-between gap-2">
                    <p className="text-xs text-cyan-100/85 line-clamp-2">{chat.lastMessage}</p>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/20 border border-cyan-300/40 text-cyan-200 shrink-0">
                      {chat.badgeText}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </main>

        {/* Bottom Glass Navigation Bar */}
        <nav className="mx-3 mb-3 px-2 py-2 rounded-3xl bg-[#0a284d]/85 backdrop-blur-md border border-cyan-400/35 flex items-center justify-around">
          {(
            [
              { key: 'Chats', icon: '💬', filter: 'All' as const },
              { key: 'Status', icon: '⭕', filter: 'Groups' as const },
              { key: 'Calls', icon: '📞', filter: 'Calls' as const },
              { key: 'SOS & Safety', icon: '🛡️', filter: 'SOS' as const },
            ] as const
          ).map((item) => {
            const isSelected = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveTab(item.key);
                  setActiveFilter(item.filter);
                  soundEngineRef.current?.playNotificationTone();
                }}
                className={`flex flex-col items-center px-3 py-1 rounded-2xl transition ${
                  isSelected
                    ? 'bg-cyan-400/25 border border-cyan-300/60 shadow-[0_0_14px_rgba(34,211,238,0.45)]'
                    : 'opacity-80 hover:opacity-100'
                }`}
              >
                <span className="text-base">{item.icon}</span>
                <span className="text-[11px] font-medium mt-0.5 text-cyan-50">{item.key}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};

export default PKChatMirrorApp;
