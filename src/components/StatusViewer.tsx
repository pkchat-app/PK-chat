import React, { useRef, useState } from 'react';

export interface PkStatusItem {
  id: string;
  url: string;
  media_type: 'image' | 'video';
  privacy_mode?: 'contacts' | 'close_friends' | 'except' | 'only_share_with';
  viewsCount?: number;
  isOwner?: boolean;
  createdLabel?: string;
}

export function StatusViewer({
  status,
  onClose,
}: {
  status: PkStatusItem;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const pauseStory = () => {
    videoRef.current?.pause();
  };

  const resumeStory = () => {
    if (!sheetOpen) {
      videoRef.current?.play().catch(() => {});
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black flex flex-col justify-between select-none"
      onPointerDown={pauseStory}
      onPointerUp={resumeStory}
      onPointerCancel={resumeStory}
    >
      {/* மேல் Header + Close */}
      <div className="p-3 flex items-center justify-between text-white z-10 bg-gradient-to-b from-black/70 to-transparent">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onClose}
            className="text-lg px-2 py-1"
            aria-label="Close"
          >
            ←
          </button>
          <div>
            <div className="text-sm font-medium">My status</div>
            <div className="text-xs opacity-80">
              {status.createdLabel ?? 'Just now'} ·{' '}
              {status.privacy_mode === 'close_friends' ? 'Close friends' : 'Contacts'}
            </div>
          </div>
        </div>
      </div>

      {/* நடுவில் Media: பாதி/Landscape என்றால் object-contain, Full-screen என்றால் பொருத்தம் */}
      <div className="flex-1 flex items-center justify-center overflow-hidden px-1 min-h-0">
        {status.media_type === 'video' ? (
          <video
            ref={videoRef}
            src={status.url}
            autoPlay
            playsInline
            loop={false}
            className="max-h-full max-w-full w-auto h-auto object-contain"
          />
        ) : (
          <img
            src={status.url}
            alt=""
            className="max-h-full max-w-full w-auto h-auto object-contain"
          />
        )}
      </div>

      {/* கீழே Views Bar (உரிமையாளருக்கு மட்டும்) */}
      {status.isOwner && (
        <div
          className="p-3 text-white text-center bg-gradient-to-t from-black/80 to-transparent z-10 cursor-pointer"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            pauseStory();
            setSheetOpen(true);
          }}
        >
          <div className="text-sm font-medium">⌃ {status.viewsCount ?? 0} views</div>
        </div>
      )}

      {/* Swipe-up / Views Sheet */}
      {sheetOpen && status.isOwner && (
        <div
          className="fixed inset-x-0 bottom-0 h-[65vh] bg-zinc-900 text-white rounded-t-2xl p-4 z-20 overflow-y-auto"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between mb-3">
            <span className="font-semibold">{status.viewsCount ?? 0} views</span>
            <button
              type="button"
              onClick={() => {
                setSheetOpen(false);
                resumeStory();
              }}
              className="px-2 py-1 text-zinc-300"
              aria-label="Close views sheet"
            >
              ✕
            </button>
          </div>
          <p className="text-xs text-zinc-400 mb-3">
            24 மணி நேரத்தில் தானாக மறையும். சேவ் செய்த காண்டாக்ட்டுகளுக்கு மட்டுமே தெரியும்.
          </p>
        </div>
      )}
    </div>
  );
}
