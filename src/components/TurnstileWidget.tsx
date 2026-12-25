import React, { useEffect, useRef, useState } from 'react';

const TURNSTILE_SCRIPT_ID = 'cf-turnstile-api-script';
const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          size?: 'normal' | 'compact' | 'flexible';
          action?: string;
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: (errorCode?: string) => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

export function getTurnstileSiteKey(): string {
  if (typeof import.meta === 'undefined' || !import.meta.env) return '';
  const raw = (import.meta.env as Record<string, string | undefined>).VITE_TURNSTILE_SITE_KEY;
  return typeof raw === 'string' ? raw.trim() : '';
}

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.turnstile) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      const onLoad = () => resolve();
      const onError = () => reject(new Error('Failed to load Cloudflare Turnstile script.'));
      existing.addEventListener('load', onLoad, { once: true });
      existing.addEventListener('error', onError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Cloudflare Turnstile script.'));
    document.head.appendChild(script);
  });
}

interface TurnstileWidgetProps {
  siteKey: string;
  onToken: (token: string) => void;
  onExpire: () => void;
  onError?: (reason?: string) => void;
  resetKey?: number;
  action?: string;
}

export function TurnstileWidget({
  siteKey,
  onToken,
  onExpire,
  onError,
  resetKey = 0,
  action = 'login_email_otp',
}: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const onTokenRef = useRef(onToken);
  const onExpireRef = useRef(onExpire);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onTokenRef.current = onToken;
    onExpireRef.current = onExpire;
    onErrorRef.current = onError;
  }, [onToken, onExpire, onError]);

  useEffect(() => {
    const cleanKey = siteKey.trim();
    if (!cleanKey) return;

    let cancelled = false;
    setLoadFailed(false);

    void loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // Non-fatal cleanup
          }
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: cleanKey,
          theme: 'light',
          size: 'flexible',
          action,
          callback: (token) => onTokenRef.current(token),
          'expired-callback': () => onExpireRef.current(),
          'error-callback': (code) => {
            onExpireRef.current();
            onErrorRef.current?.(code || 'CAPTCHA verification failed. Please retry.');
          },
        });
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        onErrorRef.current?.('Unable to load security check. Check your connection and retry.');
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Non-fatal cleanup
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, action]);

  useEffect(() => {
    if (resetKey <= 0) return;
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Non-fatal reset
      }
    }
  }, [resetKey]);

  if (!siteKey.trim()) return null;

  return (
    <div className="w-full flex flex-col items-center gap-1.5" data-pk-turnstile="true">
      <div ref={containerRef} className="w-full min-h-[65px] flex items-center justify-center" />
      {loadFailed && (
        <p className="text-[11px] font-medium text-rose-700 text-center">
          Security check could not load. Please check your network and reload.
        </p>
      )}
    </div>
  );
}
