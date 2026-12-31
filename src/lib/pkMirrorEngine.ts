/**
 * PK Chat - Mirror Sound Engine, Global Festival Greetings & Verified Location Alert Filter
 */

export interface ChatItem {
  id: string;
  name: string;
  avatar: string;
  lastMessage: string;
  time: string;
  badgeText: string;
  category: 'All' | 'Groups' | 'Calls' | 'SOS';
  online?: boolean;
  verified?: boolean;
}

export interface VerifiedDisasterAlert {
  id: string;
  title: string;
  country: string;
  provinceOrState: string;
  districtOrCity: string;
  villageOrArea: string;
  governmentSource: string;
  isOfficialVerified: boolean;
  timestamp: string;
}

export interface FestivalGreeting {
  id: string;
  occasion: string;
  message: string;
  startsOneDayPrior?: boolean;
}

export interface LocationHierarchyFilter {
  country: string;
  provinceOrState: string;
  districtOrCity: string;
  villageOrArea: string;
}

/**
 * 1. Crystal-clear WhatsApp-style original PK Chat Ringtone & Notification Tone
 * Synthesizes clean marimba + bell harmonic signature exclusive to PK Chat.
 */
export class PKChatSoundEngine {
  private ctx: AudioContext | null = null;
  private loopId: ReturnType<typeof setInterval> | null = null;

  public get isRinging(): boolean {
    return this.loopId !== null;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!this.ctx && AudioCtx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        this.ctx = null;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playNote(freq: number, offsetSec: number, durationSec: number, volume = 0.22): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;

    const start = ctx.currentTime + offsetSec;
    const oscMain = ctx.createOscillator();
    const oscHarmonic = ctx.createOscillator();
    const harmGain = ctx.createGain();
    const masterGain = ctx.createGain();

    // Clean marimba + bell harmonic signature exclusive to PK Chat
    oscMain.type = 'sine';
    oscMain.frequency.setValueAtTime(freq, start);

    oscHarmonic.type = 'triangle';
    oscHarmonic.frequency.setValueAtTime(freq * 2, start);
    harmGain.gain.setValueAtTime(0.05, start);

    masterGain.gain.setValueAtTime(0.0001, start);
    masterGain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

    oscMain.connect(masterGain);
    oscHarmonic.connect(harmGain);
    harmGain.connect(masterGain);
    masterGain.connect(ctx.destination);

    oscMain.start(start);
    oscHarmonic.start(start);
    oscMain.stop(start + durationSec + 0.03);
    oscHarmonic.stop(start + durationSec + 0.03);
    return true;
  }

  public playRingCycle(): boolean {
    // Crisp, recognizable rhythmic call pattern inspired by WhatsApp clarity, unique to PK Chat
    const cadence = [587.33, 783.99, 987.77, 783.99, 1174.66];
    let anyPlayed = false;
    cadence.forEach((freq, i) => {
      if (this.playNote(freq, i * 0.13, 0.28, 0.24)) {
        anyPlayed = true;
      }
    });
    return anyPlayed;
  }

  private ringAudioEl: HTMLAudioElement | null = null;
  private notifyAudioEl: HTMLAudioElement | null = null;
  private notifyStopTimer: ReturnType<typeof setTimeout> | null = null;

  private getPrimaryRingtoneUrl(): string {
    const base =
      ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/').replace(/\/?$/, '/');
    return `${base}sounds/pk_full_ringtone.mp3`;
  }

  public startIncomingRingtone(): boolean {
    this.stopIncomingRingtone();
    if (typeof window !== 'undefined' && typeof Audio !== 'undefined') {
      try {
        const audio = new Audio(this.getPrimaryRingtoneUrl());
        audio.preload = 'auto';
        audio.loop = true;
        audio.playbackRate = 1.0;
        audio.defaultPlaybackRate = 1.0;
        audio.volume = 1.0;
        audio.addEventListener('ended', () => {
          if (this.ringAudioEl === audio) {
            try {
              audio.currentTime = 0;
              void audio.play().catch(() => {});
            } catch {
              // ignore
            }
          }
        });
        this.ringAudioEl = audio;
        void audio.play().catch(() => {});
        return true;
      } catch {
        return false;
      }
    }
    this.playRingCycle();
    const setTimer =
      typeof window !== 'undefined' && typeof window.setInterval === 'function'
        ? window.setInterval.bind(window)
        : setInterval;
    this.loopId = setTimer(() => {
      this.playRingCycle();
    }, 2200);
    return true;
  }

