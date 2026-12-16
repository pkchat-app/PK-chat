import React, { useState } from 'react';
import { Check } from 'lucide-react';
import { BRAND_LOGO_URL } from '../data/constants';
import { PkUnityEmblemSvg } from './PkChatQrEmblem';

export interface OfficialChannelAvatarProps {
  size?: 'xs' | 'header' | 'list';
  showVerifiedBadge?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<'xs' | 'header' | 'list', { box: string; px: number; badge: string; check: string }> = {
  xs: { box: 'w-5 h-5', px: 20, badge: 'w-2.5 h-2.5', check: 'w-1.5 h-1.5' },
  header: { box: 'w-9 h-9', px: 36, badge: 'w-3.5 h-3.5', check: 'w-2 h-2' },
  list: { box: 'w-[48px] h-[48px]', px: 48, badge: 'w-4 h-4', check: 'w-2.5 h-2.5' },
};

/**
 * Official avatar for "PK Chat Official" (com.pkset.app official channel):
 * Strictly renders the official PK CHAT brand logo/emblem inside a circular Classic Blue frame.
 */
export function PkChatOfficialAvatar({
  size = 'list',
  showVerifiedBadge = false,
  className = '',
}: OfficialChannelAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const cfg = SIZE_CLASSES[size];

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${cfg.box} aspect-square rounded-xl overflow-hidden bg-black shadow-xs flex items-center justify-center`}
        aria-label="PK Chat Official brand logo"
      >
        {!imgFailed ? (
          <img
            src={BRAND_LOGO_URL}
            alt="PK Chat Official Logo"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-contain"
          />
        ) : (
          <PkUnityEmblemSvg size={cfg.px} className="w-full h-full" />
        )}
      </div>
      {showVerifiedBadge && (
        <span
          aria-label="Verified PK Chat Official"
          className={`absolute -bottom-0.5 -right-0.5 ${cfg.badge} rounded-full bg-[#0284c7] text-white border-2 border-white dark:border-[#111B21] flex items-center justify-center`}
        >
          <Check className={`${cfg.check} stroke-[3]`} />
        </span>
      )}
    </div>
  );
}

/**
 * Distinct natural safety avatar for "PK Global Alert Official":
 * Circular Classic Blue globe with subtle weather/nature motifs (sun, mountain, ocean wave)
 * and an official safety alert-shield mark. Zero green tones.
 */
export function PkGlobalAlertOfficialAvatar({
  size = 'list',
  showVerifiedBadge = false,
  className = '',
}: OfficialChannelAvatarProps) {
  const cfg = SIZE_CLASSES[size];
  const uid = size;

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${cfg.box} rounded-full overflow-hidden shadow-xs flex items-center justify-center bg-[#0284c7] border-2 border-[#7dd3fc]`}
        aria-label="PK Global Alert Official safety globe emblem"
      >
        <svg
          width={cfg.px}
          height={cfg.px}
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-full h-full"
          role="img"
          aria-label="PK Global Alert Official natural safety globe and shield"
        >
          <defs>
            <linearGradient id={`pkGlobalSky_${uid}`} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="52%" stopColor="#0284C7" />
              <stop offset="100%" stopColor="#0C4A6E" />
            </linearGradient>
            <linearGradient id={`pkGlobalShield_${uid}`} x1="40" y1="32" x2="58" y2="58" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#EF4444" />
              <stop offset="100%" stopColor="#B91C1C" />
            </linearGradient>
            <clipPath id={`pkGlobalClip_${uid}`}>
              <circle cx="32" cy="32" r="30" />
            </clipPath>
          </defs>

          {/* Circular Blue Globe Base */}
          <g clipPath={`url(#pkGlobalClip_${uid})`}>
            <circle cx="32" cy="32" r="30" fill={`url(#pkGlobalSky_${uid})`} />

            {/* Subtle Globe Meridian & Latitude Arcs */}
            <ellipse
              cx="32"
              cy="32"
              rx="14"
              ry="29"
              stroke="#BAE6FD"
              strokeOpacity="0.4"
              strokeWidth="1.2"
            />
            <ellipse
              cx="32"
              cy="32"
              rx="24"
              ry="29"
              stroke="#BAE6FD"
              strokeOpacity="0.25"
              strokeWidth="1"
            />
            <path
              d="M4 24 C18 28, 46 28, 60 24"
              stroke="#BAE6FD"
              strokeOpacity="0.35"
              strokeWidth="1.1"
              fill="none"
            />

            {/* Subtle Sun Weather Motif (Upper Right Sky) */}
            <circle cx="44" cy="17" r="5.2" fill="#FDE047" />
            <circle cx="44" cy="17" r="7.8" fill="#FEF08A" fillOpacity="0.28" />

            {/* Subtle Soft Cloud Accent (Upper Left) */}
            <path
              d="M14 21.5 C14 19.3, 15.8 17.7, 18 17.9 C19 16, 21.4 15.2, 23.4 16.3 C25 16.3, 26.4 17.6, 26.4 19.3 C26.4 20.8, 25.1 22, 23.6 22 L15.6 22 C14.7 22, 14 21.8, 14 21.5 Z"
              fill="#F0F9FF"
              fillOpacity="0.88"
            />

            {/* Subtle Mountain Peaks Motif */}
            <path
              d="M4 44 L17 28 L27 40 L35 31 L48 44 Z"
              fill="#E0F2FE"
              fillOpacity="0.88"
            />
            <path
              d="M17 28 L21.4 33.4 L18.3 32.5 L16.3 34.1 L13.2 32.8 Z"
              fill="#FFFFFF"
            />
            <path
              d="M35 31 L39.2 35.6 L36.3 34.8 L34.4 36.1 L31.8 34.7 Z"
              fill="#FFFFFF"
            />

            {/* Subtle Ocean Wave Motif Along Lower Globe */}
            <path
              d="M2 44 C10 39.5, 18 46.5, 27 43 C35 39.8, 44 45.8, 62 42 L62 64 L2 64 Z"
              fill="#0369A1"
            />
            <path
              d="M2 46.5 C11 42.5, 19 49.2, 28 45.8 C36 42.8, 45 48.2, 62 45"
              stroke="#BAE6FD"
              strokeWidth="2.1"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d="M4 52 C14 48.5, 23 54.5, 34 51.5 C43 49, 52 53, 60 51"
              stroke="#7DD3FC"
              strokeOpacity="0.8"
              strokeWidth="1.6"
              strokeLinecap="round"
              fill="none"
            />
          </g>

          {/* Official Safety Alert-Shield Emblem (Lower-Right Crest) */}
          <path
            d="M47.5 31.5 L57 35 V43.2 C57 49.4 52.8 54.4 47.5 56.8 C42.2 54.4 38 49.4 38 43.2 V35 L47.5 31.5 Z"
            fill={`url(#pkGlobalShield_${uid})`}
            stroke="#FFFFFF"
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          {/* Crisp Exclamation Alert Mark Inside Shield */}
          <rect x="46.2" y="37.6" width="2.6" height="8.2" rx="1.3" fill="#FFFFFF" />
          <circle cx="47.5" cy="49.2" r="1.5" fill="#FFFFFF" />
        </svg>
      </div>
      {showVerifiedBadge && (
        <span
          aria-label="Verified PK Global Alert Official"
          className={`absolute -bottom-0.5 -right-0.5 ${cfg.badge} rounded-full bg-[#0284c7] text-white border-2 border-white dark:border-[#111B21] flex items-center justify-center`}
        >
          <Check className={`${cfg.check} stroke-[3]`} />
        </span>
      )}
    </div>
  );
}
