import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Eye,
  Flag,
  Globe,
  Heart,
  Languages,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Navigation,
  PackageCheck,
  Phone,
  PhoneCall,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Upload,
  UserCheck,
  UserX,
  Video,
  X,
} from 'lucide-react';
import {
  AD_REPORT_REASON_LABELS,
  BUSINESS_CATEGORIES,
  BUYER_SAFETY_WARNING_TEXT,
  FALSE_REPORT_REOPEN_PROMPT,
  SPONSORED_TARGET_COUNTRIES,
  SPONSORED_TARGET_LANGUAGES,
  SRI_LANKA_DISTRICTS,
  addBlockedBusinessUid,
  calculateAdStatusUnits,
  compressAdImageFile,
  computeProgressiveBlueStars,
  formatTargetCountriesLabel,
  getAdsBySameSeller,
  getBlockedBusinessUids,
  normalizeTargetCountries,
  normalizeTargetDistricts,
  preScreenAdContentSafety,
  validateAdvertiserPreUploadChecks,
} from '../lib/businessAdsEngine';
import { sanitizePublicText } from '../lib/pkCoreController';
import {
  activateAdvertiserUnlimitedPass,
  confirmAdProductReceived,
  createAdFulfillmentRequest,
  evaluateAdSafetyAndTier,
  fetchAdPlatformConfig,
  fetchAdvertiserSafetyStatus,
  fetchAdvertiserUnlimitedPassStatus,
  fetchBusinessProfileCard,
  fetchFalseReportAccountLock,
  fetchMyAdRequests,
  fetchMyAdViolationWarnings,
  fetchPublicSponsoredAds,
  fetchSponsoredAdInlineChat,
  markSponsoredAdSeen,
  postSponsoredAdReview,
  publishSponsoredAd,
  reopenFalseReportAccountLock,
  reportSponsoredAd,
  saveBusinessProfileCard,
  sendSponsoredAdInlineChat,
  toggleSponsoredAdEngagement,
  verifyAdvertiserLiveSelfie,
} from '../lib/api';
import {
  GOOGLE_PLAY_BILLING_CONFIG,
  UNLIMITED_ADS_2MONTH_PRICE_USD,
  UNLIMITED_ADS_DURATION_DAYS,
  USER_MODE_CHANGED_EVENT,
  getActiveUserMode,
  setActiveUserMode,
} from '../lib/subscriptionBilling';
import {
  PLAY_BILLING_PRODUCTS,
  type PlayBillingCheckoutReceipt,
  type PlayBillingProductSpec,
} from '../lib/googlePlayBilling';
import { GooglePlayBillingCheckoutModal } from './GooglePlayBillingCheckoutModal';
import {
  analyzeImageDataUrlForExplicitContent,
  detectExplicitSexualContent,
} from '../lib/securityShield';
import type {
  AdFulfillmentRequest,
  AdFulfillmentType,
  AdInlineChatMessage,
  AdPackageSelection,
  AdReportCategory,
  AdSafetyEvaluationResult,
  AdTargetScope,
  AdViolationWarningNotice,
  AdvertiserSafetyPenaltyStatus,
  AdvertiserUnlimitedPassStatus,
  BusinessAdCardProfile,
  FalseReportAccountLockStatus,
  PkChatUserMode,
  RemoteAdPricingConfig,
  SponsoredPublicAd,
} from '../types/pkchat';

interface SponsoredMarketplaceSectionProps {
  uid: string;
  userName: string;
  userCountry: string;
  userCountryCode: string;
  userLanguage: string;
  userPhone?: string;
  userEmail?: string;
}

function ProgressiveBlueStars({
  likeCount = 0,
  starCount = 0,
  size = 15,
  showCaption = true,
  idPrefix,
}: {
  likeCount?: number;
  starCount?: number;
  size?: number;
  showCaption?: boolean;
  idPrefix: string;
}) {
  const stats = computeProgressiveBlueStars(likeCount, starCount);
  const safePrefix = idPrefix.replace(/[^a-zA-Z0-9_-]/g, '');

  return (
    <div className="space-y-0.5">
      <div className="flex items-center gap-0.5" aria-label={`${stats.fullStars} of 5 blue stars (${stats.combinedTotal} likes and stars)`}>
        {stats.starFillPercentages.map((pct, idx) => {
          const gradId = `pk-blue-star-${safePrefix}-${idx}`;
          return (
            <svg
              key={gradId}
              width={size}
              height={size}
              viewBox="0 0 24 24"
              className="shrink-0"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset={`${pct}%`} stopColor="#0284c7" />
                  <stop offset={`${pct}%`} stopColor="#dbeafe" />
                </linearGradient>
              </defs>
              <path
                d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z"
                fill={`url(#${gradId})`}
                stroke="#0284c7"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
          );
        })}
        <span className="ml-1 text-[11px] font-bold text-[#0369a1] tabular-nums">
          {stats.combinedTotal}
        </span>
      </div>
      {showCaption && (
        <p className="text-[10px] text-slate-600">
          {stats.combinedTotal >= 100
            ? '5/5 Full Blue Stars achieved (100+ Likes + Stars)'
            : `${stats.progressWithinCurrentStar}/20 toward next Blue Star (${stats.pointsToNextStar} more · 20 = 1 Star)`}
        </p>
      )}
    </div>
  );
}

