/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useEffect, useState } from 'react';
import { PkChatProvider, usePkChat } from './context/PkChatContext';
import { OnboardingFlow } from './components/OnboardingFlow';
import { ScreenNavigator } from './components/ScreenNavigator';
import { ChatWorkspace } from './components/ChatWorkspace';
import { CallsView } from './components/CallsView';
import { StatusUpdatesView } from './components/StatusUpdatesView';
import { AppLockOverlay } from './components/AppLockOverlay';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { SecurityShieldOverlay } from './components/SecurityShieldOverlay';
import {
  ClassicBlueRouteLoadingCard,
  ErrorBoundary,
  SafeRenderBoundary,
  lazyWithRetry,
} from './components/ErrorBoundary';
import { IncomingCallOverlay } from './components/IncomingCallOverlay';
import { WelcomeVoiceCallOverlay } from './components/WelcomeVoiceCallOverlay';
import { AuthReloginModal } from './components/AuthReloginModal';
import { getSupabaseConfigStatus } from './lib/supabaseClient';
import { AppI18nProvider } from './lib/i18n';
import { BRAND_LOGO_URL, PK_WORLD_PEACE_WALLPAPER_URL } from './data/constants';
import { initRemoteAppConfigSync } from './lib/remoteAppConfig';
import { initRuntimeSelfHealShield } from './lib/runtimeSelfHealShield';

const SafetyAndDisasterView = lazyWithRetry(() =>
  import('./components/SafetyAndDisasterView').then((m) => ({
    default: m.SafetyAndDisasterView,
  }))
);
const SettingsAndBillingView = lazyWithRetry(() =>
  import('./components/SettingsAndBillingView').then((m) => ({
    default: m.SettingsAndBillingView,
  }))
);
const AdminDashboardView = lazyWithRetry(() =>
  import('./components/AdminDashboardView').then((m) => ({
    default: m.AdminDashboardView,
  }))
);
const PKChatMirrorApp = lazyWithRetry(() =>
  import('./components/PKChatMirrorApp').then((m) => ({
    default: m.PKChatMirrorApp,
  }))
);

const ONBOARDING_SCREENS = new Set([
  'splash',
  'welcome',
  'phone_register',
  'profile_create',
  'language_select',
]);

function LocalizedAppShell() {
  const { appLanguage, worldLanguages } = usePkChat();
  const supabaseConfigError = getSupabaseConfigStatus().error;
  return (
    <AppI18nProvider appLanguageCode={appLanguage} dynamicLanguages={worldLanguages}>
      {supabaseConfigError && (
        <div
          role="alert"
          className="fixed top-0 inset-x-0 z-[1300] bg-rose-700 text-white text-xs font-medium px-4 py-2 text-center shadow-md"
        >
          {supabaseConfigError}
        </div>
      )}
      <SafeRenderBoundary label="PK Chat">
        <PkChatRouter />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="Security Shield" fallback={null}>
        <SecurityShieldOverlay />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="App Update" fallback={null}>
        <AppUpdateBanner />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="Session Sign In" fallback={null}>
        <AuthReloginModal />
      </SafeRenderBoundary>
      <SafeRenderBoundary compact label="Welcome Voice Call" fallback={null}>
        <WelcomeVoiceCallOverlay />
      </SafeRenderBoundary>
    </AppI18nProvider>
  );
}

