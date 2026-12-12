import React, { useId, useMemo } from 'react';

interface PkEcgWaveformProps {
  /** 'playback' renders a progress-clipped ECG trace; 'recording' renders a live scrolling ECG trace */
  variant: 'playback' | 'recording';
  /** Playback progress ratio in [0, 1] (used in 'playback' variant) */
  progressRatio?: number;
  /** True while audio is actively playing or microphone is actively recording */
  active?: boolean;
  /** True when recording is paused (flattens/mutes the trace) */
  paused?: boolean;
  /** Optional string seed for deterministic heartbeat amplitude variation */
  seed?: string;
  /** Compact height variant for hold-to-record bar */
  compact?: boolean;
  /** Visual styling context */
  isMine?: boolean;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Generates an authentic medical-style P-Q-R-S-T ECG heartbeat polyline path.
 * Baseline is centered at y = 15 inside a 28px tall viewBox so sharp R-peaks rise
 * cleanly to y ~ 2..4 and S-troughs dip crisply to y ~ 24..26.
 */
function buildEcgHeartbeatPath(
  cycleCount: number,
  cycleWidth: number,
  seedHash: number,
  flat = false
): string {
  const baseY = 15;
  if (flat) {
    return `M 0 ${baseY} L ${cycleCount * cycleWidth} ${baseY}`;
  }

  const pts: string[] = [`M 0 ${baseY}`];
  for (let i = 0; i < cycleCount; i += 1) {
    const x0 = i * cycleWidth;
    const jitter = ((seedHash >> ((i % 7) * 3)) & 7) / 7;
    const scale = 0.86 + jitter * 0.2;

    const rPeakY = Math.max(2.2, baseY - 12.2 * scale);
    const sDipY = Math.min(26.2, baseY + 9.4 * scale);
    const qDipY = Math.min(22, baseY + 3.0 * scale);
    const pWaveY = Math.max(8.5, baseY - 2.6 * scale);
    const tWaveY = Math.max(7.2, baseY - 4.0 * scale);

    const p1 = (x0 + cycleWidth * 0.1).toFixed(1);
    const p2 = (x0 + cycleWidth * 0.16).toFixed(1);
    const p3 = (x0 + cycleWidth * 0.22).toFixed(1);
    const qPre = (x0 + cycleWidth * 0.31).toFixed(1);
    const qX = (x0 + cycleWidth * 0.35).toFixed(1);
    const rX = (x0 + cycleWidth * 0.41).toFixed(1);
    const sX = (x0 + cycleWidth * 0.47).toFixed(1);
    const sPost = (x0 + cycleWidth * 0.52).toFixed(1);
    const tPre = (x0 + cycleWidth * 0.64).toFixed(1);
    const tMid = (x0 + cycleWidth * 0.72).toFixed(1);
    const tEnd = (x0 + cycleWidth * 0.81).toFixed(1);
    const endX = (x0 + cycleWidth).toFixed(1);

    pts.push(
      `L ${p1} ${baseY}`,
      `L ${p2} ${pWaveY.toFixed(1)}`,
      `L ${p3} ${baseY}`,
      `L ${qPre} ${baseY}`,
      `L ${qX} ${qDipY.toFixed(1)}`,
      `L ${rX} ${rPeakY.toFixed(1)}`,
      `L ${sX} ${sDipY.toFixed(1)}`,
      `L ${sPost} ${baseY}`,
      `L ${tPre} ${baseY}`,
      `L ${tMid} ${tWaveY.toFixed(1)}`,
      `L ${tEnd} ${baseY}`,
      `L ${endX} ${baseY}`
    );
  }
  return pts.join(' ');
}

function sampleEcgDotY(progressRatio: number, cycleCount: number): number {
  const baseY = 15;
  const clamped = Math.max(0, Math.min(1, progressRatio));
  const local = (clamped * cycleCount) % 1;
  if (local >= 0.35 && local <= 0.47) {
    if (local <= 0.41) {
      const t = (local - 0.35) / 0.06;
      return 18 - t * 14.5;
    }
    const t = (local - 0.41) / 0.06;
    return 3.5 + t * 20.5;
  }
  return baseY;
}

export const PkEcgWaveform: React.FC<PkEcgWaveformProps> = ({
  variant,
  progressRatio = 0,
  active = false,
  paused = false,
  seed = 'pk-ecg',
  compact = false,
  isMine = false,
}) => {
  const rawClipId = useId();
  const clipId = `pk-ecg-clip-${rawClipId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const playbackCycles = compact ? 4 : 5;
  const cycleWidth = 44;
  const viewWidth = playbackCycles * cycleWidth;
  const seedHash = useMemo(() => hashSeed(seed || 'pk-ecg'), [seed]);

  const playbackPath = useMemo(
    () => buildEcgHeartbeatPath(playbackCycles, cycleWidth, seedHash, false),
    [playbackCycles, seedHash]
  );

  const recordingHalfCycles = compact ? 3 : 5;
  const recordingHalfWidth = recordingHalfCycles * cycleWidth;
  const recordingSingleBlock = useMemo(
    () => buildEcgHeartbeatPath(recordingHalfCycles, cycleWidth, 7919, paused),
    [recordingHalfCycles, paused]
  );

  if (variant === 'recording') {
    const strokeClass = paused
      ? 'stroke-slate-400/75 dark:stroke-slate-500/80'
      : 'stroke-[#0284C7] dark:stroke-[#38BDF8]';
    return (
      <div
        aria-hidden="true"
        data-ecg-waveform="recording"
        className={`relative w-full ${compact ? 'h-6' : 'h-7'} overflow-hidden flex items-center select-none`}
      >
        {/* Subtle ECG baseline */}
        <span className="pointer-events-none absolute inset-x-0 top-[53%] h-px bg-[#0284C7]/15 dark:bg-sky-300/15" />

        {/* Two seamlessly tiled ECG SVGs scrolled via GPU transform: translate3d(-50%, 0, 0) */}
        <div
          className={`flex w-[200%] h-full shrink-0 ${
            !paused && active ? 'animate-pk-ecg-scroll' : ''
          }`}
        >
          <svg
            viewBox={`0 0 ${recordingHalfWidth} 28`}
            preserveAspectRatio="none"
            className="w-1/2 h-full shrink-0"
          >
            <path
              d={recordingSingleBlock}
              fill="none"
              strokeWidth={paused ? '1.5' : '2'}
              strokeLinecap="round"
              strokeLinejoin="miter"
              strokeMiterlimit="4"
              className={strokeClass}
            />
          </svg>
          <svg
            viewBox={`0 0 ${recordingHalfWidth} 28`}
            preserveAspectRatio="none"
            className="w-1/2 h-full shrink-0"
          >
            <path
              d={recordingSingleBlock}
              fill="none"
              strokeWidth={paused ? '1.5' : '2'}
              strokeLinecap="round"
              strokeLinejoin="miter"
              strokeMiterlimit="4"
              className={strokeClass}
            />
          </svg>
        </div>

        {/* Live Glowing Heartbeat Tip on Leading Edge */}
        {!paused && active && (
          <span
            className="pointer-events-none absolute right-0.5 top-[53%] w-2 h-2 rounded-full bg-[#0284C7] dark:bg-[#38BDF8] shadow-[0_0_8px_rgba(2,132,199,0.75)] animate-pk-ecg-dot-pulse"
          />
        )}
      </div>
    );
  }

  const clampedProgress = Math.max(0, Math.min(1, progressRatio));
  const clipWidth = clampedProgress * viewWidth;
  const dotPct = Math.max(1.5, Math.min(98.5, clampedProgress * 100));
  const dotTopPct = (sampleEcgDotY(clampedProgress, playbackCycles) / 28) * 100;

  return (
    <div
      aria-hidden="true"
      data-ecg-waveform="playback"
      className={`relative w-full ${compact ? 'h-6' : 'h-7'} flex items-center select-none`}
    >
      <svg
        viewBox={`0 0 ${viewWidth} 28`}
        preserveAspectRatio="none"
        className="w-full h-full overflow-visible"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x="0" y="0" width={clipWidth} height="28" />
          </clipPath>
        </defs>

        {/* Unplayed / Background Sharp ECG Trace */}
        <path
          d={playbackPath}
          fill="none"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="miter"
          strokeMiterlimit="4"
          className={
            isMine
              ? 'stroke-[#0369A1]/32 dark:stroke-sky-200/35'
              : 'stroke-[#0284C7]/30 dark:stroke-sky-300/30'
          }
        />

        {/* Played / Progress-Revealed Classic Blue ECG Trace */}
        <path
          d={playbackPath}
          fill="none"
          strokeWidth="1.95"
          strokeLinecap="round"
          strokeLinejoin="miter"
          strokeMiterlimit="4"
          clipPath={`url(#${clipId})`}
          className={`stroke-[#0284C7] dark:stroke-[#38BDF8] ${
            active ? 'drop-shadow-[0_0_3px_rgba(2,132,199,0.45)]' : ''
          }`}
        />
      </svg>

      {/* ECG Heartbeat Lead Dot tracking playback progress */}
      <span
        className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[#0284C7] dark:bg-[#38BDF8] ring-2 ring-white/95 dark:ring-[#0C4A6E] shadow-[0_0_6px_rgba(2,132,199,0.55)] ${
          active ? 'animate-pk-ecg-dot-pulse' : ''
        }`}
        style={{
          left: `${dotPct}%`,
          top: `${Math.max(16, Math.min(84, dotTopPct))}%`,
        }}
      />
    </div>
  );
};
