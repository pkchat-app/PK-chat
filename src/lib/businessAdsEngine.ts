import type {
  AdReportCategory,
  AdScaleTier,
  AdTargetScope,
  SponsoredPublicAd,
} from '../types/pkchat';
import { detectExplicitSexualContent } from './securityShield';
import { sanitizePublicText } from './pkCoreController';

export const BUYER_SAFETY_WARNING_TEXT =
  'Buyer Safety Warning: Always inspect products in person or pay on delivery. Never send advance bank transfers to unverified sellers.';

export const FALSE_REPORT_REOPEN_PROMPT =
  'ஏன் இந்தப் பிழையைச் செய்தேன் / Why I made this mistake';

export const SPONSORED_TARGET_COUNTRIES = [
  'Public',
  'All Country',
  'Sri Lanka',
  'United Kingdom',
  'United States',
  'India',
  'United Arab Emirates',
  'Singapore',
  'Australia',
  'Canada',
  'Malaysia',
  'Germany',
  'France',
] as const;

export const SRI_LANKA_DISTRICTS = [
  'Colombo',
  'Gampaha',
  'Kalutara',
  'Kandy',
  'Matale',
  'Nuwara Eliya',
  'Galle',
  'Matara',
  'Hambantota',
  'Jaffna',
  'Kilinochchi',
  'Mannar',
  'Vavuniya',
  'Mullaitivu',
  'Batticaloa',
  'Ampara',
  'Trincomalee',
  'Kurunegala',
  'Puttalam',
  'Anuradhapura',
  'Polonnaruwa',
  'Badulla',
  'Monaragala',
  'Ratnapura',
  'Kegalle',
] as const;

export function normalizeTargetCountries(
  targetCountry?: string,
  targetCountries?: string[]
): string[] {
  const fromArray = Array.isArray(targetCountries)
    ? targetCountries.map((c) => c.trim()).filter(Boolean)
    : [];
  const merged =
    fromArray.length > 0
      ? fromArray
      : targetCountry?.trim()
      ? [targetCountry.trim()]
      : ['All Country'];
  const unique = Array.from(new Set(merged));
  if (
    unique.some((c) => {
      const low = c.toLowerCase();
      return (
        low === 'public' ||
        low === 'all country' ||
        low === 'all countries' ||
        low === 'all_countries' ||
        low === 'all' ||
        low === 'global'
      );
    })
  ) {
    return ['All Country'];
  }
  return unique;
}

export function normalizeTargetDistricts(districts?: string[]): string[] {
  if (!Array.isArray(districts)) return [];
  const validSet = new Set<string>(SRI_LANKA_DISTRICTS);
  return Array.from(
    new Set(
      districts
        .map((d) => String(d || '').trim())
        .filter((d) => validSet.has(d))
    )
  );
}

export function formatTargetCountriesLabel(
  ad: Pick<SponsoredPublicAd, 'targetScope' | 'targetCountry' | 'targetCountries' | 'targetDistricts'>
): string {
  const districts = normalizeTargetDistricts(ad.targetDistricts);
  if (
    (ad.targetScope === 'selected_districts' || districts.length > 0) &&
    districts.length > 0
  ) {
    const districtLabel =
      districts.length <= 2
        ? districts.join(', ')
        : `${districts.slice(0, 2).join(', ')} +${districts.length - 2}`;
    return `Sri Lanka (${districtLabel})`;
  }
  if (ad.targetScope === 'public') {
    return 'Public · All Country';
  }
  const list = normalizeTargetCountries(ad.targetCountry, ad.targetCountries);
  if (list.length === 1 && list[0] === 'All Country') {
    return 'All Country';
  }
  if (list.length <= 2) {
    return list.join(', ');
  }
  return `${list.slice(0, 2).join(', ')} +${list.length - 2}`;
}

export function getAdsBySameSeller(
  ads: SponsoredPublicAd[],
  sellerUid: string,
  excludeSuspended = true
): SponsoredPublicAd[] {
  return ads
    .filter((ad) => ad.sellerUid === sellerUid && (!excludeSuspended || ad.status !== 'suspended'))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/**
 * Computes required Ad Status units under the 30-second video rule:
 * - Photo or 1–30s video = 1 unit ($5 single ad status)
 * - 31–60s video = 2 units ($10 two-ad status pack)
 */
export function calculateAdStatusUnits(
  mediaType: 'image' | 'video',
  durationSeconds = 0
): 1 | 2 {
  if (mediaType !== 'video') return 1;
  const clamped = Math.max(0, Math.min(60, Math.round(Number(durationSeconds) || 0)));
  return clamped > 30 ? 2 : 1;
}

/**
 * Combined Like + Star Progressive Blue Star Fill:
 * Every 20 combined likes + stars fills 1 full blue star (up to 5 stars = 100).
 */
export function computeProgressiveBlueStars(
  likeCount = 0,
  starCount = 0
): {
  combinedTotal: number;
  fullStars: number;
  starFillPercentages: [number, number, number, number, number];
  progressWithinCurrentStar: number;
  pointsToNextStar: number;
} {
  const combinedTotal = Math.max(0, Math.floor(likeCount) + Math.floor(starCount));
  const fullStars = Math.min(5, Math.floor(combinedTotal / 20));
  const fills: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const start = i * 20;
    const pct = Math.max(0, Math.min(100, ((combinedTotal - start) / 20) * 100));
    fills.push(Math.round(pct));
  }
  const progressWithinCurrentStar = combinedTotal >= 100 ? 20 : combinedTotal % 20;
  const pointsToNextStar = combinedTotal >= 100 ? 0 : 20 - progressWithinCurrentStar;
  return {
    combinedTotal,
    fullStars,
    starFillPercentages: fills as [number, number, number, number, number],
    progressWithinCurrentStar,
    pointsToNextStar,
  };
}

