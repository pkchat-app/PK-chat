import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  Globe,
  Lock,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  ScanFace,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { BRAND_LOGO_URL, COUNTRIES, LANGUAGES } from '../data/constants';
import { usePkChat } from '../context/PkChatContext';
import {
  MultiLayerCountryResult,
  detectMultiLayerCountryContext,
  detectOperatingCountryContext,
  normalizePhoneToE164,
  validatePhoneMatchesOperatingCountry,
} from '../lib/phoneAuth';
import {
  buildEyeVerificationStoragePath,
  fetchRegisteredPhotoProfilesFromSupabase,
  saveProfileToSupabase,
  uploadEyeVerificationPhotoToSupabase,
} from '../lib/supabaseRealtime';
import {
  extractFacePhotoDescriptor,
  loadLocalRegisteredPhotoAccounts,
  matchLivePhotoToRegisteredAccount,
  saveRegisteredPhotoAccountLocally,
  type FacePhotoDescriptor,
} from '../lib/photoFaceMatcher';
import {
  setActiveUserMode,
} from '../lib/subscriptionBilling';
import { detectExplicitSexualContent } from '../lib/securityShield';
import { PK_APP_EXPERIENCE } from '../lib/pkExperienceController';
import {
  isPlaceholderOrHandleDisplayName,
  loadLocalProfileSnapshot,
  resolveWhatsAppStyleDisplayName,
} from '../lib/pkLocalProfile';
import { getPublicPrivacyPolicyUrl } from '../lib/appVersion';
import { GlobalSecurityOverlay } from './GlobalSecurityOverlay';
import { LiveIrisCameraCapture, LiveIrisCaptureResult } from './LiveIrisCameraCapture';
import { SixDigitOtpInput, extractSixDigitCode } from './SixDigitOtpInput';
import { UserAvatar } from './UserAvatar';

type OnboardingMode = 'welcome' | 'new_user' | 'old_user';
// Clean 3-Step New User Flow: Step 1 = Email OTP -> Step 2 = Live Eye Verification & Photo -> Step 3 = Phone Number & Save
type NewUserStep = 1 | 2 | 3;

