import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import {
  fetchProfileFromSupabase,
  isAccountPermanentlyDeleted,
  isValidAuthEmail,
  normalizeAuthEmail,
  sendEmailOtpWithSupabase,
  verifyEmailOtpWithSupabase,
} from '../lib/supabaseRealtime';
import { SixDigitOtpInput } from './SixDigitOtpInput';
import { TurnstileWidget, getTurnstileSiteKey } from './TurnstileWidget';

export const EMAIL_OTP_FLOW_STORAGE_KEY = 'pkchat_email_otp_flow_v1';

export type AuthStepOneProps = {
  onSuccess: (info?: {
    email: string;
    mode: 'signin' | 'signup';
    userId?: string;
    onboardingCompleted?: boolean;
  }) => void;
  defaultMode?: 'signin' | 'signup';
  initialEmail?: string;
  recentEmails?: string[];
  disabled?: boolean;
};

type OtpStep = 'email' | 'otp' | 'verified';

const RESEND_COOLDOWN_SECONDS = 60;

interface VerifiedSessionInfo {
  userId: string;
  email: string;
  accessToken?: string;
}

interface PersistedOtpFlowState {
  step: OtpStep;
  email: string;
  otpCode: string;
  resendUntilMs: number;
  statusMsg: string | null;
  verifiedInfo: { userId: string; email: string } | null;
}

function readPersistedOtpFlow(): PersistedOtpFlowState | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(EMAIL_OTP_FLOW_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedOtpFlowState>;
    if (
      parsed.step !== 'email' &&
      parsed.step !== 'otp' &&
      parsed.step !== 'verified'
    ) {
      return null;
    }
    return {
      step: parsed.step,
      email: typeof parsed.email === 'string' ? parsed.email : '',
      otpCode:
        typeof parsed.otpCode === 'string'
          ? parsed.otpCode.replace(/\D/g, '').slice(0, 6)
          : '',
      resendUntilMs:
        typeof parsed.resendUntilMs === 'number' && Number.isFinite(parsed.resendUntilMs)
          ? parsed.resendUntilMs
          : 0,
      statusMsg: typeof parsed.statusMsg === 'string' ? parsed.statusMsg : null,
      verifiedInfo:
        parsed.verifiedInfo &&
        typeof parsed.verifiedInfo.userId === 'string' &&
        typeof parsed.verifiedInfo.email === 'string'
          ? {
              userId: parsed.verifiedInfo.userId,
              email: parsed.verifiedInfo.email,
            }
          : null,
    };
  } catch {
    return null;
  }
}

function writePersistedOtpFlow(state: PersistedOtpFlowState): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(EMAIL_OTP_FLOW_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Non-fatal storage restriction
  }
}

export function clearPersistedOtpFlow(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.removeItem(EMAIL_OTP_FLOW_STORAGE_KEY);
  } catch {
    // Non-fatal storage restriction
  }
}

export function isEmailOtpFlowInProgress(): boolean {
  const saved = readPersistedOtpFlow();
  return Boolean(saved && (saved.step === 'otp' || saved.step === 'verified'));
}

function computeRemainingSeconds(untilMs: number): number {
  if (!untilMs || untilMs <= Date.now()) return 0;
  return Math.max(0, Math.ceil((untilMs - Date.now()) / 1000));
}