/**
 * Pre-upload advertiser verification check: requires business name, valid contact phone,
 * valid contact email, and live selfie verification before publishing any Paid Ad Status.
 */
export function validateAdvertiserPreUploadChecks(params: {
  businessName: string;
  contactPhone?: string;
  contactEmail?: string;
  selfieVerified?: boolean;
}): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!params.businessName || params.businessName.trim().length < 2) {
    missing.push('Business Name');
  }
  const phoneDigits = String(params.contactPhone || '').replace(/\D/g, '');
  if (phoneDigits.length < 7) {
    missing.push('Verified Contact Phone Number');
  }
  const emailTrim = String(params.contactEmail || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrim)) {
    missing.push('Verified Contact Email');
  }
  if (!params.selfieVerified) {
    missing.push('Live Photo Verification');
  }
  return { ok: missing.length === 0, missing };
}

export const SPONSORED_TARGET_LANGUAGES = [
  'English',
  'Tamil',
  'Sinhala',
  'Hindi',
  'Arabic',
  'French',
  'German',
  'Malay',
  'Chinese',
  'All Languages',
] as const;

export const BUSINESS_CATEGORIES = [
  'Retail & Local Shop',
  'Food & Bakery',
  'Electronics & Mobile',
  'Education & Tutoring',
  'Fashion & Crafts',
  'Home & Repair Services',
  'Health & Wellness',
  'Wholesale & Distribution',
] as const;

export const AD_REPORT_REASON_LABELS: Record<AdReportCategory, string> = {
  spam_misleading: 'Spam or Misleading Offer',
  prohibited_scam: 'Prohibited Item, Fraud, or Scam',
  explicit_adult: 'Sexual Activity / Explicit Adult Content',
  harassment_hate: 'Hate Speech or Harassment',
  counterfeit_ip: 'Counterfeit Goods or Copyright Violation',
  fake_business: 'Fake Business / Impersonation',
};

const SEXUAL_ACTIVITY_REGEX =
  /\b(porn|xxx|nude|nudity|nsfw|escort|sex\s*shop|sexual\s*activity|sexual\s*service|adult\s*video|onlyfans|strip\s*club|prostitut|call\s*girl|erotic\s*massage|hardcore\s*sex)\b/i;

const EXPLICIT_OR_PROHIBITED_REGEX =
  /\b(gambling\s*hack|carding|cvv\s*dump|counterfeit\s*cash|cocaine|heroin|methamphetamine|buy\s*weapons|illegal\s*firearm|kill\s*for\s*hire|phishing\s*kit|malware\s*exploit)\b/i;

/**
 * Deterministic policy guard before publishing: catches sexual activity and prohibited/scam keywords immediately.
 */
export function preScreenAdContentSafety(params: {
  title: string;
  description: string;
  businessName: string;
  category: string;
}): { safe: boolean; sexualViolation?: boolean; reason?: string } {
  const combined = `${params.businessName} ${params.category} ${params.title} ${params.description}`;
  const explicitCheck = detectExplicitSexualContent(combined);
  if (!explicitCheck.safe || SEXUAL_ACTIVITY_REGEX.test(combined)) {
    return {
      safe: false,
      sexualViolation: true,
      reason:
        'Sexual or explicit activity detected: Ad removed immediately. 1st offense triggers a 24-hour account lock; repeat offenses trigger a permanent full ban.',
    };
  }
  if (EXPLICIT_OR_PROHIBITED_REGEX.test(combined)) {
    return {
      safe: false,
      sexualViolation: false,
      reason:
        'Pre-publish safety filter blocked prohibited or fraudulent content before publication.',
    };
  }
  if (params.title.trim().length < 3 || params.description.trim().length < 6) {
    return {
      safe: false,
      reason: 'Please provide a clear business title and description before evaluating.',
    };
  }
  return { safe: true };
}