const OTP_RESEND_SECONDS = 60;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function OnboardingFlow() {
  const {
    activeScreen,
    setActiveScreen,
    selectedCountry,
    setSelectedCountry,
    pendingPhone,
    setPendingPhone,
    supabaseUser,
    sendEmailOtp,
    verifyEmailOtp,
    otpStatusMessage,
    otpError,
    userAccount,
    userProfile,
    linkPhoneForDiscovery,
    completeOnboardingProfile,
    signInMatchedOldUserByPhoto,
    logoutUser,
    globalSecurityState,
  } = usePkChat();

  const isLockedDown = globalSecurityState.status === 'LOCKDOWN';

  const [onboardingMode, setOnboardingMode] = useState<OnboardingMode>(() => {
    try {
      if (window.sessionStorage.getItem('pk_old_user_iris_active') === '1') {
        return 'old_user';
      }
      if (window.sessionStorage.getItem('pk_onboarding_3step_active') === '1') {
        return 'new_user';
      }
    } catch {
      // Safe fallback in restricted iframe storage
    }
    return 'welcome';
  });

  // Clean 3-Step New User Sequence:
  // Step 1: Email Verification (OTP) -> Step 2: Live Eye Verification & Photo -> Step 3: Phone Number & Enter Main App
  const [newUserStep, setNewUserStep] = useState<NewUserStep>(1);

  // Email OTP state (asked ONCE in Step 1 — never repeated)
  const [otpEmail, setOtpEmail] = useState(() => supabaseUser?.email || '');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [recentEmails, setRecentEmails] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('pkchat_recent_emails_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item): item is string => typeof item === 'string' && EMAIL_PATTERN.test(item.trim()))
          .slice(0, 5);
      }
    } catch {
      // Non-fatal
    }
    return [];
  });

  // Live Eye Verification & Beard-Invariant Descriptor (New User Step 2 + Old User Eye Sign-In)
  const [verifiedPhotoCapture, setVerifiedPhotoCapture] = useState<LiveIrisCaptureResult | null>(null);
  const [verifiedEyePhotoPath, setVerifiedEyePhotoPath] = useState<string>('');
  const [verifiedEyePreviewUrl, setVerifiedEyePreviewUrl] = useState<string>('');
  const [verifiedFaceDescriptor, setVerifiedFaceDescriptor] = useState<FacePhotoDescriptor | null>(null);
  const [oldUserPhotoCapture, setOldUserPhotoCapture] = useState<LiveIrisCaptureResult | null>(null);
  const [oldUserPhotoMismatch, setOldUserPhotoMismatch] = useState<string | null>(null);
  const [oldUserVerifying, setOldUserVerifying] = useState(false);
  const [oldUserOtpMode, setOldUserOtpMode] = useState(false);
  const [oldUserEmailInput, setOldUserEmailInput] = useState('');
  const [oldUserOtpSent, setOldUserOtpSent] = useState(false);
  const [oldUserOtpCode, setOldUserOtpCode] = useState('');
  const [oldUserMatchedName, setOldUserMatchedName] = useState<string | null>(null);

  // Multi-layer country detection (IP + GPS + Timezone/Locale) & Anti-Scam Phone Lock
  const fallbackOperatingCountry = React.useMemo(() => detectOperatingCountryContext(), []);
  const [multiCountry, setMultiCountry] = useState<MultiLayerCountryResult | null>(null);
  const [countryDetecting, setCountryDetecting] = useState(false);
  const [phoneLocal, setPhoneLocal] = useState('');

  // Profile & Language fields (WhatsApp-style: never prefilled from Google/email name)
  const [fullName, setFullName] = useState(() => {
    const localSnap = loadLocalProfileSnapshot();
    const candidate = userProfile?.fullName?.trim() || (localSnap.hasCustomName ? localSnap.fullName.trim() : '');
    if (
      candidate &&
      !isPlaceholderOrHandleDisplayName(candidate, supabaseUser?.email, {
        allowConfirmedCustom: Boolean(localSnap.hasCustomName),
      })
    ) {
      return candidate;
    }
    return '';
  });
  const [avatarUrl, setAvatarUrl] = useState(userProfile?.avatarUrl || '');
  const [welcomeLangChoice, setWelcomeLangChoice] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('pk_chat_language');
      if (saved === 'Tanglish' || saved === 'Tanglish (தக் இங்கிலீஷ்)') return 'tanglish';
      if (saved === 'தமிழ்' || saved === 'Tamil') return 'ta';
      if (saved && saved !== 'English') {
        const match = LANGUAGES.find((l) => l.name === saved || l.code === saved);
        if (match) return match.code;
      }
    } catch {
      // Safe fallback
    }
    return PK_APP_EXPERIENCE.defaultLanguage || 'en';
  });
  const [chosenLangCode, setChosenLangCode] = useState<string>(() => {
    const candidate = welcomeLangChoice || 'en';
    return LANGUAGES.some((l) => l.code === candidate && l.supported) ? candidate : 'en';
  });
  const [langSearch, setLangSearch] = useState('');
  const [birthDate, setBirthDate] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem('pk_user_dob') || '';
      return /^\d{4}-\d{2}-\d{2}$/.test(saved) ? saved : '';
    } catch {
      return '';
    }
  });

  const [authBusy, setAuthBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);
  const seededUidRef = useRef<string | null>(null);

  // 60-second resend timer
  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setOtpCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpCooldown]);

  // Seed email cleanly when session hydrates (never auto-fill display name from Google/Email)
  useEffect(() => {
    const uid = supabaseUser?.id || null;
    if (!uid) {
      seededUidRef.current = null;
      return;
    }
    if (seededUidRef.current === uid) return;
    seededUidRef.current = uid;
    const activeEmail = supabaseUser?.email || '';
    if (activeEmail) {
      setOtpEmail((prev) => prev || activeEmail);
    }
    const localSnap = loadLocalProfileSnapshot();
    const savedCustom =
      localSnap.uid === uid &&
      localSnap.hasCustomName &&
      !isPlaceholderOrHandleDisplayName(localSnap.fullName, activeEmail, { allowConfirmedCustom: true })
        ? localSnap.fullName.trim()
        : '';
    if (savedCustom) {
      setFullName((prev) => prev || savedCustom);
    }
  }, [supabaseUser]);

  const rememberRecentEmail = (validEmail: string) => {
    const clean = validEmail.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(clean)) return;
    setRecentEmails((prev) => {
      const next = [clean, ...prev.filter((item) => item.toLowerCase() !== clean)].slice(0, 5);
      try {
        window.localStorage.setItem('pkchat_recent_emails_v1', JSON.stringify(next));
      } catch {
        // Non-fatal
      }
      return next;
    });
  };

  const runMultiLayerCountryDetection = useCallback(
    async (requestGps = true) => {
      setCountryDetecting(true);
      try {
        const result = await detectMultiLayerCountryContext({ requestGps });
        setMultiCountry(result);
        const match = COUNTRIES.find((c) => c.code === result.countryCode);
        if (match) {
          setSelectedCountry(match);
        }
      } finally {
        setCountryDetecting(false);
      }
    },
    [setSelectedCountry]
  );

  // Automatically detect multi-layer country when entering Step 3 (Phone) or phone_register
  useEffect(() => {
    if (
      (onboardingMode === 'new_user' && newUserStep === 3) ||
      activeScreen === 'phone_register'
    ) {
      void runMultiLayerCountryDetection(true);
    }
  }, [onboardingMode, newUserStep, activeScreen, runMultiLayerCountryDetection]);

  const resolveLanguagePayload = (choice: string): { code: string; name: string } => {
    const found = LANGUAGES.find((l) => l.code === choice && l.supported);
    if (found) return { code: found.code, name: found.name };
    return { code: 'en', name: 'English' };
  };

  const computeAgeFromDob = (dobStr: string): number | null => {
    if (!dobStr) return null;
    const parsed = new Date(dobStr);
    if (Number.isNaN(parsed.getTime())) return null;
    const now = new Date();
    let age = now.getFullYear() - parsed.getFullYear();
    const monthDiff = now.getMonth() - parsed.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < parsed.getDate())) {
      age -= 1;
    }
    return age;
  };

  // ============================================================================
  // Entry Screen Actions (Step 1: New User vs Old User)
  // ============================================================================
  const handleStartNewUserFlow = () => {
    setLocalError(null);
    setLocalSuccess(null);
    setOldUserPhotoMismatch(null);
    setOtpSent(false);
    setOtpCode('');
    setVerifiedPhotoCapture(null);
    setVerifiedEyePhotoPath('');
    setVerifiedEyePreviewUrl('');
    setVerifiedFaceDescriptor(null);
    try {
      window.sessionStorage.setItem('pk_onboarding_3step_active', '1');
      window.sessionStorage.removeItem('pk_old_user_iris_active');
      window.localStorage.setItem('pk_welcome_agreed', '1');
    } catch {
      // Non-fatal
    }
    setOnboardingMode('new_user');
    setNewUserStep(1);
    if (activeScreen === 'splash') {
      setActiveScreen('welcome');
    }
  };

  const handleStartOldUserFlow = () => {
    setLocalError(null);
    setLocalSuccess(null);
    setOldUserPhotoCapture(null);
    setOldUserPhotoMismatch(null);
    try {
      window.sessionStorage.setItem('pk_old_user_iris_active', '1');
      window.sessionStorage.removeItem('pk_onboarding_3step_active');
      window.localStorage.setItem('pk_welcome_agreed', '1');
    } catch {
      // Non-fatal
    }
    setOnboardingMode('old_user');
    if (activeScreen === 'splash') {
      setActiveScreen('welcome');
    }
  };

  const handleBackToWelcome = () => {
    setLocalError(null);
    setLocalSuccess(null);
    setOldUserPhotoMismatch(null);
    try {
      window.sessionStorage.removeItem('pk_onboarding_3step_active');
      window.sessionStorage.removeItem('pk_old_user_iris_active');
    } catch {
      // Non-fatal
    }
    setOnboardingMode('welcome');
  };

  // ============================================================================
  // New User Step 2: Single Email OTP (Repeated Emails Work with Zero Errors)
  // ============================================================================
  const requestSingleEmailOtp = async (emailRaw: string) => {
    setLocalError(null);
    setLocalSuccess(null);
    const cleanEmail = emailRaw.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(cleanEmail)) {
      setLocalError('Please enter a valid email address (e.g., name@gmail.com).');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await sendEmailOtp(cleanEmail);
      if (!res.ok) {
        setLocalError(res.error || 'Unable to send 6-digit verification code.');
        return;
      }
      rememberRecentEmail(res.email);
      setOtpCooldown(OTP_RESEND_SECONDS);
      setOtpCode('');
      setOtpSent(true);
      setLocalSuccess(
        `6-digit code sent to ${res.email}. Check for Subject: "PK Chat - Your 6-Digit Verification Code".`
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifySingleOtp = async (codeOverride?: string) => {
    const cleanCode = extractSixDigitCode(codeOverride ?? otpCode);
    const cleanEmail = otpEmail.trim().toLowerCase();
    if (cleanCode.length !== 6) {
      setLocalError('Enter the complete 6-digit verification code from your email.');
      return;
    }
    setLocalError(null);
    setLocalSuccess(null);
    setAuthBusy(true);
    try {
      const res = await verifyEmailOtp({
        email: cleanEmail,
        token: cleanCode,
        fullName: fullName.trim() || undefined,
        enterChatsImmediately: false,
      });
      if (!res.ok) {
        setLocalError(res.error || 'Invalid or expired 6-digit OTP code.');
        return;
      }
      rememberRecentEmail(cleanEmail);
      setLocalSuccess('Email verified! Proceed to Step 2: Live Eye Verification.');
      setNewUserStep(2);
    } finally {
      setAuthBusy(false);
    }
  };

  // ============================================================================
  // New User Step 2: Live Eye Verification & Photo Upload to Supabase Storage
  // ============================================================================
  const handleConfirmSinglePhoto = async (capture: LiveIrisCaptureResult) => {
    setLocalError(null);
    setLocalSuccess(null);
    if (!capture.dataUrl || capture.bypassedForTesting) {
      setLocalError('Live camera eye verification and photo capture are required.');
      return;
    }
    if (capture.eyeLivenessVerified === false) {
      setLocalError('Please blink or move your eyes naturally in front of the live camera before capturing.');
      return;
    }
    setAuthBusy(true);
    try {
      setVerifiedPhotoCapture(capture);
      let descriptor: FacePhotoDescriptor | null = null;
      let storedPhotoUrl = capture.dataUrl;

      if (capture.dataUrl) {
        descriptor = await extractFacePhotoDescriptor(capture.dataUrl, capture.capturedAtIso);
        setVerifiedFaceDescriptor(descriptor);

        const activeUid = supabaseUser?.id || '';
        const cleanEmail = (otpEmail || supabaseUser?.email || '')
          .trim()
          .toLowerCase();
        const resolvedName = resolveWhatsAppStyleDisplayName({
          explicitName: fullName,
          phoneNumber: userAccount?.phoneNumber || pendingPhone,
          email: cleanEmail,
        }).displayName;
        const nowIso = new Date().toISOString();

        if (activeUid) {
          // Upload verified live eye photo strictly to private Supabase Storage bucket (`eye-verification/<uid>/eye.jpg`)
          const uploaded = await uploadEyeVerificationPhotoToSupabase({
            uid: activeUid,
            dataUrl: capture.dataUrl,
          }).catch(() => null);
          const eyeStoragePath = uploaded?.storagePath || buildEyeVerificationStoragePath(activeUid);
          setVerifiedEyePhotoPath(eyeStoragePath);
          if (uploaded?.signedUrl) {
            storedPhotoUrl = uploaded.signedUrl;
            setVerifiedEyePreviewUrl(uploaded.signedUrl);
          }

          setAvatarUrl(storedPhotoUrl);

          saveRegisteredPhotoAccountLocally({
            uid: activeUid,
            displayName: resolvedName,
            email: cleanEmail || undefined,
            avatarUrl: storedPhotoUrl,
            faceDescriptor: descriptor,
            country: selectedCountry.name,
            dialCode: selectedCountry.dialCode,
            updatedAtIso: nowIso,
          });

          await saveProfileToSupabase({
            uid: activeUid,
            displayName: resolvedName,
            email: cleanEmail || undefined,
            irisVerified: true,
            eyeVerified: true,
            eyePhotoUrl: eyeStoragePath,
            eyeDescriptor: descriptor ? (descriptor as unknown as Record<string, unknown>) : undefined,
            photoVerifiedAtIso: capture.capturedAtIso || nowIso,
            verificationMetadata: {
              flow: 'new_user_3step',
              eyeVerified: true,
              eyeBlinkDetected: Boolean(capture.eyeBlinkDetected),
              eyeMotionDetected: Boolean(capture.eyeMotionDetected),
              beardInvariant: true,
              cameraFacing: capture.cameraFacing,
              capturedAt: capture.capturedAtIso || nowIso,
            },
            lastSeenIso: nowIso,
          });
        } else {
          setAvatarUrl(storedPhotoUrl);
        }
      }

      setLocalSuccess('Eye verification saved to Supabase! Proceed to Step 3: Phone Number.');
      setNewUserStep(3);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Unable to save eye verification photo right now. Please try again.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  // ============================================================================
  // New User Step 4: Save Phone Number & Enter PK Chat Account Directly
  // ============================================================================
  const handleStep4SavePhoneAndEnterChat = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setLocalSuccess(null);

    const trimmedName = fullName.trim();
    if (trimmedName) {
      const safety = detectExplicitSexualContent(trimmedName);
      if (!safety.safe) {
        setLocalError(
          safety.blockedReason || 'Profile name blocked by PK Chat Safety Shield.'
        );
        return;
      }
    }

    const check = validatePhoneMatchesOperatingCountry({
      rawPhone: phoneLocal,
      selectedCountryCode: selectedCountry.code,
      selectedDialCode: selectedCountry.dialCode,
      operatingContext: fallbackOperatingCountry,
      multiLayerContext: multiCountry,
    });

    if (!check.valid) {
      setLocalError(
        check.reason ||
          `Phone number must match your detected country (${selectedCountry.name} ${selectedCountry.dialCode}).`
      );
      return;
    }

    setAuthBusy(true);
    try {
      const e164 = check.e164;
      setPendingPhone(e164);

      const { code: langCode, name: langName } = resolveLanguagePayload(welcomeLangChoice);
      const cleanEmail = (otpEmail || supabaseUser?.email || '')
        .trim()
        .toLowerCase();
      const finalName = resolveWhatsAppStyleDisplayName({
        explicitName: trimmedName,
        phoneNumber: e164,
        email: cleanEmail,
      }).displayName;
      const activeUid = supabaseUser?.id || '';
      const detectedCountryName = multiCountry?.countryName || selectedCountry.name;
      const nowIso = new Date().toISOString();
      const isCameraBypassed = Boolean(verifiedPhotoCapture?.bypassedForTesting);
      const resolvedAvatarUrl =
        verifiedEyePreviewUrl || verifiedPhotoCapture?.dataUrl || avatarUrl || userProfile?.avatarUrl || '';
      const resolvedEyePath =
        verifiedEyePhotoPath || (activeUid ? buildEyeVerificationStoragePath(activeUid) : '');

      setActiveUserMode('general', activeUid || undefined);

      let finalDescriptor = verifiedFaceDescriptor;
      if (!finalDescriptor && verifiedPhotoCapture?.dataUrl && !isCameraBypassed) {
        finalDescriptor = await extractFacePhotoDescriptor(verifiedPhotoCapture.dataUrl, nowIso);
      }

      if (activeUid && (resolvedAvatarUrl || finalDescriptor)) {
        saveRegisteredPhotoAccountLocally({
          uid: activeUid,
          displayName: finalName,
          email: cleanEmail || undefined,
          phoneNumber: e164,
          phoneCountryCode: selectedCountry.dialCode,
          country: selectedCountry.name,
          dialCode: selectedCountry.dialCode,
          preferredLanguage: langCode,
          preferredLanguageName: langName,
          avatarUrl: resolvedAvatarUrl || undefined,
          faceDescriptor: finalDescriptor,
          updatedAtIso: nowIso,
        });
      }

      if (supabaseUser) {
        await linkPhoneForDiscovery(e164, true, selectedCountry.dialCode).catch(() => {});
      }

      await completeOnboardingProfile({
        fullName: trimmedName,
        avatarUrl: resolvedAvatarUrl,
        country: selectedCountry,
        preferredLanguageCode: langCode,
        preferredLanguageName: langName,
        trusted: true,
        phoneNumber: e164,
        phoneCountryCode: selectedCountry.dialCode,
        detectedCountry: detectedCountryName,
        dateOfBirth: /^\d{4}-\d{2}-\d{2}$/.test(birthDate) ? birthDate : undefined,
        irisVerified: !isCameraBypassed && Boolean(resolvedAvatarUrl),
        eyeVerified: !isCameraBypassed && Boolean(resolvedAvatarUrl),
        eyePhotoUrl: !isCameraBypassed ? resolvedEyePath || undefined : undefined,
        eyeDescriptor: finalDescriptor ? (finalDescriptor as unknown as Record<string, unknown>) : null,
        photoVerifiedAtIso:
          !isCameraBypassed && resolvedAvatarUrl
            ? verifiedPhotoCapture?.capturedAtIso || nowIso
            : undefined,
        verificationMetadata: {
          flow: 'new_user_3step',
          stepCompleted: 3,
          emailOtpVerifications: 1,
          eyeVerified: !isCameraBypassed && Boolean(resolvedAvatarUrl),
          eyeBlinkDetected: Boolean(verifiedPhotoCapture?.eyeBlinkDetected),
          eyeMotionDetected: Boolean(verifiedPhotoCapture?.eyeMotionDetected),
          beardInvariant: true,
          cameraFacing: verifiedPhotoCapture?.cameraFacing || 'user',
          detectedCountry: detectedCountryName,
          detectedCountryCode: multiCountry?.countryCode || selectedCountry.code,
          detectionPrimarySource: multiCountry?.primarySource || fallbackOperatingCountry.source,
          vpnOrMismatchDetected: false,
          verifiedAt: nowIso,
        },
        allowPhoneDiscovery: true,
        userMode: 'general',
        allowLocalFallback: true,
      });

      setLocalSuccess('Account created! Opening PK Chat...');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to save phone number.');
    } finally {
      setAuthBusy(false);
    }
  };

  // ============================================================================
  // Old User Path: Instant Photo-Only Verification on Any Phone (Zero OTP / Phone)
  // ============================================================================
  const handleOldUserPhotoVerifyAndSignIn = async (capture: LiveIrisCaptureResult) => {
    setOldUserPhotoCapture(capture);
    setOldUserPhotoMismatch(null);
    setLocalError(null);
    setLocalSuccess(null);

    if (!capture.dataUrl || capture.bypassedForTesting) {
      setOldUserPhotoMismatch(
        'Live photo capture is strictly required for Old User sign-in and cannot be bypassed.'
      );
      return;
    }

    setOldUserVerifying(true);
    setAuthBusy(true);
    try {
      // Load registered photo profiles from Supabase (works across ANY phone) + local fast vault
      const [remoteProfiles, localProfiles] = await Promise.all([
        fetchRegisteredPhotoProfilesFromSupabase().catch(() => []),
        Promise.resolve(loadLocalRegisteredPhotoAccounts()),
      ]);

      const matchResult = await matchLivePhotoToRegisteredAccount(capture.dataUrl, [
        ...remoteProfiles,
        ...localProfiles,
      ]);

      if (!matchResult.matched || !matchResult.account) {
        setOldUserPhotoMismatch(
          matchResult.reason ||
            'Photo did not match any registered PK Chat account. Please retake your live photo clearly or register via New User.'
        );
        return;
      }

      const signInRes = await signInMatchedOldUserByPhoto(matchResult.account, capture.dataUrl);
      if (signInRes.requiresEmailOtp) {
        setOldUserMatchedName(signInRes.matchedName || matchResult.account.displayName || null);
        if (signInRes.email) {
          setOldUserEmailInput(signInRes.email);
        }
        setOldUserOtpMode(true);
        setOldUserOtpSent(Boolean(signInRes.email && !signInRes.error));
        if (signInRes.error) {
          setLocalError(signInRes.error);
        } else {
          setLocalSuccess(
            `Photo matched for ${matchResult.account.displayName}! Enter the 6-digit code sent to ${signInRes.email} to activate secure cloud sync on this device.`
          );
        }
        return;
      }

      setLocalSuccess(
        `Photo verified for ${matchResult.account.displayName}! Opening your PK Chat account...`
      );
    } catch (err) {
      setOldUserPhotoMismatch(
        err instanceof Error
          ? err.message
          : 'Unable to verify photo against registered accounts right now. Please try again.'
      );
    } finally {
      setOldUserVerifying(false);
      setAuthBusy(false);
    }
  };

  const handleOldUserSendEmailOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanEmail = oldUserEmailInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setLocalError('Please enter the email address registered with your PK Chat account.');
      return;
    }
    setLocalError(null);
    setLocalSuccess(null);
    setAuthBusy(true);
    try {
      const res = await sendEmailOtp(cleanEmail);
      if (!res.ok) {
        setLocalError(res.error || 'Unable to send sign-in OTP right now. Please retry.');
        return;
      }
      setOldUserOtpSent(true);
      setLocalSuccess(`6-digit sign-in code sent to ${cleanEmail}. Enter it below to open your account.`);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleOldUserVerifyEmailOtp = async (overrideCode?: string) => {
    const cleanEmail = oldUserEmailInput.trim().toLowerCase();
    const cleanCode = (overrideCode ?? oldUserOtpCode).replace(/\D/g, '').slice(0, 6);
    if (cleanCode.length !== 6) {
      setLocalError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setLocalError(null);
    setLocalSuccess(null);
    setAuthBusy(true);
    try {
      const res = await verifyEmailOtp({
        email: cleanEmail,
        token: cleanCode,
        mode: 'old_user',
      });
      if (!res.ok) {
        setLocalError(res.error || 'Verification code did not match. Please check your inbox and retry.');
        return;
      }
      setLocalSuccess('Account authenticated with secure cloud session! Opening PK Chat...');
    } finally {
      setAuthBusy(false);
    }
  };

  const formattedE164Preview = phoneLocal.trim()
    ? normalizePhoneToE164(phoneLocal, selectedCountry.dialCode)
    : '';

  const filteredLanguages = LANGUAGES.filter(
    (l) =>
      l.name.toLowerCase().includes(langSearch.toLowerCase()) ||
      l.nativeName.toLowerCase().includes(langSearch.toLowerCase()) ||
      l.code.toLowerCase().includes(langSearch.toLowerCase())
  );

  // ============================================================================
  // SCREEN A: Clean Minimal Welcome Screen — "Welcome PK Chat" + ONLY 2 Buttons
  // ============================================================================
  if (
    activeScreen === 'splash' ||
    (activeScreen === 'welcome' && onboardingMode === 'welcome')
  ) {
    return (
      <div
        data-pk-welcome-screen="true"
        className="min-h-[100dvh] flex flex-col items-center justify-between bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff] px-5 py-8 sm:py-10"
      >
        <GlobalSecurityOverlay />

        <div className="h-4" aria-hidden="true" />

        {/* Minimal Classic Blue Frosted-Glass Welcome Card */}
        <div className="my-auto w-full max-w-sm rounded-3xl p-8 sm:p-10 bg-white/78 backdrop-blur-2xl border border-white/95 shadow-[0_24px_56px_rgba(11,87,208,0.16)] flex flex-col items-center text-center">
          <div className="relative mb-6">
            <div
              className="absolute -inset-2.5 rounded-full bg-gradient-to-tr from-[#0B57D0]/30 via-[#38bdf8]/35 to-[#1d4ed8]/25 blur-xl"
              aria-hidden="true"
            />
            <div className="relative w-24 h-24 sm:w-28 sm:h-28 aspect-square rounded-[22px] overflow-hidden bg-black shadow-[0_10px_28px_rgba(11,87,208,0.32)]">
              <img
                src={BRAND_LOGO_URL}
                alt="PK Chat logo"
                className="w-full h-full object-contain"
                referrerPolicy="no-referrer"
              />
            </div>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
            Welcome PK Chat
          </h1>

          {isLockedDown && (
            <div className="mt-4 w-full p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
              Emergency Security Lockdown is active. Sign-ins are temporarily paused.
            </div>
          )}

          {/* Strictly TWO Vertically Stacked Buttons: 1) New User, 2) Old User */}
          <div className="mt-8 w-full flex flex-col gap-3.5">
            <button
              id="pk-welcome-new-user-btn"
              type="button"
              disabled={isLockedDown}
              onClick={handleStartNewUserFlow}
              className="w-full min-h-[52px] px-5 py-3.5 rounded-2xl bg-[#0B57D0] hover:bg-[#0842A0] active:scale-[0.99] disabled:opacity-55 text-white text-base font-bold transition-all shadow-[0_8px_20px_rgba(11,87,208,0.28)] flex items-center justify-center gap-2"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>New User</span>
            </button>

            <button
              id="pk-welcome-old-user-btn"
              type="button"
              disabled={isLockedDown}
              onClick={handleStartOldUserFlow}
              className="w-full min-h-[52px] px-5 py-3.5 rounded-2xl bg-[#eef6ff]/95 hover:bg-[#dbeafe] active:scale-[0.99] disabled:opacity-55 border border-[#0B57D0]/35 text-[#0B57D0] text-base font-bold transition-all flex items-center justify-center gap-2"
            >
              <UserCheck className="w-4 h-4 shrink-0" />
              <span>Old User</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col items-center gap-1.5 text-center">
          <a
            href={getPublicPrivacyPolicyUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-semibold text-[#0B57D0] hover:underline"
          >
            Privacy Policy · Data Safety
          </a>
          <p className="text-[11px] font-medium text-slate-500 text-center" translate="no">
            — PRASANTH KERANSIYA
          </p>
        </div>
      </div>
    );
  }

  // ============================================================================
  // SCREEN B: Old User — Mandatory Live Eye Verification + Alternative Email Login
  // ============================================================================
  if (activeScreen === 'welcome' && onboardingMode === 'old_user') {
    return (
      <div className="min-h-[100dvh] flex flex-col bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff]">
        <GlobalSecurityOverlay />

        <header className="w-full bg-[#0B57D0]/95 backdrop-blur-xl text-white px-5 py-3.5 flex items-center justify-between border-b border-white/20">
          <button
            type="button"
            onClick={handleBackToWelcome}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          <div className="flex items-center gap-2">
            <ScanFace className="w-4 h-4 text-sky-200" />
            <span className="text-sm font-bold">Old User · Eye Verification</span>
          </div>
          <span className="w-16" aria-hidden="true" />
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-lg rounded-3xl bg-white/82 backdrop-blur-2xl border border-white/90 shadow-[0_22px_50px_rgba(11,87,208,0.16)] p-5 sm:p-7 space-y-5">
            {!oldUserOtpMode ? (
              <>
                <LiveIrisCameraCapture
                  title="Live Eye Verification"
                  subtitle="Look at the camera and blink or gently move your eyes to sign in. Eye-region verification works accurately even with beard changes."
                  autoStart
                  allowTestingSkip={false}
                  requireEyeLiveness
                  capturedPreviewUrl={oldUserPhotoCapture?.dataUrl || ''}
                  confirmLabel={
                    oldUserVerifying ? 'Verifying Eye Pattern...' : 'Verify Eyes & Sign In'
                  }
                  busy={authBusy || oldUserVerifying}
                  onCaptured={(res) => {
                    setOldUserPhotoCapture(res);
                    setOldUserPhotoMismatch(null);
                    setLocalError(null);
                  }}
                  onConfirm={(res) => void handleOldUserPhotoVerifyAndSignIn(res)}
                />

                <div className="pt-2 border-t border-[#bfdbfe]/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <p className="text-xs text-slate-600">
                    Prefer Email Login? Sign in with your registered email.
                  </p>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => {
                      setOldUserOtpMode(true);
                      setOldUserPhotoMismatch(null);
                      setLocalError(null);
                      setLocalSuccess(null);
                    }}
                    className="shrink-0 min-h-[40px] px-4 py-2 rounded-xl bg-[#eef6ff] hover:bg-[#dbeafe] border border-[#93c5fd] text-[#0B57D0] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Email Login</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Mail className="w-5 h-5 text-[#0B57D0]" />
                      <span>
                        {oldUserMatchedName
                          ? `Email Login · ${oldUserMatchedName}`
                          : 'Old User · Email Login'}
                      </span>
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                      Enter your registered email address to receive a 6-digit login code.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => {
                      setOldUserOtpMode(false);
                      setOldUserOtpSent(false);
                      setOldUserOtpCode('');
                      setLocalError(null);
                    }}
                    className="text-xs font-bold text-[#0B57D0] hover:underline shrink-0"
                  >
                    Use Eye Verify
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (oldUserOtpSent) {
                      void handleOldUserVerifyEmailOtp();
                    } else {
                      void handleOldUserSendEmailOtp();
                    }
                  }}
                  className="rounded-2xl bg-[#f4faff]/90 border border-[#bfdbfe] p-4 space-y-3.5"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="pk-old-user-email"
                      className="block text-[11px] font-bold text-[#0B57D0]"
                    >
                      Registered Email Address
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="pk-old-user-email"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        required
                        value={oldUserEmailInput}
                        onChange={(e) => setOldUserEmailInput(e.target.value)}
                        disabled={authBusy || oldUserOtpSent}
                        placeholder="yourname@gmail.com"
                        className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-white border border-[#93c5fd] text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
                      />
                      {!oldUserOtpSent ? (
                        <button
                          type="submit"
                          disabled={authBusy}
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-xs font-bold shrink-0"
                        >
                          {authBusy ? 'Sending...' : 'Send Code'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={() => {
                            setOldUserOtpSent(false);
                            setOldUserOtpCode('');
                          }}
                          className="min-h-[42px] px-3 py-2 rounded-xl bg-white border border-[#93c5fd] text-[#0B57D0] text-xs font-bold shrink-0"
                        >
                          Change
                        </button>
                      )}
                    </div>
                  </div>

                  {oldUserOtpSent && (
                    <div className="space-y-3 pt-1">
                      <SixDigitOtpInput
                        value={oldUserOtpCode}
                        disabled={authBusy}
                        onChange={(val) => {
                          setOldUserOtpCode(val);
                          if (val.replace(/\D/g, '').length === 6) {
                            void handleOldUserVerifyEmailOtp(val);
                          }
                        }}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={() => void handleOldUserSendEmailOtp()}
                          className="text-xs font-semibold text-[#0B57D0] hover:underline"
                        >
                          Resend 6-digit code
                        </button>
                        <button
                          type="submit"
                          disabled={authBusy || oldUserOtpCode.replace(/\D/g, '').length !== 6}
                          className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-xs font-bold"
                        >
                          {authBusy ? 'Verifying...' : 'Sign In'}
                        </button>
                      </div>
                    </div>
                  )}
                </form>
              </div>
            )}

            {localSuccess && !oldUserPhotoMismatch && !localError && (
              <div
                role="status"
                className="p-3.5 rounded-xl bg-[#eef6ff] border border-[#93c5fd] text-xs font-semibold text-[#0B57D0] flex items-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{localSuccess}</span>
              </div>
            )}

            {(oldUserPhotoMismatch || localError) && (
              <div
                role="alert"
                className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-xs text-rose-900 space-y-3"
              >
                <div className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <p className="font-semibold leading-relaxed">
                    {oldUserPhotoMismatch || localError}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleStartNewUserFlow}
                    className="min-h-[38px] px-4 py-2 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] text-white text-xs font-bold flex items-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Register as New User</span>
                  </button>
                  {!oldUserOtpMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setOldUserOtpMode(true);
                        setOldUserPhotoMismatch(null);
                        setLocalError(null);
                      }}
                      className="min-h-[38px] px-4 py-2 rounded-xl bg-white border border-[#93c5fd] text-[#0B57D0] hover:bg-[#eef6ff] text-xs font-bold flex items-center gap-1.5"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Try Email Login</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    );
  }

  // ============================================================================
  // SCREEN C: New User Clean 3-Step Flow
  // Step 1: Email OTP -> Step 2: Live Eye Verification & Photo -> Step 3: Phone Number & Enter Main App
  // ============================================================================
  if (activeScreen === 'welcome' && onboardingMode === 'new_user') {
    return (
      <div className="min-h-[100dvh] flex flex-col bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff]">
        <GlobalSecurityOverlay />

        {/* Clean Classic Blue Header — Step 1 of 3 -> Step 2 of 3 -> Step 3 of 3 */}
        <header className="w-full bg-[#0B57D0]/95 backdrop-blur-2xl text-white px-5 py-3.5 flex items-center justify-between gap-3 border-b border-white/20">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (newUserStep === 1) {
                  handleBackToWelcome();
                } else if (newUserStep === 2) {
                  setNewUserStep(1);
                } else {
                  setNewUserStep(2);
                }
              }}
              className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1"
              aria-label="Go Back"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Back</span>
            </button>
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 aspect-square rounded-lg overflow-hidden bg-black shrink-0">
                <img
                  src={BRAND_LOGO_URL}
                  alt="PK Chat"
                  className="w-full h-full object-contain"
                  referrerPolicy="no-referrer"
                />
              </span>
              <div>
                <span className="text-sm font-bold block leading-none">PK Chat</span>
                <span className="text-[10px] text-sky-100">
                  New User · Step {newUserStep} of 3
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5" aria-label={`Step ${newUserStep} of 3`}>
            {([1, 2, 3] as const).map((stepNum) => (
              <span
                key={stepNum}
                className={`h-1.5 rounded-full transition-all ${
                  newUserStep >= stepNum ? 'w-6 bg-white' : 'w-3 bg-white/35'
                }`}
              />
            ))}
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-xl rounded-3xl bg-white/82 backdrop-blur-2xl border border-white/90 shadow-[0_24px_56px_rgba(11,87,208,0.16)] p-5 sm:p-7 space-y-5">
            {/* ============================================================
                STEP 1 of 3: Email Verification (OTP)
               ============================================================ */}
            {newUserStep === 1 && (
              <div className="space-y-4">
                <div className="space-y-1">
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <Mail className="w-5 h-5 text-[#0B57D0]" />
                    <span>Step 1 · Email Verification</span>
                  </h2>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Enter your email address to receive a 6-digit verification code.
                  </p>
                </div>

                <form
                  autoComplete="on"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (otpSent) {
                      void handleVerifySingleOtp();
                    } else {
                      void requestSingleEmailOtp(otpEmail);
                    }
                  }}
                  className="rounded-2xl bg-[#f4faff]/90 border border-[#bfdbfe] p-4 space-y-3.5"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="pk-new-user-email"
                      className="block text-[11px] font-bold text-[#0B57D0]"
                    >
                      Email Address
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="pk-new-user-email"
                        name="email"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="send"
                        required
                        value={otpEmail}
                        onChange={(e) => setOtpEmail(e.target.value)}
                        disabled={authBusy || isLockedDown || otpSent}
                        placeholder="yourname@gmail.com"
                        className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-[#93c5fd] text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0B57D0] disabled:bg-slate-100"
                      />
                      {!otpSent && (
                        <button
                          type="submit"
                          disabled={authBusy || isLockedDown || !otpEmail.trim()}
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-xs font-bold whitespace-nowrap shadow-xs"
                        >
                          {authBusy ? 'Sending...' : 'Send OTP'}
                        </button>
                      )}
                    </div>

                    {!otpSent && recentEmails.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[10px] font-semibold text-slate-500">Recent:</span>
                        {recentEmails.map((addr) => (
                          <button
                            key={addr}
                            type="button"
                            onClick={() => {
                              setOtpEmail(addr);
                              setLocalError(null);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                              otpEmail.trim().toLowerCase() === addr
                                ? 'bg-[#0B57D0] border-[#0B57D0] text-white'
                                : 'bg-white border-[#93c5fd] text-[#0B57D0] hover:bg-[#dbeafe]'
                            }`}
                          >
                            {addr}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {otpSent && (
                    <div className="space-y-3.5 pt-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-[#0B57D0]">
                          Enter 6-Digit Verification Code
                        </span>
                        <button
                          type="button"
                          disabled={authBusy || otpCooldown > 0}
                          onClick={() => void requestSingleEmailOtp(otpEmail)}
                          className="text-[11px] font-bold text-[#0B57D0] hover:underline disabled:opacity-50"
                        >
                          {otpCooldown > 0 ? `Resend in ${otpCooldown}s` : 'Resend Code'}
                        </button>
                      </div>

                      <SixDigitOtpInput
                        idPrefix="pk-new-otp"
                        value={otpCode}
                        onChange={setOtpCode}
                        onComplete={(code) => void handleVerifySingleOtp(code)}
                        disabled={authBusy || isLockedDown}
                      />

                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={authBusy || isLockedDown || otpCode.length !== 6}
                          className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm"
                        >
                          <Lock className="w-4 h-4" />
                          <span>{authBusy ? 'Verifying...' : 'Verify & Continue'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOtpSent(false);
                            setOtpCode('');
                            setLocalError(null);
                          }}
                          className="min-h-[46px] px-3 rounded-xl bg-white border border-[#93c5fd] text-xs font-semibold text-slate-700 hover:bg-[#eef6ff]"
                        >
                          Change
                        </button>
                      </div>
                    </div>
                  )}
                </form>
              </div>
            )}

            {/* ============================================================
                STEP 2 of 3: Live Eye Verification & Photo Capture (Supabase Storage)
               ============================================================ */}
            {newUserStep === 2 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B57D0]">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Email Verified: {otpEmail || supabaseUser?.email}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void logoutUser();
                      setNewUserStep(1);
                      setOtpSent(false);
                      setOtpCode('');
                    }}
                    className="font-semibold text-[#0B57D0] hover:underline"
                  >
                    Switch Email
                  </button>
                </div>

                <LiveIrisCameraCapture
                  title="Step 2 · Live Eye Verification"
                  subtitle="Look at the live camera and blink or gently move your eyes. Your verified photo is saved securely to Supabase so you can sign in anytime via Old User."
                  autoStart
                  allowTestingSkip={false}
                  requireEyeLiveness
                  capturedPreviewUrl={verifiedPhotoCapture?.dataUrl || ''}
                  confirmLabel="Save Photo & Continue"
                  busy={authBusy}
                  onCaptured={(res) => setVerifiedPhotoCapture(res)}
                  onConfirm={(res) => void handleConfirmSinglePhoto(res)}
                />
              </div>
            )}

            {/* ============================================================
                STEP 3 of 3: Phone Number Entry & Save -> Open Main App
               ============================================================ */}
            {newUserStep === 3 && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                      <Phone className="w-5 h-5 text-[#0B57D0]" />
                      <span>Step 3 · Phone Number</span>
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Enter your phone number and save to open PK Chat directly.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={countryDetecting}
                    onClick={() => void runMultiLayerCountryDetection(true)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#eef6ff] border border-[#93c5fd] text-[#0B57D0] text-[11px] font-bold flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${countryDetecting ? 'animate-spin' : ''}`} />
                    <span>{countryDetecting ? 'Checking...' : 'Re-Check Location'}</span>
                  </button>
                </div>

                {/* Multi-Layer Country Detection Summary */}
                <div
                  className={`rounded-2xl p-3.5 border text-xs space-y-2 ${
                    multiCountry?.vpnOrMismatchDetected
                      ? 'bg-rose-50 border-rose-300 text-rose-900'
                      : 'bg-[#f4faff] border-[#93c5fd] text-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold flex items-center gap-1.5 text-[#0B57D0]">
                      {multiCountry?.vpnOrMismatchDetected ? (
                        <ShieldAlert className="w-4 h-4 text-rose-600" />
                      ) : (
                        <MapPin className="w-4 h-4 text-[#0B57D0]" />
                      )}
                      <span>
                        {countryDetecting
                          ? 'Detecting real country across IP, GPS & Timezone...'
                          : `Detected Country: ${multiCountry?.countryName || fallbackOperatingCountry.countryName} (${multiCountry?.dialCode || fallbackOperatingCountry.dialCode})`}
                      </span>
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      {multiCountry?.primarySource || fallbackOperatingCountry.source}
                    </span>
                  </div>

                  {multiCountry?.vpnOrMismatchDetected && (
                    <p className="text-xs font-semibold text-rose-700 leading-relaxed">
                      {multiCountry.mismatchReason}
                    </p>
                  )}
                </div>

                <form onSubmit={handleStep4SavePhoneAndEnterChat} className="space-y-3.5">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Your Display Name (WhatsApp Style · Optional)
                      </label>
                      <input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Enter your custom name (or leave blank)"
                        maxLength={80}
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Preferred Language
                      </label>
                      <select
                        value={welcomeLangChoice}
                        onChange={(e) => setWelcomeLangChoice(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
                      >
                        {LANGUAGES.filter((l) => l.supported).map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.name} ({l.nativeName})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="onboarding-dob" className="block text-[11px] font-bold text-slate-700 mb-1">
                      Date of Birth (Private — Never Shown on Profile or Chats)
                    </label>
                    <input
                      id="onboarding-dob"
                      type="date"
                      value={birthDate}
                      max={new Date().toISOString().split('T')[0]}
                      onChange={(e) => {
                        const nextDob = e.target.value;
                        setBirthDate(nextDob);
                        const age = computeAgeFromDob(nextDob);
                        const isMinor = age !== null && age < 18;
                        try {
                          if (nextDob) {
                            window.localStorage.setItem('pk_user_dob', nextDob);
                          }
                          window.localStorage.setItem('pk_minor_safety_mode', isMinor ? 'true' : 'false');
                        } catch {
                          // ignore
                        }
                      }}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
                    />
                    <p className="mt-1 text-[11px] text-slate-600">
                      Saved securely for birthday wishes only. You can update it anytime in Settings.
                    </p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Country / Dial Code (Locked to Detected Country)
                    </label>
                    <select
                      value={selectedCountry.code}
                      onChange={(e) => {
                        const found = COUNTRIES.find((c) => c.code === e.target.value);
                        if (found) setSelectedCountry(found);
                      }}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
                    >
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.flag} {c.name} ({c.dialCode})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-3 px-1">
                    <span className="min-w-[64px] pb-2 border-b-2 border-[#0B57D0] text-base font-mono font-bold text-[#0B57D0] text-center shrink-0">
                      {selectedCountry.dialCode}
                    </span>
                    <input
                      id="phone-number"
                      name="tel-national"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel-national"
                      required
                      value={phoneLocal}
                      onChange={(e) => {
                        setPhoneLocal(e.target.value);
                        const val = e.target.value.trim();
                        setPendingPhone(val ? normalizePhoneToE164(val, selectedCountry.dialCode) : '');
                      }}
                      placeholder="Mobile number (e.g. 77 123 4567)"
                      className="flex-1 pb-2 bg-transparent border-b-2 border-[#0B57D0] text-base font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0842A0]"
                    />
                  </div>

                  {formattedE164Preview && (
                    <p className="text-[11px] font-mono text-slate-600">
                      Normalized Calling Number:{' '}
                      <span className="font-bold text-[#0B57D0]">{formattedE164Preview}</span>
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={
                      authBusy ||
                      isLockedDown ||
                      countryDetecting ||
                      !phoneLocal.trim() ||
                      Boolean(multiCountry?.vpnOrMismatchDetected)
                    }
                    className="w-full min-h-[48px] py-3 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm"
                  >
                    <span>
                      {authBusy ? 'Entering PK Chat...' : 'Save Phone & Enter PK Chat'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>Anti-Scam Country Match Enforced</span>
                    <span>1-Year Free Usage · Then $5/yr</span>
                  </div>
                </form>
              </div>
            )}

            {/* Unified Status & Error Alerts */}
            {localSuccess && !localError && (
              <div
                role="status"
                className="p-3 rounded-xl bg-[#eef6ff] border border-[#93c5fd] text-xs font-semibold text-[#0B57D0]"
              >
                {localSuccess}
              </div>
            )}
            {otpStatusMessage && !localSuccess && !localError && !otpError && (
              <div
                role="status"
                className="p-3 rounded-xl bg-[#f4faff] border border-[#bfdbfe] text-xs font-medium text-[#0B57D0]"
              >
                {otpStatusMessage}
              </div>
            )}
            {(localError || otpError) && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-xs font-medium text-rose-800 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{localError || otpError}</span>
              </div>
            )}
          </div>
        </main>
      </div>
    );
  }

  // ============================================================================
  // SCREEN D: Direct Phone Register Screen (Country-Locked E.164 Validation)
  // ============================================================================
  if (activeScreen === 'phone_register') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff] flex items-center justify-center p-4">
        <GlobalSecurityOverlay />
        <div className="max-w-md w-full rounded-3xl bg-white/82 backdrop-blur-2xl border border-white/90 shadow-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                setOnboardingMode('welcome');
                setActiveScreen('welcome');
              }}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#eef6ff] text-[#0B57D0]"
              aria-label="Back to Welcome"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <span className="text-xs font-bold text-[#0B57D0]">Country-Verified Phone Setup</span>
          </div>

          <h2 className="text-xl font-bold text-slate-900">Verify Your Calling Number</h2>
          <p className="text-xs text-slate-600">
            Detected country: <strong>{multiCountry?.countryName || fallbackOperatingCountry.countryName}</strong> (
            {multiCountry?.dialCode || fallbackOperatingCountry.dialCode}). PK Chat blocks mismatched foreign codes.
          </p>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setLocalError(null);
              const check = validatePhoneMatchesOperatingCountry({
                rawPhone: phoneLocal,
                selectedCountryCode: selectedCountry.code,
                selectedDialCode: selectedCountry.dialCode,
                operatingContext: fallbackOperatingCountry,
                multiLayerContext: multiCountry,
              });
              if (!check.valid) {
                setLocalError(check.reason || 'Invalid or mismatched phone number.');
                return;
              }
              setAuthBusy(true);
              try {
                setPendingPhone(check.e164);
                if (supabaseUser) {
                  await linkPhoneForDiscovery(check.e164, true, selectedCountry.dialCode);
                }
                setActiveScreen('profile_create');
              } catch (err) {
                setLocalError(err instanceof Error ? err.message : 'Unable to save phone number.');
              } finally {
                setAuthBusy(false);
              }
            }}
            className="space-y-4"
          >
            <select
              value={selectedCountry.code}
              onChange={(e) => {
                const found = COUNTRIES.find((c) => c.code === e.target.value);
                if (found) setSelectedCountry(found);
              }}
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm font-semibold text-slate-900"
            >
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.name} ({c.dialCode})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-3">
              <span className="min-w-[60px] pb-2 border-b-2 border-[#0B57D0] text-base font-mono font-bold text-[#0B57D0] text-center">
                {selectedCountry.dialCode}
              </span>
              <input
                type="tel"
                inputMode="tel"
                required
                value={phoneLocal}
                onChange={(e) => setPhoneLocal(e.target.value)}
                placeholder="Mobile number"
                className="flex-1 pb-2 bg-transparent border-b-2 border-[#0B57D0] text-base font-mono text-slate-900 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy || !phoneLocal.trim() || Boolean(multiCountry?.vpnOrMismatchDetected)}
              className="w-full min-h-[46px] py-2.5 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-sm font-bold"
            >
              {authBusy ? 'Verifying...' : 'Continue'}
            </button>

            {localError && (
              <p className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-800">
                {localError}
              </p>
            )}
          </form>
        </div>
      </div>
    );
  }

  // ============================================================================
  // SCREEN E: Profile Creation Screen (Strict Live Camera Only — NO Gallery Upload)
  // ============================================================================
  if (activeScreen === 'profile_create') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff] py-8 px-4">
        <div className="max-w-lg mx-auto bg-white/82 backdrop-blur-2xl border border-white/90 rounded-3xl p-6 sm:p-8 shadow-xl space-y-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#0B57D0] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4" />
              Verified Account
            </span>
            <span className="text-xs font-medium text-slate-500">Profile &amp; Live Camera</span>
          </div>

          <h2 className="text-2xl font-bold text-slate-900">Set up your PK Chat profile</h2>

          <LiveIrisCameraCapture
            title="Live Profile Photo Capture"
            subtitle="Capture your live profile photo directly via device camera. Gallery uploads are disabled."
            autoStart={!avatarUrl}
            allowTestingSkip={false}
            capturedPreviewUrl={avatarUrl}
            onCaptured={(res) => setAvatarUrl(res.dataUrl)}
          />

          <div className="flex items-center gap-3">
            <UserAvatar src={avatarUrl} name={fullName} size="lg" />
            <div className="flex-1">
              <label className="block text-xs font-bold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Enter your full name"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
              />
            </div>
          </div>

          {/* Date of Birth & Minor Safety Mode (<18 Protection) */}
          <div className="p-4 rounded-2xl bg-[#f4faff] border border-[#bfdbfe] space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Eye className="w-4 h-4 text-[#0B57D0]" />
                <span>Date of Birth &amp; Minor Safety Mode</span>
              </p>
              {(() => {
                const age = computeAgeFromDob(birthDate);
                if (age === null) return null;
                return (
                  <span className="text-[11px] font-bold text-[#0B57D0]">
                    Age {age} · {age < 18 ? 'Minor Shield' : '18+ Verified'}
                  </span>
                );
              })()}
            </div>
            <input
              type="date"
              value={birthDate}
              max={new Date().toISOString().split('T')[0]}
              onChange={(e) => {
                const nextDob = e.target.value;
                setBirthDate(nextDob);
                const age = computeAgeFromDob(nextDob);
                const isMinor = age !== null && age < 18;
                try {
                  window.localStorage.setItem('pk_user_dob', nextDob);
                  window.localStorage.setItem('pk_minor_safety_mode', isMinor ? 'true' : 'false');
                } catch {
                  // ignore
                }
              }}
              className="w-full px-3.5 py-2 rounded-xl bg-white border border-[#93c5fd] text-xs font-mono text-slate-900"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              if (!fullName.trim()) {
                setLocalError('Please enter your full name.');
                return;
              }
              const safety = detectExplicitSexualContent(fullName);
              if (!safety.safe) {
                setLocalError(safety.blockedReason || 'Profile name blocked by PK Chat Safety Shield.');
                return;
              }
              setLocalError(null);
              setActiveScreen('language_select');
            }}
            className="w-full py-3 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] text-white text-sm font-bold flex items-center justify-center gap-2"
          >
            <span>Next: Choose Language</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          {localError && <p className="text-xs text-rose-600">{localError}</p>}
        </div>
      </div>
    );
  }

  // ============================================================================
  // SCREEN F: Preferred Language Selection Screen
  // ============================================================================
  return (
    <div className="min-h-screen bg-gradient-to-br from-[#dcebff] via-[#eef6ff] to-[#cfe2ff] py-8 px-4">
      <div className="max-w-2xl mx-auto bg-white/84 backdrop-blur-2xl border border-white/90 rounded-3xl p-6 sm:p-8 shadow-xl">
        <div className="flex items-center justify-between mb-6">
          <button
            type="button"
            onClick={() => setActiveScreen('profile_create')}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[#eef6ff] text-[#0B57D0]"
            aria-label="Back to Profile Creation"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-xs font-bold text-[#0B57D0] flex items-center gap-1.5">
            <Globe className="w-4 h-4" />
            <span>Preferred Language</span>
          </span>
        </div>

        <h2 className="text-2xl font-bold text-slate-900">Choose your preferred language</h2>
        <p className="mt-1 text-sm text-slate-600">
          Pick the exact language you want to read and hear all incoming messages and live translated calls in.
        </p>

        <div className="mt-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={langSearch}
            onChange={(e) => setLangSearch(e.target.value)}
            placeholder="Search language (e.g. Tamil, English, Sinhala, Hindi)"
            className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#f4faff] border border-[#93c5fd] text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B57D0]"
          />
        </div>

        <div className="mt-4 grid sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto pr-1">
          {filteredLanguages.map((lang) => {
            const isSelected = chosenLangCode === lang.code;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => {
                  setChosenLangCode(lang.code);
                  setLocalError(
                    lang.supported
                      ? null
                      : `"${lang.name}" is not currently supported for automatic translation.`
                  );
                }}
                className={`p-3.5 rounded-2xl border text-left transition-colors flex items-center justify-between ${
                  isSelected
                    ? lang.supported
                      ? 'border-[#0B57D0] bg-[#dbeafe]'
                      : 'border-amber-500 bg-amber-50'
                    : 'border-[#bfdbfe] bg-[#f4faff] hover:bg-[#e0efff]'
                }`}
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900">{lang.name}</p>
                  <p className="text-xs text-slate-500">
                    {lang.nativeName} · {lang.supported ? 'Supported' : 'Unsupported'}
                  </p>
                </div>
                {isSelected &&
                  (lang.supported ? (
                    <Check className="w-4 h-4 text-[#0B57D0] shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  ))}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={authBusy}
          onClick={async () => {
            const resolvedLang = resolveLanguagePayload(chosenLangCode);
            setAuthBusy(true);
            setLocalError(null);
            try {
              await completeOnboardingProfile({
                fullName: fullName.trim(),
                avatarUrl,
                country: selectedCountry,
                preferredLanguageCode: resolvedLang.code,
                preferredLanguageName: resolvedLang.name,
                trusted: true,
                phoneNumber: pendingPhone || userAccount?.phoneNumber || undefined,
                phoneCountryCode: selectedCountry.dialCode,
                detectedCountry: multiCountry?.countryName || selectedCountry.name,
                dateOfBirth: /^\d{4}-\d{2}-\d{2}$/.test(birthDate) ? birthDate : undefined,
                irisVerified: Boolean(avatarUrl),
                allowPhoneDiscovery: true,
                userMode: 'general',
                allowLocalFallback: true,
              });
            } catch (err) {
              setLocalError(err instanceof Error ? err.message : 'Unable to save profile.');
            } finally {
              setAuthBusy(false);
            }
          }}
          className="mt-6 w-full py-3 rounded-xl bg-[#0B57D0] hover:bg-[#0842A0] disabled:opacity-55 text-white text-sm font-bold flex items-center justify-center gap-2"
        >
          <span>{authBusy ? 'Opening PK Chat...' : 'Finish & Enter PK Chat'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        {localError && <p className="mt-3 text-xs text-rose-600">{localError}</p>}
      </div>
    </div>
  );
}