  public stopIncomingRingtone(): void {
    if (this.ringAudioEl) {
      try {
        this.ringAudioEl.pause();
        this.ringAudioEl.currentTime = 0;
      } catch {
        // ignore
      }
      this.ringAudioEl = null;
    }
    if (this.notifyStopTimer !== null) {
      clearTimeout(this.notifyStopTimer);
      this.notifyStopTimer = null;
    }
    if (this.notifyAudioEl) {
      try {
        this.notifyAudioEl.pause();
        this.notifyAudioEl.currentTime = 0;
      } catch {
        // ignore
      }
      this.notifyAudioEl = null;
    }
    if (this.loopId !== null) {
      clearInterval(this.loopId);
      this.loopId = null;
    }
  }

  public playNotificationTone(): boolean {
    if (typeof window !== 'undefined' && typeof Audio !== 'undefined') {
      try {
        if (this.notifyStopTimer !== null) {
          clearTimeout(this.notifyStopTimer);
          this.notifyStopTimer = null;
        }
        if (this.notifyAudioEl) {
          this.notifyAudioEl.pause();
          this.notifyAudioEl.currentTime = 0;
          this.notifyAudioEl = null;
        }
        const audio = new Audio(this.getPrimaryRingtoneUrl());
        audio.preload = 'auto';
        audio.loop = false;
        audio.volume = 0.85;
        this.notifyAudioEl = audio;
        void audio.play().catch(() => {});
        this.notifyStopTimer = setTimeout(() => {
          if (this.notifyAudioEl === audio) {
            try {
              audio.pause();
              audio.currentTime = 0;
            } catch {
              // ignore
            }
            this.notifyAudioEl = null;
          }
        }, 4500);
        return true;
      } catch {
        return false;
      }
    }
    const first = this.playNote(659.25, 0, 0.14, 0.2);
    const second = this.playNote(1046.5, 0.12, 0.22, 0.2);
    return first || second;
  }
}

export const pkChatMirrorSound = new PKChatSoundEngine();

/**
 * 2. Global Religious Festivals & Special Occasions Greeting Engine
 *    - Includes major multi-faith & community occasions on their proper dates.
 *    - Excludes Valentine's Day / lovers' days from mass broadcasts.
 *    - Always signs off strictly with "— PRASANTH KERANSIYA".
 */
const MULTI_YEAR_FESTIVAL_DATES: Record<string, Record<number, string[]>> = {
  lunar_new_year: {
    2025: ['01-29'],
    2026: ['02-17'],
    2027: ['02-06'],
    2028: ['01-26'],
    2029: ['02-13'],
    2030: ['02-03'],
  },
  maha_shivaratri: {
    2025: ['02-26'],
    2026: ['02-15'],
    2027: ['03-06'],
    2028: ['02-23'],
    2029: ['02-11'],
    2030: ['03-02'],
  },
  ramadan_start: {
    2025: ['03-01'],
    2026: ['02-18'],
    2027: ['02-08'],
    2028: ['01-28'],
    2029: ['01-16'],
    2030: ['01-05'],
  },
  holi: {
    2025: ['03-14'],
    2026: ['03-04'],
    2027: ['03-22'],
    2028: ['03-11'],
    2029: ['03-01'],
    2030: ['03-20'],
  },
  eid_al_fitr: {
    2025: ['03-30', '03-31'],
    2026: ['03-20', '03-21'],
    2027: ['03-09', '03-10'],
    2028: ['02-26', '02-27'],
    2029: ['02-14', '02-15'],
    2030: ['02-04', '02-05'],
  },
  easter: {
    2025: ['04-20'],
    2026: ['04-05'],
    2027: ['03-28'],
    2028: ['04-16'],
    2029: ['04-01'],
    2030: ['04-21'],
  },
  vesak: {
    2025: ['05-12'],
    2026: ['05-01', '05-31'],
    2027: ['05-20'],
    2028: ['05-09'],
    2029: ['05-27'],
    2030: ['05-16'],
  },
  eid_al_adha: {
    2025: ['06-06', '06-07'],
    2026: ['05-27', '05-28'],
    2027: ['05-16', '05-17'],
    2028: ['05-05', '05-06'],
    2029: ['04-24', '04-25'],
    2030: ['04-13', '04-14'],
  },
  onam: {
    2025: ['09-05'],
    2026: ['08-26'],
    2027: ['09-12'],
    2028: ['09-01'],
    2029: ['08-22'],
    2030: ['09-10'],
  },
  vijayadashami: {
    2025: ['10-02'],
    2026: ['10-20'],
    2027: ['10-09'],
    2028: ['09-28'],
    2029: ['10-17'],
    2030: ['10-06'],
  },
  deepavali: {
    2025: ['10-20'],
    2026: ['11-08'],
    2027: ['10-29'],
    2028: ['10-17'],
    2029: ['11-05'],
    2030: ['10-26'],
  },
  guru_nanak_jayanti: {
    2025: ['11-05'],
    2026: ['11-24'],
    2027: ['11-14'],
    2028: ['11-02'],
    2029: ['11-21'],
    2030: ['11-10'],
  },
  hanukkah: {
    2025: ['12-14', '12-15'],
    2026: ['12-04', '12-05'],
    2027: ['12-24', '12-25'],
    2028: ['12-12', '12-13'],
    2029: ['12-01', '12-02'],
    2030: ['12-20', '12-21'],
  },
};