/**
 * Deterministic ad-scale tier using the 30-second video unit rule:
 * - Image or 1–30s video => 'small' (1 unit = $5)
 * - 31–60s video => 'large' (2 units = $10)
 */
export function classifyAdScaleDeterministic(params: {
  title: string;
  description: string;
  mediaType: 'image' | 'video';
  durationSeconds?: number;
  targetCountry?: string;
  targetCountries?: string[];
  enableLiveClass?: boolean;
}): AdScaleTier {
  const units = calculateAdStatusUnits(params.mediaType, params.durationSeconds);
  if (units === 2) {
    return 'large';
  }
  return 'small';
}

/**
 * Client-side Canvas image compression for zero-lag Sponsored Public Status loading.
 */
export async function compressAdImageFile(file: File | Blob): Promise<{
  dataUrl: string;
  mimeType: string;
  originalBytes: number;
  compressedBytes: number;
}> {
  if (typeof document === 'undefined' || typeof FileReader === 'undefined') {
    throw new Error('Image compression requires a browser canvas environment.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Unable to read image file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported or corrupted image format.'));
    el.src = rawDataUrl;
  });

  const maxDim = 1080;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const width = Math.max(1, Math.round((img.naturalWidth || 800) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || 600) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for image compression.');
  }
  ctx.drawImage(img, 0, 0, width, height);

  let quality = 0.78;
  let outputUrl = canvas.toDataURL('image/jpeg', quality);
  while (outputUrl.length > 180_000 && quality > 0.42) {
    quality -= 0.1;
    outputUrl = canvas.toDataURL('image/jpeg', quality);
  }

  return {
    dataUrl: outputUrl,
    mimeType: 'image/jpeg',
    originalBytes: file.size || rawDataUrl.length,
    compressedBytes: Math.round((outputUrl.length * 3) / 4),
  };
}

export function getBlockedBusinessUids(viewerUid?: string): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const key = `pk_blocked_business_uids_${viewerUid || 'default'}`;
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function addBlockedBusinessUid(sellerUid: string, viewerUid?: string): string[] {
  const existing = getBlockedBusinessUids(viewerUid);
  const next = Array.from(new Set([...existing, sellerUid]));
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`pk_blocked_business_uids_${viewerUid || 'default'}`, JSON.stringify(next));
    }
  } catch {
    // Ignore storage limits
  }
  return next;
}

export function filterPublicAdsForViewer(params: {
  ads: SponsoredPublicAd[];
  viewerUid?: string;
  country?: string;
  district?: string;
  language?: string;
  blockedSellerUids?: string[];
}): SponsoredPublicAd[] {
  const blocked = new Set(params.blockedSellerUids || []);
  const country = (params.country || '').trim().toLowerCase();
  const district = (params.district || '').trim().toLowerCase();
  const language = (params.language || '').trim().toLowerCase();

  return params.ads.filter((ad) => {
    if (ad.status === 'suspended') return false;
    if (blocked.has(ad.sellerUid)) return false;
    const adTargets = normalizeTargetCountries(ad.targetCountry, ad.targetCountries).map((c) =>
      c.toLowerCase()
    );
    const adDistricts = normalizeTargetDistricts(ad.targetDistricts).map((d) => d.toLowerCase());
    const adLang = ad.targetLanguage.trim().toLowerCase();

    const isGlobalCountryFilter =
      !country || country === 'public' || country === 'global' || country === 'all country';

    const countryMatch =
      isGlobalCountryFilter ||
      ad.targetScope === 'public' ||
      adTargets.includes('global') ||
      adTargets.includes('all country') ||
      adTargets.includes(country);

    const districtMatch =
      !district ||
      district === 'all districts' ||
      adDistricts.length === 0 ||
      adDistricts.includes(district);

    const langMatch =
      !language ||
      language === 'all languages' ||
      adLang === 'all languages' ||
      adLang === language ||
      adLang === 'english';
    return countryMatch && districtMatch && langMatch;
  });
}

export function inferAdTargetScope(params: {
  targetScope?: AdTargetScope;
  targetCountries?: string[];
  targetDistricts?: string[];
}): AdTargetScope {
  if (params.targetScope) return params.targetScope;
  const districts = normalizeTargetDistricts(params.targetDistricts);
  if (districts.length > 0) return 'selected_districts';
  const countries = normalizeTargetCountries(undefined, params.targetCountries);
  if (countries.includes('All Country')) return 'all_country';
  if (countries.length === 1 && countries[0] === 'Sri Lanka') return 'sri_lanka';
  return 'selected_countries';
}

export function sanitizeReviewOrChatText(raw: string, maxLen = 320): string {
  return sanitizePublicText(String(raw || '').replace(/<[^>]*>/g, ' ').trim(), '').slice(0, maxLen);
}

