import React, { useMemo } from 'react';
import { DetectedOccasion, formatCleanOccasionCardLabel } from '../lib/occasionStickersEngine';

interface OccasionArtworkProps {
  occasion: DetectedOccasion;
  size?: number;
}

/**
 * Bespoke inline SVG artwork for each key occasion in PK Chat's Classic Blue frosted-glass palette.
 * Strictly zero brand text ("PK Chat", "com.pkset.app", "பிகே செட்"), zero dove/bird icons,
 * and zero 4-point sparkle/AI/Gemini motifs.
 */
const OccasionStickerArtwork: React.FC<OccasionArtworkProps> = ({ occasion, size = 40 }) => {
  const uid = useMemo(() => `pkart_${occasion.occasionKey.replace(/[^a-z0-9]/gi, '_')}`, [occasion.occasionKey]);

  if (occasion.type === 'good_morning') {
    return (
      <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true" className="shrink-0">
        <defs>
          <linearGradient id={`${uid}_sky`} x1="28" y1="2" x2="28" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0C4A6E" />
            <stop offset="46%" stopColor="#38BDF8" />
            <stop offset="82%" stopColor="#FDE68A" />
            <stop offset="100%" stopColor="#FDBA74" />
          </linearGradient>
          <radialGradient id={`${uid}_sun`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFBEB" />
            <stop offset="55%" stopColor="#FDE047" />
            <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.9" />
          </radialGradient>
        </defs>
        <rect x="2" y="2" width="52" height="52" rx="15" fill={`url(#${uid}_sky)`} />
        <path d="M28 11V16M15.5 17.5L19 20.5M40.5 17.5L37 20.5M10 29H15M41 29H46" stroke="#FEF9C3" strokeWidth="1.8" strokeLinecap="round" opacity="0.88" />
        <circle cx="28" cy="31" r="10.5" fill={`url(#${uid}_sun)`} />
        <path d="M2 39C11 33 21 34 29 38C38 42 46 37 54 34V43C54 49.075 49.075 54 43 54H13C6.925 54 2 49.075 2 43V39Z" fill="#0284C7" fillOpacity="0.88" />
        <path d="M2 44C14 40 28 45 54 40V43C54 49.075 49.075 54 43 54H13C6.925 54 2 49.075 2 43V44Z" fill="#0369A1" />
        <rect x="2.5" y="2.5" width="51" height="51" rx="14.5" stroke="#FFFFFF" strokeOpacity="0.55" />
      </svg>
    );
  }

  if (occasion.type === 'good_afternoon') {
    return (
      <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true" className="shrink-0">
        <defs>
          <linearGradient id={`${uid}_day`} x1="10" y1="2" x2="48" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0284C7" />
            <stop offset="52%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#BAE6FD" />
          </linearGradient>
          <radialGradient id={`${uid}_midday_sun`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="55%" stopColor="#FEF08A" />
            <stop offset="100%" stopColor="#F59E0B" />
          </radialGradient>
        </defs>
        <rect x="2" y="2" width="52" height="52" rx="15" fill={`url(#${uid}_day)`} />
        <circle cx="35" cy="19" r="8.5" fill={`url(#${uid}_midday_sun)`} />
        <path d="M35 6.5V9M35 29V31.5M22.5 19H25M45 19H47.5M26.2 10.2L28 12M42 26L43.8 27.8M43.8 10.2L42 12M28 26L26.2 27.8" stroke="#FEF9C3" strokeWidth="1.6" strokeLinecap="round" opacity="0.92" />
        <path d="M12 40C9.8 40 8 38.2 8 36C8 34.1 9.4 32.5 11.2 32.1C12 29.3 14.6 27.2 17.7 27.2C21.1 27.2 23.9 29.7 24.4 33C26.5 33.2 28.2 35 28.2 37.1C28.2 38.7 26.9 40 25.3 40H12Z" fill="#FFFFFF" fillOpacity="0.92" />
        <path d="M31 44C29.3 44 28 42.7 28 41C28 39.5 29.1 38.3 30.5 38.1C31.2 36.1 33.1 34.7 35.3 34.7C37.9 34.7 40 36.6 40.4 39.1C42 39.3 43.2 40.6 43.2 42.2C43.2 43.2 42.4 44 41.4 44H31Z" fill="#E0F2FE" fillOpacity="0.88" />
        <rect x="2.5" y="2.5" width="51" height="51" rx="14.5" stroke="#FFFFFF" strokeOpacity="0.6" />
      </svg>
    );
  }

  if (occasion.type === 'good_night') {
    return (
      <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true" className="shrink-0">
        <defs>
          <linearGradient id={`${uid}_night`} x1="28" y1="2" x2="28" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#082F49" />
            <stop offset="55%" stopColor="#0C4A6E" />
            <stop offset="100%" stopColor="#0369A1" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="52" height="52" rx="15" fill={`url(#${uid}_night)`} />
        {/* Crescent moon */}
        <path d="M33.5 14.5C26.8 15.2 21.8 21.1 22.5 27.8C23.2 34.5 29.1 39.5 35.8 38.8C37.5 38.6 39.1 38.1 40.5 37.2C38.4 40.6 34.8 43 30.6 43.4C23.1 44.2 16.4 38.7 15.6 31.2C14.8 23.7 20.3 17 27.8 16.2C29.9 16 31.8 15.4 33.5 14.5Z" fill="#F0F9FF" />
        {/* Clean round night sky dots (no 4-point sparkle symbols) */}
        <circle cx="39" cy="17" r="2" fill="#BAE6FD" />
        <circle cx="14" cy="16" r="1.5" fill="#E0F2FE" />
        <circle cx="43" cy="28" r="1.3" fill="#7DD3FC" />
        <circle cx="20" cy="11.5" r="1.1" fill="#FFFFFF" opacity="0.85" />
        <circle cx="42" cy="42" r="1.3" fill="#BAE6FD" opacity="0.8" />
        <rect x="2.5" y="2.5" width="51" height="51" rx="14.5" stroke="#7DD3FC" strokeOpacity="0.45" />
      </svg>
    );
  }

  if (occasion.type === 'birthday') {
    return (
      <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true" className="shrink-0">
        <defs>
          <linearGradient id={`${uid}_bday`} x1="4" y1="2" x2="52" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0369A1" />
            <stop offset="52%" stopColor="#0EA5E9" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="52" height="52" rx="15" fill={`url(#${uid}_bday)`} />
        <path d="M22 14C22 14 24 16.2 24 17.6C24 18.7 23.1 19.5 22 19.5C20.9 19.5 20 18.7 20 17.6C20 16.2 22 14 22 14Z" fill="#FEF08A" />
        <path d="M28 11.5C28 11.5 30.2 14 30.2 15.6C30.2 16.8 29.2 17.8 28 17.8C26.8 17.8 25.8 16.8 25.8 15.6C25.8 14 28 11.5 28 11.5Z" fill="#FDE047" />
        <path d="M34 14C34 14 36 16.2 36 17.6C36 18.7 35.1 19.5 34 19.5C32.9 19.5 32 18.7 32 17.6C32 16.2 34 14 34 14Z" fill="#FEF08A" />
        <rect x="20.8" y="20" width="2.4" height="7" rx="1.2" fill="#E0F2FE" />
        <rect x="26.8" y="18.5" width="2.4" height="8.5" rx="1.2" fill="#FFFFFF" />
        <rect x="32.8" y="20" width="2.4" height="7" rx="1.2" fill="#E0F2FE" />
        <rect x="14" y="27" width="28" height="16" rx="4.5" fill="#F0F9FF" />
        <path d="M14 32.5C16.5 34.5 19 34.5 21.5 32.5C24 30.5 26 30.5 28 32.5C30 34.5 32.5 34.5 35 32.5C37.5 30.5 39.8 30.8 42 32.5V29.8C42 28.25 40.75 27 39.2 27H16.8C15.25 27 14 28.25 14 29.8V32.5Z" fill="#7DD3FC" />
        <rect x="11" y="43" width="34" height="3.2" rx="1.6" fill="#BAE6FD" />
        <circle cx="12" cy="15" r="1.4" fill="#FEF08A" />
        <circle cx="44" cy="17" r="1.5" fill="#FFFFFF" />
        <rect x="2.5" y="2.5" width="51" height="51" rx="14.5" stroke="#FFFFFF" strokeOpacity="0.55" />
      </svg>
    );
  }

  if (occasion.type === 'christmas') {
    return (
      <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true" className="shrink-0">
        <defs>
          <linearGradient id={`${uid}_xmas`} x1="28" y1="2" x2="28" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#082F49" />
            <stop offset="55%" stopColor="#0369A1" />
            <stop offset="100%" stopColor="#0EA5E9" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="52" height="52" rx="15" fill={`url(#${uid}_xmas)`} />
        <circle cx="28" cy="13.5" r="3" fill="#FEF08A" />
        <path d="M28 18L37 29.5H31.8L40 41H16L24.2 29.5H19L28 18Z" fill="#E0F2FE" fillOpacity="0.94" />
        <rect x="25.6" y="41" width="4.8" height="5.5" rx="1.4" fill="#BAE6FD" />
        <circle cx="28" cy="25.5" r="1.6" fill="#0284C7" />
        <circle cx="24" cy="34.5" r="1.6" fill="#F59E0B" />
        <circle cx="32.5" cy="35.5" r="1.6" fill="#0284C7" />
        <circle cx="12" cy="18" r="1.5" fill="#FFFFFF" opacity="0.88" />
        <circle cx="44" cy="21" r="1.4" fill="#FFFFFF" opacity="0.85" />
        <circle cx="14" cy="36" r="1.1" fill="#BAE6FD" />
        <rect x="2.5" y="2.5" width="51" height="51" rx="14.5" stroke="#FFFFFF" strokeOpacity="0.52" />
      </svg>
    );
  }

  if (occasion.type === 'new_year') {
    return (
      <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true" className="shrink-0">
        <defs>
          <linearGradient id={`${uid}_ny`} x1="6" y1="2" x2="50" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#082F49" />
            <stop offset="50%" stopColor="#0284C7" />
            <stop offset="100%" stopColor="#0369A1" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="52" height="52" rx="15" fill={`url(#${uid}_ny)`} />
        <g stroke="#FEF08A" strokeWidth="1.9" strokeLinecap="round">
          <path d="M28 11V17.5M28 34.5V41M13 26H19.5M36.5 26H43" />
          <path d="M17.4 15.4L22 20M34 32L38.6 36.6M38.6 15.4L34 20M22 32L17.4 36.6" stroke="#BAE6FD" />
        </g>
        <circle cx="28" cy="26" r="4.2" fill="#FFFFFF" />
        <circle cx="42" cy="39" r="2" fill="#FEF08A" />
        <circle cx="14" cy="41" r="1.5" fill="#7DD3FC" />
        <rect x="2.5" y="2.5" width="51" height="51" rx="14.5" stroke="#7DD3FC" strokeOpacity="0.5" />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={`${uid}_fest`} x1="4" y1="2" x2="52" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0369A1" />
          <stop offset="50%" stopColor="#0284C7" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="52" height="52" rx="15" fill={`url(#${uid}_fest)`} />
      {occasion.festivalVariant === 'eid' ? (
        <>
          <path d="M31 13C24.5 14 20 19.8 20.9 26.3C21.8 32.8 27.6 37.3 34.1 36.4C35.8 36.2 37.3 35.6 38.6 34.8C36.6 38.1 33.1 40.5 29 41C21.6 42 14.9 36.8 14 29.4C13 22 18.2 15.3 25.6 14.4C27.5 14.1 29.3 13.7 31 13Z" fill="#FEF08A" />
          <circle cx="39.5" cy="20" r="2.2" fill="#FFFFFF" />
          <circle cx="42" cy="28" r="1.3" fill="#BAE6FD" />
        </>
      ) : (
        <>
          <path d="M28 11C28 11 33.5 16.8 33.5 21.4C33.5 24.5 31 27 28 27C25 27 22.5 24.5 22.5 21.4C22.5 16.8 28 11 28 11Z" fill="#FEF08A" />
          <path d="M28 15.2C28 15.2 30.8 18.4 30.8 21.1C30.8 22.7 29.5 24 28 24C26.5 24 25.2 22.7 25.2 21.1C25.2 18.4 28 15.2 28 15.2Z" fill="#FFFFFF" />
          <path d="M13 30C15 37.5 21 42.5 28 42.5C35 42.5 41 37.5 43 30H13Z" fill="#E0F2FE" />
          <path d="M16 30H40C38.5 33.4 33.8 35.5 28 35.5C22.2 35.5 17.5 33.4 16 30Z" fill="#7DD3FC" />
          <circle cx="13" cy="17" r="1.4" fill="#FEF08A" />
          <circle cx="43" cy="17" r="1.4" fill="#FFFFFF" />
        </>
      )}
      <rect x="2.5" y="2.5" width="51" height="51" rx="14.5" stroke="#FFFFFF" strokeOpacity="0.56" />
    </svg>
  );
};

export interface PkOccasionStickerCardProps {
  occasion: DetectedOccasion;
  rawText?: string;
  isMine: boolean;
  onReplay: () => void;
}

/**
 * Compact, persisted PK-exclusive frosted-glass sticker card rendered directly in place of
 * occasion/greeting messages for BOTH sender and recipient.
 * Strictly zero duplicate text, zero subtitle lines, zero branding text, zero dove icons,
 * and zero sparkle/AI/Gemini icons.
 */
export const PkOccasionStickerCard: React.FC<PkOccasionStickerCardProps> = ({
  occasion,
  rawText,
  isMine,
  onReplay,
}) => {
  const singleCleanLabel = useMemo(
    () => formatCleanOccasionCardLabel(occasion, rawText),
    [occasion, rawText]
  );

  return (
    <button
      type="button"
      onClick={(ev) => {
        ev.stopPropagation();
        onReplay();
      }}
      data-pk-occasion-sticker={occasion.occasionKey}
      aria-label={`${singleCleanLabel}, tap to replay`}
      title="Tap to replay"
      className={`min-h-[44px] w-fit max-w-[238px] rounded-[16px] px-2.5 py-2 inline-flex items-center gap-2.5 text-left backdrop-blur-md transition-transform active:scale-[0.97] ${
        isMine
          ? 'bg-gradient-to-br from-[#e0f2fe]/95 via-[#d1ecff]/92 to-[#bae6fd]/86 dark:from-[#0c4a6e]/94 dark:via-[#075985]/90 dark:to-[#0369a1]/84 border border-white/85 dark:border-sky-300/35 shadow-[0_6px_18px_rgba(2,132,199,0.16),inset_0_1px_0_rgba(255,255,255,0.88)]'
          : 'bg-gradient-to-br from-white/96 via-[#f0f9ff]/94 to-[#e0f2fe]/88 dark:from-[#122a3e]/95 dark:via-[#15344d]/92 dark:to-[#0e2438]/92 border border-sky-200/85 dark:border-sky-400/25 shadow-[0_6px_18px_rgba(2,132,199,0.10),inset_0_1px_0_rgba(255,255,255,0.95)]'
      }`}
    >
      <OccasionStickerArtwork occasion={occasion} size={40} />
      <span className="text-[14px] font-extrabold tracking-tight leading-snug text-[#000000] dark:text-[#F0F9FF] break-words pr-1">
        {singleCleanLabel}
      </span>
    </button>
  );
};

export interface PkOccasionAnimationOverlayProps {
  id: string;
  occasion: DetectedOccasion;
}

/**
 * Transient full-chat-area reveal animation for key occasions ONLY.
 * Uses GPU compositor-only properties (`transform`, `opacity`), fades out cleanly,
 * and contains zero branding text or dove icons.
 */
export const PkOccasionAnimationOverlay: React.FC<PkOccasionAnimationOverlayProps> = ({
  id,
  occasion,
}) => {
  if (occasion.type === 'good_morning') {
    // Realistic Dawn / Sunrise reveal over a soft morning twilight dimness
    return (
      <div
        key={id}
        aria-hidden="true"
        data-pk-occasion-fx="good_morning"
        className="pointer-events-none fixed inset-0 z-[72] overflow-hidden"
      >
        {/* Phase 1: Soft morning twilight dimness fading smoothly into clear dawn light */}
        <div className="animate-pk-dawn-twilight absolute inset-0 bg-gradient-to-b from-[#081c36]/70 via-[#0c3559]/55 to-[#164e63]/45" />
        {/* Phase 2: Warm horizon sunrise sky wash */}
        <div className="animate-pk-dawn-sky absolute inset-0 bg-gradient-to-t from-[#fdba74]/75 via-[#38bdf8]/45 to-[#0284c7]/30" />
        {/* Horizon soft sunlit mist */}
        <div
          className="animate-pk-dawn-rays absolute left-1/2 bottom-[14%] w-[130vw] max-w-[920px] h-[56vh] rounded-full"
          style={{
            background:
              'radial-gradient(ellipse at 50% 82%, rgba(254, 240, 138, 0.78) 0%, rgba(253, 186, 116, 0.44) 36%, rgba(125, 211, 252, 0.18) 64%, transparent 78%)',
          }}
        />
        {/* Rising realistic dawn sun orb */}
        <div
          className="animate-pk-dawn-sun absolute left-1/2 bottom-[18%] w-36 h-36 sm:w-44 sm:h-44 rounded-full"
          style={{
            background:
              'radial-gradient(circle, #ffffff 0%, #fef9c3 34%, #fde047 62%, rgba(245, 158, 11, 0.25) 100%)',
            boxShadow:
              '0 0 60px rgba(254, 240, 138, 0.92), 0 0 120px rgba(251, 191, 36, 0.52)',
          }}
        />
        {/* Serene Classic Blue layered dawn horizon silhouette */}
        <svg
          viewBox="0 0 1440 260"
          preserveAspectRatio="none"
          className="animate-pk-dawn-horizon absolute inset-x-0 bottom-0 w-full h-36 sm:h-44"
        >
          <path
            d="M0 155C240 92 480 128 740 148C1010 168 1220 112 1440 96V260H0V155Z"
            fill="#0284C7"
            fillOpacity="0.46"
          />
          <path
            d="M0 185C320 145 640 198 960 168C1180 148 1320 164 1440 152V260H0V185Z"
            fill="#0369A1"
            fillOpacity="0.62"
          />
        </svg>
        {/* Gentle floating dawn light motes */}
        {[14, 28, 44, 58, 72, 85].map((leftPct, idx) => (
          <span
            key={`${id}_mote_${idx}`}
            className="animate-pk-dawn-mote absolute rounded-full bg-[#fef9c3]"
            style={{
              left: `${leftPct}%`,
              bottom: `${22 + (idx % 3) * 14}%`,
              width: `${5 + (idx % 3) * 2}px`,
              height: `${5 + (idx % 3) * 2}px`,
              animationDelay: `${220 + idx * 110}ms`,
              boxShadow: '0 0 12px rgba(254, 240, 138, 0.9)',
            }}
          />
        ))}
      </div>
    );
  }

  if (occasion.type === 'good_afternoon') {
    return (
      <div
        key={id}
        aria-hidden="true"
        data-pk-occasion-fx="good_afternoon"
        className="pointer-events-none fixed inset-0 z-[72] overflow-hidden"
      >
        <div className="animate-pk-occasion-veil absolute inset-0 bg-gradient-to-b from-[#0284c7]/42 via-[#38bdf8]/26 to-[#e0f2fe]/18" />
        {/* Warm angled midday sunbeams */}
        <div
          className="animate-pk-afternoon-sun absolute right-[8%] top-[6%] w-40 h-40 sm:w-52 sm:h-52 rounded-full"
          style={{
            background:
              'radial-gradient(circle, #ffffff 0%, #fef9c3 40%, rgba(250, 204, 21, 0.34) 72%, transparent 100%)',
            boxShadow: '0 0 85px rgba(254, 240, 138, 0.78)',
          }}
        />
        {[18, 42, 66].map((offsetPct, idx) => (
          <div
            key={`${id}_beam_${idx}`}
            className="animate-pk-afternoon-beam absolute top-0 h-[120vh] w-24 sm:w-32 bg-gradient-to-b from-[#fef9c3]/45 via-[#e0f2fe]/18 to-transparent"
            style={{
              right: `${offsetPct}%`,
              animationDelay: `${idx * 140}ms`,
            }}
          />
        ))}
        {/* Soft high-altitude clouds drifting */}
        {[
          { top: '20%', left: '12%', w: '132px', delay: '0ms' },
          { top: '34%', left: '56%', w: '158px', delay: '220ms' },
        ].map((cloud, idx) => (
          <div
            key={`${id}_cloud_${idx}`}
            className="animate-pk-afternoon-cloud absolute h-11 rounded-full bg-white/65 blur-md"
            style={{
              top: cloud.top,
              left: cloud.left,
              width: cloud.w,
              animationDelay: cloud.delay,
            }}
          />
        ))}
      </div>
    );
  }

  if (occasion.type === 'good_night') {
    return (
      <div
        key={id}
        aria-hidden="true"
        data-pk-occasion-fx="good_night"
        className="pointer-events-none fixed inset-0 z-[72] overflow-hidden"
      >
        <div className="animate-pk-occasion-veil absolute inset-0 bg-gradient-to-b from-[#041528]/82 via-[#082f49]/72 to-[#0c4a6e]/48" />
        {/* Glowing Crescent Moon */}
        <div className="animate-pk-night-moon absolute right-[12%] top-[11%] w-24 h-24 sm:w-28 sm:h-28 flex items-center justify-center">
          <div
            className="absolute inset-0 rounded-full"
            style={{
              background: 'radial-gradient(circle, rgba(224,242,254,0.52) 0%, rgba(56,189,248,0.18) 56%, transparent 76%)',
            }}
          />
          <svg width="76" height="76" viewBox="0 0 76 76" fill="none">
            <path
              d="M46 14C34.2 15.3 25.5 25.8 26.8 37.6C28.1 49.4 38.6 58.1 50.4 56.8C53.5 56.4 56.4 55.4 59 53.9C55.2 60 48.7 64.3 41 65.1C27.6 66.6 15.6 56.9 14.1 43.5C12.6 30.1 22.3 18.1 35.7 16.6C39.3 16.2 42.8 15.3 46 14Z"
              fill="#F0F9FF"
            />
          </svg>
        </div>
        {/* Twinkling stars */}
        {Array.from({ length: 24 }).map((_, idx) => (
          <span
            key={`${id}_star_${idx}`}
            className="animate-pk-star-twinkle absolute rounded-full bg-white"
            style={{
              left: `${6 + ((idx * 23) % 88)}%`,
              top: `${8 + ((idx * 17) % 62)}%`,
              width: `${2.5 + (idx % 3) * 1.5}px`,
              height: `${2.5 + (idx % 3) * 1.5}px`,
              animationDelay: `${(idx % 7) * 110}ms`,
              boxShadow: '0 0 10px rgba(224, 242, 254, 0.95)',
            }}
          />
        ))}
        {/* Shooting stars */}
        {[
          { top: '18%', right: '18%', delay: '280ms' },
          { top: '34%', right: '34%', delay: '860ms' },
        ].map((streak, idx) => (
          <span
            key={`${id}_shoot_${idx}`}
            className="animate-pk-shooting-star absolute h-[2px] w-32 rounded-full bg-gradient-to-r from-white via-[#bae6fd] to-transparent"
            style={{
              top: streak.top,
              right: streak.right,
              animationDelay: streak.delay,
            }}
          />
        ))}
      </div>
    );
  }

  // Celebrations: Birthday, Christmas, New Year, Festivals
  const palette =
    occasion.type === 'christmas'
      ? ['#FFFFFF', '#E0F2FE', '#7DD3FC', '#FEF08A']
      : occasion.type === 'new_year'
        ? ['#FEF08A', '#38BDF8', '#FFFFFF', '#FDE047']
        : occasion.type === 'birthday'
          ? ['#38BDF8', '#FEF08A', '#FFFFFF', '#7DD3FC']
          : ['#FEF08A', '#FDBA74', '#38BDF8', '#FFFFFF'];

  const isSnowfall = occasion.type === 'christmas';
  const isStarburst = occasion.type === 'new_year';

  return (
    <div
      key={id}
      aria-hidden="true"
      data-pk-occasion-fx={occasion.type}
      className="pointer-events-none fixed inset-0 z-[72] overflow-hidden"
    >
      <div className="animate-pk-occasion-veil absolute inset-0 bg-gradient-to-b from-[#0369a1]/34 via-[#0ea5e9]/18 to-transparent" />

      {isStarburst && (
        <>
          {[
            { left: '26%', top: '24%', delay: '80ms', color: '#FEF08A' },
            { left: '72%', top: '20%', delay: '420ms', color: '#7DD3FC' },
            { left: '50%', top: '32%', delay: '780ms', color: '#FFFFFF' },
          ].map((burst, bIdx) => (
            <div
              key={`${id}_burst_${bIdx}`}
              className="animate-pk-celebration-burst absolute w-28 h-28 sm:w-36 sm:h-36 -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{
                left: burst.left,
                top: burst.top,
                animationDelay: burst.delay,
                border: `2.5px dashed ${burst.color}`,
                boxShadow: `0 0 36px ${burst.color}`,
              }}
            />
          ))}
        </>
      )}

      {Array.from({ length: 24 }).map((_, idx) => {
        const color = palette[idx % palette.length];
        const leftPct = 5 + ((idx * 19) % 90);
        const sizePx = isSnowfall ? 6 + (idx % 4) * 2.5 : 7 + (idx % 4) * 2;
        const driftPx = (idx % 2 === 0 ? 1 : -1) * (14 + (idx % 4) * 8);
        return (
          <span
            key={`${id}_cel_${idx}`}
            className={
              isSnowfall
                ? 'animate-pk-celebration-fall absolute top-0 rounded-full'
                : 'animate-pk-celebration-rise absolute bottom-0 rounded-full'
            }
            style={
              {
                left: `${leftPct}%`,
                width: `${sizePx}px`,
                height: isSnowfall ? `${sizePx}px` : `${sizePx * 1.4}px`,
                backgroundColor: color,
                boxShadow: `0 0 12px ${color}`,
                animationDelay: `${(idx % 8) * 115}ms`,
                '--pk-drift': `${driftPx}px`,
              } as React.CSSProperties
            }
          />
        );
      })}
    </div>
  );
};

export interface PkMiniEmojiShowerOverlayProps {
  id: string;
  emojis: string[];
  mode: 'sender_top_down' | 'recipient_rise_then_fall';
}

/**
 * Directional Mini Emoji Shower for small standalone emojis:
 * - Sender (`sender_top_down`): cascades smoothly top-to-bottom across the chat stage, then fades out.
 * - Recipient (`recipient_rise_then_fall`): first rises bottom-to-top, immediately followed by top-to-bottom cascade, then fades out.
 */
export const PkMiniEmojiShowerOverlay: React.FC<PkMiniEmojiShowerOverlayProps> = ({
  id,
  emojis,
  mode,
}) => {
  const safeEmojis = emojis.length > 0 ? emojis : ['✨'];

  if (mode === 'sender_top_down') {
    return (
      <div
        key={id}
        aria-hidden="true"
        data-pk-emoji-shower="sender_top_down"
        className="pointer-events-none fixed inset-0 z-[71] overflow-hidden"
      >
        {Array.from({ length: 14 }).map((_, idx) => {
          const sym = safeEmojis[idx % safeEmojis.length];
          const leftPct = 10 + ((idx * 17) % 82);
          const driftPx = (idx % 2 === 0 ? 1 : -1) * (12 + (idx % 3) * 8);
          const rotDeg = (idx % 2 === 0 ? 1 : -1) * (10 + (idx % 3) * 6);
          return (
            <span
              key={`${id}_sd_${idx}`}
              className="pk-emoji-glyph animate-pk-mini-emoji-fall absolute top-0 select-none text-[26px] sm:text-[32px]"
              style={
                {
                  left: `${leftPct}%`,
                  animationDelay: `${(idx % 7) * 75}ms`,
                  '--pk-drift': `${driftPx}px`,
                  '--pk-rot': `${rotDeg}deg`,
                } as React.CSSProperties
              }
            >
              {sym}
            </span>
          );
        })}
      </div>
    );
  }

  // Recipient mode: Phase 1 rises bottom-to-top, Phase 2 cascades top-to-bottom
  return (
    <div
      key={id}
      aria-hidden="true"
      data-pk-emoji-shower="recipient_rise_then_fall"
      className="pointer-events-none fixed inset-0 z-[71] overflow-hidden"
    >
      {/* Phase 1: Bottom-to-Top Rise */}
      {Array.from({ length: 12 }).map((_, idx) => {
        const sym = safeEmojis[idx % safeEmojis.length];
        const leftPct = 12 + ((idx * 19) % 78);
        const driftPx = (idx % 2 === 0 ? -1 : 1) * (10 + (idx % 3) * 7);
        return (
          <span
            key={`${id}_rcp_rise_${idx}`}
            className="pk-emoji-glyph animate-pk-mini-emoji-rise absolute bottom-0 select-none text-[26px] sm:text-[32px]"
            style={
              {
                left: `${leftPct}%`,
                animationDelay: `${(idx % 6) * 65}ms`,
                '--pk-drift': `${driftPx}px`,
              } as React.CSSProperties
            }
          >
            {sym}
          </span>
        );
      })}
      {/* Phase 2: Immediate Top-to-Bottom Cascade */}
      {Array.from({ length: 14 }).map((_, idx) => {
        const sym = safeEmojis[idx % safeEmojis.length];
        const leftPct = 8 + ((idx * 17) % 84);
        const driftPx = (idx % 2 === 0 ? 1 : -1) * (14 + (idx % 3) * 8);
        const rotDeg = (idx % 2 === 0 ? 1 : -1) * (10 + (idx % 3) * 6);
        return (
          <span
            key={`${id}_rcp_fall_${idx}`}
            className="pk-emoji-glyph animate-pk-mini-emoji-fall absolute top-0 select-none text-[26px] sm:text-[32px]"
            style={
              {
                left: `${leftPct}%`,
                animationDelay: `${740 + (idx % 7) * 70}ms`,
                '--pk-drift': `${driftPx}px`,
                '--pk-rot': `${rotDeg}deg`,
              } as React.CSSProperties
            }
          >
            {sym}
          </span>
        );
      })}
    </div>
  );
};

export interface PkSettledEmojiBubbleProps {
  emojis: string[];
  isMine: boolean;
  onReplay: () => void;
}

/**
 * Distinct PK Chat Classic Blue frosted-glass settled tile for small standalone emojis.
 * Replaces generic bare WhatsApp/Viber emoji style with a refined, balanced PK glass look
 * aligned cleanly on sender (right) or recipient (left) side.
 */
export const PkSettledEmojiBubble: React.FC<PkSettledEmojiBubbleProps> = ({
  emojis,
  isMine,
  onReplay,
}) => {
  const sizeClass =
    emojis.length === 1
      ? 'text-[44px] sm:text-[48px]'
      : emojis.length === 2
        ? 'text-[36px] sm:text-[40px]'
        : 'text-[30px] sm:text-[34px]';

  return (
    <button
      type="button"
      onClick={(ev) => {
        ev.stopPropagation();
        onReplay();
      }}
      title="Tap to replay emoji shower"
      aria-label={`Emoji message ${emojis.join(' ')}, tap to replay`}
      className={`pk-emoji-settled-tile group relative inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-[20px] transition-transform active:scale-95 ${
        isMine ? 'pk-emoji-settled-sent' : 'pk-emoji-settled-received'
      }`}
    >
      <span className={`pk-emoji-glyph ${sizeClass} leading-none select-none`}>
        {emojis.join('')}
      </span>
    </button>
  );
};
