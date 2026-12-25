import React, { useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { detectExplicitSexualContent } from "../lib/securityShield";

export interface StatusDraftItem {
  id: string;
  file: File;
  previewUrl: string;
  kind: "image" | "video";
  durationSec: number;
  trimStartSec: number;
  trimEndSec: number;
  caption: string;
}

interface WhatsAppStatusComposerProps {
  onClose: () => void;
  onPublishOptimistic: (items: StatusDraftItem[]) => void;
  onOpenPrivacy?: () => void;
  privacyLabel?: string;
  onSwitchToText?: () => void;
}

const EMOJIS = ["😊", "🩵", "🔥", "😂", "🙏", "✨", "🎉", "💯"];

export const WhatsAppStatusComposer: React.FC<WhatsAppStatusComposerProps> = ({
  onClose,
  onPublishOptimistic,
  onOpenPrivacy,
  privacyLabel,
  onSwitchToText,
}) => {
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  // NO hardcoded/dummy recents tiles — only real selected files
  const [items, setItems] = useState<StatusDraftItem[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [showEmojiBar, setShowEmojiBar] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const itemsRef = useRef<StatusDraftItem[]>([]);
  itemsRef.current = items;

  const activeItem = items[activeIndex] ?? null;

  // Revoke object URLs only when the composer actually unmounts (never on every item update)
  useEffect(() => {
    return () => {
      itemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);

  const readMediaDuration = (file: File, url: string): Promise<number> =>
    new Promise((resolve) => {
      if (!file.type.startsWith("video/")) {
        resolve(0);
        return;
      }
      const vid = document.createElement("video");
      vid.preload = "metadata";
      vid.onloadedmetadata = () => resolve(Number.isFinite(vid.duration) ? vid.duration : 0);
      vid.onerror = () => resolve(0);
      vid.src = url;
    });

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);

    const nextItems: StatusDraftItem[] = [];
    for (let i = 0; i < fileList.length; i += 1) {
      const file = fileList[i];
      const kind: "image" | "video" = file.type.startsWith("video/") ? "video" : "image";
      const previewUrl = URL.createObjectURL(file);
      const durationSec = await readMediaDuration(file, previewUrl);
      const defaultEnd = kind === "video" ? Math.min(durationSec || 30, 90) : 0;

      nextItems.push({
        id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl,
        kind,
        durationSec,
        trimStartSec: 0,
        trimEndSec: defaultEnd,
        caption: "",
      });
    }

    setItems((prev) => {
      const merged = [...prev, ...nextItems];
      if (prev.length === 0 && merged.length > 0) setActiveIndex(0);
      return merged;
    });
  };

  const updateActiveItem = (patch: Partial<StatusDraftItem>) => {
    setItems((prev) =>
      prev.map((item, idx) => (idx === activeIndex ? { ...item, ...patch } : item))
    );
  };

  const removeItemAt = (index: number) => {
    setItems((prev) => {
      const target = prev[index];
      if (target) URL.revokeObjectURL(target.previewUrl);
      const next = prev.filter((_, idx) => idx !== index);
      setActiveIndex((cur) => Math.max(0, Math.min(cur, next.length - 1)));
      return next;
    });
  };

  const handleSend = () => {
    if (items.length === 0 || isSubmitting) return;
    setErrorMsg(null);

    for (let i = 0; i < items.length; i += 1) {
      const cap = items[i].caption.trim();
      if (cap) {
        const check = detectExplicitSexualContent(cap);
        if (!check.safe) {
          setActiveIndex(i);
          setErrorMsg(check.blockedReason || "Caption blocked by explicit content shield.");
          return;
        }
      }
    }

    setIsSubmitting(true);

    // Instant optimistic handoff (never awaits storage upload or triggers ringtone)
    const snapshot = [...items];
    setItems([]);
    onPublishOptimistic(snapshot);
    onClose();
    // Clean up local composer preview URLs after parent creates its own URLs
    window.setTimeout(() => {
      snapshot.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    }, 300);
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex flex-col bg-slate-950 text-white"
      style={{
        paddingTop: "max(0px, env(safe-area-inset-top, 0px))",
        paddingBottom: "max(0px, env(safe-area-inset-bottom, 0px))",
      }}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
        <button type="button" onClick={onClose} aria-label="Close Status composer" className="px-2 py-1 text-sm">
          ✕
        </button>
        <span className="text-sm font-medium">
          {items.length === 0 ? "Status" : `Status (${activeIndex + 1}/${items.length})`}
        </span>
        <div className="flex items-center gap-2">
          {onSwitchToText && items.length === 0 && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onSwitchToText();
              }}
              className="text-xs px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20"
            >
              Text
            </button>
          )}
          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            className="text-xs px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20"
          >
            + Add more
          </button>
        </div>
      </div>

      {/* Hidden Real Inputs (No dummy/placeholder tiles) */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*,video/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files);
          e.target.value = "";
        }}
      />

      {/* Picker Landing (Only Phone Gallery + Camera) */}
      {!activeItem ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6">
          <p className="text-sm text-slate-300">Select 1 or more photos &amp; videos</p>
          <div className="grid grid-cols-2 gap-4 w-full max-w-md">
            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              className="flex flex-col items-center justify-center gap-2 p-8 rounded-2xl border border-dashed border-sky-400/60 bg-sky-500/10 hover:bg-sky-500/20 transition-colors"
            >
              <span className="text-2xl">+</span>
              <span className="font-semibold">Phone Gallery</span>
              <span className="text-xs text-slate-300">Multi-select</span>
            </button>
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="flex flex-col items-center justify-center gap-2 p-8 rounded-2xl border border-white/15 bg-white/5 hover:bg-white/10 transition-colors"
            >
              <span className="text-2xl">📷</span>
              <span className="font-semibold">Camera</span>
              <span className="text-xs text-slate-300">Photo / Video</span>
            </button>
          </div>
        </div>
      ) : (
        /* Editor + Per-Item Trimmer */
        <div className="flex-1 flex flex-col justify-between p-4 gap-3 overflow-hidden">
          {errorMsg && (
            <div className="px-3 py-2 rounded-xl bg-rose-950/85 border border-rose-500/45 text-xs text-rose-100 flex items-center justify-between gap-2">
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg(null)}>✕</button>
            </div>
          )}

          {activeItem.kind === "video" && (
            <div className="flex flex-col gap-1 bg-white/5 rounded-xl p-3">
              <div className="flex justify-between text-xs text-slate-300">
                <span>
                  Trim: {activeItem.trimStartSec.toFixed(1)}s - {activeItem.trimEndSec.toFixed(1)}s
                </span>
                <span>{(activeItem.file.size / (1024 * 1024)).toFixed(1)} MB · Original</span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  aria-label="Trim start"
                  min={0}
                  max={Math.max(activeItem.trimEndSec - 1, 0)}
                  step={0.5}
                  value={activeItem.trimStartSec}
                  onChange={(e) => updateActiveItem({ trimStartSec: Number(e.target.value) })}
                  className="w-full accent-sky-400"
                />
                <input
                  type="range"
                  aria-label="Trim end"
                  min={Math.min(activeItem.trimStartSec + 1, activeItem.durationSec || 90)}
                  max={activeItem.durationSec || 90}
                  step={0.5}
                  value={activeItem.trimEndSec}
                  onChange={(e) => updateActiveItem({ trimEndSec: Number(e.target.value) })}
                  className="w-full accent-sky-400"
                />
              </div>
            </div>
          )}

          <div className="flex-1 flex items-center justify-center min-h-0 bg-black rounded-2xl overflow-hidden">
            {activeItem.kind === "video" ? (
              <video
                key={activeItem.id}
                src={activeItem.previewUrl}
                controls
                playsInline
                onLoadedMetadata={(e) => {
                  const vid = e.currentTarget;
                  if (activeItem.trimStartSec > 0 && activeItem.trimStartSec < vid.duration) {
                    try {
                      vid.currentTime = activeItem.trimStartSec;
                    } catch {
                      // ignore
                    }
                  }
                }}
                onTimeUpdate={(e) => {
                  const vid = e.currentTarget;
                  const end = activeItem.trimEndSec > activeItem.trimStartSec
                    ? activeItem.trimEndSec
                    : vid.duration;
                  if (end > 0 && vid.currentTime >= end) {
                    vid.currentTime = activeItem.trimStartSec || 0;
                    vid.pause();
                  }
                }}
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <img
                src={activeItem.previewUrl}
                alt="Status preview"
                className="max-h-full max-w-full object-contain"
              />
            )}
          </div>

          {/* Thumbnail Strip (Switch or Delete individual items) */}
          <div className="flex items-center gap-2 overflow-x-auto py-1">
            {items.map((item, idx) => (
              <div
                key={item.id}
                className={`relative shrink-0 rounded-lg overflow-hidden border-2 ${
                  idx === activeIndex ? "border-sky-400" : "border-white/15"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  aria-label={`Select item ${idx + 1}`}
                  className="w-16 h-16 block"
                >
                  {item.kind === "video" ? (
                    <video src={item.previewUrl} className="w-full h-full object-cover" muted playsInline preload="metadata" />
                  ) : (
                    <img src={item.previewUrl} alt="" className="w-full h-full object-cover" />
                  )}
                </button>
                <span className="absolute bottom-0.5 left-0.5 w-4 h-4 rounded-full bg-black/75 text-[9px] font-bold flex items-center justify-center pointer-events-none">
                  {idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => removeItemAt(idx)}
                  aria-label={`Remove item ${idx + 1}`}
                  className="absolute top-0.5 right-0.5 bg-black/75 hover:bg-rose-600 text-[10px] px-1 rounded"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>

          {/* Caption + Emoji + Send */}
          {showEmojiBar && (
            <div className="flex gap-2 px-2 py-1.5 rounded-xl bg-white/10 overflow-x-auto">
              {EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() =>
                    updateActiveItem({ caption: `${activeItem.caption}${emoji}`.slice(0, 500) })
                  }
                  className="text-lg hover:scale-110 transition-transform"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowEmojiBar((v) => !v)}
              aria-label="Toggle emojis"
              className="px-3 py-2.5 rounded-full bg-white/10 hover:bg-white/20"
            >
              ☺
            </button>
            <input
              type="text"
              maxLength={500}
              value={activeItem.caption}
              onChange={(e) => updateActiveItem({ caption: e.target.value })}
              placeholder="Add a caption..."
              className="flex-1 px-4 py-2.5 rounded-full bg-white/10 text-sm outline-none focus:ring-1 focus:ring-sky-400"
            />
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleSend}
              aria-label="Send Status"
              className="px-5 py-2.5 rounded-full bg-sky-500 hover:bg-sky-400 font-semibold text-sm disabled:opacity-50"
            >
              ➤
            </button>
          </div>

          {onOpenPrivacy && (
            <div className="flex items-center justify-between text-[11px] text-slate-300 px-1">
              <button
                type="button"
                onClick={onOpenPrivacy}
                className="inline-flex items-center gap-1 hover:text-white"
              >
                <Lock className="w-3 h-3 text-sky-400" />
                <span>Status ({privacyLabel || "My Contacts"})</span>
              </button>
              <span>Original quality · separate items</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
