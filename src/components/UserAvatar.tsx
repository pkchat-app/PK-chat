import React, { useState } from 'react';
import { Ban, User, Users } from 'lucide-react';
import { BRAND_LOGO_URL } from '../data/constants';

export function sanitizeUserAvatarUrl(src?: string | null): string {
  if (!src) return '';
  const trimmed = src.trim();
  if (
    !trimmed ||
    trimmed === BRAND_LOGO_URL ||
    trimmed.includes('pk-chat-logo') ||
    trimmed.includes('WhatsApp_Image_2026-11-14') ||
    trimmed.includes('WhatsApp_Image_2026-11-18_at_4.59.42_PM_e151f1c5') ||
    trimmed.includes('WhatsApp_Image_2026-12-16_at_11.38.29_AM_25539e81')
  ) {
    return '';
  }
  return trimmed;
}

const AVATAR_TONES = [
  'bg-[#0284c7] text-white',
  'bg-sky-700 text-white',
  'bg-blue-700 text-white',
  'bg-indigo-700 text-white',
  'bg-cyan-700 text-white',
  'bg-slate-700 text-white',
];

function getInitials(name?: string): string {
  const clean = (name || '').trim();
  if (
    !clean ||
    /^friend$/i.test(clean) ||
    /^pk\s*(?:chat\s*)?(user|member)$/i.test(clean) ||
    /^\+?[\d\s().-]{5,}$/.test(clean)
  ) {
    return '';
  }
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

function getToneClass(name?: string): string {
  const clean = name || 'PK';
  let sum = 0;
  for (let i = 0; i < clean.length; i++) {
    sum = (sum + clean.charCodeAt(i)) % AVATAR_TONES.length;
  }
  return AVATAR_TONES[sum];
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', string> = {
  xs: 'w-7 h-7 text-[10px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-24 h-24 text-2xl',
};

export interface UserAvatarStatusRing {
  totalSegments: number;
  unseenSegments: number;
  isMine?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}

const RING_BOX_PX: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', number> = {
  xs: 34,
  sm: 44,
  md: 54,
  lg: 74,
  xl: 108,
};

export function UserAvatar({
  src,
  name,
  size = 'md',
  isGroup = false,
  blocked = false,
  statusRing,
  className = '',
}: {
  src?: string | null;
  name?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isGroup?: boolean;
  blocked?: boolean;
  statusRing?: UserAvatarStatusRing | null;
  className?: string;
}) {
  const cleanSrc = sanitizeUserAvatarUrl(src);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imgFailed = Boolean(cleanSrc && failedSrc === cleanSrc);

  const sizeCls = SIZE_CLASSES[size];

  const renderCoreAvatar = () => {
    if (blocked) {
      return (
        <div
          className={`${sizeCls} rounded-full bg-slate-200 dark:bg-slate-800 text-rose-600 dark:text-rose-400 flex items-center justify-center font-bold shrink-0 border border-slate-300 dark:border-slate-700 ${className}`}
          aria-label={name ? `${name} (Blocked)` : 'Blocked user'}
        >
          <Ban className="w-4 h-4" />
        </div>
      );
    }

    if (cleanSrc && !imgFailed) {
      return (
        <img
          src={cleanSrc}
          alt={name || 'Profile avatar'}
          onError={() => setFailedSrc(cleanSrc)}
          className={`${sizeCls} rounded-full object-cover shrink-0 border border-sky-200/80 dark:border-sky-700/60 ${className}`}
          referrerPolicy="no-referrer"
        />
      );
    }

    if (isGroup) {
      return (
        <div
          className={`${sizeCls} rounded-full bg-[#0284c7] text-white flex items-center justify-center font-bold shrink-0 border border-white/25 ${className}`}
          aria-label={name || 'Group chat'}
        >
          <Users className={size === 'sm' ? 'w-4 h-4' : 'w-5 h-5'} />
        </div>
      );
    }

    const initials = getInitials(name);
    const toneCls = getToneClass(name);

    return (
      <div
        className={`${sizeCls} rounded-full ${toneCls} flex items-center justify-center font-bold shrink-0 border border-white/25 select-none ${className}`}
        aria-label={name || 'User profile'}
      >
        {initials || <User className={size === 'xl' ? 'w-10 h-10' : 'w-4 h-4'} />}
      </div>
    );
  };

  const ringCount = !blocked && statusRing ? Math.min(Math.max(0, statusRing.totalSegments), 12) : 0;
  if (ringCount === 0) {
    return renderCoreAvatar();
  }

  const unseenCount = Math.min(Math.max(0, statusRing?.unseenSegments ?? 0), ringCount);
  const boxPx = RING_BOX_PX[size];
  const center = boxPx / 2;
  const strokeWidth = size === 'xs' || size === 'sm' ? 2.4 : 2.8;
  const radius = center - strokeWidth / 2 - 0.5;
  const circumference = 2 * Math.PI * radius;
  const gap = ringCount > 1 ? (size === 'xs' || size === 'sm' ? 4 : 5) : 0;
  const segLen = Math.max(5, (circumference - gap * ringCount) / ringCount);
  const gradId = `pk-avatar-frost-ring-${size}`;

  const ringSvg = (
    <svg
      className="pointer-events-none absolute inset-0 -rotate-90 drop-shadow-[0_0_5px_rgba(56,189,248,0.5)]"
      width={boxPx}
      height={boxPx}
      viewBox={`0 0 ${boxPx} ${boxPx}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#BAE6FD" />
          <stop offset="50%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
      </defs>
      {/* Translucent frosted-glass under-ring */}
      <circle
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        stroke="rgba(224, 242, 254, 0.55)"
        strokeWidth={strokeWidth + 1.4}
      />
      {Array.from({ length: ringCount }).map((_, idx) => {
        const isActiveArc = statusRing?.isMine ? true : idx >= ringCount - unseenCount;
        const offset = -(idx * (segLen + gap));
        return (
          <circle
            key={idx}
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={isActiveArc ? `url(#${gradId})` : 'rgba(125, 211, 252, 0.45)'}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${segLen} ${circumference}`}
            strokeDashoffset={offset}
          />
        );
      })}
    </svg>
  );

  if (statusRing?.onClick) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          statusRing.onClick?.();
        }}
        data-status-ring={unseenCount > 0 || statusRing.isMine ? 'unseen' : 'viewed'}
        aria-label={statusRing.ariaLabel || `View ${name || 'user'}'s status`}
        style={{ width: boxPx, height: boxPx }}
        className="relative rounded-full flex items-center justify-center shrink-0 bg-sky-100/35 backdrop-blur-md transition-transform hover:scale-[1.03] active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
      >
        {ringSvg}
        {renderCoreAvatar()}
      </button>
    );
  }

  return (
    <div
      data-status-ring={unseenCount > 0 || statusRing?.isMine ? 'unseen' : 'viewed'}
      style={{ width: boxPx, height: boxPx }}
      className="relative rounded-full flex items-center justify-center shrink-0 bg-sky-100/35 backdrop-blur-md"
    >
      {ringSvg}
      {renderCoreAvatar()}
    </div>
  );
}

