import React, { useEffect, useRef } from 'react';

interface SixDigitOtpInputProps {
  value: string;
  onChange: (nextCode: string) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  idPrefix?: string;
}

export function extractSixDigitCode(raw: string): string {
  const text = String(raw || '').trim();
  const grouped = text.match(/(?:^|\D)(\d{3})[\s-]?(\d{3})(?:\D|$)/);
  if (grouped) {
    return `${grouped[1]}${grouped[2]}`;
  }
  return text.replace(/\D/g, '').slice(0, 6);
}

export function SixDigitOtpInput({
  value,
  onChange,
  onComplete,
  disabled = false,
  autoFocus = true,
  idPrefix = 'pk-otp-digit',
}: SixDigitOtpInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const onCompleteRef = useRef(onComplete);
  const onChangeRef = useRef(onChange);
  const didInitialFocusRef = useRef(false);
  const lastCompletedRef = useRef<string>('');
  const digits = Array.from({ length: 6 }, (_, idx) => value[idx] || '');

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Focus box 1 only once on initial mount (never steal focus when disabled toggles after errors)
  useEffect(() => {
    if (!autoFocus || disabled || didInitialFocusRef.current) return;
    didInitialFocusRef.current = true;
    const timer = window.setTimeout(() => {
      inputRefs.current[0]?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [autoFocus, disabled]);

  // WebOTP API auto-fill listener when supported by browser/device
  useEffect(() => {
    if (disabled) return;
    if (
      typeof window === 'undefined' ||
      !('OTPCredential' in window) ||
      typeof navigator === 'undefined' ||
      !navigator.credentials ||
      typeof navigator.credentials.get !== 'function'
    ) {
      return;
    }
    const abortController = new AbortController();
    const otpReq = {
      otp: { transport: ['sms'] },
      signal: abortController.signal,
    } as unknown as CredentialRequestOptions;

    void navigator.credentials
      .get(otpReq)
      .then((cred) => {
        const rawCode = (cred as { code?: string } | null)?.code;
        if (!rawCode) return;
        const clean = extractSixDigitCode(rawCode);
        if (clean.length === 6) {
          onChangeRef.current(clean);
        }
      })
      .catch(() => {
        // Ignored when aborted or unsupported
      });

    return () => {
      try {
        abortController.abort();
      } catch {
        // Safe cleanup
      }
    };
  }, [disabled]);

  // Fire onComplete only once per distinct 6-digit value; never re-fire on unrelated parent re-renders
  useEffect(() => {
    if (value.length < 6) {
      lastCompletedRef.current = '';
      return;
    }
    if (
      value.length === 6 &&
      onCompleteRef.current &&
      lastCompletedRef.current !== value &&
      !disabled
    ) {
      lastCompletedRef.current = value;
      onCompleteRef.current(value);
    }
  }, [value, disabled]);

  const applyPastedOrAutofilled = (rawText: string) => {
    const clean = extractSixDigitCode(rawText);
    if (!clean) return;
    onChangeRef.current(clean);
    const focusIdx = Math.min(clean.length - 1, 5);
    if (focusIdx >= 0) {
      inputRefs.current[focusIdx]?.focus();
    }
  };

  const handleDigitChange = (idx: number, rawVal: string) => {
    if (disabled) return;
    const onlyDigits = rawVal.replace(/\D/g, '');
    if (onlyDigits.length > 1) {
      // OS one-time-code autofill or paste into a single box
      applyPastedOrAutofilled(rawVal);
      return;
    }
    const nextArr = [...digits];
    nextArr[idx] = onlyDigits;
    const nextCode = nextArr.join('');
    onChangeRef.current(nextCode);
    if (onlyDigits && idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[idx]) {
        const nextArr = [...digits];
        nextArr[idx] = '';
        onChangeRef.current(nextArr.join(''));
      } else if (idx > 0) {
        const nextArr = [...digits];
        nextArr[idx - 1] = '';
        onChangeRef.current(nextArr.join(''));
        inputRefs.current[idx - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
      e.preventDefault();
    } else if (e.key === 'ArrowRight' && idx < 5) {
      inputRefs.current[idx + 1]?.focus();
      e.preventDefault();
    }
  };

  return (
    <div
      className="grid grid-cols-6 gap-2 sm:gap-2.5"
      role="group"
      aria-label="6-digit verification code"
    >
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            inputRefs.current[idx] = el;
          }}
          id={`${idPrefix}-${idx + 1}`}
          name={idx === 0 ? 'one-time-code' : `${idPrefix}-${idx + 1}`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
          enterKeyHint={idx === 5 ? 'done' : 'next'}
          aria-label={`Verification code digit ${idx + 1} of 6`}
          disabled={disabled}
          value={digit}
          onPaste={(e) => {
            const pasted = e.clipboardData?.getData('text') || '';
            if (pasted) {
              e.preventDefault();
              applyPastedOrAutofilled(pasted);
            }
          }}
          onChange={(e) => handleDigitChange(idx, e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          onFocus={(e) => e.currentTarget.select()}
          className={`w-full h-12 sm:h-14 rounded-xl text-center text-xl font-extrabold font-mono transition-all focus:outline-none ${
            digit
              ? 'bg-white border-2 border-[#0B57D0] text-[#0B57D0] shadow-[0_2px_10px_rgba(11,87,208,0.18)]'
              : 'bg-[#f4faff]/95 border-2 border-[#93c5fd] text-slate-900 focus:border-[#0B57D0] focus:ring-2 focus:ring-[#0B57D0]/25'
          } disabled:opacity-55`}
        />
      ))}
    </div>
  );
}
