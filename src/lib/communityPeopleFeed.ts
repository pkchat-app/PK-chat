import { isStaticHostedWithoutApi, resolveApiUrl } from './api';

export type CommunityFeedCategory =
  | 'daily_tip'
  | 'weather_health'
  | 'digital_safety'
  | 'festival_greeting';

export interface CommunityFeedItem {
  id: string;
  category: CommunityFeedCategory;
  badge: string;
  title: string;
  body: string;
  actionHint?: string;
  validForDate: string;
  year: number;
  source: 'cloud_schedule' | 'offline_schedule';
}

export interface CommunityFeedSnapshot {
  dateKey: string;
  year: number;
  generatedAtIso: string;
  autoScheduled: boolean;
  source: 'cloud_schedule' | 'cached_schedule' | 'offline_schedule';
  items: CommunityFeedItem[];
}

const FEED_CACHE_KEY = 'pkchat_people_first_feed_v1';

const DAILY_PRACTICAL_TIPS: Array<{ title: string; body: string; actionHint: string }> = [
  {
    title: '20-20-20 Eye Care Break',
    body: 'Every 20 minutes on your phone, look at something 20 feet away for 20 seconds to prevent eye strain and headaches.',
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
    title: 'Save Mobile Data on 4G/5G',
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
  {
    title: 'Evening Digital Wind-Down',
    body: 'Lowering screen brightness 45 minutes before sleep helps your mind settle faster and improves deep sleep quality.',
    actionHint: 'Try Dark Mode in Settings → Chats.',
  },
  {
    title: 'Translate Across 130+ Languages Effortlessly',
    body: 'You can chat naturally in Tamil, Tanglish, Sinhala, Hindi, Arabic, or English while PK Chat helps translate smoothly.',
    actionHint: 'Tap Translate on any chat message.',
  },
  {
    title: 'Emergency Power-Bank Readiness',
    body: 'Keep a small power bank charged above 70% before travel or stormy weather so calls and live location stay reachable.',
    actionHint: 'Check your travel bag once a week.',
  },
];

const DIGITAL_SAFETY_REMINDERS: Array<{ title: string; body: string; actionHint: string }> = [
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
    title: 'Beware of Urgent Money-Transfer Impersonators',
    body: 'If a friend suddenly asks for emergency money over text, call them directly to confirm their voice before sending funds.',
    actionHint: 'A 10-second voice call stops impersonation scams.',
  },
  {
    title: 'Keep Your App Updated Automatically',
    body: 'Regular updates bring the latest security shields, faster 4G/5G/6G+ call routing, and smoother reliability.',
    actionHint: 'Tap Update Now whenever a release prompt appears.',
  },
  {
    title: 'Guard Personal Documents & IDs',
    body: 'Avoid sharing photos of NIC, passport, or bank cards in public groups. Use private 1-to-1 encrypted chats when required.',
    actionHint: 'Clear sensitive downloads after use.',
  },
];

function getDayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date.getTime() - start.getTime();
  return Math.max(1, Math.floor(diff / 86_400_000));
}

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildSeasonalWeatherHealthItem(date: Date, dateKey: string): CommunityFeedItem {
  const month = date.getMonth() + 1;
  const year = date.getFullYear();

  if (month === 12 || month === 1 || month === 2) {
    return {
      id: `wh_${dateKey}`,
      category: 'weather_health',
      badge: 'Weather & Health',
      title: 'Cool-Season & Rain Preparedness',
      body: 'Seasonal showers and cooler nights can bring viral colds and slippery roads. Keep drinking warm fluids, dry wet footwear early, and check local weather before evening travel.',
      actionHint: 'Keep medicines & torch handy during heavy rain.',
      validForDate: dateKey,
      year,
      source: 'offline_schedule',
    };
  }
  if (month >= 3 && month <= 5) {
    return {
      id: `wh_${dateKey}`,
      category: 'weather_health',
      badge: 'Weather & Health',
      title: 'Warm-Season Heat & Hydration Care',
      body: 'Midday heat peaks between 11:00 AM and 3:30 PM. Wear light breathable cotton, sip water with electrolytes, and check on elders and children during hot afternoons.',
      actionHint: 'Seek shade during peak UV hours.',
      validForDate: dateKey,
      year,
      source: 'offline_schedule',
    };
  }
  if (month >= 6 && month <= 9) {
    return {
      id: `wh_${dateKey}`,
      category: 'weather_health',
      badge: 'Weather & Health',
      title: 'Monsoon & Clean-Water Wellness Alert',
      body: 'During rainy weeks, remove standing water around homes to prevent mosquitoes, drink boiled or filtered water, and share live location with family when commuting in heavy rain.',
      actionHint: 'Avoid flooded underpasses and live power lines.',
      validForDate: dateKey,
      year,
      source: 'offline_schedule',
    };
  }
  return {
    id: `wh_${dateKey}`,
    category: 'weather_health',
    badge: 'Weather & Health',
    title: 'Changing-Weather & Storm Readiness',
    body: 'Inter-monsoon evenings can shift quickly from clear skies to thunder showers. Keep phones charged, unplug sensitive electronics during lightning, and drive with headlights on.',
    actionHint: 'Stay alert for local weather advisories.',
    validForDate: dateKey,
    year,
    source: 'offline_schedule',
  };
}

function buildYearlyFestivalGreetingItem(date: Date, dateKey: string): CommunityFeedItem {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const year = date.getFullYear();

  let title = `Peace & Kindness Wishes · ${year}`;
  let body = `Wishing you, your family, and friends a calm, healthy, and joyful ${year}. Send a warm message to someone you care about today.`;

  if (month === 1 && day <= 7) {
    title = `Happy New Year ${year}!`;
    body = `Wishing you peace, good health, and bright opportunities throughout ${year}. Share a heartfelt greeting with loved ones on PK Chat.`;
  } else if (month === 1 && day >= 12 && day <= 18) {
    title = `Happy Thai Pongal & Harvest Festival ${year}!`;
    body = `May ${year} overflow with gratitude, abundance, family warmth, and sweet moments — Pongalo Pongal!`;
  } else if (month === 3 && day >= 6 && day <= 10) {
    title = `International Women's Day ${year}`;
    body = `Celebrating the strength, care, and achievements of women everywhere in ${year}. Send a note of appreciation today.`;
  } else if (month === 4 && day >= 11 && day <= 17) {
    title = `Happy Tamil & Sinhala New Year ${year}!`;
    body = `May the New Year ${year} bring harmony, prosperity, and joyful reunions to every home and family.`;
  } else if (month === 5 && day >= 1 && day <= 28) {
    title = `Vesak & Month of Peace ${year}`;
    body = `Wishing serene light, compassion, and kindness to every household this peaceful season of ${year}.`;
  } else if (month === 6 && day >= 1 && day <= 10) {
    title = `World Environment & Green Earth Week ${year}`;
    body = `Small daily choices—saving water, planting trees, and cutting plastic—protect our shared earth for future generations.`;
  } else if (month === 9 && day >= 18 && day <= 24) {
    title = `International Day of Peace ${year}`;
    body = `May every conversation today carry calm, respect, patience, and kindness.`;
  } else if (month === 10 || (month === 11 && day <= 14)) {
    title = `Season of Light & Deepavali Wishes ${year}`;
    body = `May the festival of lights fill your home with warmth, health, and lasting happiness in ${year}.`;
  } else if (month === 12 && day >= 15 && day <= 27) {
    title = `Merry Christmas & Season of Peace ${year}!`;
    body = `Wishing joy, warmth, and peaceful togetherness to you and your loved ones this Christmas ${year}.`;
  } else if (month === 12 && day >= 28) {
    title = `Warm Year-End Reflection · Hello ${year + 1}!`;
    body = `Thank you for being part of PK Chat in ${year}. Wishing you a safe, hopeful, and joyful start to ${year + 1}!`;
  }

  return {
    id: `fest_${dateKey}`,
    category: 'festival_greeting',
    badge: `Yearly Greeting · ${year}`,
    title,
    body,
    actionHint: 'Tap Copy to share with family or friends.',
    validForDate: dateKey,
    year,
    source: 'offline_schedule',
  };
}