export default function AuthStepOne({
  onSuccess,
  initialEmail = '',
  disabled = false,
}: AuthStepOneProps) {
  const turnstileSiteKey = getTurnstileSiteKey();
  const isTurnstileEnabled = Boolean(turnstileSiteKey);

  const initialSavedRef = useRef<PersistedOtpFlowState | null | undefined>(undefined);
  if (initialSavedRef.current === undefined) {
    initialSavedRef.current = readPersistedOtpFlow();
  }
  const saved = initialSavedRef.current;

  const [step, setStep] = useState<OtpStep>(() => {
    if (saved?.step === 'verified' && saved.verifiedInfo?.userId) return 'verified';
    if (saved?.step === 'otp' && saved.email) return 'otp';
    return 'email';
  });
  const [email, setEmail] = useState(() => saved?.email || initialEmail);
  const [otpCode, setOtpCode] = useState(() => saved?.otpCode || '');
  const [resendUntilMs, setResendUntilMs] = useState(() => saved?.resendUntilMs || 0);
  const [resendCooldown, setResendCooldown] = useState(() =>
    computeRemainingSeconds(saved?.resendUntilMs || 0)
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [captchaErrorMsg, setCaptchaErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(() => saved?.statusMsg || null);
  const [verifiedInfo, setVerifiedInfo] = useState<VerifiedSessionInfo | null>(() =>
    saved?.verifiedInfo
      ? { userId: saved.verifiedInfo.userId, email: saved.verifiedInfo.email }
      : null
  );

  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const verifyingRef = useRef(false);

  // Sync OTP flow state into sessionStorage so re-renders, auth events, or remounts never reset to email step
  useEffect(() => {
    if (step === 'email' && !email) {
      return;
    }
    writePersistedOtpFlow({
      step,
      email,
      otpCode,
      resendUntilMs,
      statusMsg,
      verifiedInfo: verifiedInfo
        ? { userId: verifiedInfo.userId, email: verifiedInfo.email }
        : null,
    });
  }, [step, email, otpCode, resendUntilMs, statusMsg, verifiedInfo]);

  useEffect(() => {
    if (initialEmail && !email && step === 'email') {
      setEmail(initialEmail);
    }
  }, [initialEmail, email, step]);

  useEffect(() => {
    if (resendUntilMs <= 0) {
      setResendCooldown(0);
      return;
    }
    const tick = () => {
      const rem = computeRemainingSeconds(resendUntilMs);
      setResendCooldown(rem);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [resendUntilMs]);

  const resetCaptcha = useCallback(() => {
    if (!isTurnstileEnabled) return;
    setCaptchaToken('');
    setCaptchaErrorMsg(null);
    setCaptchaResetKey((k) => k + 1);
  }, [isTurnstileEnabled]);

  const handleTurnstileToken = useCallback((token: string) => {
    setCaptchaToken(token);
    setCaptchaErrorMsg(null);
  }, []);

  const handleTurnstileExpire = useCallback(() => {
    setCaptchaToken('');
  }, []);

  const handleTurnstileError = useCallback((msg?: string) => {
    setCaptchaToken('');
    setCaptchaErrorMsg(msg || 'Security check failed. Please retry.');
  }, []);

  async function handleSendOtp(e?: React.FormEvent, isResend = false) {
    e?.preventDefault();
    if (disabled || loading) return;
    if (isResend && resendCooldown > 0) return;

    setErrorMsg(null);
    setCaptchaErrorMsg(null);
    setStatusMsg(null);

    const cleanEmail = normalizeAuthEmail(email);
    if (!isValidAuthEmail(cleanEmail)) {
      setErrorMsg('Please enter a valid email address (e.g., name@example.com).');
      return;
    }

    if (isTurnstileEnabled && !captchaToken) {
      setCaptchaErrorMsg('Please complete the security check before requesting an OTP code.');
      return;
    }

    setLoading(true);
    try {
      const res = await sendEmailOtpWithSupabase(
        cleanEmail,
        isTurnstileEnabled ? captchaToken : undefined
      );
      if (!res.ok) {
        setErrorMsg(res.error || 'Unable to send 6-digit OTP code. Please try again.');
        resetCaptcha();
        return;
      }

      const nextUntil = Date.now() + RESEND_COOLDOWN_SECONDS * 1000;
      const nextStatus = `We sent a 6-digit code to ${res.email}.`;
      setEmail(res.email);
      setOtpCode('');
      setResendUntilMs(nextUntil);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setStatusMsg(nextStatus);
      setStep('otp');
      writePersistedOtpFlow({
        step: 'otp',
        email: res.email,
        otpCode: '',
        resendUntilMs: nextUntil,
        statusMsg: nextStatus,
        verifiedInfo: null,
      });
      resetCaptcha();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Network error sending OTP code. Please try again.'
      );
      resetCaptcha();
    } finally {
      setLoading(false);
    }
  }

  const handleVerifyOtp = useCallback(
    async (overrideCode?: string) => {
      if (disabled || loading || verifyingRef.current) return;
      setErrorMsg(null);

      const cleanEmail = normalizeAuthEmail(email);
      const cleanCode = String(overrideCode ?? otpCode)
        .replace(/\D/g, '')
        .slice(0, 6);

      if (cleanCode.length !== 6) {
        setErrorMsg('Please enter the complete 6-digit verification code.');
        return;
      }

      if (!isValidAuthEmail(cleanEmail)) {
        setErrorMsg('Email address is missing. Tap Change Email to re-enter your email.');
        return;
      }

      verifyingRef.current = true;
      setLoading(true);
      try {
        const res = await verifyEmailOtpWithSupabase(cleanEmail, cleanCode);
        if (!res.ok || !res.user?.id) {
          setErrorMsg(
            res.error || 'Invalid or expired 6-digit code. Please check your email or resend.'
          );
          return;
        }

        const authEmail = normalizeAuthEmail(res.user.email || cleanEmail);
        if (isAccountPermanentlyDeleted({ uid: res.user.id, email: authEmail })) {
          try {
            await supabase.auth.signOut({ scope: 'local' });
          } catch {
            // Non-fatal
          }
          setErrorMsg(
            'This account was permanently deleted and cannot be restored. Tap Change Email to use a different email.'
          );
          return;
        }

        let accessToken: string | undefined;
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          accessToken = sessionData?.session?.access_token;
        } catch {
          // Non-fatal
        }

        const nextVerified: VerifiedSessionInfo = {
          userId: res.user.id,
          email: authEmail,
          accessToken,
        };
        const nextStatus = 'Email verified! Tap Continue to open PK Chat.';
        setVerifiedInfo(nextVerified);
        setStatusMsg(nextStatus);
        setErrorMsg(null);
        setStep('verified');
        writePersistedOtpFlow({
          step: 'verified',
          email: authEmail,
          otpCode: cleanCode,
          resendUntilMs,
          statusMsg: nextStatus,
          verifiedInfo: { userId: nextVerified.userId, email: nextVerified.email },
        });
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Unable to verify your code right now. Please retry.'
        );
      } finally {
        verifyingRef.current = false;
        setLoading(false);
      }
    },
    [disabled, loading, email, otpCode, resendUntilMs]
  );

  async function handleContinueAfterVerify() {
    if (disabled || loading || !verifiedInfo) return;
    setErrorMsg(null);
    setLoading(true);

    try {
      let tokenToSync = verifiedInfo.accessToken;
      if (!tokenToSync) {
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          tokenToSync = sessionData?.session?.access_token;
        } catch {
          // Non-fatal
        }
      }
      if (tokenToSync) {
        try {
          supabase.realtime.setAuth(tokenToSync);
        } catch {
          // Non-fatal realtime sync
        }
      }
      try {
        window.localStorage.setItem('pkchat_session_locked_v1', '1');
        window.localStorage.removeItem('pkchat_logged_out_v1');
        window.sessionStorage.removeItem('pk_old_user_iris_active');
        window.sessionStorage.removeItem('pk_onboarding_3step_active');
      } catch {
        // Non-fatal storage restriction
      }

      let onboardingCompleted = false;
      try {
        onboardingCompleted =
          window.localStorage.getItem(`pk_seq_onboarding_done_${verifiedInfo.userId}`) === '1';
      } catch {
        // Non-fatal
      }

      if (!onboardingCompleted) {
        try {
          const existingProfile = await Promise.race([
            fetchProfileFromSupabase({ uid: verifiedInfo.userId }),
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2500)),
          ]);
          if (existingProfile?.accountDeleted) {
            try {
              await supabase.auth.signOut({ scope: 'local' });
            } catch {
              // Non-fatal
            }
            setErrorMsg('This account was permanently deleted and cannot be restored.');
            clearPersistedOtpFlow();
            setStep('email');
            setVerifiedInfo(null);
            return;
          }
          if (
            existingProfile &&
            (existingProfile.onboardingCompleted === true ||
              (Boolean(existingProfile.phoneNumber) && Boolean(existingProfile.displayName)))
          ) {
            onboardingCompleted = true;
            try {
              window.localStorage.setItem(
                `pk_seq_onboarding_done_${verifiedInfo.userId}`,
                '1'
              );
            } catch {
              // Non-fatal
            }
          }
        } catch {
          // Non-fatal profile check fallback
        }
      }

      clearPersistedOtpFlow();
      onSuccess({
        email: verifiedInfo.email,
        mode: onboardingCompleted ? 'signin' : 'signup',
        userId: verifiedInfo.userId,
        onboardingCompleted,
      });
    } finally {
      setLoading(false);
    }
  }

  if (step === 'verified') {
    return (
      <div className="w-full space-y-4 text-center" data-pk-email-otp="verified">
        <div className="mx-auto w-12 h-12 rounded-2xl bg-[#eef6ff] border border-[#93c5fd] text-[#0B57D0] flex items-center justify-center">
          <CheckCircle2 className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900">Verification Complete</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Your email has been verified. Tap Continue to enter PK Chat.
          </p>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-xs font-medium text-rose-800 flex items-start gap-2 text-left"
          >
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <button
          id="pk-auth-continue-btn"
          type="button"
          disabled={disabled || loading}
          onClick={() => void handleContinueAfterVerify()}
          className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-[#0B57D0] hover:bg-[#0842A0] active:scale-[0.99] disabled:opacity-55 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(11,87,208,0.28)] transition-all"
        >
          <span>{loading ? 'Opening PK Chat...' : 'Continue'}</span>
          {!loading && <ArrowRight className="w-4 h-4" />}
        </button>
      </div>
    );
  }

  if (step === 'otp') {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleVerifyOtp();
        }}
        className="w-full space-y-4 text-left"
        data-pk-email-otp="otp"
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              clearPersistedOtpFlow();
              setStep('email');
              setOtpCode('');
              setErrorMsg(null);
              setCaptchaErrorMsg(null);
              setStatusMsg(null);
              setResendUntilMs(0);
              setResendCooldown(0);
              resetCaptcha();
            }}
            className="inline-flex items-center gap-1 text-xs font-bold text-[#0B57D0] hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Change Email</span>
          </button>
          <span className="text-[11px] font-medium text-slate-500">6-digit code</span>
        </div>

        {statusMsg && !errorMsg && (
          <div
            role="status"
            className="p-3 rounded-xl bg-[#eef6ff] border border-[#93c5fd] text-xs font-medium text-[#0B57D0] flex items-start gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{statusMsg}</span>
          </div>
        )}

        <div className="space-y-2">
          <label htmlFor="pk-otp-digit-1" className="block text-[11px] font-bold text-[#0B57D0]">
            Enter 6-digit OTP code
          </label>
          <SixDigitOtpInput
            value={otpCode}
            onChange={(next) => {
              setOtpCode(next);
              if (errorMsg && next.length < 6) {
                setErrorMsg(null);
              }
            }}
            onComplete={handleVerifyOtp}
            disabled={disabled || loading}
            autoFocus
            idPrefix="pk-otp-digit"
          />
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-xs font-medium text-rose-800 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {captchaErrorMsg && !errorMsg && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs font-medium text-amber-900 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{captchaErrorMsg}</span>
          </div>
        )}

        <button
          id="pk-auth-verify-otp-btn"
          type="submit"
          disabled={disabled || loading || otpCode.length !== 6}
          className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-[#0B57D0] hover:bg-[#0842A0] active:scale-[0.99] disabled:opacity-55 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(11,87,208,0.28)] transition-all"
        >
          <span>{loading ? 'Verifying...' : 'Verify OTP'}</span>
          {!loading && <ArrowRight className="w-4 h-4" />}
        </button>

        {isTurnstileEnabled && resendCooldown <= 0 && (
          <TurnstileWidget
            siteKey={turnstileSiteKey}
            resetKey={captchaResetKey}
            action="resend_email_otp"
            onToken={handleTurnstileToken}
            onExpire={handleTurnstileExpire}
            onError={handleTurnstileError}
          />
        )}

        <div className="flex items-center justify-center pt-1">
          <button
            id="pk-auth-resend-otp-btn"
            type="button"
            disabled={disabled || loading || resendCooldown > 0 || (isTurnstileEnabled && !captchaToken)}
            onClick={() => void handleSendOtp(undefined, true)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0B57D0] disabled:text-slate-400 hover:underline disabled:no-underline"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>
              {resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : 'Resend OTP'}
            </span>
          </button>
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={(e) => void handleSendOtp(e, false)}
      autoComplete="on"
      className="w-full space-y-4 text-left"
      data-pk-email-otp="email"
    >
      <div className="space-y-1.5">
        <label htmlFor="pk-auth-email" className="block text-[11px] font-bold text-[#0B57D0]">
          Email Address
        </label>
        <div className="relative">
          <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="pk-auth-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            disabled={disabled || loading}
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full min-h-[46px] pl-10 pr-3.5 py-2.5 rounded-xl bg-white/95 border border-[#93c5fd] text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0B57D0] disabled:bg-slate-100"
          />
        </div>
      </div>

      {isTurnstileEnabled && (
        <TurnstileWidget
          siteKey={turnstileSiteKey}
          resetKey={captchaResetKey}
          action="send_email_otp"
          onToken={handleTurnstileToken}
          onExpire={handleTurnstileExpire}
          onError={handleTurnstileError}
        />
      )}

      {(errorMsg || captchaErrorMsg) && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-xs font-medium text-rose-800 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{errorMsg || captchaErrorMsg}</span>
        </div>
      )}

      <button
        id="pk-auth-send-otp-btn"
        type="submit"
        disabled={disabled || loading || (isTurnstileEnabled && !captchaToken)}
        className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-[#0B57D0] hover:bg-[#0842A0] active:scale-[0.99] disabled:opacity-55 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(11,87,208,0.28)] transition-all"
      >
        <span>{loading ? 'Sending OTP...' : 'Send OTP'}</span>
        {!loading && <ArrowRight className="w-4 h-4" />}
      </button>
    </form>
  );
}
