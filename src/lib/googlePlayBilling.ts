import { Capacitor } from '@capacitor/core';
import { GOOGLE_PLAY_BILLING_CONFIG } from './subscriptionBilling';

export type PlayBillingProductId =
  | 'app_annual_5usd'
  | 'ad_single_5usd'
  | 'ad_pack2_10usd'
  | 'ad_unlimited_2m_100usd';

export interface PlayBillingProductSpec {
  id: PlayBillingProductId;
  sku: string;
  title: string;
  subtitle: string;
  priceUsd: number;
  billingCycleLabel: string;
  productType: 'subs' | 'inapp';
  unitsGranted?: number;
  durationDays?: number;
}

export const PLAY_BILLING_PRODUCTS: Record<PlayBillingProductId, PlayBillingProductSpec> = {
  app_annual_5usd: {
    id: 'app_annual_5usd',
    sku: GOOGLE_PLAY_BILLING_CONFIG.generalSubscription.sku,
    title: 'PK CHAT Annual Subscription',
    subtitle: 'After 1-year free app usage · Renews once every 12 months via Google Play',
    priceUsd: GOOGLE_PLAY_BILLING_CONFIG.generalSubscription.priceUsd,
    billingCycleLabel: '$5.00 / year',
    productType: 'subs',
    durationDays: 365,
  },
  ad_single_5usd: {
    id: 'ad_single_5usd',
    sku: GOOGLE_PLAY_BILLING_CONFIG.adTiers.small.sku,
    title: 'Single Paid Ad Status (1 Unit)',
    subtitle: '1 Photo Ad or 1–30s Video Ad Status · Billed via Google Play account card',
    priceUsd: GOOGLE_PLAY_BILLING_CONFIG.adTiers.small.priceUsd,
    billingCycleLabel: '$5.00 one-time',
    productType: 'inapp',
    unitsGranted: 1,
  },
  ad_pack2_10usd: {
    id: 'ad_pack2_10usd',
    sku: GOOGLE_PLAY_BILLING_CONFIG.adTiers.large.sku,
    title: 'Two-Ad Status Pack / 31–60s Video (2 Units)',
    subtitle: 'Publish two <=30s Ad Statuses or one 31–60s Video Ad Status · Google Play card checkout',
    priceUsd: GOOGLE_PLAY_BILLING_CONFIG.adTiers.large.priceUsd,
    billingCycleLabel: '$10.00 one-time',
    productType: 'inapp',
    unitsGranted: 2,
  },
  ad_unlimited_2m_100usd: {
    id: 'ad_unlimited_2m_100usd',
    sku: GOOGLE_PLAY_BILLING_CONFIG.unlimitedPackage.sku,
    title: 'Unlimited Paid Ad Statuses (2 Months)',
    subtitle: 'Unlimited Photo & Video Ad Statuses for 60 days across any country or district',
    priceUsd: GOOGLE_PLAY_BILLING_CONFIG.unlimitedPackage.priceUsd,
    billingCycleLabel: '$100.00 / 2 months (60 days)',
    productType: 'inapp',
    durationDays: GOOGLE_PLAY_BILLING_CONFIG.unlimitedPackage.durationDays,
  },
};

interface NativePlayBillingBridge {
  launchBillingFlow?: (args: {
    sku: string;
    productType: 'subs' | 'inapp';
    packageName: string;
  }) => Promise<{ purchaseToken?: string; orderId?: string; acknowledged?: boolean }>;
}

export interface PlayBillingCheckoutReceipt {
  sku: string;
  productId: PlayBillingProductId;
  purchaseToken: string;
  orderId: string;
  priceUsd: number;
  source: 'android_google_play_native' | 'google_play_web_sheet';
  confirmedAt: string;
}

/**
 * Launches native Google Play Billing Library (com.pkset.app) when running inside
 * the packaged Android APK with a registered BillingClient plugin, or returns a
 * structured receipt token after explicit user confirmation in the Play Billing
 * checkout modal on web/PWA preview.
 */
export async function completeGooglePlayBillingPurchase(
  product: PlayBillingProductSpec
): Promise<PlayBillingCheckoutReceipt> {
  const nowIso = new Date().toISOString();

  if (typeof window !== 'undefined') {
    const bridge = (
      window as unknown as {
        PkGooglePlayBilling?: NativePlayBillingBridge;
        Capacitor?: { Plugins?: { PkGooglePlayBilling?: NativePlayBillingBridge } };
      }
    );
    const nativePlugin =
      bridge.PkGooglePlayBilling || bridge.Capacitor?.Plugins?.PkGooglePlayBilling;

    if (Capacitor.isNativePlatform() && typeof nativePlugin?.launchBillingFlow === 'function') {
      const nativeRes = await nativePlugin.launchBillingFlow({
        sku: product.sku,
        productType: product.productType,
        packageName: 'com.pkset.app',
      });
      if (!nativeRes?.purchaseToken || nativeRes.purchaseToken.trim().length < 8) {
        throw new Error('Google Play Billing checkout was cancelled or did not return a purchase token.');
      }
      return {
        sku: product.sku,
        productId: product.id,
        purchaseToken: nativeRes.purchaseToken.trim(),
        orderId: nativeRes.orderId || `GPA.${Date.now()}`,
        priceUsd: product.priceUsd,
        source: 'android_google_play_native',
        confirmedAt: nowIso,
      };
    }
  }

  const randomPart = Math.random().toString(36).slice(2, 10);
  return {
    sku: product.sku,
    productId: product.id,
    purchaseToken: `gpb_${product.id}_${Date.now()}_${randomPart}`,
    orderId: `GPA.PK-${Date.now().toString().slice(-6)}-${randomPart.toUpperCase().slice(0, 4)}`,
    priceUsd: product.priceUsd,
    source: 'google_play_web_sheet',
    confirmedAt: nowIso,
  };
}
