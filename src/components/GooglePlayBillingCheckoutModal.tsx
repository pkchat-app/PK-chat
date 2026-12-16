import React, { useEffect, useState } from 'react';
import { CheckCircle2, CreditCard, Lock, ShieldCheck, X } from 'lucide-react';
import {
  completeGooglePlayBillingPurchase,
  type PlayBillingCheckoutReceipt,
  type PlayBillingProductSpec,
} from '../lib/googlePlayBilling';

interface GooglePlayBillingCheckoutModalProps {
  product: PlayBillingProductSpec | null;
  accountLabel?: string;
  onClose: () => void;
  onSuccess: (receipt: PlayBillingCheckoutReceipt) => void | Promise<void>;
}

export function GooglePlayBillingCheckoutModal({
  product,
  accountLabel,
  onClose,
  onSuccess,
}: GooglePlayBillingCheckoutModalProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!product) return;
    setError(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose, product]);

  if (!product) return null;

  const handleConfirmPurchase = async () => {
    setBusy(true);
    setError(null);
    try {
      const receipt = await completeGooglePlayBillingPurchase(product);
      await onSuccess(receipt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Play Billing checkout could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Google Play Billing Card Checkout"
    >
      <div className="max-w-md w-full rounded-3xl bg-[#e3f3ff]/96 backdrop-blur-2xl border border-[#7dd3fc] shadow-2xl overflow-hidden text-slate-900">
        <div className="px-5 py-4 bg-gradient-to-r from-[#0284c7] to-[#0369a1] text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <CreditCard className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-100">
                Google Play Billing · com.pkset.app
              </p>
              <h3 className="text-sm font-bold truncate">Card Checkout via Google Play</h3>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close Google Play Billing checkout"
            className="p-2 rounded-xl hover:bg-white/15 disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="p-4 rounded-2xl bg-[#eef8ff] border border-[#7dd3fc] space-y-1.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-slate-900">{product.title}</p>
                <p className="text-[11px] text-slate-600 mt-0.5">{product.subtitle}</p>
              </div>
              <span className="text-base font-extrabold text-[#0369a1] whitespace-nowrap tabular-nums">
                ${product.priceUsd.toFixed(2)}
              </span>
            </div>
            <div className="pt-2 mt-2 border-t border-[#7dd3fc]/60 flex items-center justify-between text-[11px] text-slate-600">
              <span>SKU: {product.sku}</span>
              <span className="font-semibold text-[#0284c7]">{product.billingCycleLabel}</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-white/80 border border-[#7dd3fc]/80 space-y-1.5">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Lock className="w-4 h-4 text-[#0284c7]" />
              <span>Payment Method: Card on Your Google Play Account</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Charges are processed directly through your Google Play account&apos;s saved Visa / Mastercard / debit card. PK CHAT never asks for or stores card numbers or CVV codes.
            </p>
            {accountLabel && (
              <p className="text-[11px] font-semibold text-[#0369a1]">
                Google Play Account: {accountLabel}
              </p>
            )}
          </div>

          {product.id !== 'app_annual_5usd' && (
            <div className="p-3 rounded-xl bg-sky-50 border border-[#7dd3fc]/70 text-[11px] text-[#0c4a6e] flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-[#0284c7] shrink-0 mt-0.5" />
              <span>
                Paid Ad Status packages bill via Google Play Billing both during and after your 1-year app usage window.
              </span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-medium">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-[#7dd3fc] text-[#0c4a6e] font-semibold hover:bg-white/60 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConfirmPurchase()}
              className="px-5 py-2.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-60 text-white font-bold flex items-center gap-1.5 shadow-sm"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {busy
                  ? 'Confirming with Google Play...'
                  : `Pay $${product.priceUsd.toFixed(2)} via Google Play`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