function PkChatRouter() {
  const {
    activeScreen,
    authReady,
    supabaseUser,
    isLocalPreviewSession,
    userProfile,
    userAccountLoaded,
    appLanguage,
    appLanguageName,
    networkError,
    retryConnection,
    startTrialWithLanguage,
  } = usePkChat();
  const hasActiveSession = Boolean(supabaseUser || isLocalPreviewSession);
  const [hydrationStalled, setHydrationStalled] = useState(false);
  const waitingForHydration =
    hasActiveSession &&
    !ONBOARDING_SCREENS.has(activeScreen) &&
    (!userProfile || !userAccountLoaded) &&
    activeScreen !== 'disaster_alerts' &&
    activeScreen !== 'help_support';

  useEffect(() => {
    if (!waitingForHydration) {
      setHydrationStalled(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setHydrationStalled(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [waitingForHydration]);

  // WhatsApp-style native launch screen while persisted Supabase Auth session resolves
  // Prevents flashing onboarding screens for signed-in returning users on Android TWA/PWA
  if (!authReady && !hasActiveSession && ONBOARDING_SCREENS.has(activeScreen)) {
    return (
      <div
        data-native-launch-screen="true"
        className="min-h-[100dvh] w-full flex flex-col items-center justify-center bg-[#0A192F] text-white px-6 select-none"
      >
        <div className="flex flex-col items-center gap-5">
          <div className="w-24 h-24 aspect-square rounded-2xl overflow-hidden shadow-2xl bg-black">
            <img
              src={BRAND_LOGO_URL}
              alt="PK Chat"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="text-center space-y-1">
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-white">
              PK Chat
            </h1>
            <p className="text-xs font-medium text-sky-200/80">
              One World, One Chat
            </p>
          </div>
          <div
            aria-label="Loading PK Chat session"
            className="w-6 h-6 rounded-full border-2 border-sky-400 border-t-transparent animate-spin"
          />
        </div>
      </div>
    );
  }

  // Onboarding screens (1-7) or unauthenticated states
  if (ONBOARDING_SCREENS.has(activeScreen)) {
    // Allow viewing official disaster feeds or help even before full login if navigated directly
    return (
      <ErrorBoundary label="PK Chat Onboarding">
        <OnboardingFlow />
      </ErrorBoundary>
    );
  }

  // If user clicked into app screens before signing in, route cleanly to onboarding unless viewing public disaster/help screens
  if (!hasActiveSession && activeScreen !== 'disaster_alerts' && activeScreen !== 'help_support') {
    return (
      <ErrorBoundary label="PK Chat Onboarding">
        <OnboardingFlow />
      </ErrorBoundary>
    );
  }

  if (waitingForHydration) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-gradient-to-br from-[#cde9ff] via-[#e3f4ff] to-[#b5e0ff] dark:from-[#0b132b] dark:to-[#020617] px-6">
        <div className="max-w-sm w-full rounded-3xl bg-[#dff1ff]/88 dark:bg-slate-900/90 backdrop-blur-2xl border border-[#7dd3fc]/80 dark:border-slate-700 p-6 text-center space-y-4 shadow-xl">
          <div className="w-10 h-10 mx-auto rounded-full border-3 border-[#0284c7] border-t-transparent animate-spin" />
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {hydrationStalled ? 'Taking Longer Than Usual...' : 'Opening PK CHAT...'}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {networkError ||
                (hydrationStalled
                  ? 'Cloud profile sync is slow or offline. You can retry sync or enter PK CHAT using local cache.'
                  : 'Syncing your profile with Supabase & local storage.')}
            </p>
          </div>
          <div className="space-y-2">
            {(hydrationStalled || networkError) && (
              <button
                type="button"
                onClick={() => void retryConnection()}
                className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-[#0284c7] text-[#0284c7] hover:bg-sky-50 text-xs font-bold transition-colors"
              >
                Retry Cloud Sync
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                void startTrialWithLanguage({
                  languageCode: appLanguage || 'en',
                  languageName: appLanguageName || 'English',
                })
              }
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold transition-colors"
            >
              Enter PK CHAT Now
            </button>
          </div>
        </div>
        <SafeRenderBoundary compact label="Incoming Call">
          <IncomingCallOverlay />
        </SafeRenderBoundary>
      </div>
    );
  }

  const renderMainScreen = () => {
    switch (activeScreen) {
      case 'home':
      case 'contacts':
      case 'chat_list':
      case 'individual_chat':
      case 'group_chat':
        return (
          <SafeRenderBoundary label="Chats Workspace">
            <ChatWorkspace />
          </SafeRenderBoundary>
        );
      case 'status_updates':
        return (
          <SafeRenderBoundary label="Status Updates">
            <StatusUpdatesView />
          </SafeRenderBoundary>
        );
      case 'audio_call':
      case 'video_call':
        return (
          <SafeRenderBoundary label="Calls & Dialer">
            <CallsView />
          </SafeRenderBoundary>
        );
      case 'sos_emergency':
      case 'disaster_alerts':
        return (
          <SafeRenderBoundary label="Safety & Alerts">
            <Suspense fallback={<ClassicBlueRouteLoadingCard label="Loading Safety & Alerts..." />}>
              <SafetyAndDisasterView />
            </Suspense>
          </SafeRenderBoundary>
        );
      case 'mirror_preview':
        return (
          <SafeRenderBoundary label="Mobile Mirror View">
            <Suspense fallback={<ClassicBlueRouteLoadingCard label="Loading Mobile Mirror View..." />}>
              <PKChatMirrorApp />
            </Suspense>
          </SafeRenderBoundary>
        );
      case 'admin_dashboard':
        return (
          <SafeRenderBoundary label="Admin Console">
            <Suspense fallback={<ClassicBlueRouteLoadingCard label="Loading Admin Console..." />}>
              <AdminDashboardView />
            </Suspense>
          </SafeRenderBoundary>
        );
      case 'translation_settings':
      case 'wallpaper_gallery':
      case 'subscription':
      case 'payment_status':
      case 'profile':
      case 'privacy_security':
      case 'app_lock':
      case 'help_support':
      default:
        return (
          <SafeRenderBoundary label="Settings & Account">
            <Suspense fallback={<ClassicBlueRouteLoadingCard label="Loading Settings..." />}>
              <SettingsAndBillingView />
            </Suspense>
          </SafeRenderBoundary>
        );
    }
  };

  const renderBoundaryKey =
    activeScreen === 'audio_call' || activeScreen === 'video_call'
      ? 'calls_view'
      : activeScreen;

  return (
    <ErrorBoundary label="PK Chat Navigation">
      <ScreenNavigator>
        <SafeRenderBoundary key={renderBoundaryKey} label="PK Chat View">
          {renderMainScreen()}
        </SafeRenderBoundary>
        <SafeRenderBoundary compact label="App Lock" fallback={null}>
          <AppLockOverlay />
        </SafeRenderBoundary>
      </ScreenNavigator>
    </ErrorBoundary>
  );
}

export default function App() {
  useEffect(() => {
    const stopSelfHeal = initRuntimeSelfHealShield();
    const stopRemoteConfig = initRemoteAppConfigSync();
    if (typeof window !== 'undefined' && PK_WORLD_PEACE_WALLPAPER_URL) {
      const img = new window.Image();
      img.src = PK_WORLD_PEACE_WALLPAPER_URL;
    }
    return () => {
      stopSelfHeal();
      stopRemoteConfig();
    };
  }, []);

  return (
    <ErrorBoundary label="PK CHAT">
      <PkChatProvider>
        <LocalizedAppShell />
      </PkChatProvider>
    </ErrorBoundary>
  );
}