export function SponsoredMarketplaceSection({
  uid,
  userName,
  userCountry,
  userCountryCode,
  userLanguage,
  userPhone,
  userEmail,
}: SponsoredMarketplaceSectionProps) {
  const [userMode, setUserMode] = useState<PkChatUserMode>(() => getActiveUserMode(uid));
  const [pricingConfig, setPricingConfig] = useState<RemoteAdPricingConfig | null>(null);

  // Public Marketplace State (Filtered by Country, District & Language + Paginated)
  const [filterCountry, setFilterCountry] = useState<string>(userCountry || 'Public');
  const [filterDistrict, setFilterDistrict] = useState<string>('All Districts');
  const [filterLanguage, setFilterLanguage] = useState<string>('All Languages');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalAds, setTotalAds] = useState(0);
  const [publicAds, setPublicAds] = useState<SponsoredPublicAd[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [blockedSellerUids, setBlockedSellerUids] = useState<string[]>(() =>
    getBlockedBusinessUids(uid)
  );
  const [feedBanner, setFeedBanner] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);

  // Safety Penalty & False-Report Account Lock State
  const [safetyStatus, setSafetyStatus] = useState<AdvertiserSafetyPenaltyStatus | null>(null);
  const [accountLock, setAccountLock] = useState<FalseReportAccountLockStatus | null>(null);
  const [reopenModalOpen, setReopenModalOpen] = useState(false);
  const [reopenText, setReopenText] = useState('');
  const [reopenBusy, setReopenBusy] = useState(false);
  const [reopenError, setReopenError] = useState<string | null>(null);

  // Business Ad Card & Studio Drawer State
  const [studioOpen, setStudioOpen] = useState(false);
  const [bizProfile, setBizProfile] = useState<BusinessAdCardProfile | null>(null);
  const [bizName, setBizName] = useState('');
  const [bizCategory, setBizCategory] = useState<string>(BUSINESS_CATEGORIES[0]);
  const [bizTagline, setBizTagline] = useState('');
  const [bizCity, setBizCity] = useState('');
  const [bizCountry, setBizCountry] = useState(userCountry || 'Sri Lanka');
  const [bizLanguage, setBizLanguage] = useState(userLanguage || 'English');
  const [contactPhone, setContactPhone] = useState(userPhone || '');
  const [contactEmail, setContactEmail] = useState(userEmail || '');
  const [enableDirectCall, setEnableDirectCall] = useState(true);
  const [enableLiveClass, setEnableLiveClass] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);

  // Live Selfie Verification State (Strict on-demand camera trigger)
  const [selfieCamActive, setSelfieCamActive] = useState(false);
  const [selfiePreviewUrl, setSelfiePreviewUrl] = useState('');
  const [selfieBusy, setSelfieBusy] = useState(false);
  const selfieVideoRef = useRef<HTMLVideoElement | null>(null);
  const selfieStreamRef = useRef<MediaStream | null>(null);

  // Ad Creation, Targeting, Package Selection & Safety Evaluation State
  const [adTitle, setAdTitle] = useState('');
  const [adDescription, setAdDescription] = useState('');
  const [adMediaType, setAdMediaType] = useState<'image' | 'video'>('image');
  const [adMediaUrl, setAdMediaUrl] = useState('');
  const [adMediaMime, setAdMediaMime] = useState('image/jpeg');
  const [adVideoDurationSec, setAdVideoDurationSec] = useState(0);
  const [adCompressionNote, setAdCompressionNote] = useState('');
  const [adTargetScope, setAdTargetScope] = useState<AdTargetScope>('sri_lanka');
  const [adTargetCountry, setAdTargetCountry] = useState(userCountry || 'Sri Lanka');
  const [adTargetCountries, setAdTargetCountries] = useState<string[]>([
    userCountry || 'Sri Lanka',
  ]);
  const [adTargetDistricts, setAdTargetDistricts] = useState<string[]>(['Colombo']);
  const [adTargetLanguage, setAdTargetLanguage] = useState(userLanguage || 'English');
  const [selectedPackage, setSelectedPackage] = useState<AdPackageSelection>('single_5usd');
  const [safetyEval, setSafetyEval] = useState<AdSafetyEvaluationResult | null>(null);
  const [studioBusy, setStudioBusy] = useState(false);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [studioStatus, setStudioStatus] = useState<string | null>(null);

  // $100 / 2-Month Unlimited Ads Pass + Google Play Billing Checkout Modal
  const [unlimitedPass, setUnlimitedPass] = useState<AdvertiserUnlimitedPassStatus | null>(null);
  const [unlimitedBusy, setUnlimitedBusy] = useState(false);
  const [checkoutProduct, setCheckoutProduct] = useState<PlayBillingProductSpec | null>(null);
  const [checkoutIntent, setCheckoutIntent] = useState<'unlimited_pass' | 'publish_ad' | null>(null);

  // Full-Screen Status-Style Ad Viewer + Inline Chat + Reviews + Advertiser Profile
  const [viewingStatusAd, setViewingStatusAd] = useState<SponsoredPublicAd | null>(null);
  const [viewerTab, setViewerTab] = useState<'details' | 'chat' | 'reviews'>('details');
  const [inlineMessages, setInlineMessages] = useState<AdInlineChatMessage[]>([]);
  const [inlineChatInput, setInlineChatInput] = useState('');
  const [inlineChatBusy, setInlineChatBusy] = useState(false);
  const [inlineChatLocation, setInlineChatLocation] = useState<{
    latitude: number;
    longitude: number;
    label?: string;
  } | null>(null);
  const [reviewInput, setReviewInput] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [engageBusy, setEngageBusy] = useState(false);
  const [profileSellerUid, setProfileSellerUid] = useState<string | null>(null);

  // 1-to-1 Buyer Fulfillment Request & Product Received ($0 Free)
  const [requestTargetAd, setRequestTargetAd] = useState<SponsoredPublicAd | null>(null);
  const [fulfillmentType, setFulfillmentType] = useState<AdFulfillmentType>('deliver_to_location');
  const [deliveryNote, setDeliveryNote] = useState('');
  const [scheduledDateTime, setScheduledDateTime] = useState('');
  const [buyerLocation, setBuyerLocation] = useState<{
    latitude: number;
    longitude: number;
    displayAddress?: string;
  } | null>(null);
  const [requestBusy, setRequestBusy] = useState(false);
  const [myRequests, setMyRequests] = useState<AdFulfillmentRequest[]>([]);
  const [showRequestsPanel, setShowRequestsPanel] = useState(false);

  // UGC Report & Violation Warning Notices
  const [reportTargetAd, setReportTargetAd] = useState<SponsoredPublicAd | null>(null);
  const [reportCategory, setReportCategory] = useState<AdReportCategory>('spam_misleading');
  const [reportReason, setReportReason] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [myWarnings, setMyWarnings] = useState<AdViolationWarningNotice[]>([]);
  const [showWarningsPanel, setShowWarningsPanel] = useState(false);

  useEffect(() => {
    if (userPhone && !contactPhone) setContactPhone(userPhone);
  }, [userPhone, contactPhone]);

  useEffect(() => {
    if (userEmail && !contactEmail) setContactEmail(userEmail);
  }, [userEmail, contactEmail]);

  const isMountedRef = useRef(true);
  const selfieSessionTokenRef = useRef(0);

  const stopSelfieCamera = useCallback(() => {
    selfieSessionTokenRef.current += 1;
    if (selfieStreamRef.current) {
      selfieStreamRef.current.getTracks().forEach((t) => t.stop());
      selfieStreamRef.current = null;
    }
    if (selfieVideoRef.current) {
      selfieVideoRef.current.srcObject = null;
    }
    setSelfieCamActive(false);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopSelfieCamera();
    };
  }, [stopSelfieCamera]);

  useEffect(() => {
    if (!studioOpen) {
      stopSelfieCamera();
    }
  }, [studioOpen, stopSelfieCamera]);

  // Escape key cleanly closes open modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (checkoutProduct) return; // Handled by GooglePlayBillingCheckoutModal
      if (reopenModalOpen) {
        setReopenModalOpen(false);
        return;
      }
      if (reportTargetAd) {
        setReportTargetAd(null);
        return;
      }
      if (requestTargetAd) {
        setRequestTargetAd(null);
        return;
      }
      if (profileSellerUid) {
        setProfileSellerUid(null);
        return;
      }
      if (viewingStatusAd) {
        setViewingStatusAd(null);
        return;
      }
      if (studioOpen) {
        stopSelfieCamera();
        setStudioOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    checkoutProduct,
    profileSellerUid,
    reopenModalOpen,
    reportTargetAd,
    requestTargetAd,
    stopSelfieCamera,
    studioOpen,
    viewingStatusAd,
  ]);

  useEffect(() => {
    setUserMode(getActiveUserMode(uid));
    setBlockedSellerUids(getBlockedBusinessUids(uid));
    const onModeChange = () => setUserMode(getActiveUserMode(uid));
    window.addEventListener(USER_MODE_CHANGED_EVENT, onModeChange);
    return () => window.removeEventListener(USER_MODE_CHANGED_EVENT, onModeChange);
  }, [uid]);

  const loadFeed = useCallback(
    async (targetPage = page) => {
      setLoadingFeed(true);
      setFeedError(null);
      try {
        const res = await fetchPublicSponsoredAds({
          country: filterCountry,
          district: filterCountry === 'Sri Lanka' && filterDistrict !== 'All Districts' ? filterDistrict : undefined,
          language: filterLanguage,
          page: targetPage,
          pageSize: 12,
          viewerUid: uid,
          excludeSellers: blockedSellerUids,
        });
        setPublicAds(res.ads || []);
        setPage(res.page || 1);
        setTotalPages(res.totalPages || 1);
        setTotalAds(res.total || 0);
        if (res.config) setPricingConfig(res.config);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/404|unexpected server response|unable to reach/i.test(msg)) {
          setPublicAds([]);
          setTotalAds(0);
          setTotalPages(1);
        } else {
          setFeedError(msg || 'Unable to load Sponsored Public Status.');
        }
      } finally {
        setLoadingFeed(false);
      }
    },
    [blockedSellerUids, filterCountry, filterDistrict, filterLanguage, page, uid]
  );

  const loadAdvertiserAndRequests = useCallback(async () => {
    if (!uid) return;
    try {
      const [cfg, bizRes, reqRes, warnRes, unlimRes, safetyRes, lockRes] = await Promise.all([
        fetchAdPlatformConfig().catch(() => null),
        fetchBusinessProfileCard(uid).catch(() => ({ profile: null })),
        fetchMyAdRequests(uid).catch(() => ({ requests: [] })),
        fetchMyAdViolationWarnings(uid).catch(() => ({ warnings: [] })),
        fetchAdvertiserUnlimitedPassStatus(uid).catch(() => null),
        fetchAdvertiserSafetyStatus(uid).catch(() => null),
        fetchFalseReportAccountLock(uid).catch(() => null),
      ]);
      if (cfg) setPricingConfig(cfg);
      if (unlimRes) setUnlimitedPass(unlimRes);
      if (safetyRes) setSafetyStatus(safetyRes);
      if (lockRes) setAccountLock(lockRes);
      if (bizRes?.profile) {
        setBizProfile(bizRes.profile);
        setBizName((prev) => prev || bizRes.profile?.businessName || '');
        setBizCategory(bizRes.profile.category || BUSINESS_CATEGORIES[0]);
        setBizTagline((prev) => prev || bizRes.profile?.tagline || '');
        setBizCity((prev) => prev || bizRes.profile?.city || '');
        setBizCountry(bizRes.profile.country || userCountry || 'Sri Lanka');
        setBizLanguage(bizRes.profile.primaryLanguage || userLanguage || 'English');
        setEnableDirectCall(bizRes.profile.enableDirectCall);
        setEnableLiveClass(bizRes.profile.enableLiveClass);
      }
      setMyRequests(reqRes?.requests || []);
      setMyWarnings(warnRes?.warnings || []);
    } catch {
      // Non-fatal
    }
  }, [uid, userCountry, userLanguage]);

  useEffect(() => {
    void loadFeed(1);
  }, [filterCountry, filterDistrict, filterLanguage, blockedSellerUids]);

  useEffect(() => {
    void loadAdvertiserAndRequests();
  }, [loadAdvertiserAndRequests]);

  // Sync updated ad object into publicAds & viewingStatusAd
  const patchLocalAd = useCallback((updated: SponsoredPublicAd) => {
    setPublicAds((prev) => prev.map((item) => (item.adId === updated.adId ? updated : item)));
    setViewingStatusAd((prev) => (prev && prev.adId === updated.adId ? updated : prev));
  }, []);

  // Open status viewer + mark seen + load inline chat
  const handleOpenStatusAd = useCallback(
    async (ad: SponsoredPublicAd, initialTab: 'details' | 'chat' | 'reviews' = 'details') => {
      setViewingStatusAd(ad);
      setViewerTab(initialTab);
      setInlineChatLocation(null);
      if (uid) {
        void markSponsoredAdSeen({ adId: ad.adId, viewerUid: uid })
          .then((res) => {
            if (res.ad) patchLocalAd(res.ad);
          })
          .catch(() => {});
      }
      try {
        const chatRes = await fetchSponsoredAdInlineChat({ adId: ad.adId, uid });
        setInlineMessages(chatRes.messages || []);
      } catch {
        setInlineMessages([]);
      }
    },
    [patchLocalAd, uid]
  );

  // Group round status strip items by advertiser (WhatsApp-style circular status ring with owner name)
  const roundStatusOwners = useMemo(() => {
    const map = new Map<
      string,
      {
        sellerUid: string;
        ownerName: string;
        latestAd: SponsoredPublicAd;
        allAds: SponsoredPublicAd[];
        unseenCount: number;
        totalSeenCount: number;
      }
    >();
    for (const ad of publicAds) {
      const seenByMe = Array.isArray(ad.seenByUids) && uid ? ad.seenByUids.includes(uid) : false;
      const existing = map.get(ad.sellerUid);
      if (!existing) {
        map.set(ad.sellerUid, {
          sellerUid: ad.sellerUid,
          ownerName: ad.businessName,
          latestAd: ad,
          allAds: [ad],
          unseenCount: seenByMe ? 0 : 1,
          totalSeenCount: ad.seenCount || 0,
        });
      } else {
        existing.allAds.push(ad);
        if (!seenByMe) existing.unseenCount += 1;
        existing.totalSeenCount += ad.seenCount || 0;
      }
    }
    return Array.from(map.values());
  }, [publicAds, uid]);

  // Pre-upload advertiser checks
  const preUploadCheck = useMemo(
    () =>
      validateAdvertiserPreUploadChecks({
        businessName: bizName.trim() || bizProfile?.businessName || '',
        contactPhone: contactPhone.trim(),
        contactEmail: contactEmail.trim(),
        selfieVerified: Boolean(bizProfile?.selfieVerified),
      }),
    [bizName, bizProfile?.businessName, bizProfile?.selfieVerified, contactEmail, contactPhone]
  );

  const requiredUnits = calculateAdStatusUnits(adMediaType, adVideoDurationSec);

  // Auto-upgrade selected package if video duration > 30s
  useEffect(() => {
    if (requiredUnits === 2 && selectedPackage === 'single_5usd') {
      setSelectedPackage('pack2_10usd');
    }
  }, [requiredUnits, selectedPackage]);

  const isAdvertiserLocked24h = Boolean(
    safetyStatus?.lockedUntil && new Date(safetyStatus.lockedUntil).getTime() > Date.now()
  );
  const isAdvertiserPermanentlyBanned = Boolean(safetyStatus?.permanentlyBanned);
  const isAccountLockedByFalseReport = Boolean(accountLock?.locked);

  // On-demand GPS Auto-Location strictly inside click handler
  const handleAutoDetectBusinessLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStudioError('Device GPS unavailable. Please enter your city/country manually.');
      return;
    }
    setGpsBusy(true);
    setStudioError(null);
    try {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const { latitude, longitude } = pos.coords;
          const geoController = new AbortController();
          const geoTimer = window.setTimeout(() => geoController.abort(), 6000);
          try {
            const resp = await fetch(
              `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}`,
              { signal: geoController.signal }
            );
            if (!resp.ok) {
              throw new Error(`Reverse geocode error (${resp.status})`);
            }
            const geo = (await resp.json()) as {
              address?: { city?: string; town?: string; state?: string; country?: string };
            };
            const detectedCity =
              geo.address?.city || geo.address?.town || geo.address?.state || 'Local Area';
            const detectedCountry = geo.address?.country || bizCountry;
            setBizCity(detectedCity);
            if (detectedCountry) {
              setBizCountry(detectedCountry);
              setAdTargetCountry(detectedCountry);
            }
            setStudioStatus(`Auto-location detected: ${detectedCity}, ${detectedCountry}`);
          } catch {
            setBizCity(`GPS ${latitude.toFixed(3)}, ${longitude.toFixed(3)}`);
            setStudioStatus('GPS coordinates captured cleanly.');
          } finally {
            window.clearTimeout(geoTimer);
            setGpsBusy(false);
          }
        },
        (err) => {
          setGpsBusy(false);
          setStudioError(err.message || 'Location permission declined. Enter city manually.');
        },
        { enableHighAccuracy: false, timeout: 9000, maximumAge: 60000 }
      );
    } catch {
      setGpsBusy(false);
      setStudioError('Unable to access GPS right now. Enter city manually.');
    }
  };

  const handleCaptureBuyerGpsForDelivery = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setFeedError('GPS not available on this device. Please type your delivery address note.');
      return;
    }
    setRequestBusy(true);
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setBuyerLocation({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            displayAddress: `GPS ${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`,
          });
          setRequestBusy(false);
        },
        () => {
          setRequestBusy(false);
          setFeedError('GPS permission declined. You can type your delivery location manually.');
        },
        { enableHighAccuracy: false, timeout: 8000 }
      );
    } catch {
      setRequestBusy(false);
    }
  };

  const handleCaptureInlineChatLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setFeedError('GPS not available on this device.');
      return;
    }
    setInlineChatBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setInlineChatLocation({
          latitude: Number(pos.coords.latitude.toFixed(5)),
          longitude: Number(pos.coords.longitude.toFixed(5)),
          label: `Delivery Pin (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`,
        });
        setInlineChatBusy(false);
      },
      () => {
        setInlineChatBusy(false);
        setFeedError('Unable to access GPS for delivery location pin.');
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  };

  // On-demand Live Selfie Camera strictly triggered by user click
  const handleStartLiveSelfieCamera = async () => {
    setStudioError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setStudioError(
        'Live camera API unavailable in this browser. Upload a clear selfie snapshot instead.'
      );
      return;
    }
    stopSelfieCamera();
    const requestToken = ++selfieSessionTokenRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (!isMountedRef.current || selfieSessionTokenRef.current !== requestToken) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      selfieStreamRef.current = stream;
      setSelfieCamActive(true);
      window.setTimeout(() => {
        if (!isMountedRef.current || selfieSessionTokenRef.current !== requestToken) return;
        if (selfieVideoRef.current) {
          selfieVideoRef.current.srcObject = stream;
          void selfieVideoRef.current.play().catch(() => {});
        }
      }, 40);
    } catch {
      if (!isMountedRef.current || selfieSessionTokenRef.current !== requestToken) return;
      setStudioError(
        'Camera permission was declined. Please allow camera access or upload a selfie.'
      );
    }
  };

  const handleSnapAndVerifyLiveSelfie = async () => {
    const vid = selfieVideoRef.current;
    if (!vid) return;
    const canvas = document.createElement('canvas');
    canvas.width = vid.videoWidth || 480;
    canvas.height = vid.videoHeight || 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    stopSelfieCamera();
    setSelfiePreviewUrl(dataUrl);
    await submitSelfieVerification(dataUrl);
  };

  const submitSelfieVerification = async (dataUrl: string) => {
    if (!uid) {
      setStudioError('Please sign in first to link Live Photo Verification to your account.');
      return;
    }
    setSelfieBusy(true);
    setStudioError(null);
    try {
      const res = await verifyAdvertiserLiveSelfie({
        ownerUid: uid,
        selfieDataUrl: dataUrl,
        phoneNumber: contactPhone.trim() || userPhone,
        email: contactEmail.trim() || userEmail,
      });
      setBizProfile(res.profile);
      setStudioStatus(
        `Live Photo Verification complete (Hash ${res.selfieVerificationHash.slice(0, 10)}).`
      );
    } catch (err) {
      setStudioError(err instanceof Error ? err.message : 'Live photo verification failed.');
    } finally {
      setSelfieBusy(false);
    }
  };

  const handleSelectAdMediaFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStudioError(null);
    setSafetyEval(null);

    const mimeLower = String(file.type || '').toLowerCase();
    const isImage =
      mimeLower.startsWith('image/') ||
      /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name || '');
    const isVideo =
      mimeLower.startsWith('video/') ||
      /\.(mp4|mov|webm|m4v|3gp|mkv|avi|ogv)$/i.test(file.name || '');

    if (isImage) {
      try {
        const compressed = await compressAdImageFile(file);
        const imgSafety = await analyzeImageDataUrlForExplicitContent(
          compressed.dataUrl,
          file.name
        );
        if (!imgSafety.safe) {
          setStudioError(
            imgSafety.blockedReason ||
              'Blocked by PK CHAT Explicit Content Shield: suggestive or explicit imagery is strictly prohibited.'
          );
          return;
        }
        setAdMediaType('image');
        setAdMediaUrl(compressed.dataUrl);
        setAdMediaMime(compressed.mimeType);
        setAdVideoDurationSec(0);
        setAdCompressionNote(
          `Compressed cleanly: ${Math.round(compressed.originalBytes / 1024)} KB -> ${Math.round(compressed.compressedBytes / 1024)} KB (1 Ad Unit · $5).`
        );
      } catch (err) {
        setStudioError(err instanceof Error ? err.message : 'Unable to compress ad image.');
      }
      return;
    }

    if (isVideo) {
      if (file.size === 0) {
        setStudioError('Selected video file is empty.');
        return;
      }
      if (file.size > 25 * 1024 * 1024) {
        setStudioError(
          'Please choose a compact promo video under 25 MB for fast Sponsored Status playback.'
        );
        return;
      }
      const fallbackVideoMime =
        file.type ||
        (file.name.toLowerCase().endsWith('.webm')
          ? 'video/webm'
          : file.name.toLowerCase().endsWith('.mov')
            ? 'video/quicktime'
            : 'video/mp4');
      setAdCompressionNote('Loading selected video...');
      const objectUrl = URL.createObjectURL(file);
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      let probeSettled = false;

      const readFallbackVideoFile = (durationSec: number, noteText: string) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (!isMountedRef.current) return;
          if (typeof reader.result === 'string') {
            setAdMediaType('video');
            setAdMediaUrl(reader.result);
            setAdMediaMime(fallbackVideoMime);
            setAdVideoDurationSec(durationSec);
            setAdCompressionNote(noteText);
          }
        };
        reader.onerror = () => {
          if (!isMountedRef.current) return;
          setStudioError('Selected video could not be read. Please try an MP4 (H.264) or WebM video.');
          setAdCompressionNote('');
        };
        reader.readAsDataURL(file);
      };

      const cleanupProbe = () => {
        window.clearTimeout(probeFallbackTimer);
        probe.onloadedmetadata = null;
        probe.onerror = null;
        try {
          probe.removeAttribute('src');
          probe.load();
        } catch {
          // ignore cleanup failure
        }
        URL.revokeObjectURL(objectUrl);
      };

      const probeFallbackTimer = window.setTimeout(() => {
        if (probeSettled) return;
        probeSettled = true;
        cleanupProbe();
        if (!isMountedRef.current) return;
        readFallbackVideoFile(
          30,
          `Promo video selected (${Math.round(file.size / 1024)} KB · set duration 1–60s below).`
        );
      }, 5000);

      probe.onloadedmetadata = () => {
        if (probeSettled) return;
        probeSettled = true;
        const detectedSec = Math.round(probe.duration || 30);
        cleanupProbe();
        if (!isMountedRef.current) return;
        if (detectedSec > 60) {
          setStudioError(
            `Selected video is ${detectedSec}s. Maximum Paid Ad Status duration is 60 seconds (1–30s = 1 unit $5; 31–60s = 2 units $10).`
          );
          setAdCompressionNote('');
          return;
        }
        const safeSec = Math.max(1, Math.min(60, detectedSec));
        const units = calculateAdStatusUnits('video', safeSec);
        readFallbackVideoFile(
          safeSec,
          `Video selected (${safeSec}s · ${Math.round(file.size / 1024)} KB · ${units} Ad ${units === 1 ? 'Unit · $5' : 'Units · $10'}).`
        );
      };
      probe.onerror = () => {
        if (probeSettled) return;
        probeSettled = true;
        cleanupProbe();
        if (!isMountedRef.current) return;
        readFallbackVideoFile(
          30,
          `Promo video selected (${Math.round(file.size / 1024)} KB · set duration 1–60s below).`
        );
      };
      probe.src = objectUrl;
      return;
    }

    setStudioError('Unsupported file format. Choose an image (JPG, PNG, WebP) or video (MP4, MOV, WebM).');
  };

  const handleSaveBusinessProfile = async () => {
    if (!uid) return;
    if (!bizName.trim()) {
      setStudioError('Please enter your Business Name.');
      return;
    }
    const profileCheck = detectExplicitSexualContent(
      `${bizName.trim()}\n${bizCategory}\n${bizTagline.trim()}\n${bizCity.trim()}`
    );
    if (!profileCheck.safe) {
      setStudioError(
        profileCheck.blockedReason ||
          'Explicit or sexual business profile details are strictly prohibited on PK CHAT.'
      );
      return;
    }
    setStudioBusy(true);
    setStudioError(null);
    try {
      const { profile } = await saveBusinessProfileCard({
        ownerUid: uid,
        businessName: bizName.trim(),
        category: bizCategory,
        tagline: bizTagline.trim(),
        city: bizCity.trim(),
        country: bizCountry,
        countryCode: userCountryCode || 'LK',
        primaryLanguage: bizLanguage,
        enableDirectCall,
        enableLiveClass,
        privatePhone: contactPhone.trim() || userPhone,
        privateEmail: contactEmail.trim() || userEmail,
      });
      setBizProfile(profile);
      setStudioStatus('Business Ad Card & contact checks saved ($0 upfront charge).');
    } catch (err) {
      setStudioError(err instanceof Error ? err.message : 'Unable to save Business Ad Card.');
    } finally {
      setStudioBusy(false);
    }
  };

  // Build normalized targeting arrays based on selected AdTargetScope
  const resolvedTargetPayload = useMemo(() => {
    if (adTargetScope === 'public') {
      return {
        targetScope: 'public' as AdTargetScope,
        targetCountry: 'All Country',
        targetCountries: ['All Country'],
        targetDistricts: [] as string[],
      };
    }
    if (adTargetScope === 'all_country') {
      return {
        targetScope: 'all_country' as AdTargetScope,
        targetCountry: 'All Country',
        targetCountries: ['All Country'],
        targetDistricts: [] as string[],
      };
    }
    if (adTargetScope === 'sri_lanka') {
      return {
        targetScope: 'sri_lanka' as AdTargetScope,
        targetCountry: 'Sri Lanka',
        targetCountries: ['Sri Lanka'],
        targetDistricts: [] as string[],
      };
    }
    if (adTargetScope === 'selected_districts') {
      const validDistricts = normalizeTargetDistricts(adTargetDistricts);
      return {
        targetScope: 'selected_districts' as AdTargetScope,
        targetCountry: 'Sri Lanka',
        targetCountries: ['Sri Lanka'],
        targetDistricts: validDistricts.length > 0 ? validDistricts : ['Colombo'],
      };
    }
    const countries = normalizeTargetCountries(adTargetCountry, adTargetCountries).filter(
      (c) => c !== 'All Country' && c !== 'Public'
    );
    const finalCountries = countries.length > 0 ? countries : ['Sri Lanka'];
    return {
      targetScope: 'selected_countries' as AdTargetScope,
      targetCountry: finalCountries[0],
      targetCountries: finalCountries,
      targetDistricts: [] as string[],
    };
  }, [adTargetCountries, adTargetCountry, adTargetDistricts, adTargetScope]);

  const handleToggleTargetCountry = (countryName: string) => {
    setSafetyEval(null);
    setAdTargetScope('selected_countries');
    setAdTargetCountries((prev) => {
      const filtered = prev.filter((c) => c !== 'All Country' && c !== 'Global' && c !== 'Public');
      const exists = filtered.includes(countryName);
      const next = exists ? filtered.filter((c) => c !== countryName) : [...filtered, countryName];
      const safeNext = next.length > 0 ? next : [countryName];
      setAdTargetCountry(safeNext[0]);
      return safeNext;
    });
  };

  const handleToggleDistrict = (district: string) => {
    setSafetyEval(null);
    setAdTargetScope('selected_districts');
    setAdTargetDistricts((prev) => {
      const exists = prev.includes(district);
      const next = exists ? prev.filter((d) => d !== district) : [...prev, district];
      return next.length > 0 ? next : [district];
    });
  };

  const handleRunSafetyAndTierCheck = async () => {
    const localPreCheck = preScreenAdContentSafety({
      businessName: bizName.trim() || bizProfile?.businessName || 'My Business',
      category: bizCategory,
      title: adTitle.trim(),
      description: adDescription.trim(),
    });
    if (!localPreCheck.safe) {
      setStudioError(localPreCheck.reason || 'Blocked by PK CHAT Explicit Content Safety Shield.');
      return;
    }
    setStudioBusy(true);
    setStudioError(null);
    try {
      const res = await evaluateAdSafetyAndTier({
        businessName: bizName.trim() || bizProfile?.businessName || 'My Business',
        category: bizCategory,
        title: adTitle.trim(),
        description: adDescription.trim(),
        mediaType: adMediaType,
        durationSeconds: adVideoDurationSec,
        targetCountry: resolvedTargetPayload.targetCountry,
        targetCountries: resolvedTargetPayload.targetCountries,
        enableLiveClass,
      });
      setSafetyEval(res);
      if (!res.safe) {
        setStudioError(
          sanitizePublicText(
            res.blockedReason || 'Blocked by pre-publish safety filter. Please revise your ad copy.'
          )
        );
      } else {
        setStudioStatus(
          sanitizePublicText(
            `Safety Passed · Requires ${res.requiredUnits ?? requiredUnits} unit(s) (${res.tierLabel}). Ready for Google Play Billing checkout.`
          )
        );
      }
    } catch (err) {
      setStudioError(err instanceof Error ? err.message : 'Safety evaluation failed.');
    } finally {
      setStudioBusy(false);
    }
  };

  const executePublishWithReceipt = async (receipt?: PlayBillingCheckoutReceipt) => {
    if (!uid) return;
    setStudioBusy(true);
    setStudioError(null);
    try {
      let activePkg: AdPackageSelection = selectedPackage;
      if (receipt?.productId === 'ad_unlimited_2m_100usd') {
        activePkg = 'unlimited_2m_100usd';
      } else if (receipt?.productId === 'ad_pack2_10usd') {
        activePkg = 'pack2_10usd';
      } else if (receipt?.productId === 'ad_single_5usd') {
        activePkg = 'single_5usd';
      }

      const publishedRes = await publishSponsoredAd({
        sellerUid: uid,
        sellerPhone: contactPhone.trim() || userPhone,
        sellerEmail: contactEmail.trim() || userEmail,
        businessName: bizName.trim() || bizProfile?.businessName || 'My Business',
        category: bizCategory,
        title: adTitle.trim(),
        description: adDescription.trim(),
        mediaType: adMediaType,
        mediaUrl: adMediaUrl,
        mediaMimeType: adMediaMime,
        durationSeconds: adVideoDurationSec,
        targetScope: resolvedTargetPayload.targetScope,
        targetCountry: resolvedTargetPayload.targetCountry,
        targetCountries: resolvedTargetPayload.targetCountries,
        targetDistricts: resolvedTargetPayload.targetDistricts,
        targetLanguage: adTargetLanguage,
        enableDirectCall,
        enableLiveClass,
        city: bizCity.trim(),
        packageSelection: activePkg,
        playBillingPurchaseToken: receipt?.purchaseToken,
        playBillingSku:
          receipt?.sku ||
          (unlimitedPass?.active
            ? GOOGLE_PLAY_BILLING_CONFIG.unlimitedPackage.sku
            : requiredUnits === 2
            ? GOOGLE_PLAY_BILLING_CONFIG.adTiers.large.sku
            : GOOGLE_PLAY_BILLING_CONFIG.adTiers.small.sku),
        amountUsd: receipt ? receipt.priceUsd : 0,
      });

      const paidAmount = publishedRes.ad?.pricePaidUsd ?? (receipt?.priceUsd || 0);
      const creditsNote =
        typeof publishedRes.adCreditsRemaining === 'number' && publishedRes.adCreditsRemaining > 0
          ? ` (${publishedRes.adCreditsRemaining} prepaid Ad Status credit stored for your next ad)`
          : '';
      setStudioStatus(
        paidAmount === 0
          ? `Ad Published Live using your active pass/credit!${creditsNote}`
          : `Ad Published Live! Billed $${paidAmount} USD via Google Play account card.${creditsNote}`
      );
      setFeedBanner(
        `"${adTitle.trim()}" is now live in Paid Ad Status (${formatTargetCountriesLabel(publishedRes.ad)} · ${adTargetLanguage}).${creditsNote}`
      );
      setAdTitle('');
      setAdDescription('');
      setAdMediaUrl('');
      setAdVideoDurationSec(0);
      setSafetyEval(null);
      setStudioOpen(false);
      await Promise.all([loadFeed(1), loadAdvertiserAndRequests()]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to publish Paid Ad Status.';
      setStudioError(msg);
      await loadAdvertiserAndRequests();
    } finally {
      setStudioBusy(false);
    }
  };

  // Initiate publish flow: verify pre-upload checks & safety, then use active pass/credit OR launch Google Play Billing Checkout Modal
  const handleInitiatePublishAd = async () => {
    if (!uid) return;
    if (isAccountLockedByFalseReport) {
      setReopenModalOpen(true);
      return;
    }
    if (isAdvertiserPermanentlyBanned) {
      setStudioError('Your advertiser account is permanently banned from publishing Paid Ad Statuses.');
      return;
    }
    if (isAdvertiserLocked24h) {
      setStudioError(
        `Your advertiser account is locked until ${new Date(safetyStatus?.lockedUntil || '').toLocaleString()} due to a sexual-activity violation.`
      );
      return;
    }
    if (!preUploadCheck.ok) {
      setStudioError(`Complete pre-upload verification first: ${preUploadCheck.missing.join(', ')}.`);
      return;
    }
    if (!adTitle.trim() || !adDescription.trim() || !adMediaUrl) {
      setStudioError('Add ad title, description, and photo or video (max 60s) first.');
      return;
    }

    const localPreCheck = preScreenAdContentSafety({
      businessName: bizName.trim() || bizProfile?.businessName || 'My Business',
      category: bizCategory,
      title: adTitle.trim(),
      description: adDescription.trim(),
    });
    if (!localPreCheck.safe) {
      setStudioError(localPreCheck.reason || 'Blocked by pre-publish safety filter.');
      return;
    }

    // Save contact details onto business card silently if needed
    setStudioBusy(true);
    setStudioError(null);
    try {
      await saveBusinessProfileCard({
        ownerUid: uid,
        businessName: bizName.trim() || bizProfile?.businessName || 'My Business',
        category: bizCategory,
        tagline: bizTagline.trim(),
        city: bizCity.trim(),
        country: bizCountry,
        countryCode: userCountryCode || 'LK',
        primaryLanguage: bizLanguage,
        enableDirectCall,
        enableLiveClass,
        privatePhone: contactPhone.trim(),
        privateEmail: contactEmail.trim(),
      });
    } catch {
      // Non-fatal if already saved
    } finally {
      setStudioBusy(false);
    }

    // If advertiser already has an active 2-month Unlimited pass or enough prepaid credits, publish directly
    const availableCredits = unlimitedPass?.adCreditsRemaining ?? 0;
    if (unlimitedPass?.active || availableCredits >= requiredUnits) {
      await executePublishWithReceipt(undefined);
      return;
    }

    // Otherwise open Google Play Billing Card Checkout Modal for the chosen package
    const product =
      selectedPackage === 'unlimited_2m_100usd'
        ? PLAY_BILLING_PRODUCTS.ad_unlimited_2m_100usd
        : selectedPackage === 'pack2_10usd' || requiredUnits === 2
        ? PLAY_BILLING_PRODUCTS.ad_pack2_10usd
        : PLAY_BILLING_PRODUCTS.ad_single_5usd;

    setCheckoutIntent('publish_ad');
    setCheckoutProduct(product);
  };

  const handleOpenUnlimitedCheckout = () => {
    if (!uid) return;
    if (isAccountLockedByFalseReport) {
      setReopenModalOpen(true);
      return;
    }
    setCheckoutIntent('unlimited_pass');
    setCheckoutProduct(PLAY_BILLING_PRODUCTS.ad_unlimited_2m_100usd);
  };

  const handleCheckoutSuccess = async (receipt: PlayBillingCheckoutReceipt) => {
    const intent = checkoutIntent;
    setCheckoutProduct(null);
    setCheckoutIntent(null);

    if (intent === 'unlimited_pass') {
      setUnlimitedBusy(true);
      setFeedError(null);
      setStudioError(null);
      try {
        const status = await activateAdvertiserUnlimitedPass({
          uid,
          sellerPhone: contactPhone.trim() || userPhone,
          playBillingPurchaseToken: receipt.purchaseToken,
        });
        setUnlimitedPass(status);
        setFeedBanner(
          `$${status.pricePaidUsd} Unlimited Ad Statuses activated for 2 months (60 days) via Google Play Billing (${receipt.orderId}).`
        );
        setStudioStatus(
          `$100 Unlimited Ad Statuses (2 Months) active until ${status.expiresAt ? new Date(status.expiresAt).toLocaleDateString() : '60 days from now'}.`
        );
      } catch (err) {
        setFeedError(
          err instanceof Error ? err.message : 'Unable to activate 2-Month Unlimited Ad Status pass.'
        );
      } finally {
        setUnlimitedBusy(false);
      }
      return;
    }

    if (intent === 'publish_ad') {
      await executePublishWithReceipt(receipt);
    }
  };

  const handleToggleEngage = async (ad: SponsoredPublicAd, type: 'like' | 'star') => {
    if (!uid || engageBusy) return;
    if (isAccountLockedByFalseReport) {
      setReopenModalOpen(true);
      return;
    }
    setEngageBusy(true);
    try {
      const res = await toggleSponsoredAdEngagement({ adId: ad.adId, uid, type });
      if (res.ad) patchLocalAd(res.ad);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to update engagement.');
    } finally {
      setEngageBusy(false);
    }
  };

  const handlePostReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewingStatusAd || !uid || !reviewInput.trim()) return;
    if (isAccountLockedByFalseReport) {
      setReopenModalOpen(true);
      return;
    }
    setReviewBusy(true);
    try {
      const res = await postSponsoredAdReview({
        adId: viewingStatusAd.adId,
        authorUid: uid,
        authorName: userName || 'Friend',
        comment: reviewInput.trim(),
      });
      if (res.ad) patchLocalAd(res.ad);
      setReviewInput('');
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to post review.');
    } finally {
      setReviewBusy(false);
    }
  };

  const handleSendInlineChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewingStatusAd || !uid) return;
    if (isAccountLockedByFalseReport) {
      setReopenModalOpen(true);
      return;
    }
    if (!inlineChatInput.trim() && !inlineChatLocation) return;
    setInlineChatBusy(true);
    try {
      const res = await sendSponsoredAdInlineChat({
        adId: viewingStatusAd.adId,
        senderUid: uid,
        senderName: userName || 'PK Chat Buyer',
        text: inlineChatInput.trim() || 'Shared my delivery location pin.',
        locationPin: inlineChatLocation,
      });
      setInlineMessages(res.messages || []);
      setInlineChatInput('');
      setInlineChatLocation(null);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to send inline message.');
    } finally {
      setInlineChatBusy(false);
    }
  };

  const handleSubmitPrivateFulfillmentRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requestTargetAd || !uid) return;
    if (isAccountLockedByFalseReport) {
      setReopenModalOpen(true);
      return;
    }
    setRequestBusy(true);
    setFeedError(null);
    try {
      const { request } = await createAdFulfillmentRequest({
        adId: requestTargetAd.adId,
        buyerUid: uid,
        buyerName: userName || 'PK Chat Buyer',
        fulfillmentType,
        deliveryNote: deliveryNote.trim(),
        scheduledDateTime:
          fulfillmentType === 'scheduled_delivery' ? scheduledDateTime : undefined,
        buyerLocation: fulfillmentType === 'deliver_to_location' ? buyerLocation : null,
      });
      setMyRequests((prev) => [request, ...prev]);
      setFeedBanner(
        `Private 1-to-1 call/delivery request sent to ${request.businessName} (Call Relay: ${request.callRelayCode}). Product Received confirmation is $0 FREE.`
      );
      setRequestTargetAd(null);
      setDeliveryNote('');
      setShowRequestsPanel(true);
    } catch (err) {
      setFeedError(
        err instanceof Error ? err.message : 'Failed to create 1-to-1 private request.'
      );
    } finally {
      setRequestBusy(false);
    }
  };

  const handleConfirmProductReceived = async (requestId: string) => {
    if (!uid) return;
    setRequestBusy(true);
    try {
      const { request } = await confirmAdProductReceived({ requestId, buyerUid: uid });
      setMyRequests((prev) => prev.map((r) => (r.requestId === requestId ? request : r)));
      setFeedBanner(`Confirmed "Product Received" ($0.00 FREE) for ${request.adTitle}.`);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to confirm receipt.');
    } finally {
      setRequestBusy(false);
    }
  };

  const handleSubmitUgcReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTargetAd || !uid) return;
    if (isAccountLockedByFalseReport) {
      setReopenModalOpen(true);
      return;
    }
    setReportBusy(true);
    try {
      const res = await reportSponsoredAd({
        adId: reportTargetAd.adId,
        reporterUid: uid,
        category: reportCategory,
        reason: reportReason.trim() || AD_REPORT_REASON_LABELS[reportCategory],
      });
      setFeedBanner(res.message);
      setReportTargetAd(null);
      setReportReason('');
      if (res.instantSexualRemoval && viewingStatusAd?.adId === reportTargetAd.adId) {
        setViewingStatusAd(null);
      }
      await loadFeed(page);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setReportBusy(false);
    }
  };

  const handleReopenLockedAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || reopenText.trim().length < 10) {
      setReopenError('Please write a clear explanation (at least 10 characters) to reopen your account.');
      return;
    }
    setReopenBusy(true);
    setReopenError(null);
    try {
      const updated = await reopenFalseReportAccountLock({
        uid,
        acknowledgementText: reopenText.trim(),
      });
      setAccountLock(updated);
      setReopenModalOpen(false);
      setReopenText('');
      setFeedBanner('Your account lock has been lifted after recording your acknowledgement.');
    } catch (err) {
      setReopenError(err instanceof Error ? err.message : 'Unable to reopen account right now.');
    } finally {
      setReopenBusy(false);
    }
  };

  const handleBlockBusiness = (ad: SponsoredPublicAd) => {
    const next = addBlockedBusinessUid(ad.sellerUid, uid);
    setBlockedSellerUids(next);
    setPublicAds((prev) => prev.filter((item) => item.sellerUid !== ad.sellerUid));
    setFeedBanner(
      `Blocked ads from "${ad.businessName}". You won't see listings from this advertiser.`
    );
  };

  const smallPrice =
    pricingConfig?.smallAdPriceUsd ?? GOOGLE_PLAY_BILLING_CONFIG.adTiers.small.priceUsd;
  const largePrice =
    pricingConfig?.largeAdPriceUsd ?? GOOGLE_PLAY_BILLING_CONFIG.adTiers.large.priceUsd;
  const unlimitedPrice =
    pricingConfig?.unlimitedAdPriceUsd ?? UNLIMITED_ADS_2MONTH_PRICE_USD;
  const unlimitedDays =
    pricingConfig?.unlimitedAdDurationDays ?? UNLIMITED_ADS_DURATION_DAYS;

  const profileSellerAds = useMemo(
    () => (profileSellerUid ? getAdsBySameSeller(publicAds, profileSellerUid) : []),
    [profileSellerUid, publicAds]
  );

  return (
    <section
      aria-label="Paid Ad Status and Business Marketplace"
      className="rounded-3xl bg-[#e3f3ff]/84 backdrop-blur-2xl border border-[#7dd3fc]/80 p-5 space-y-5 shadow-[0_8px_28px_rgba(2,132,199,0.12)]"
    >
      {/* False-Report Account Lock Banner */}
      {isAccountLockedByFalseReport && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-rose-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 text-xs">
            <p className="font-bold flex items-center gap-1.5 text-rose-800">
              <Lock className="w-4 h-4 shrink-0" />
              <span>Account Locked — Confirmed False Report</span>
            </p>
            <p className="text-rose-900">
              {accountLock?.reason ||
                'Your account was locked following a confirmed false report during Quality Audit.'}
            </p>
            <p className="font-semibold text-rose-800">
              Re-open prompt: {accountLock?.acknowledgementRequiredPrompt || FALSE_REPORT_REOPEN_PROMPT}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReopenModalOpen(true)}
            className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0 shadow-xs"
          >
            Answer &amp; Re-open Account
          </button>
        </div>
      )}

      {/* Advertiser Safety Lock / Permanent Ban Banner */}
      {(isAdvertiserPermanentlyBanned || isAdvertiserLocked24h) && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold">
              {isAdvertiserPermanentlyBanned
                ? 'Advertiser Publishing Permanently Banned'
                : 'Advertiser Publishing Locked (24-Hour Sexual-Activity Penalty)'}
            </p>
            <p>
              {isAdvertiserPermanentlyBanned
                ? safetyStatus?.banReason ||
                  'Publishing privileges were permanently removed due to repeat sexual-activity violations or confirmed fake advertiser audit.'
                : `Your publishing access is locked until ${new Date(safetyStatus?.lockedUntil || '').toLocaleString()}. A repeat violation triggers a permanent full ban.`}
            </p>
          </div>
        </div>
      )}

      {/* Strict Separation Header & Dual User Mode Switch */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#7dd3fc]/50 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-[#0284c7] text-white text-[10px] font-bold uppercase tracking-wider">
              Paid Ad Status · Separate from My Contacts Status
            </span>
            <span className="text-[11px] font-semibold text-[#0284c7]">
              100% Free Viewing · Zero Personal Phone Exposure
            </span>
          </div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Store className="w-5 h-5 text-[#0284c7]" />
            <span>Business Marketplace &amp; Paid Ad Status</span>
          </h2>
          <p className="text-xs text-slate-600">
            Target Public, All Country, Selected Countries, Sri Lanka, or Selected Districts · ${smallPrice} Single (1–30s), ${largePrice} Two-Ad Pack (or 31–60s video), or ${unlimitedPrice} for 2 Months ({unlimitedDays} days) Unlimited via Google Play Billing card checkout.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Dual Mode Switcher */}
          <div className="inline-flex rounded-xl bg-[#d2ecff]/90 border border-[#7dd3fc] p-1">
            <button
              type="button"
              onClick={() => {
                setUserMode('general');
                setActiveUserMode('general', uid);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                userMode === 'general'
                  ? 'bg-[#0284c7] text-white shadow-xs'
                  : 'text-[#0c4a6e] hover:bg-white/40'
              }`}
            >
              General User Mode
            </button>
            <button
              type="button"
              onClick={() => {
                setUserMode('business');
                setActiveUserMode('business', uid);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 ${
                userMode === 'business'
                  ? 'bg-[#0284c7] text-white shadow-xs'
                  : 'text-[#0c4a6e] hover:bg-white/40'
              }`}
            >
              <Briefcase className="w-3.5 h-3.5" />
              <span>Business Mode</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowRequestsPanel((v) => !v)}
            className="px-3 py-2 rounded-xl bg-[#eef8ff]/90 border border-[#7dd3fc] text-xs font-semibold text-[#0369a1]"
          >
            1-to-1 Requests ({myRequests.length})
          </button>

          {userMode === 'business' && (
            <>
              <button
                type="button"
                onClick={() => setShowWarningsPanel((v) => !v)}
                className="px-3 py-2 rounded-xl bg-[#eef8ff]/90 border border-[#7dd3fc] text-xs font-semibold text-[#0c4a6e]"
              >
                Warnings ({myWarnings.length})
              </button>
              <button
                type="button"
                disabled={unlimitedBusy || isAdvertiserPermanentlyBanned}
                onClick={handleOpenUnlimitedCheckout}
                className="px-3 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-bold shadow-xs flex items-center gap-1.5"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>
                  {unlimitedPass?.active
                    ? `$${unlimitedPrice} / 2 Mo Unlimited Active`
                    : unlimitedBusy
                    ? 'Activating...'
                    : `$${unlimitedPrice} · 2 Months Unlimited`}
                </span>
              </button>
              <button
                type="button"
                disabled={isAdvertiserPermanentlyBanned}
                onClick={() => setStudioOpen(true)}
                className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
              >
                <Plus className="w-4 h-4" />
                <span>
                  Post Paid Ad Status
                  {(unlimitedPass?.adCreditsRemaining ?? 0) > 0
                    ? ` (${unlimitedPass?.adCreditsRemaining} Credit)`
                    : ''}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Buyer Safety Warning Strip */}
      <div className="p-3 rounded-2xl bg-sky-50/95 border border-[#7dd3fc] text-xs text-[#0c4a6e] flex items-start gap-2">
        <ShieldCheck className="w-4 h-4 text-[#0284c7] shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong>{BUYER_SAFETY_WARNING_TEXT}</strong>
        </p>
      </div>

      {feedBanner && (
        <div className="p-3 rounded-2xl bg-sky-50 border border-[#7dd3fc] text-xs text-[#0369a1] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedBanner}</span>
          </div>
          <button type="button" onClick={() => setFeedBanner(null)} aria-label="Dismiss notice">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {feedError && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-2">
          <span>{feedError}</span>
          <button type="button" onClick={() => setFeedError(null)} aria-label="Dismiss error">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* WhatsApp-Style Round Paid Ad Statuses Strip with Owner Name */}
      {roundStatusOwners.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0369a1]">
              Round Ad Statuses ({roundStatusOwners.length} Advertisers)
            </h3>
            <span className="text-[11px] text-slate-600">
              Blue ring = Unseen · Tap ring to view status &amp; Call Now
            </span>
          </div>
          <div className="flex items-start gap-3.5 overflow-x-auto pb-2 pt-1">
            {roundStatusOwners.map((owner) => {
              const hasUnseen = owner.unseenCount > 0;
              return (
                <button
                  key={owner.sellerUid}
                  type="button"
                  onClick={() => void handleOpenStatusAd(owner.latestAd, 'details')}
                  className="flex flex-col items-center gap-1.5 shrink-0 w-20 group text-center"
                >
                  <div
                    className={`relative w-16 h-16 rounded-full p-0.5 transition-transform group-hover:scale-105 ${
                      hasUnseen
                        ? 'ring-2 ring-[#0284c7] ring-offset-2 ring-offset-[#e3f3ff] bg-gradient-to-tr from-[#0284c7] to-[#38bdf8]'
                        : 'ring-2 ring-slate-300 bg-sky-100'
                    }`}
                  >
                    <div className="w-full h-full rounded-full overflow-hidden bg-sky-950 flex items-center justify-center">
                      {owner.latestAd.mediaType === 'video' ? (
                        <video
                          src={owner.latestAd.mediaUrl}
                          preload="metadata"
                          muted
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img
                          src={owner.latestAd.mediaUrl}
                          alt={owner.ownerName}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    {hasUnseen && (
                      <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-[#0284c7] text-white text-[10px] font-extrabold flex items-center justify-center border-2 border-[#e3f3ff]">
                        {owner.unseenCount}
                      </span>
                    )}
                    {owner.latestAd.selfieVerified && (
                      <span
                        title="Verified Advertiser"
                        className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-white text-[#0284c7] flex items-center justify-center shadow-xs border border-[#7dd3fc]"
                      >
                        <ShieldCheck className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-bold text-slate-900 line-clamp-1 w-full">
                    {owner.ownerName}
                  </span>
                  <span className="text-[10px] text-slate-500 flex items-center gap-0.5">
                    <Eye className="w-2.5 h-2.5" />
                    {owner.totalSeenCount}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Advertiser Violation Warnings Inbox */}
      {showWarningsPanel && (
        <div className="p-4 rounded-2xl bg-[#eef8ff]/90 border border-[#7dd3fc] space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-rose-600" />
              <span>Quality Audit &amp; Violation Notices ({myWarnings.length})</span>
            </h3>
            <button type="button" onClick={() => setShowWarningsPanel(false)}>
              <X className="w-4 h-4" />
            </button>
          </div>
          {myWarnings.length === 0 ? (
            <p className="text-slate-600">
              No verified violation warnings on your account. False reports are audited and never trigger unverified advertiser bans.
            </p>
          ) : (
            myWarnings.map((w) => (
              <div
                key={w.warningId}
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-1 text-rose-900"
              >
                <p className="font-bold">
                  [{w.actionTaken.toUpperCase()}] {w.businessName} · Category: {w.violationCategory}
                </p>
                <p>{w.evidenceSummary}</p>
                <p className="text-[11px] text-rose-700">
                  Policy: {w.policyClause} · Reports Reviewed: {w.reporterCount} · Issued:{' '}
                  {new Date(w.issuedAt).toLocaleString()}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {/* Isolated 1-to-1 Buyer / Seller Requests & $0 Free Product Received */}
      {showRequestsPanel && (
        <div className="p-4 rounded-2xl bg-[#eef8ff]/90 border border-[#7dd3fc] space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
              <PhoneCall className="w-4 h-4 text-[#0284c7]" />
              <span>Private 1-to-1 Call &amp; Delivery Requests (Strictly Isolated)</span>
            </h3>
            <button type="button" onClick={() => setShowRequestsPanel(false)}>
              <X className="w-4 h-4" />
            </button>
          </div>
          {myRequests.length === 0 ? (
            <p className="text-slate-600">
              No active 1-to-1 item requests yet. Tap &quot;Call Now&quot; on any Paid Ad Status below.
            </p>
          ) : (
            <div className="grid sm:grid-cols-2 gap-2.5">
              {myRequests.map((reqItem) => (
                <div
                  key={reqItem.requestId}
                  className="p-3 rounded-xl bg-white/75 border border-[#7dd3fc]/80 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 truncate">{reqItem.adTitle}</span>
                    <span className="px-2 py-0.5 rounded bg-sky-100 text-[#0369a1] font-bold uppercase text-[10px]">
                      {reqItem.status}
                    </span>
                  </div>
                  <p className="text-slate-600">
                    Business: <strong>{reqItem.businessName}</strong> · Mode:{' '}
                    <span className="capitalize">{reqItem.fulfillmentType.replace(/_/g, ' ')}</span>
                  </p>
                  <p className="text-[11px] font-mono text-[#0284c7]">
                    Relay Call Code: {reqItem.callRelayCode} · Platform Fee: $0.00 (Free)
                  </p>
                  {reqItem.scheduledDateTime && (
                    <p className="text-[11px] text-slate-600">
                      Scheduled: {new Date(reqItem.scheduledDateTime).toLocaleString()}
                    </p>
                  )}
                  {reqItem.buyerLocation && (
                    <p className="text-[11px] text-slate-600">
                      Delivery Pin: {reqItem.buyerLocation.latitude}, {reqItem.buyerLocation.longitude}
                    </p>
                  )}
                  {reqItem.buyerUid === uid && reqItem.status !== 'received' && (
                    <button
                      type="button"
                      disabled={requestBusy}
                      onClick={() => void handleConfirmProductReceived(reqItem.requestId)}
                      className="mt-1 px-3 py-1.5 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white font-semibold flex items-center gap-1.5"
                    >
                      <PackageCheck className="w-3.5 h-3.5" />
                      <span>Confirm Product Received ($0 FREE)</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Country, District & Language Filter Controls */}
      <div className="flex flex-wrap items-center gap-2.5 text-xs">
        <div className="flex items-center gap-1.5 bg-[#eef8ff]/90 border border-[#7dd3fc] rounded-xl px-3 py-2">
          <Globe className="w-3.5 h-3.5 text-[#0284c7]" />
          <label htmlFor="sponsored-country-filter" className="font-semibold text-slate-700">
            Target:
          </label>
          <select
            id="sponsored-country-filter"
            value={filterCountry}
            onChange={(e) => {
              setFilterCountry(e.target.value);
              if (e.target.value !== 'Sri Lanka') setFilterDistrict('All Districts');
              setPage(1);
            }}
            className="bg-transparent font-semibold text-[#0369a1] focus:outline-none"
          >
            {SPONSORED_TARGET_COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {filterCountry === 'Sri Lanka' && (
          <div className="flex items-center gap-1.5 bg-[#eef8ff]/90 border border-[#7dd3fc] rounded-xl px-3 py-2">
            <MapPin className="w-3.5 h-3.5 text-[#0284c7]" />
            <label htmlFor="sponsored-district-filter" className="font-semibold text-slate-700">
              District:
            </label>
            <select
              id="sponsored-district-filter"
              value={filterDistrict}
              onChange={(e) => {
                setFilterDistrict(e.target.value);
                setPage(1);
              }}
              className="bg-transparent font-semibold text-[#0369a1] focus:outline-none"
            >
              <option value="All Districts">All Districts</option>
              {SRI_LANKA_DISTRICTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex items-center gap-1.5 bg-[#eef8ff]/90 border border-[#7dd3fc] rounded-xl px-3 py-2">
          <Languages className="w-3.5 h-3.5 text-[#0284c7]" />
          <label htmlFor="sponsored-language-filter" className="font-semibold text-slate-700">
            Language:
          </label>
          <select
            id="sponsored-language-filter"
            value={filterLanguage}
            onChange={(e) => {
              setFilterLanguage(e.target.value);
              setPage(1);
            }}
            className="bg-transparent font-semibold text-[#0369a1] focus:outline-none"
          >
            {SPONSORED_TARGET_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => void loadFeed(page)}
          disabled={loadingFeed}
          className="px-3 py-2 rounded-xl bg-[#eef8ff]/90 border border-[#7dd3fc] text-[#0369a1] font-semibold flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingFeed ? 'animate-spin' : ''}`} />
          <span>Refresh ({totalAds})</span>
        </button>
      </div>

      {/* Paginated Paid Ad Status Cards */}
      {publicAds.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[#eef8ff]/80 border border-[#7dd3fc]/70 text-center space-y-2 text-xs text-slate-600">
          <p className="font-bold text-slate-800">
            No Paid Ad Statuses match {filterCountry}
            {filterCountry === 'Sri Lanka' && filterDistrict !== 'All Districts'
              ? ` · ${filterDistrict}`
              : ''}{' '}
            · {filterLanguage} yet.
          </p>
          <p>
            Switch to <strong>Business Mode</strong> above to publish a verified Paid Ad Status (${smallPrice} single up to 30s, ${largePrice} two-ad pack / 31–60s video, or ${unlimitedPrice} for 2 months unlimited via Google Play Billing).
          </p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {publicAds.map((ad) => {
            const seenByMe = Array.isArray(ad.seenByUids) && uid ? ad.seenByUids.includes(uid) : false;
            const likedByMe = Array.isArray(ad.likedByUids) && uid ? ad.likedByUids.includes(uid) : false;
            const starredByMe =
              Array.isArray(ad.starredByUids) && uid ? ad.starredByUids.includes(uid) : false;

            return (
              <article
                key={ad.adId}
                className="rounded-2xl bg-[#eef8ff]/90 border border-[#7dd3fc]/80 overflow-hidden flex flex-col justify-between shadow-sm"
              >
                <div>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => void handleOpenStatusAd(ad, 'details')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void handleOpenStatusAd(ad, 'details');
                      }
                    }}
                    className="relative aspect-video bg-sky-950/90 overflow-hidden cursor-pointer group"
                  >
                    {ad.mediaType === 'video' ? (
                      <video
                        src={ad.mediaUrl}
                        preload="metadata"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <img
                        src={ad.mediaUrl}
                        alt={ad.title}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                    )}
                    <div className="absolute top-2 left-2 flex flex-wrap gap-1">
                      <span className="px-2 py-0.5 rounded bg-[#0284c7]/90 text-white text-[10px] font-bold">
                        {formatTargetCountriesLabel(ad)}
                      </span>
                      {ad.selfieVerified && (
                        <span className="px-2 py-0.5 rounded bg-sky-100/95 text-[#0369a1] text-[10px] font-bold flex items-center gap-0.5">
                          <ShieldCheck className="w-3 h-3" /> Verified
                        </span>
                      )}
                    </div>
                    <span
                      className={`absolute top-2 right-2 px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 ${
                        seenByMe
                          ? 'bg-slate-900/70 text-sky-100'
                          : 'bg-[#0284c7] text-white'
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      {ad.seenCount || 0} {seenByMe ? 'Seen' : 'New'}
                    </span>

                    {/* On-Video Call Now Overlay Button */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRequestTargetAd(ad);
                      }}
                      className="absolute bottom-2 right-2 px-2.5 py-1.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-[11px] font-extrabold flex items-center gap-1 shadow-md border border-white/30"
                    >
                      <PhoneCall className="w-3 h-3" />
                      <span>Call Now</span>
                    </button>

                    {ad.status === 'under_review' && (
                      <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                        Under Quality Audit
                      </span>
                    )}
                  </div>

                  <div className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#0284c7] font-semibold">
                      <button
                        type="button"
                        onClick={() => setProfileSellerUid(ad.sellerUid)}
                        className="truncate hover:underline text-left font-bold flex items-center gap-1"
                      >
                        <UserCheck className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{ad.businessName}</span>
                      </button>
                      <span>{ad.targetLanguage}</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 line-clamp-1">{ad.title}</h3>
                    <p className="text-xs text-slate-600 line-clamp-2">{ad.description}</p>

                    {/* Progressive 20-Per-Star Blue Fill */}
                    <ProgressiveBlueStars
                      likeCount={ad.likeCount || 0}
                      starCount={ad.starCount || 0}
                      idPrefix={`card-${ad.adId}`}
                      showCaption={false}
                    />

                    {ad.city && (
                      <p className="text-[11px] text-slate-500 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-[#0284c7]" />
                        <span>
                          {ad.city}, {formatTargetCountriesLabel(ad)}
                        </span>
                      </p>
                    )}
                  </div>
                </div>

                <div className="p-3.5 pt-0 space-y-2">
                  {/* Like, Star, Inline Chat & Reviews Bar */}
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    <button
                      type="button"
                      disabled={engageBusy}
                      onClick={() => void handleToggleEngage(ad, 'like')}
                      className={`py-1.5 px-2 rounded-xl border font-bold flex items-center justify-center gap-1 transition-colors ${
                        likedByMe
                          ? 'bg-[#0284c7] text-white border-[#0284c7]'
                          : 'bg-white/80 text-[#0369a1] border-[#7dd3fc] hover:bg-sky-100'
                      }`}
                    >
                      <Heart className={`w-3.5 h-3.5 ${likedByMe ? 'fill-current' : ''}`} />
                      <span>{ad.likeCount || 0}</span>
                    </button>
                    <button
                      type="button"
                      disabled={engageBusy}
                      onClick={() => void handleToggleEngage(ad, 'star')}
                      className={`py-1.5 px-2 rounded-xl border font-bold flex items-center justify-center gap-1 transition-colors ${
                        starredByMe
                          ? 'bg-[#0284c7] text-white border-[#0284c7]'
                          : 'bg-white/80 text-[#0369a1] border-[#7dd3fc] hover:bg-sky-100'
                      }`}
                    >
                      <Star className={`w-3.5 h-3.5 ${starredByMe ? 'fill-current' : ''}`} />
                      <span>{ad.starCount || 0}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenStatusAd(ad, 'chat')}
                      className="py-1.5 px-2 rounded-xl bg-white/80 border border-[#7dd3fc] text-[#0369a1] font-bold flex items-center justify-center gap-1 hover:bg-sky-100"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Chat</span>
                    </button>
                  </div>

                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRequestTargetAd(ad)}
                      className="flex-1 py-2 px-3 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>Call Now / Delivery</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setProfileSellerUid(ad.sellerUid)}
                      className="py-2 px-2.5 rounded-xl bg-white/80 border border-[#7dd3fc] text-[#0369a1] text-xs font-bold hover:bg-sky-100"
                      title="Open Advertiser Status Profile"
                    >
                      Profile
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] pt-1 border-t border-[#7dd3fc]/40">
                    <button
                      type="button"
                      onClick={() => void handleOpenStatusAd(ad, 'reviews')}
                      className="text-[#0369a1] font-semibold hover:underline"
                    >
                      Reviews ({ad.reviews?.length || 0})
                    </button>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => setReportTargetAd(ad)}
                        className="text-slate-600 hover:text-rose-600 font-semibold flex items-center gap-1"
                      >
                        <Flag className="w-3 h-3" /> Report
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBlockBusiness(ad)}
                        className="text-slate-600 hover:text-slate-900 font-semibold flex items-center gap-1"
                      >
                        <UserX className="w-3 h-3" /> Block
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Pagination Bar */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 text-xs pt-1">
          <button
            type="button"
            disabled={page <= 1 || loadingFeed}
            onClick={() => void loadFeed(page - 1)}
            className="px-3 py-1.5 rounded-xl bg-[#eef8ff] border border-[#7dd3fc] text-[#0369a1] font-semibold disabled:opacity-40 flex items-center gap-1"
          >
            <ChevronLeft className="w-4 h-4" /> Prev
          </button>
          <span className="font-bold text-slate-700">
            Page {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages || loadingFeed}
            onClick={() => void loadFeed(page + 1)}
            className="px-3 py-1.5 rounded-xl bg-[#eef8ff] border border-[#7dd3fc] text-[#0369a1] font-semibold disabled:opacity-40 flex items-center gap-1"
          >
            Next <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* FULL-SCREEN STATUS-STYLE AD VIEWER (Call Now + Chat + Reviews)    */}
      {/* ================================================================= */}
      {viewingStatusAd && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Paid Ad Status Viewer"
        >
          <div className="max-w-3xl w-full max-h-[92vh] overflow-y-auto rounded-3xl bg-[#e3f3ff]/96 backdrop-blur-2xl border border-[#7dd3fc] shadow-2xl text-slate-900">
            {/* Viewer Header */}
            <div className="px-5 py-3.5 bg-gradient-to-r from-[#0284c7] to-[#0369a1] text-white flex items-center justify-between gap-3 sticky top-0 z-10">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setProfileSellerUid(viewingStatusAd.sellerUid)}
                    className="font-bold text-sm truncate hover:underline text-left"
                  >
                    {viewingStatusAd.businessName}
                  </button>
                  {viewingStatusAd.selfieVerified && (
                    <span className="px-2 py-0.5 rounded bg-white/20 text-[10px] font-bold flex items-center gap-0.5 shrink-0">
                      <ShieldCheck className="w-3 h-3" /> Verified Advertiser
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-sky-100 truncate">
                  {formatTargetCountriesLabel(viewingStatusAd)} · {viewingStatusAd.targetLanguage} ·{' '}
                  {viewingStatusAd.seenCount || 0} Seen
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setProfileSellerUid(viewingStatusAd.sellerUid)}
                  className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold"
                >
                  Advertiser Profile
                </button>
                <button
                  type="button"
                  onClick={() => setViewingStatusAd(null)}
                  aria-label="Close Ad Status viewer"
                  className="p-1.5 rounded-xl hover:bg-white/15"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Media Area with On-Video Call Now Overlay */}
            <div className="relative bg-slate-950 aspect-video max-h-[360px] w-full flex items-center justify-center overflow-hidden">
              {viewingStatusAd.mediaType === 'video' ? (
                <video
                  src={viewingStatusAd.mediaUrl}
                  controls
                  autoPlay
                  playsInline
                  className="w-full h-full object-contain"
                />
              ) : (
                <img
                  src={viewingStatusAd.mediaUrl}
                  alt={viewingStatusAd.title}
                  className="w-full h-full object-contain"
                />
              )}

              <button
                type="button"
                onClick={() => setRequestTargetAd(viewingStatusAd)}
                className="absolute bottom-4 right-4 px-4 py-2.5 rounded-2xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-extrabold flex items-center gap-2 shadow-xl border border-white/40"
              >
                <PhoneCall className="w-4 h-4" />
                <span>Call Now</span>
              </button>

              <span className="absolute top-3 left-3 px-2.5 py-1 rounded-xl bg-slate-900/75 text-white text-[11px] font-semibold flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-sky-300" />
                <span>{viewingStatusAd.seenCount || 0} Seen</span>
              </span>
            </div>

            {/* Buyer Safety Warning Banner inside Viewer */}
            <div className="mx-5 mt-4 p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{BUYER_SAFETY_WARNING_TEXT}</span>
            </div>

            {/* Engagement Bar: Like + Star + 20-Per-Star Progressive Blue Fill */}
            <div className="px-5 pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <ProgressiveBlueStars
                likeCount={viewingStatusAd.likeCount || 0}
                starCount={viewingStatusAd.starCount || 0}
                size={18}
                idPrefix={`viewer-${viewingStatusAd.adId}`}
              />
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={engageBusy}
                  onClick={() => void handleToggleEngage(viewingStatusAd, 'like')}
                  className={`px-3 py-2 rounded-xl border font-bold flex items-center gap-1.5 ${
                    viewingStatusAd.likedByUids?.includes(uid)
                      ? 'bg-[#0284c7] text-white border-[#0284c7]'
                      : 'bg-white text-[#0369a1] border-[#7dd3fc]'
                  }`}
                >
                  <Heart
                    className={`w-4 h-4 ${viewingStatusAd.likedByUids?.includes(uid) ? 'fill-current' : ''}`}
                  />
                  <span>Like ({viewingStatusAd.likeCount || 0})</span>
                </button>
                <button
                  type="button"
                  disabled={engageBusy}
                  onClick={() => void handleToggleEngage(viewingStatusAd, 'star')}
                  className={`px-3 py-2 rounded-xl border font-bold flex items-center gap-1.5 ${
                    viewingStatusAd.starredByUids?.includes(uid)
                      ? 'bg-[#0284c7] text-white border-[#0284c7]'
                      : 'bg-white text-[#0369a1] border-[#7dd3fc]'
                  }`}
                >
                  <Star
                    className={`w-4 h-4 ${viewingStatusAd.starredByUids?.includes(uid) ? 'fill-current' : ''}`}
                  />
                  <span>Star ({viewingStatusAd.starCount || 0})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReportTargetAd(viewingStatusAd)}
                  className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold flex items-center gap-1"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>Report</span>
                </button>
              </div>
            </div>

            {/* Viewer Tabs: Details | Inline Chat | Reviews */}
            <div className="px-5 pt-4">
              <div className="inline-flex rounded-xl bg-[#d2ecff] border border-[#7dd3fc] p-1 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setViewerTab('details')}
                  className={`px-3.5 py-1.5 rounded-lg ${
                    viewerTab === 'details' ? 'bg-[#0284c7] text-white' : 'text-[#0c4a6e]'
                  }`}
                >
                  Details &amp; More Ads
                </button>
                <button
                  type="button"
                  onClick={() => setViewerTab('chat')}
                  className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1 ${
                    viewerTab === 'chat' ? 'bg-[#0284c7] text-white' : 'text-[#0c4a6e]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Inline Chat ({inlineMessages.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewerTab('reviews')}
                  className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1 ${
                    viewerTab === 'reviews' ? 'bg-[#0284c7] text-white' : 'text-[#0c4a6e]'
                  }`}
                >
                  <Star className="w-3.5 h-3.5" />
                  <span>Reviews ({viewingStatusAd.reviews?.length || 0})</span>
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {viewerTab === 'details' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-[#eef8ff] border border-[#7dd3fc] space-y-2">
                    <h3 className="text-base font-bold text-slate-900">{viewingStatusAd.title}</h3>
                    <p className="text-slate-700 leading-relaxed">{viewingStatusAd.description}</p>
                    <div className="flex flex-wrap gap-2 pt-1 text-[11px] text-[#0369a1] font-semibold">
                      <span>Category: {viewingStatusAd.category}</span>
                      {viewingStatusAd.city && <span>· City: {viewingStatusAd.city}</span>}
                      <span>· Reach: {formatTargetCountriesLabel(viewingStatusAd)}</span>
                    </div>
                  </div>

                  {/* More Statuses by Same Advertiser */}
                  {getAdsBySameSeller(publicAds, viewingStatusAd.sellerUid).length > 1 && (
                    <div className="space-y-2">
                      <p className="font-bold text-slate-800">
                        More Statuses from {viewingStatusAd.businessName}
                      </p>
                      <div className="flex gap-2.5 overflow-x-auto pb-1">
                        {getAdsBySameSeller(publicAds, viewingStatusAd.sellerUid).map((other) => (
                          <button
                            key={other.adId}
                            type="button"
                            onClick={() => void handleOpenStatusAd(other, 'details')}
                            className={`w-36 shrink-0 rounded-xl overflow-hidden border text-left ${
                              other.adId === viewingStatusAd.adId
                                ? 'border-[#0284c7] ring-2 ring-[#0284c7]/40'
                                : 'border-[#7dd3fc]/70'
                            } bg-white/80`}
                          >
                            <div className="h-20 bg-sky-950 overflow-hidden">
                              {other.mediaType === 'video' ? (
                                <video
                                  src={other.mediaUrl}
                                  preload="metadata"
                                  muted
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <img
                                  src={other.mediaUrl}
                                  alt={other.title}
                                  className="w-full h-full object-cover"
                                />
                              )}
                            </div>
                            <p className="p-1.5 text-[11px] font-bold truncate">{other.title}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {viewerTab === 'chat' && (
                <div className="space-y-3">
                  <div className="p-3 rounded-2xl bg-white/80 border border-[#7dd3fc] max-h-56 overflow-y-auto space-y-2">
                    {inlineMessages.length === 0 ? (
                      <p className="text-slate-500 text-center py-4">
                        Start a direct inline chat with {viewingStatusAd.businessName}. You can share your delivery location pin below.
                      </p>
                    ) : (
                      inlineMessages.map((msg) => (
                        <div
                          key={msg.messageId}
                          className={`p-2.5 rounded-xl border ${
                            msg.senderUid === uid
                              ? 'bg-[#d2ecff] border-[#7dd3fc] ml-6'
                              : 'bg-sky-50 border-sky-200 mr-6'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                            <span className="font-bold text-[#0369a1]">{msg.senderName}</span>
                            <span>{new Date(msg.createdAt).toLocaleTimeString()}</span>
                          </div>
                          <p className="text-slate-900 mt-0.5">{msg.text}</p>
                          {msg.locationPin && (
                            <a
                              href={`https://www.openstreetmap.org/?mlat=${msg.locationPin.latitude}&mlon=${msg.locationPin.longitude}#map=16/${msg.locationPin.latitude}/${msg.locationPin.longitude}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-[#0284c7] hover:underline"
                            >
                              <MapPin className="w-3 h-3" />
                              <span>
                                {msg.locationPin.label ||
                                  `Delivery Location (${msg.locationPin.latitude}, ${msg.locationPin.longitude})`}
                              </span>
                            </a>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  {inlineChatLocation && (
                    <div className="p-2.5 rounded-xl bg-sky-100 border border-[#7dd3fc] flex items-center justify-between text-[11px] text-[#0369a1] font-semibold">
                      <span className="flex items-center gap-1.5">
                        <Navigation className="w-3.5 h-3.5" />
                        Attached: {inlineChatLocation.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => setInlineChatLocation(null)}
                        className="text-slate-600 hover:text-rose-600"
                      >
                        Remove
                      </button>
                    </div>
                  )}

                  <form onSubmit={(e) => void handleSendInlineChat(e)} className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={inlineChatInput}
                      onChange={(e) => setInlineChatInput(e.target.value)}
                      placeholder="Ask about price, availability, or delivery..."
                      className="flex-1 min-w-[200px] px-3.5 py-2.5 rounded-xl bg-white border border-[#7dd3fc] text-xs"
                    />
                    <button
                      type="button"
                      disabled={inlineChatBusy}
                      onClick={handleCaptureInlineChatLocation}
                      className="px-3 py-2.5 rounded-xl bg-[#eef8ff] border border-[#7dd3fc] text-[#0369a1] font-bold flex items-center gap-1"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>Delivery Pin</span>
                    </button>
                    <button
                      type="submit"
                      disabled={inlineChatBusy || (!inlineChatInput.trim() && !inlineChatLocation)}
                      className="px-4 py-2.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white font-bold flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Send</span>
                    </button>
                  </form>
                </div>
              )}

              {viewerTab === 'reviews' && (
                <div className="space-y-3">
                  <form onSubmit={(e) => void handlePostReview(e)} className="flex gap-2">
                    <input
                      type="text"
                      value={reviewInput}
                      onChange={(e) => setReviewInput(e.target.value)}
                      placeholder="Write a helpful buyer review or comment..."
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-white border border-[#7dd3fc] text-xs"
                    />
                    <button
                      type="submit"
                      disabled={reviewBusy || reviewInput.trim().length < 2}
                      className="px-4 py-2.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white font-bold"
                    >
                      {reviewBusy ? 'Posting...' : 'Post Review'}
                    </button>
                  </form>

                  <div className="space-y-2 max-h-56 overflow-y-auto">
                    {!viewingStatusAd.reviews || viewingStatusAd.reviews.length === 0 ? (
                      <p className="text-slate-500 text-center py-4">
                        No reviews yet. Tap Like / Star above (20 combined = 1 full blue star) or leave the first comment.
                      </p>
                    ) : (
                      viewingStatusAd.reviews.map((rev) => (
                        <div
                          key={rev.reviewId}
                          className="p-3 rounded-xl bg-white/80 border border-[#7dd3fc]/80 space-y-0.5"
                        >
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-bold text-[#0369a1]">{rev.authorName}</span>
                            <span className="text-slate-500">
                              {new Date(rev.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-slate-800">{rev.comment}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* DEDICATED ADVERTISER STATUS PROFILE MODAL                         */}
      {/* ================================================================= */}
      {profileSellerUid && profileSellerAds.length > 0 && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Advertiser Status Profile"
        >
          <div className="max-w-xl w-full max-h-[88vh] overflow-y-auto rounded-3xl bg-[#e3f3ff]/96 backdrop-blur-2xl border border-[#7dd3fc] shadow-2xl p-5 space-y-4 text-xs text-slate-900">
            {(() => {
              const lead = profileSellerAds[0];
              const totalLikes = profileSellerAds.reduce((sum, item) => sum + (item.likeCount || 0), 0);
              const totalStars = profileSellerAds.reduce((sum, item) => sum + (item.starCount || 0), 0);
              const totalSeen = profileSellerAds.reduce((sum, item) => sum + (item.seenCount || 0), 0);
              const allReviews = profileSellerAds.flatMap((item) => item.reviews || []);

              return (
                <>
                  <div className="flex items-start justify-between gap-3 border-b border-[#7dd3fc]/60 pb-3">
                    <div className="space-y-1">
                      <h3 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
                        <Store className="w-4 h-4 text-[#0284c7]" />
                        <span>{lead.businessName}</span>
                      </h3>
                      <p className="text-slate-600">
                        {lead.category} · {lead.city ? `${lead.city}, ` : ''}
                        {formatTargetCountriesLabel(lead)}
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {lead.selfieVerified && (
                          <span className="px-2 py-0.5 rounded bg-sky-100 text-[#0369a1] font-bold flex items-center gap-1 text-[10px]">
                            <ShieldCheck className="w-3 h-3" /> Live Photo Verified
                          </span>
                        )}
                        {lead.contactVerified && (
                          <span className="px-2 py-0.5 rounded bg-sky-100 text-[#0369a1] font-bold flex items-center gap-1 text-[10px]">
                            <CheckCircle2 className="w-3 h-3" /> Contact &amp; Email Checked (Private)
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded bg-white text-slate-700 border border-[#7dd3fc] font-bold flex items-center gap-1 text-[10px]">
                          <Eye className="w-3 h-3 text-[#0284c7]" /> {totalSeen} Total Views
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setProfileSellerUid(null)}
                      className="p-1.5 rounded-xl hover:bg-sky-200/60"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="p-3.5 rounded-2xl bg-white/80 border border-[#7dd3fc]">
                    <ProgressiveBlueStars
                      likeCount={totalLikes}
                      starCount={totalStars}
                      size={18}
                      idPrefix={`profile-${profileSellerUid}`}
                    />
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-bold text-slate-900">
                      Active Paid Ad Statuses ({profileSellerAds.length})
                    </h4>
                    <div className="grid sm:grid-cols-2 gap-2.5">
                      {profileSellerAds.map((item) => (
                        <button
                          key={item.adId}
                          type="button"
                          onClick={() => {
                            setProfileSellerUid(null);
                            void handleOpenStatusAd(item, 'details');
                          }}
                          className="rounded-2xl bg-[#eef8ff] border border-[#7dd3fc] overflow-hidden text-left hover:border-[#0284c7]"
                        >
                          <div className="h-28 bg-sky-950 overflow-hidden">
                            {item.mediaType === 'video' ? (
                              <video
                                src={item.mediaUrl}
                                preload="metadata"
                                muted
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <img
                                src={item.mediaUrl}
                                alt={item.title}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>
                          <div className="p-2.5 space-y-0.5">
                            <p className="font-bold truncate">{item.title}</p>
                            <p className="text-[10px] text-slate-600">
                              {item.seenCount || 0} seen · {item.combinedEngagementCount || 0} likes+stars
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {allReviews.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="font-bold text-slate-900">Recent Buyer Reviews ({allReviews.length})</h4>
                      {allReviews.slice(0, 5).map((r) => (
                        <div
                          key={r.reviewId}
                          className="p-2.5 rounded-xl bg-white/80 border border-[#7dd3fc]/70"
                        >
                          <span className="font-bold text-[#0369a1]">{r.authorName}: </span>
                          <span>{r.comment}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* BUSINESS AD STUDIO MODAL (Pre-Upload Checks, Targeting & Packages)*/}
      {/* ================================================================= */}
      {studioOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Business Paid Ad Status Studio"
        >
          <div className="max-w-2xl w-full max-h-[92vh] overflow-y-auto rounded-3xl bg-[#e3f3ff]/96 backdrop-blur-2xl border border-[#7dd3fc] p-5 space-y-5 shadow-2xl text-xs text-slate-900">
            <div className="flex items-center justify-between gap-2 border-b border-[#7dd3fc]/60 pb-3">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#0284c7]" />
                  <span>Paid Ad Status Studio (Google Play Billing)</span>
                </h3>
                <p className="text-[11px] text-slate-600">
                  $0 card setup · Billed via Google Play account card at publish · Sexual activity = instant removal + 24h lock / repeat permanent ban.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopSelfieCamera();
                  setStudioOpen(false);
                }}
                aria-label="Close studio"
                className="p-2 rounded-xl hover:bg-sky-200/60"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {studioStatus && (
              <div className="p-3 rounded-xl bg-sky-50 border border-[#7dd3fc] text-[#0369a1] font-medium">
                {studioStatus}
              </div>
            )}
            {studioError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                {studioError}
              </div>
            )}

            {/* Pre-Upload Verification Checklist */}
            <div className="p-3.5 rounded-2xl bg-white/80 border border-[#7dd3fc] space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  Pre-Upload Advertiser Verification Checks
                </span>
                <span
                  className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                    preUploadCheck.ok
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {preUploadCheck.ok ? 'All 4 Checks Passed' : `${preUploadCheck.missing.length} Required`}
                </span>
              </div>
              <div className="grid sm:grid-cols-2 gap-1.5 text-[11px]">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2
                    className={`w-3.5 h-3.5 ${
                      (bizName.trim() || bizProfile?.businessName || '').length >= 2
                        ? 'text-emerald-600'
                        : 'text-slate-300'
                    }`}
                  />
                  Business Name
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2
                    className={`w-3.5 h-3.5 ${
                      contactPhone.replace(/\D/g, '').length >= 7
                        ? 'text-emerald-600'
                        : 'text-slate-300'
                    }`}
                  />
                  Verified Contact Phone (kept private)
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2
                    className={`w-3.5 h-3.5 ${
                      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())
                        ? 'text-emerald-600'
                        : 'text-slate-300'
                    }`}
                  />
                  Verified Contact Email (kept private)
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2
                    className={`w-3.5 h-3.5 ${
                      bizProfile?.selfieVerified ? 'text-emerald-600' : 'text-slate-300'
                    }`}
                  />
                  Live Photo Verification
                </span>
              </div>
            </div>

            {/* Step 1: Business Ad Card & Contact Checks */}
            <div className="p-4 rounded-2xl bg-[#eef8ff] border border-[#7dd3fc] space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-slate-900">1. Business Card &amp; Contact Checks</h4>
                <button
                  type="button"
                  disabled={gpsBusy}
                  onClick={handleAutoDetectBusinessLocation}
                  className="px-2.5 py-1 rounded-lg bg-white border border-[#7dd3fc] text-[#0369a1] font-semibold flex items-center gap-1"
                >
                  <MapPin className="w-3 h-3" />
                  {gpsBusy ? 'Detecting GPS...' : 'Auto-Detect City'}
                </button>
              </div>
              <div className="grid sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={bizName}
                  onChange={(e) => setBizName(e.target.value)}
                  placeholder="Business Name (required)"
                  className="px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
                />
                <select
                  value={bizCategory}
                  onChange={(e) => setBizCategory(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
                >
                  {BUSINESS_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 text-[#0284c7] absolute left-3 top-2.5" />
                  <input
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="Private Contact Phone (verified, never shown)"
                    className="w-full pl-8 pr-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
                  />
                </div>
                <div className="relative">
                  <Mail className="w-3.5 h-3.5 text-[#0284c7] absolute left-3 top-2.5" />
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="Private Contact Email (verified)"
                    className="w-full pl-8 pr-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
                  />
                </div>
                <input
                  type="text"
                  value={bizCity}
                  onChange={(e) => setBizCity(e.target.value)}
                  placeholder="City / Town"
                  className="px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
                />
                <input
                  type="text"
                  value={bizTagline}
                  onChange={(e) => setBizTagline(e.target.value)}
                  placeholder="Short Tagline (optional)"
                  className="px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
                />
              </div>
              <button
                type="button"
                disabled={studioBusy}
                onClick={() => void handleSaveBusinessProfile()}
                className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold"
              >
                Save Business Card ($0)
              </button>
            </div>

            {/* Step 2: Live Photo Verification */}
            <div className="p-4 rounded-2xl bg-[#eef8ff] border border-[#7dd3fc] space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-[#0284c7]" />
                  <span>2. Live Photo Verification</span>
                </h4>
                {bizProfile?.selfieVerified && (
                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                    Verified
                  </span>
                )}
              </div>
              {selfieCamActive ? (
                <div className="space-y-2">
                  <video
                    ref={selfieVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full max-h-52 rounded-xl bg-slate-950 object-cover"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={selfieBusy}
                      onClick={() => void handleSnapAndVerifyLiveSelfie()}
                      className="px-4 py-2 rounded-xl bg-[#0284c7] text-white font-bold"
                    >
                      {selfieBusy ? 'Verifying...' : 'Capture & Verify Live Photo'}
                    </button>
                    <button
                      type="button"
                      onClick={stopSelfieCamera}
                      className="px-3 py-2 rounded-xl bg-white border border-[#7dd3fc] text-slate-700 font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={selfieBusy}
                    onClick={() => void handleStartLiveSelfieCamera()}
                    className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{bizProfile?.selfieVerified ? 'Re-verify Live Selfie' : 'Open Live Selfie Camera'}</span>
                  </button>
                  <label className="px-3.5 py-2 rounded-xl bg-white border border-[#7dd3fc] text-[#0369a1] font-bold cursor-pointer flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Selfie Photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="user"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        try {
                          const comp = await compressAdImageFile(f);
                          setSelfiePreviewUrl(comp.dataUrl);
                          await submitSelfieVerification(comp.dataUrl);
                        } catch {
                          setStudioError('Unable to read selfie photo.');
                        }
                      }}
                    />
                  </label>
                  {selfiePreviewUrl && (
                    <img
                      src={selfiePreviewUrl}
                      alt="Verified advertiser selfie preview"
                      className="w-10 h-10 rounded-full object-cover border-2 border-[#0284c7]"
                    />
                  )}
                </div>
              )}
            </div>

            {/* Step 3: Ad Content, 30s/60s Media & Targeting */}
            <div className="p-4 rounded-2xl bg-[#eef8ff] border border-[#7dd3fc] space-y-3">
              <h4 className="font-bold text-slate-900">
                3. Paid Ad Status Media, Targeting &amp; Package
              </h4>

              <input
                type="text"
                value={adTitle}
                onChange={(e) => {
                  setAdTitle(e.target.value);
                  setSafetyEval(null);
                }}
                placeholder="Ad Status Title (e.g., Fresh Bakery Combo Offer)"
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
              />
              <textarea
                rows={3}
                value={adDescription}
                onChange={(e) => {
                  setAdDescription(e.target.value);
                  setSafetyEval(null);
                }}
                placeholder="Clear description of product/service, price, and delivery options..."
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
              />

              <div className="flex flex-wrap items-center gap-2">
                <label className="px-3.5 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold cursor-pointer flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5" />
                  <span>Upload Photo or Video (Max 60s)</span>
                  <input
                    type="file"
                    accept="image/*,video/*,.mp4,.mov,.webm,.m4v,.3gp,.mkv"
                    className="hidden"
                    onChange={(e) => void handleSelectAdMediaFile(e)}
                  />
                </label>
                {adMediaType === 'video' && (
                  <div className="flex items-center gap-1.5 bg-white border border-[#7dd3fc] rounded-xl px-3 py-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#0284c7]" />
                    <span>Duration (s):</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={adVideoDurationSec || 30}
                      onChange={(e) =>
                        setAdVideoDurationSec(
                          Math.max(1, Math.min(60, Number(e.target.value) || 30))
                        )
                      }
                      className="w-14 font-bold text-[#0369a1] focus:outline-none"
                    />
                  </div>
                )}
              </div>
              {adCompressionNote && (
                <p className="text-[11px] font-semibold text-[#0369a1]">{adCompressionNote}</p>
              )}

              {/* Targeting Scope Buttons */}
              <div className="space-y-2 pt-1">
                <p className="font-bold text-slate-800">Audience Targeting:</p>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'public', label: 'Public' },
                      { id: 'all_country', label: 'All Country' },
                      { id: 'selected_countries', label: 'Selected Countries' },
                      { id: 'sri_lanka', label: 'Sri Lanka' },
                      { id: 'selected_districts', label: 'Selected Districts (SL)' },
                    ] as Array<{ id: AdTargetScope; label: string }>
                  ).map((scope) => (
                    <button
                      key={scope.id}
                      type="button"
                      onClick={() => setAdTargetScope(scope.id)}
                      className={`px-3 py-1.5 rounded-xl border font-bold text-[11px] ${
                        adTargetScope === scope.id
                          ? 'bg-[#0284c7] text-white border-[#0284c7]'
                          : 'bg-white text-[#0c4a6e] border-[#7dd3fc]'
                      }`}
                    >
                      {scope.label}
                    </button>
                  ))}
                </div>

                {adTargetScope === 'selected_countries' && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {SPONSORED_TARGET_COUNTRIES.filter(
                      (c) => c !== 'Public' && c !== 'All Country'
                    ).map((c) => {
                      const active = adTargetCountries.includes(c);
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => handleToggleTargetCountry(c)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                            active
                              ? 'bg-[#0284c7] text-white border-[#0284c7]'
                              : 'bg-white text-slate-700 border-[#7dd3fc]'
                          }`}
                        >
                          {c}
                        </button>
                      );
                    })}
                  </div>
                )}

                {adTargetScope === 'selected_districts' && (
                  <div className="flex flex-wrap gap-1.5 pt-1 max-h-32 overflow-y-auto p-2 rounded-xl bg-white/70 border border-[#7dd3fc]">
                    {SRI_LANKA_DISTRICTS.map((dist) => {
                      const active = adTargetDistricts.includes(dist);
                      return (
                        <button
                          key={dist}
                          type="button"
                          onClick={() => handleToggleDistrict(dist)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                            active
                              ? 'bg-[#0284c7] text-white border-[#0284c7]'
                              : 'bg-white text-slate-700 border-[#7dd3fc]'
                          }`}
                        >
                          {dist}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <label htmlFor="studio-ad-lang" className="font-semibold text-slate-700">
                    Ad Language:
                  </label>
                  <select
                    id="studio-ad-lang"
                    value={adTargetLanguage}
                    onChange={(e) => setAdTargetLanguage(e.target.value)}
                    className="px-3 py-1.5 rounded-xl bg-white border border-[#7dd3fc] font-semibold text-[#0369a1]"
                  >
                    {SPONSORED_TARGET_LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Paid Ad Status Package Selector ($5 / $10 / $100 for 2 Months Unlimited) */}
              <div className="space-y-2 pt-2 border-t border-[#7dd3fc]/60">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-slate-900">
                    Google Play Billing Package (Required Before &amp; After 1 Year):
                  </p>
                  <span className="text-[11px] font-bold text-[#0369a1]">
                    This ad uses {requiredUnits} {requiredUnits === 1 ? 'unit (<=30s)' : 'units (31–60s)'}
                  </span>
                </div>

                {unlimitedPass?.active ? (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 font-semibold">
                    Active $100 / 2-Month Unlimited Ad Status Pass (expires{' '}
                    {unlimitedPass.expiresAt
                      ? new Date(unlimitedPass.expiresAt).toLocaleDateString()
                      : 'in 60 days'}
                    ). Publishing costs $0.00 extra!
                  </div>
                ) : (unlimitedPass?.adCreditsRemaining ?? 0) >= requiredUnits ? (
                  <div className="p-3 rounded-xl bg-sky-100 border border-[#7dd3fc] text-[#0369a1] font-semibold">
                    You have {unlimitedPass?.adCreditsRemaining} prepaid Ad Status credit(s) from your $10 pack. Publishing uses {requiredUnits} credit ($0.00 additional charge).
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={requiredUnits > 1}
                      onClick={() => setSelectedPackage('single_5usd')}
                      className={`p-3 rounded-2xl border text-left space-y-1 transition-all disabled:opacity-45 ${
                        selectedPackage === 'single_5usd'
                          ? 'bg-[#0284c7] text-white border-[#0284c7] shadow-sm'
                          : 'bg-white text-slate-900 border-[#7dd3fc]'
                      }`}
                    >
                      <p className="font-extrabold text-sm">${smallPrice}</p>
                      <p className="font-bold">Single Ad Status</p>
                      <p className={`text-[10px] ${selectedPackage === 'single_5usd' ? 'text-sky-100' : 'text-slate-600'}`}>
                        1 Unit · Photo or 1–30s Video
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedPackage('pack2_10usd')}
                      className={`p-3 rounded-2xl border text-left space-y-1 transition-all ${
                        selectedPackage === 'pack2_10usd'
                          ? 'bg-[#0284c7] text-white border-[#0284c7] shadow-sm'
                          : 'bg-white text-slate-900 border-[#7dd3fc]'
                      }`}
                    >
                      <p className="font-extrabold text-sm">${largePrice}</p>
                      <p className="font-bold">Two-Ad Pack / 31–60s</p>
                      <p className={`text-[10px] ${selectedPackage === 'pack2_10usd' ? 'text-sky-100' : 'text-slate-600'}`}>
                        2 Units · Two &le;30s Ads (1 credit saved) or One 31–60s Video
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSelectedPackage('unlimited_2m_100usd')}
                      className={`p-3 rounded-2xl border text-left space-y-1 transition-all ${
                        selectedPackage === 'unlimited_2m_100usd'
                          ? 'bg-[#0284c7] text-white border-[#0284c7] shadow-sm'
                          : 'bg-white text-slate-900 border-[#7dd3fc]'
                      }`}
                    >
                      <p className="font-extrabold text-sm">${unlimitedPrice}</p>
                      <p className="font-bold">2 Months Unlimited</p>
                      <p className={`text-[10px] ${selectedPackage === 'unlimited_2m_100usd' ? 'text-sky-100' : 'text-slate-600'}`}>
                        Unlimited Ad Statuses for {unlimitedDays} Days
                      </p>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={studioBusy}
                  onClick={() => void handleRunSafetyAndTierCheck()}
                  className="px-4 py-2.5 rounded-xl bg-white border border-[#7dd3fc] text-[#0369a1] font-bold"
                >
                  Run Pre-Publish Safety Check
                </button>
                <button
                  type="button"
                  disabled={studioBusy || isAdvertiserPermanentlyBanned || isAdvertiserLocked24h}
                  onClick={() => void handleInitiatePublishAd()}
                  className="px-5 py-2.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white font-extrabold flex items-center gap-1.5 shadow-sm"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>
                    {studioBusy
                      ? 'Publishing...'
                      : unlimitedPass?.active ||
                        (unlimitedPass?.adCreditsRemaining ?? 0) >= requiredUnits
                      ? 'Publish Paid Ad Status Now'
                      : `Checkout via Google Play & Publish`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 1-TO-1 CALL NOW / DELIVERY REQUEST MODAL                          */}
      {/* ================================================================= */}
      {requestTargetAd && (
        <div
          className="fixed inset-0 z-[65] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Private 1-to-1 Call and Delivery Request"
        >
          <form
            onSubmit={(e) => void handleSubmitPrivateFulfillmentRequest(e)}
            className="max-w-md w-full rounded-3xl bg-[#e3f3ff]/96 backdrop-blur-2xl border border-[#7dd3fc] p-5 space-y-4 text-xs text-slate-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#7dd3fc]/60 pb-3">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-1.5">
                  <PhoneCall className="w-4 h-4 text-[#0284c7]" />
                  <span>Call Now / Delivery Request</span>
                </h3>
                <p className="text-[11px] text-slate-600">
                  {requestTargetAd.businessName} · {requestTargetAd.title}
                </p>
              </div>
              <button type="button" onClick={() => setRequestTargetAd(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{BUYER_SAFETY_WARNING_TEXT}</span>
            </div>

            <div className="space-y-2">
              <label className="font-bold text-slate-800 block">Fulfillment Mode</label>
              <select
                value={fulfillmentType}
                onChange={(e) => setFulfillmentType(e.target.value as AdFulfillmentType)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
              >
                <option value="deliver_to_location">Deliver to My Location (Pay on Delivery)</option>
                <option value="pickup">Inspect &amp; Pick Up in Person</option>
                <option value="scheduled_delivery">Schedule Delivery Date &amp; Time</option>
                <option value="book_live_class">Book Private Call / Live Session</option>
              </select>
            </div>

            {fulfillmentType === 'scheduled_delivery' && (
              <input
                type="datetime-local"
                value={scheduledDateTime}
                onChange={(e) => setScheduledDateTime(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
              />
            )}

            {fulfillmentType === 'deliver_to_location' && (
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white border border-[#7dd3fc]">
                <span className="text-[11px] text-slate-600 truncate">
                  {buyerLocation?.displayAddress || 'Attach your GPS delivery pin (optional)'}
                </span>
                <button
                  type="button"
                  disabled={requestBusy}
                  onClick={handleCaptureBuyerGpsForDelivery}
                  className="px-2.5 py-1 rounded-lg bg-[#0284c7] text-white font-bold shrink-0"
                >
                  Share GPS Pin
                </button>
              </div>
            )}

            <textarea
              rows={3}
              value={deliveryNote}
              onChange={(e) => setDeliveryNote(e.target.value)}
              placeholder="Delivery address, landmark, or questions for the seller..."
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRequestTargetAd(null)}
                className="px-4 py-2 rounded-xl border border-[#7dd3fc] text-[#0c4a6e] font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={requestBusy}
                className="px-4 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold"
              >
                {requestBusy ? 'Sending...' : 'Send Call / Request ($0 Free)'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* UGC REPORT MODAL (Sexual-Activity Instant Removal + Audit Notice) */}
      {/* ================================================================= */}
      {reportTargetAd && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Report Paid Ad Status"
        >
          <form
            onSubmit={(e) => void handleSubmitUgcReport(e)}
            className="max-w-md w-full rounded-3xl bg-[#e3f3ff]/96 backdrop-blur-2xl border border-[#7dd3fc] p-5 space-y-4 text-xs text-slate-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#7dd3fc]/60 pb-3">
              <h3 className="text-sm font-bold flex items-center gap-1.5 text-rose-700">
                <Flag className="w-4 h-4" />
                <span>Report Paid Ad Status</span>
              </h3>
              <button type="button" onClick={() => setReportTargetAd(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-slate-700">
              Reporting: <strong>{reportTargetAd.businessName}</strong> — {reportTargetAd.title}
            </p>

            <select
              value={reportCategory}
              onChange={(e) => setReportCategory(e.target.value as AdReportCategory)}
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
            >
              {(Object.keys(AD_REPORT_REASON_LABELS) as AdReportCategory[]).map((key) => (
                <option key={key} value={key}>
                  {AD_REPORT_REASON_LABELS[key]}
                </option>
              ))}
            </select>

            <div className="p-3 rounded-xl bg-sky-50 border border-[#7dd3fc] text-[11px] text-[#0c4a6e] space-y-1">
              {reportCategory === 'explicit_adult' ? (
                <p className="font-bold text-rose-700">
                  Zero-Tolerance Rule: Sexual-activity ads are removed immediately. The advertiser receives a 24-hour account lock (1st offense) or permanent full ban (repeat).
                </p>
              ) : (
                <p>
                  <strong>Quality Audit Fairness:</strong> Confirmed fake advertisers receive a permanent ad ban. Confirmed false reports lock the reporter&apos;s account immediately until they explain why they made the mistake.
                </p>
              )}
            </div>

            <textarea
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Provide factual details for Quality Audit..."
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#7dd3fc]"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTargetAd(null)}
                className="px-4 py-2 rounded-xl border border-[#7dd3fc] text-[#0c4a6e] font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reportBusy}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold"
              >
                {reportBusy ? 'Submitting...' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* FALSE-REPORT ACCOUNT LOCK RE-OPEN MODAL                           */}
      {/* ================================================================= */}
      {reopenModalOpen && (
        <div
          className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Re-open Locked Account"
        >
          <form
            onSubmit={(e) => void handleReopenLockedAccount(e)}
            className="max-w-md w-full rounded-3xl bg-[#e3f3ff]/96 backdrop-blur-2xl border border-rose-300 p-5 space-y-4 text-xs text-slate-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-rose-200 pb-3">
              <h3 className="text-sm font-bold text-rose-800 flex items-center gap-1.5">
                <Lock className="w-4 h-4" />
                <span>Account Locked — Re-open Verification</span>
              </h3>
              <button type="button" onClick={() => setReopenModalOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 space-y-1">
              <p className="font-bold">
                {accountLock?.acknowledgementRequiredPrompt || FALSE_REPORT_REOPEN_PROMPT}
              </p>
              <p className="text-[11px]">
                To lift the false-report account lock, please write an honest explanation acknowledging why you submitted a false report and confirming you will follow community reporting rules.
              </p>
            </div>

            <textarea
              rows={4}
              value={reopenText}
              onChange={(e) => setReopenText(e.target.value)}
              placeholder={FALSE_REPORT_REOPEN_PROMPT}
              className="w-full px-3 py-2.5 rounded-xl bg-white border border-[#7dd3fc]"
            />

            {reopenError && (
              <p className="text-rose-700 font-semibold">{reopenError}</p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReopenModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#7dd3fc] text-[#0c4a6e] font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reopenBusy || reopenText.trim().length < 10}
                className="px-4 py-2 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-50 text-white font-bold"
              >
                {reopenBusy ? 'Re-opening...' : 'Submit & Re-open Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* GOOGLE PLAY BILLING CARD CHECKOUT MODAL                           */}
      {/* ================================================================= */}
      <GooglePlayBillingCheckoutModal
        product={checkoutProduct}
        accountLabel={contactEmail.trim() || userEmail || userName}
        onClose={() => {
          setCheckoutProduct(null);
          setCheckoutIntent(null);
        }}
        onSuccess={handleCheckoutSuccess}
      />
    </section>
  );
}
