import React, { useEffect, useState } from 'react';
import { Delete, Fingerprint, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import { usePkChat } from '../context/PkChatContext';
import { BRAND_LOGO_URL } from '../data/constants';

export function AppLockOverlay() {
  const { isAppLocked, unlockWithPin, unlockWithBiometric, userSettings, logoutUser, userProfile } = usePkChat();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const attemptPinUnlock = async (candidatePin: string) => {
    if (candidatePin.length < 4 || busy) return;
    setError('');
    setBusy(true);
    try {
      const ok = await unlockWithPin(candidatePin);
      if (!ok) {
        setError('Incorrect PIN. Please try again.');
        setPin('');
      } else {
        setPin('');
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!isAppLocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (busy) return;
      if (/^\d$/.test(e.key)) {
        setError('');
        setPin((prev) => (prev.length < 6 ? `${prev}${e.key}` : prev));
      } else if (e.key === 'Backspace') {
        setPin((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter' && pin.length >= 4) {
        void attemptPinUnlock(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAppLocked, busy, pin]);

  if (!isAppLocked) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await attemptPinUnlock(pin);
  };

  const handleKeypadDigit = (digit: string) => {
    if (busy) return;
    setError('');
    setPin((prev) => (prev.length < 6 ? `${prev}${digit}` : prev));
  };

  const handleBackspace = () => {
    if (busy) return;
    setPin((prev) => prev.slice(0, -1));
  };

  const handleBiometricAttempt = async () => {
    setError('');
    if (
      typeof window === 'undefined' ||
      !window.PublicKeyCredential ||
      !navigator?.credentials ||
      typeof crypto === 'undefined' ||
      typeof crypto.getRandomValues !== 'function'
    ) {
      setError('Biometric hardware API is not available in this browser. Enter your PIN.');
      return;
    }
    setBusy(true);
    try {
      const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      if (!available) {
        setError('No Face Unlock or Fingerprint authenticator detected on this device. Enter your PIN.');
        return;
      }

      const challenge = new Uint8Array(32);
      crypto.getRandomValues(challenge);
      const enrolledBase64 = (() => {
        try {
          return localStorage.getItem('pk_biometric_cred_id');
        } catch {
          return null;
        }
      })();

      let verifiedCredBase64 = '';
      if (enrolledBase64) {
        const binary = atob(enrolledBase64);
        const rawId = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) rawId[i] = binary.charCodeAt(i);
        const assertion = (await navigator.credentials.get({
          publicKey: {
            challenge,
            allowCredentials: [{ id: rawId, type: 'public-key' }],
            userVerification: 'required',
            timeout: 30000,
          },
        })) as PublicKeyCredential | null;
        if (!assertion) throw new Error('Verification cancelled');
        const bytes = new Uint8Array(assertion.rawId);
        let binStr = '';
        for (let i = 0; i < bytes.length; i += 1) binStr += String.fromCharCode(bytes[i]);
        verifiedCredBase64 = btoa(binStr);
      } else {
        const created = (await navigator.credentials.create({
          publicKey: {
            challenge,
            rp: { name: 'PK Chat App Lock' },
            user: {
              id: new TextEncoder().encode(userProfile?.uid || 'pk_user'),
              name: userProfile?.fullName || 'Friend',
              displayName: userProfile?.fullName || 'Friend',
            },
            pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
            authenticatorSelection: {
              authenticatorAttachment: 'platform',
              userVerification: 'required',
            },
            timeout: 30000,
          },
        })) as PublicKeyCredential | null;
        if (!created) throw new Error('Registration cancelled');
        const bytes = new Uint8Array(created.rawId);
        let binStr = '';
        for (let i = 0; i < bytes.length; i += 1) binStr += String.fromCharCode(bytes[i]);
        verifiedCredBase64 = btoa(binStr);
      }

      const unlocked = await unlockWithBiometric(verifiedCredBase64);
      if (!unlocked) {
        setError('Biometric credential mismatch. Use your PIN to unlock.');
      }
    } catch {
      setError('Biometric verification cancelled or unavailable. Use your PIN to unlock.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[radial-gradient(circle_at_top,rgba(2,132,199,0.42),rgba(7,22,42,0.94)_65%)] backdrop-blur-xl flex items-center justify-center p-4">
      <div className="max-w-sm w-full rounded-[32px] pk-glass-marble p-6 sm:p-7 text-center shadow-2xl">
        <div className="relative w-16 h-16 aspect-square rounded-2xl mx-auto mb-3 bg-black shadow-[0_0_24px_rgba(56,189,248,0.4)]">
          <img
            src={BRAND_LOGO_URL}
            alt="PK Chat"
            className="w-full h-full rounded-2xl object-contain"
            referrerPolicy="no-referrer"
          />
          <span className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#0284c7] text-white border-2 border-white dark:border-slate-900 flex items-center justify-center shadow">
            <Lock className="w-3 h-3" />
          </span>
        </div>

        <p className="text-[11px] font-bold uppercase tracking-wider text-[#0284c7] dark:text-[#38bdf8]">
          PK Chat Locked
        </p>
        <h2 className="mt-1 text-xl font-bold text-[#0C2D48] dark:text-white">
          Unlock your messages
        </h2>
        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
          Enter your security PIN{userSettings?.biometricEnabled ? ' or verify biometrics' : ''}.
        </p>

        {/* Visual PIN Dots Indicator */}
        <div className="mt-5 flex items-center justify-center gap-3" aria-label={`PIN digits entered: ${pin.length}`}>
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const filled = idx < pin.length;
            return (
              <span
                key={idx}
                className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${
                  filled
                    ? 'bg-[#0284c7] dark:bg-[#38bdf8] scale-110 shadow-[0_0_10px_rgba(2,132,199,0.5)]'
                    : idx < 4
                      ? 'bg-sky-200/80 dark:bg-slate-700 border border-[#0284c7]/35'
                      : 'bg-sky-100/60 dark:bg-slate-800/80 border border-dashed border-sky-300/60 dark:border-slate-700'
                }`}
              />
            );
          })}
        </div>

        {error && (
          <p className="mt-3 text-xs text-rose-600 dark:text-rose-400 font-medium flex items-center justify-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>{error}</span>
          </p>
        )}

        {/* Tactile Classical Marble PIN Pad */}
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="max-w-[248px] mx-auto grid grid-cols-3 gap-3 place-items-center">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                disabled={busy}
                onClick={() => handleKeypadDigit(digit)}
                className="w-[62px] h-[62px] rounded-full pk-marble-key text-[22px] font-semibold text-[#0C2D48] dark:text-white flex items-center justify-center transition-transform active:scale-95 disabled:opacity-50"
              >
                {digit}
              </button>
            ))}

            {userSettings?.biometricEnabled ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBiometricAttempt()}
                aria-label="Use Fingerprint or Face Unlock"
                title="Fingerprint / Face Unlock"
                className="w-[62px] h-[62px] rounded-full bg-sky-100/80 dark:bg-sky-950/60 hover:bg-sky-200/80 border border-sky-300/60 dark:border-sky-700 text-[#0284c7] dark:text-[#38bdf8] flex items-center justify-center transition-transform active:scale-95 disabled:opacity-50"
              >
                <Fingerprint className="w-6 h-6" />
              </button>
            ) : (
              <span className="w-[62px] h-[62px]" aria-hidden="true" />
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => handleKeypadDigit('0')}
              className="w-[62px] h-[62px] rounded-full pk-marble-key text-[22px] font-semibold text-[#0C2D48] dark:text-white flex items-center justify-center transition-transform active:scale-95 disabled:opacity-50"
            >
              0
            </button>

            <button
              type="button"
              disabled={busy || pin.length === 0}
              onClick={handleBackspace}
              aria-label="Delete last PIN digit"
              className="w-[62px] h-[62px] rounded-full hover:bg-sky-100/70 dark:hover:bg-white/10 text-[#0369a1] dark:text-slate-300 flex items-center justify-center transition-transform active:scale-95 disabled:opacity-35"
            >
              <Delete className="w-5 h-5" />
            </button>
          </div>

          <button
            type="submit"
            disabled={busy || pin.length < 4}
            className="w-full py-3 rounded-2xl pk-sky-glass-btn disabled:opacity-45 text-sm font-bold transition-all"
          >
            {busy ? 'Verifying...' : 'Unlock PK Chat'}
          </button>
        </form>

        <div className="mt-4 pt-3 border-t border-sky-200/60 dark:border-white/10 flex items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-[#0284c7] dark:text-[#38bdf8]" />
            <span>End-to-End Encrypted</span>
          </span>
          <button
            type="button"
            onClick={logoutUser}
            className="text-[#0284c7] dark:text-[#38bdf8] hover:underline font-semibold"
          >
            Switch Account
          </button>
        </div>
      </div>
    </div>
  );
}
