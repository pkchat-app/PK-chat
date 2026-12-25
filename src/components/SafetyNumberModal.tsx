import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Lock, ShieldCheck, X } from 'lucide-react';
import {
  computeSafetyNumber,
  ensureLocalIdentityKey,
  fetchPeerPublicKeyFromSupabase,
  isPeerSafetyNumberVerified,
  setPeerSafetyNumberVerified,
} from '../lib/e2eeKeyStore';

interface SafetyNumberModalProps {
  open: boolean;
  onClose: () => void;
  ownUid: string;
  peerUid: string;
  peerName: string;
  peerFallbackPublicKey?: string;
}

export function SafetyNumberModal({
  open,
  onClose,
  ownUid,
  peerUid,
  peerName,
  peerFallbackPublicKey,
}: SafetyNumberModalProps) {
  const [loading, setLoading] = useState(false);
  const [safetyNumber, setSafetyNumber] = useState('');
  const [groups, setGroups] = useState<string[]>([]);
  const [fingerprintHex, setFingerprintHex] = useState('');
  const [ownKeyId, setOwnKeyId] = useState('');
  const [peerKeyId, setPeerKeyId] = useState('');
  const [peerKeyMissing, setPeerKeyMissing] = useState(false);
  const [verified, setVerified] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !ownUid || !peerUid) return;
    let cancelled = false;
    setLoading(true);
    setCopied(false);

    void (async () => {
      try {
        const ownIdentity = await ensureLocalIdentityKey(ownUid);
        const peerRemote = await fetchPeerPublicKeyFromSupabase(peerUid, true);
        const peerPub = peerRemote?.publicKeyBase64 || peerFallbackPublicKey || '';
        if (cancelled) return;

        setOwnKeyId(ownIdentity?.keyId || '');
        setPeerKeyId(peerRemote?.keyId || '');

        if (!ownIdentity?.publicKeyBase64 || !peerPub) {
          setPeerKeyMissing(true);
          setSafetyNumber('');
          setGroups([]);
          setFingerprintHex(ownIdentity?.fingerprint || '');
          setVerified(false);
          return;
        }

        setPeerKeyMissing(false);
        const computed = await computeSafetyNumber({
          ownUid,
          ownPublicKeyBase64: ownIdentity.publicKeyBase64,
          peerUid,
          peerPublicKeyBase64: peerPub,
        });
        if (cancelled) return;
        setSafetyNumber(computed.safetyNumber);
        setGroups(computed.groups);
        setFingerprintHex(computed.fingerprintHex);
        setVerified(isPeerSafetyNumberVerified(ownUid, peerUid, computed.safetyNumber));
      } catch {
        if (!cancelled) {
          setPeerKeyMissing(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, ownUid, peerUid, peerFallbackPublicKey]);

  if (!open) return null;

  const handleToggleVerified = () => {
    if (!safetyNumber) return;
    const next = !verified;
    setVerified(next);
    setPeerSafetyNumberVerified(ownUid, peerUid, safetyNumber, next);
  };

  const handleCopy = async () => {
    if (!safetyNumber) return;
    try {
      await navigator.clipboard.writeText(safetyNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pk-safety-number-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-3xl bg-white/95 dark:bg-slate-900/95 border border-sky-200 dark:border-slate-700 shadow-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-sky-100 dark:bg-sky-900/50 text-[#0284C7] flex items-center justify-center shrink-0">
              {verified ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </div>
            <div>
              <h2
                id="pk-safety-number-title"
                className="text-sm font-bold text-slate-900 dark:text-white"
              >
                Verify Safety Number
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {peerName} · ECDH P-256 + AES-256-GCM
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close safety number modal"
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Compare these digits with {peerName} to confirm messages, voice notes, and DTLS-SRTP calls are end-to-end encrypted with no man-in-the-middle tampering.
        </p>

        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Computing key fingerprint...
          </div>
        ) : peerKeyMissing ? (
          <div className="rounded-2xl bg-sky-50 dark:bg-slate-800/80 border border-sky-200 dark:border-slate-700 p-3.5 text-xs text-slate-700 dark:text-slate-200 space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-[#0284C7]">
              <Lock className="w-3.5 h-3.5" />
              <span>Waiting for {peerName}&apos;s public key</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Once {peerName} opens PKCHAT on their device, their public key is published to <code className="text-[10px]">user_keys</code> so the shared Safety Number can be verified. Private keys never leave your device.
            </p>
            {fingerprintHex && (
              <div className="pt-1 font-mono text-[10px] text-slate-600 dark:text-slate-300 break-all">
                Your fingerprint: {fingerprintHex}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 p-3.5">
              <div className="grid grid-cols-4 gap-y-2.5 gap-x-2 text-center font-mono text-[13px] font-bold tracking-wider text-slate-900 dark:text-white">
                {groups.map((grp, idx) => (
                  <span key={`${grp}-${idx}`}>{grp}</span>
                ))}
              </div>
              {fingerprintHex && (
                <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-700 text-[10px] font-mono text-slate-500 dark:text-slate-400 text-center break-all">
                  SHA-256: {fingerprintHex}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400 px-1">
              <span>You: {ownKeyId || 'local'}</span>
              <span>{peerName}: {peerKeyId || 'synced'}</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copied ? 'Copied!' : 'Copy Number'}</span>
              </button>
              <button
                type="button"
                onClick={handleToggleVerified}
                className={`flex-1 min-h-[40px] px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                  verified
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'bg-[#0284C7] hover:bg-[#0369A1] text-white'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{verified ? 'Verified' : 'Mark Verified'}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
