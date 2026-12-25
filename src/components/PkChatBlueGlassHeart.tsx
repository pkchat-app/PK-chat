import React, { useId } from 'react';

export interface PkChatBlueGlassHeartProps {
  className?: string;
  size?: number;
  filled?: boolean;
  label?: string;
  glow?: boolean;
}

/**
 * PK CHAT Signature Glossy Cyan-Blue 3D Glass Heart.
 * Strictly cyan-to-sapphire translucent crystal finish — never green, never plain red.
 */
export const PkChatBlueGlassHeart: React.FC<PkChatBlueGlassHeartProps> = ({
  className = '',
  size = 24,
  filled = true,
  label = 'PK CHAT glossy cyan-blue 3D glass heart',
  glow = true,
}) => {
  const uid = useId().replace(/:/g, '');
  const bodyGradId = `pkGlassBody_${uid}`;
  const innerGlowId = `pkGlassInner_${uid}`;
  const specGradId = `pkGlassSpec_${uid}`;
  const rimGradId = `pkGlassRim_${uid}`;
  const causticId = `pkGlassCaustic_${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role="img"
      aria-label={label}
      className={`inline-block shrink-0 select-none ${
        glow && filled
          ? 'drop-shadow-[0_4px_10px_rgba(6,182,212,0.52)]'
          : 'drop-shadow-[0_2px_5px_rgba(2,132,199,0.28)]'
      } ${className}`}
    >
      <defs>
        <linearGradient id={bodyGradId} x1="10" y1="6" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#cffafe" />
          <stop offset="22%" stopColor="#38bdf8" />
          <stop offset="56%" stopColor="#06b6d4" />
          <stop offset="84%" stopColor="#0284c7" />
          <stop offset="100%" stopColor="#075985" />
        </linearGradient>

        <radialGradient id={innerGlowId} cx="34%" cy="28%" r="64%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
          <stop offset="32%" stopColor="#67e8f9" stopOpacity="0.62" />
          <stop offset="72%" stopColor="#0284c7" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#0369a1" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={specGradId} x1="14" y1="12" x2="36" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
          <stop offset="65%" stopColor="#e0f2fe" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>

        <linearGradient id={rimGradId} x1="8" y1="8" x2="58" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="45%" stopColor="#7dd3fc" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#0369a1" stopOpacity="0.95" />
        </linearGradient>

        <radialGradient id={causticId} cx="52%" cy="74%" r="36%">
          <stop offset="0%" stopColor="#a5f3fc" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#06b6d4" stopOpacity="0" />
        </radialGradient>
      </defs>

      {filled ? (
        <>
          {/* Outer glossy crystal heart volume */}
          <path
            d="M32 57.2C30.8 57.2 29.7 56.8 28.8 56C14.1 43.2 6.2 33.8 6.2 22.8C6.2 14.3 12.8 7.8 21.1 7.8C25.9 7.8 29.7 10.1 32 13.5C34.3 10.1 38.1 7.8 42.9 7.8C51.2 7.8 57.8 14.3 57.8 22.8C57.8 33.8 49.9 43.2 35.2 56C34.3 56.8 33.2 57.2 32 57.2Z"
            fill={`url(#${bodyGradId})`}
            stroke={`url(#${rimGradId})`}
            strokeWidth="2"
          />

          {/* 3D refractive inner core glow */}
          <path
            d="M32 53.4C18.5 41.7 10.4 33 10.4 23C10.4 16.5 15.3 11.8 21.4 11.8C25.7 11.8 29.1 14.2 31.1 17.5L32 19L32.9 17.5C34.9 14.2 38.3 11.8 42.6 11.8C48.7 11.8 53.6 16.5 53.6 23C53.6 33 45.5 41.7 32 53.4Z"
            fill={`url(#${innerGlowId})`}
          />

          {/* Bottom cyan glass caustic reflection */}
          <ellipse cx="32.5" cy="43.5" rx="13" ry="6.5" fill={`url(#${causticId})`} />

          {/* Crisp top-left curved glass highlight */}
          <path
            d="M14.2 21.4C14.4 16.2 18.2 13 22.8 13.1C24.4 13.1 25.3 14.4 24.4 15.6C21.4 17.4 18.7 20.4 17.4 24.2C16.8 25.7 14.1 24.6 14.2 21.4Z"
            fill={`url(#${specGradId})`}
          />

          {/* Secondary right-lobe glass sheen */}
          <path
            d="M44.4 13.4C48.6 13.8 51.8 17.2 51.8 21.8C51.8 23.4 49.9 23.8 49.3 22.4C48.1 19.3 46.2 16.8 43.5 15.3C42.5 14.7 43.1 13.2 44.4 13.4Z"
            fill="#e0f7ff"
            fillOpacity="0.65"
          />

          {/* Tiny starlight crystal glint */}
          <circle cx="20.4" cy="17.2" r="2.1" fill="#ffffff" fillOpacity="0.92" />
        </>
      ) : (
        /* Translucent cyan-glass outline state (unliked) */
        <path
          d="M32 55.6C31 55.6 30.1 55.2 29.3 54.5C15.5 42.4 8 33.4 8 23C8 15.2 14.1 9.2 21.7 9.2C26.1 9.2 29.7 11.4 32 14.7C34.3 11.4 37.9 9.2 42.3 9.2C49.9 9.2 56 15.2 56 23C56 33.4 48.5 42.4 34.7 54.5C33.9 55.2 33 55.6 32 55.6Z"
          fill="rgba(56, 189, 248, 0.16)"
          stroke="#7dd3fc"
          strokeWidth="3.2"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
};

export const ClassicBlueMarbleHeart = PkChatBlueGlassHeart;

export interface HeartShowerParticle {
  id: string;
  leftPct: number;
  sizePx: number;
  delayMs: number;
  durationMs: number;
  driftPx: number;
  rotateDeg: number;
}

export function createBlueGlassHeartShower(
  count = 22,
  seedPrefix = 'pkchat',
  options?: { quickBurst?: boolean }
): HeartShowerParticle[] {
  const safeCount = Math.max(18, Math.min(28, Math.round(count)));
  const quick = Boolean(options?.quickBurst);
  return Array.from({ length: safeCount }, (_, idx) => {
    const lane = ((idx + 0.5) / safeCount) * 88 + 6;
    const jitter = ((idx * 37) % 11) - 5;
    return {
      id: `${seedPrefix}_${idx}_${Date.now()}`,
      leftPct: Math.max(4, Math.min(94, lane + jitter)),
      sizePx: 18 + ((idx * 7) % 14),
      delayMs: quick ? (idx % 6) * 45 : (idx % 7) * 90 + Math.floor(idx / 7) * 110,
      durationMs: quick ? 760 + ((idx * 71) % 240) : 1400 + ((idx * 131) % 580),
      driftPx: ((idx % 2 === 0 ? 1 : -1) * (10 + ((idx * 13) % 22))),
      rotateDeg: (idx % 2 === 0 ? 1 : -1) * (8 + ((idx * 11) % 20)),
    };
  });
}

/**
 * Reusable top-to-bottom falling Classic Blue Marble heart shower overlay.
 */
export const PkChatHeartShowerOverlay: React.FC<{
  particles: HeartShowerParticle[];
  className?: string;
  fadingOut?: boolean;
}> = ({ particles, className = '', fadingOut = false }) => {
  if (!particles.length) return null;
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden z-[90] transition-opacity duration-300 ${
        fadingOut ? 'opacity-0' : 'opacity-100'
      } ${className}`}
    >
      {particles.map((item) => (
        <span
          key={item.id}
          style={
            {
              left: `${item.leftPct}%`,
              top: '-48px',
              animationDelay: `${item.delayMs}ms`,
              animationDuration: `${item.durationMs}ms`,
              ['--pk-heart-drift' as string]: `${item.driftPx}px`,
              ['--pk-heart-rot' as string]: `${item.rotateDeg}deg`,
            } as React.CSSProperties
          }
          className="absolute animate-pk-heart-fall-top-bottom will-change-transform"
        >
          <PkChatBlueGlassHeart size={item.sizePx} filled glow />
        </span>
      ))}
    </div>
  );
};
