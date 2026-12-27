import React from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { BRAND_LOGO_URL } from '../data/constants';
import { handleRuntimeSelfHeal } from '../lib/runtimeSelfHealShield';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  label?: string;
  compact?: boolean;
  fallback?: React.ReactNode;
  onRetry?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  autoRetryCount: number;
}

function ClassicBlueRecoveryCard({
  label,
  compact = false,
  onRetry,
  onReload,
}: {
  label?: string;
  compact?: boolean;
  onRetry: () => void;
  onReload: () => void;
}) {
  const titleText = label ? `${label} paused safely` : 'PK CHAT paused safely';

  if (compact) {
    return (
      <div
        role="alert"
        className="m-2 p-4 rounded-2xl bg-[#e3f3ff]/92 dark:bg-slate-900/92 backdrop-blur-xl border border-[#7dd3fc] dark:border-sky-800/70 shadow-md text-center space-y-2.5"
      >
        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/70 text-[#0369a1] dark:text-[#7dd3fc] text-[11px] font-semibold">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          <span>Safe Recovery</span>
        </div>
        <p className="text-sm font-bold text-slate-900 dark:text-white">{titleText}</p>
        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
          A temporary interruption occurred. Your chats and call data remain safe.
        </p>
        <div className="flex flex-wrap gap-2 justify-center pt-0.5">
          <button
            type="button"
            onClick={onRetry}
            className="px-3.5 py-1.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
          <button
            type="button"
            onClick={onReload}
            className="px-3.5 py-1.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-[#7dd3fc]/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold hover:bg-white dark:hover:bg-slate-700 transition-colors"
          >
            Reload App
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="min-h-[60vh] w-full bg-gradient-to-br from-[#d5eeff] via-[#e6f5ff] to-[#bfe4ff] dark:from-[#061224] dark:via-slate-950 dark:to-[#081a30] flex items-center justify-center p-6"
    >
      <div className="max-w-md w-full bg-[#e3f3ff]/88 dark:bg-slate-900/92 backdrop-blur-2xl border border-[#7dd3fc] dark:border-sky-800/70 rounded-3xl p-6 sm:p-8 shadow-xl text-center space-y-4">
        <div className="w-20 h-20 aspect-square mx-auto rounded-2xl overflow-hidden bg-black shadow-[0_0_24px_rgba(56,189,248,0.4)]">
          <img
            src={BRAND_LOGO_URL}
            alt="PK CHAT"
            className="w-full h-full object-contain"
            referrerPolicy="no-referrer"
          />
        </div>
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-100 dark:bg-sky-950/70 text-[#0369a1] dark:text-[#7dd3fc] text-xs font-semibold">
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>Connection &amp; Safety Recovery</span>
        </div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">{titleText}</h1>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          A temporary interruption occurred. Your chats, phone number, and account remain completely safe.
        </p>
        <div className="flex flex-wrap gap-2.5 pt-2 justify-center">
          <button
            type="button"
            onClick={onRetry}
            className="px-4 py-2.5 rounded-xl bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Now</span>
          </button>
          <button
            type="button"
            onClick={onReload}
            className="px-4 py-2.5 rounded-xl bg-white/85 dark:bg-slate-800 border border-[#7dd3fc]/80 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-white dark:hover:bg-slate-700 transition-colors"
          >
            Reload App
          </button>
        </div>
      </div>
    </div>
  );
}

export function ClassicBlueRouteLoadingCard({ label = 'Loading view...' }: { label?: string }) {
  return (
    <div className="min-h-[55vh] w-full flex items-center justify-center p-6">
      <div className="max-w-xs w-full rounded-3xl bg-[#e3f3ff]/88 dark:bg-slate-900/90 backdrop-blur-2xl border border-[#7dd3fc] dark:border-sky-800/60 p-6 text-center space-y-3 shadow-lg">
        <div className="w-9 h-9 mx-auto rounded-full border-3 border-[#0284c7] border-t-transparent animate-spin" />
        <p className="text-xs font-semibold text-[#0369a1] dark:text-[#7dd3fc]">{label}</p>
      </div>
    </div>
  );
}

export function lazyWithRetry<T extends React.ComponentType<Record<string, never>>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await factory();
      } catch (err) {
        lastError = err;
        if (attempt < 2) {
          await new Promise((resolve) => globalThis.setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    }
    const errMsg = lastError instanceof Error ? lastError.message : String(lastError || '');
    handleRuntimeSelfHeal(errMsg);
    throw lastError;
  });
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private autoRecoverTimer: number | null = null;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '', autoRetryCount: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      message: error?.message || 'Unexpected network or rendering interruption.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(
      `PK CHAT UI Recovery Boundary (${this.props.label || 'root'}) caught error:`,
      error,
      info
    );
    const healed = handleRuntimeSelfHeal(error?.message || '');
    // Automatically self-heal transient faults smoothly up to 2 times without losing user context
    if (this.state.autoRetryCount < 2 && typeof window !== 'undefined') {
      if (this.autoRecoverTimer) {
        window.clearTimeout(this.autoRecoverTimer);
      }
      this.autoRecoverTimer = window.setTimeout(
        () => {
          this.setState((prev) => ({
            hasError: false,
            message: '',
            autoRetryCount: prev.autoRetryCount + 1,
          }));
        },
        healed ? 180 : 450
      );
    }
  }

  componentWillUnmount(): void {
    if (this.autoRecoverTimer && typeof window !== 'undefined') {
      window.clearTimeout(this.autoRecoverTimer);
      this.autoRecoverTimer = null;
    }
  }

  private handleRecover = () => {
    this.setState({ hasError: false, message: '', autoRetryCount: 0 });
    this.props.onRetry?.();
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    if (this.props.fallback !== undefined) {
      return this.props.fallback;
    }

    const card = (
      <ClassicBlueRecoveryCard
        label={this.props.label}
        compact={this.props.compact}
        onRetry={this.handleRecover}
        onReload={this.handleReload}
      />
    );

    if (this.props.compact) {
      return card;
    }
    return <div className="min-h-screen w-full">{card}</div>;
  }
}

interface SafeRenderBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  label?: string;
  compact?: boolean;
  onRetry?: () => void;
}

interface SafeRenderBoundaryState {
  hasError: boolean;
}

export class SafeRenderBoundary extends React.Component<
  SafeRenderBoundaryProps,
  SafeRenderBoundaryState
> {
  constructor(props: SafeRenderBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): SafeRenderBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.warn(`PK Chat SafeRenderBoundary (${this.props.label || 'section'}):`, error?.message);
    handleRuntimeSelfHeal(error?.message || '');
  }

  private handleRetry = () => {
    this.setState({ hasError: false });
    this.props.onRetry?.();
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    if (this.props.fallback !== undefined) {
      return this.props.fallback;
    }
    return (
      <ClassicBlueRecoveryCard
        label={this.props.label}
        compact={this.props.compact}
        onRetry={this.handleRetry}
        onReload={this.handleReload}
      />
    );
  }
}