function matchesMultiYearDate(key: string, year: number, mmdd: string): boolean {
  const table = MULTI_YEAR_FESTIVAL_DATES[key];
  if (!table) return false;
  const dates = table[year];
  return Array.isArray(dates) && dates.includes(mmdd);
}

export function resolveFestivalGreetings(now = new Date(), userName?: string): FestivalGreeting[] {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const mmdd = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const rawTrimmedName = (userName || '').trim();
  const cleanGreetingName =
    !rawTrimmedName ||
    /^friend$/i.test(rawTrimmedName) ||
    /^jeradkaran\d*$/i.test(rawTrimmedName) ||
    /^jeradprasanth\d*$/i.test(rawTrimmedName) ||
    /^pk\s*(?:chat\s*)?(user|member)$/i.test(rawTrimmedName) ||
    rawTrimmedName.includes('@') ||
    /^\+?[\d\s().-]{6,}$/.test(rawTrimmedName)
      ? ''
      : rawTrimmedName;
  const greetingName = cleanGreetingName ? `Dear ${cleanGreetingName} and family` : 'Dear friend and family';

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isOneDayBeforeNewYear = tomorrow.getMonth() + 1 === 1 && tomorrow.getDate() === 1;

  const list: FestivalGreeting[] = [];

  if (isOneDayBeforeNewYear || (month === 1 && day <= 2)) {
    list.push({
      id: 'new-year',
      occasion: 'Happy New Year',
      message: `${greetingName}, wishing you a healthy, peaceful, and bright New Year filled with warmth, togetherness, and every blessing. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
      startsOneDayPrior: true,
    });
  }
  if (month === 1 && (day === 14 || day === 15)) {
    list.push({
      id: 'thai-pongal',
      occasion: 'Thai Pongal & Makar Sankranti',
      message: `${greetingName}, may this harvest season fill your home with abundance, gratitude, good health, and joyful moments together. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('lunar_new_year', year, mmdd)) {
    list.push({
      id: 'lunar-new-year',
      occasion: 'Lunar New Year',
      message: `${greetingName}, wishing your household harmony, good fortune, and renewed joy in the Lunar New Year. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('maha_shivaratri', year, mmdd)) {
    list.push({
      id: 'maha-shivaratri',
      occasion: 'Maha Shivaratri',
      message: `${greetingName}, may the sacred night of Maha Shivaratri bring calm strength, grace, and serenity to your home. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('ramadan_start', year, mmdd)) {
    list.push({
      id: 'ramadan-mubarak',
      occasion: 'Ramadan Mubarak',
      message: `${greetingName}, wishing you a blessed and peaceful Ramadan filled with reflection, kindness, and togetherness. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('holi', year, mmdd)) {
    list.push({
      id: 'holi',
      occasion: 'Happy Holi',
      message: `${greetingName}, may your home be filled with bright colors of unity, laughter, and heartfelt happiness this Holi. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (month === 3 && day === 8) {
    list.push({
      id: 'womens-day',
      occasion: "International Women's Day",
      message: `${greetingName}, celebrating the strength, care, and inspiration of the wonderful women in your home and across every community. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('eid_al_fitr', year, mmdd)) {
    list.push({
      id: 'eid-al-fitr',
      occasion: 'Eid Mubarak (Eid al-Fitr)',
      message: `${greetingName}, warm Eid Mubarak wishes! May peace, joy, and abundant blessings surround your home today and always. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('easter', year, mmdd)) {
    list.push({
      id: 'easter',
      occasion: 'Happy Easter',
      message: `${greetingName}, wishing your home renewed hope, love, and quiet peace on this blessed Easter Sunday. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (month === 4 && (day === 13 || day === 14)) {
    list.push({
      id: 'tamil-sinhala-new-year',
      occasion: 'Tamil & Sinhala New Year · Puthandu · Vishu · Baisakhi',
      message: `${greetingName}, wishing you a joyful New Year filled with unity, good health, and prosperity for every generation in your home. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('vesak', year, mmdd)) {
    list.push({
      id: 'vesak',
      occasion: 'Vesak & Buddha Purnima',
      message: `${greetingName}, may the gentle light of Vesak bring compassion, mindfulness, and lasting peace to your household. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  // Mother's Day (Second Sunday of May)
  if (month === 5 && now.getDay() === 0 && day >= 8 && day <= 14) {
    list.push({
      id: 'mothers-day',
      occasion: "Happy Mother's Day",
      message: `${greetingName}, honoring every mother's endless warmth, care, and quiet sacrifices with heartfelt love and gratitude today. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('eid_al_adha', year, mmdd)) {
    list.push({
      id: 'eid-al-adha',
      occasion: 'Eid al-Adha Mubarak',
      message: `${greetingName}, sending warm Eid al-Adha wishes of generosity, unity, and heartfelt peace to everyone in your home. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  // Father's Day (Third Sunday of June)
  if (month === 6 && now.getDay() === 0 && day >= 15 && day <= 21) {
    list.push({
      id: 'fathers-day',
      occasion: "Happy Father's Day",
      message: `${greetingName}, wishing every father strength, good health, and deep joy surrounded by loved ones today. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('onam', year, mmdd)) {
    list.push({
      id: 'onam',
      occasion: 'Happy Onam',
      message: `${greetingName}, wishing your home a harvest of harmony, warmth, and joyful family gatherings this Onam. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (month === 9 && day === 21) {
    list.push({
      id: 'peace-day',
      occasion: 'International Day of Peace',
      message: `${greetingName}, may kindness, mutual respect, and harmony always unite our families and communities across the world. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('vijayadashami', year, mmdd)) {
    list.push({
      id: 'vijayadashami',
      occasion: 'Navaratri & Vijayadashami',
      message: `${greetingName}, wishing you wisdom, fresh beginnings, and happiness across every step ahead this Vijayadashami. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('deepavali', year, mmdd)) {
    list.push({
      id: 'deepavali',
      occasion: 'Happy Deepavali / Diwali',
      message: `${greetingName}, may the Festival of Lights brighten your home with love, good health, and peaceful togetherness. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('guru_nanak_jayanti', year, mmdd)) {
    list.push({
      id: 'guru-nanak-jayanti',
      occasion: 'Guru Nanak Jayanti',
      message: `${greetingName}, wishing you humility, kindness, and harmony on the blessed occasion of Guru Nanak Jayanti. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (matchesMultiYearDate('hanukkah', year, mmdd)) {
    list.push({
      id: 'hanukkah',
      occasion: 'Happy Hanukkah',
      message: `${greetingName}, wishing your home warm light, gratitude, and peaceful celebration throughout Hanukkah. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }
  if (month === 12 && day >= 24 && day <= 26) {
    list.push({
      id: 'christmas',
      occasion: 'Merry Christmas',
      message: `${greetingName}, wishing your home a warm, joyful Christmas filled with love, comfort, and peaceful togetherness. — With love, Founders: PRASANTH KERANSIYA (PK Chat Official)`,
    });
  }

  return list;
}

/**
 * 3. Strictly Verified Government Disaster Alerts (Country -> Province/State -> District/City -> Village)
 */
export function getVerifiedLocationAlerts(
  alerts: VerifiedDisasterAlert[],
  location: LocationHierarchyFilter
): VerifiedDisasterAlert[] {
  const norm = (v: string) => v.trim().toLowerCase();

  return alerts.filter((a) => {
    // Only strictly verified official government messages are permitted
    if (!a.isOfficialVerified || !a.governmentSource.trim()) return false;
    if (norm(a.country) !== norm(location.country)) return false;

    const stateMatch =
      norm(a.provinceOrState) === 'all' || norm(a.provinceOrState) === norm(location.provinceOrState);
    const districtMatch =
      norm(a.districtOrCity) === 'all' || norm(a.districtOrCity) === norm(location.districtOrCity);
    const villageMatch =
      norm(a.villageOrArea) === 'all' || norm(a.villageOrArea) === norm(location.villageOrArea);

    return stateMatch && districtMatch && villageMatch;
  });
}