export function buildLocalScheduledCommunityFeed(now = new Date()): CommunityFeedSnapshot {
  const year = now.getFullYear();
  const dateKey = formatDateKey(now);
  const dayOfYear = getDayOfYear(now);

  const tip = DAILY_PRACTICAL_TIPS[dayOfYear % DAILY_PRACTICAL_TIPS.length];
  const safety = DIGITAL_SAFETY_REMINDERS[dayOfYear % DIGITAL_SAFETY_REMINDERS.length];

  const items: CommunityFeedItem[] = [
    buildYearlyFestivalGreetingItem(now, dateKey),
    {
      id: `tip_${dateKey}`,
      category: 'daily_tip',
      badge: 'Daily Tip',
      title: tip.title,
      body: tip.body,
      actionHint: tip.actionHint,
      validForDate: dateKey,
      year,
      source: 'offline_schedule',
    },
    buildSeasonalWeatherHealthItem(now, dateKey),
    {
      id: `safety_${dateKey}`,
      category: 'digital_safety',
      badge: 'Digital Safety',
      title: safety.title,
      body: safety.body,
      actionHint: safety.actionHint,
      validForDate: dateKey,
      year,
      source: 'offline_schedule',
    },
  ];

  return {
    dateKey,
    year,
    generatedAtIso: now.toISOString(),
    autoScheduled: true,
    source: 'offline_schedule',
    items,
  };
}

export function readCachedCommunityFeed(): CommunityFeedSnapshot | null {
  try {
    const raw = window.localStorage.getItem(FEED_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CommunityFeedSnapshot;
    if (!parsed || !Array.isArray(parsed.items) || parsed.items.length === 0) return null;
    const todayKey = formatDateKey(new Date());
    if (parsed.dateKey !== todayKey) return null;
    return { ...parsed, source: 'cached_schedule' };
  } catch {
    return null;
  }
}

export async function fetchPeopleFirstCommunityFeed(): Promise<CommunityFeedSnapshot> {
  const localFallback = buildLocalScheduledCommunityFeed(new Date());

  if (typeof fetch === 'undefined' || isStaticHostedWithoutApi()) {
    return readCachedCommunityFeed() || localFallback;
  }

  try {
    const now = new Date();
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 5000);
    let resp: Response;
    try {
      resp = await fetch(
        resolveApiUrl(
          `/api/community/feed?date=${encodeURIComponent(formatDateKey(now))}&year=${now.getFullYear()}`
        ),
        { cache: 'no-store', signal: controller.signal }
      );
    } finally {
      window.clearTimeout(timeoutId);
    }

    if (resp.ok && (resp.headers.get('content-type') || '').includes('application/json')) {
      const data = (await resp.json()) as Partial<CommunityFeedSnapshot>;
      if (Array.isArray(data.items) && data.items.length > 0) {
        const snapshot: CommunityFeedSnapshot = {
          dateKey: data.dateKey || localFallback.dateKey,
          year: typeof data.year === 'number' ? data.year : localFallback.year,
          generatedAtIso: data.generatedAtIso || new Date().toISOString(),
          autoScheduled: true,
          source: 'cloud_schedule',
          items: data.items,
        };
        try {
          window.localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(snapshot));
        } catch {
          // Ignore quota limits
        }
        return snapshot;
      }
    }
  } catch {
    // Graceful offline / timeout fallback
  }

  return readCachedCommunityFeed() || localFallback;
}
