import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeft,
  Check,
  Crop,
  ImagePlus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  clampBannerPosition,
  clampBannerScale,
  DEFAULT_BANNER_SETTINGS,
} from '../services/playerTraining';
import type { TrainingBannerFit } from '../types/database';
import { TrainingPlayerBanner } from './TrainingPlayerBanner';

export interface BannerControlValues {
  fit: TrainingBannerFit;
  posX: number;
  posY: number;
  scale: number;
}

interface TrainingBannerControlsProps {
  idPrefix: string;
  /** Independent banner image URL (blob preview or saved banner_image_url). NEVER pass the player card image. */
  bannerImageUrl: string | null;
  /** Whether a newly uploaded local file is currently staged. */
  hasPendingFile: boolean;
  /** True when editing an existing player who has a saved banner image in DB. */
  hasSavedBanner?: boolean;
  /** True when user marked the saved banner for removal. */
  markedForRemoval?: boolean;
  playerName: string;
  values: BannerControlValues;
  onChange: (next: BannerControlValues) => void;
  onSelectFile: (file: File | null) => void;
  onRemoveBanner: () => void;
  onUndoRemoveBanner?: () => void;
}

interface ActivePointer {
  x: number;
  y: number;
}

const ACCEPTED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp,image/gif';
const MIN_SCALE = 60;
const MAX_SCALE = 300;
const DEFAULT_CROP_FIT: TrainingBannerFit = 'cover';

function clampFloat(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function getEffectiveImageBox(
  naturalW: number,
  naturalH: number,
  frameW: number,
  frameH: number,
  fit: TrainingBannerFit,
  scalePercent: number
): { overflowX: number; overflowY: number } {
  const safeScale = Math.max(MIN_SCALE, scalePercent) / 100;
  if (naturalW <= 0 || naturalH <= 0 || frameW <= 0 || frameH <= 0) {
    return {
      overflowX: Math.max(1, frameW * Math.max(0.5, safeScale)),
      overflowY: Math.max(1, frameH * Math.max(0.5, safeScale)),
    };
  }

  const baseScale =
    fit === 'cover'
      ? Math.max(frameW / naturalW, frameH / naturalH)
      : Math.min(frameW / naturalW, frameH / naturalH);

  const dispW = naturalW * baseScale * safeScale;
  const dispH = naturalH * baseScale * safeScale;

  // When zoomed beyond the frame, pan tracks actual pixel overflow 1:1.
  // When smaller than the frame, fall back to a comfortable drag range.
  return {
    overflowX: Math.max(frameW * 0.45, dispW - frameW),
    overflowY: Math.max(frameH * 0.45, dispH - frameH),
  };
}

export function TrainingBannerControls({
  idPrefix,
  bannerImageUrl,
  hasPendingFile,
  hasSavedBanner = false,
  markedForRemoval = false,
  playerName,
  values,
  onChange,
  onSelectFile,
  onRemoveBanner,
  onUndoRemoveBanner,
}: TrainingBannerControlsProps) {
  const [isEditingCrop, setIsEditingCrop] = useState(false);
  const [draft, setDraft] = useState<BannerControlValues>(values);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const [isInteracting, setIsInteracting] = useState(false);
  const [showZoomBadge, setShowZoomBadge] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const draftRef = useRef<BannerControlValues>(draft);
  draftRef.current = draft;
  const naturalSizeRef = useRef(naturalSize);
  naturalSizeRef.current = naturalSize;
  const zoomBadgeTimerRef = useRef<number | null>(null);
  const gestureRef = useRef<{
    type: 'pan' | 'pinch';
    startX: number;
    startY: number;
    startDistance: number;
    startMidX: number;
    startMidY: number;
    startDraft: BannerControlValues;
  } | null>(null);

  // Sync draft cleanly when external banner URL changes
  useEffect(() => {
    setIsEditingCrop(false);
    setNaturalSize({ w: 0, h: 0 });
    pointersRef.current.clear();
    gestureRef.current = null;
    setIsInteracting(false);
  }, [bannerImageUrl]);

  useEffect(() => {
    if (!isEditingCrop) {
      setDraft(values);
    }
  }, [isEditingCrop, values]);

  useEffect(() => {
    return () => {
      if (zoomBadgeTimerRef.current !== null) {
        window.clearTimeout(zoomBadgeTimerRef.current);
      }
    };
  }, []);

  const flashZoomBadge = () => {
    setShowZoomBadge(true);
    if (zoomBadgeTimerRef.current !== null) {
      window.clearTimeout(zoomBadgeTimerRef.current);
    }
    zoomBadgeTimerRef.current = window.setTimeout(() => {
      zoomBadgeTimerRef.current = null;
      setShowZoomBadge(false);
    }, 900);
  };

  // Desktop mouse wheel / trackpad pinch zoom (non-passive so page does not scroll while zooming)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !isEditingCrop) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const prev = draftRef.current;
      const sensitivity = e.ctrlKey ? 0.9 : 0.16;
      const nextScale = clampFloat(
        prev.scale - e.deltaY * sensitivity,
        MIN_SCALE,
        MAX_SCALE
      );
      if (Math.abs(nextScale - prev.scale) < 0.01) return;
      setDraft({ ...prev, scale: nextScale });
      flashZoomBadge();
    };

    stage.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      stage.removeEventListener('wheel', handleWheel);
    };
  }, [isEditingCrop]);

  const handleFileChange = (file: File | null) => {
    if (!file) return;
    onSelectFile(file);
    // Open native crop frame immediately after selecting a fresh photo, like iPhone Photos
    const freshDefaults: BannerControlValues = {
      fit: DEFAULT_CROP_FIT,
      posX: 50,
      posY: 50,
      scale: 100,
    };
    onChange(freshDefaults);
    setDraft(freshDefaults);
    setIsEditingCrop(true);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const openCropEditor = () => {
    setDraft({
      fit: values.fit,
      posX: values.posX,
      posY: values.posY,
      scale: values.scale,
    });
    setIsEditingCrop(true);
  };

  const handleResetCrop = () => {
    setDraft({
      fit: DEFAULT_BANNER_SETTINGS.banner_fit,
      posX: DEFAULT_BANNER_SETTINGS.banner_pos_x,
      posY: DEFAULT_BANNER_SETTINGS.banner_pos_y,
      scale: DEFAULT_BANNER_SETTINGS.banner_scale,
    });
    flashZoomBadge();
  };

  const handleCancelCrop = () => {
    pointersRef.current.clear();
    gestureRef.current = null;
    setIsInteracting(false);
    setDraft(values);
    setIsEditingCrop(false);
  };

  const handleApplyCrop = () => {
    pointersRef.current.clear();
    gestureRef.current = null;
    setIsInteracting(false);
    const committed: BannerControlValues = {
      fit: draft.fit,
      posX: clampBannerPosition(Math.round(draft.posX)),
      posY: clampBannerPosition(Math.round(draft.posY)),
      scale: clampBannerScale(Math.round(draft.scale)),
    };
    onChange(committed);
    setDraft(committed);
    setIsEditingCrop(false);
  };

  const beginGestureFromActivePointers = () => {
    const entries = Array.from(pointersRef.current.values());
    if (entries.length === 0) {
      gestureRef.current = null;
      setIsInteracting(false);
      return;
    }

    setIsInteracting(true);

    if (entries.length >= 2) {
      const [p1, p2] = entries;
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      gestureRef.current = {
        type: 'pinch',
        startX: 0,
        startY: 0,
        startDistance: Math.max(10, dist),
        startMidX: (p1.x + p2.x) / 2,
        startMidY: (p1.y + p2.y) / 2,
        startDraft: { ...draftRef.current },
      };
      return;
    }

    const p = entries[0];
    gestureRef.current = {
      type: 'pan',
      startX: p.x,
      startY: p.y,
      startDistance: 0,
      startMidX: p.x,
      startMidY: p.y,
      startDraft: { ...draftRef.current },
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!isEditingCrop || !bannerImageUrl) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    beginGestureFromActivePointers();
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const stage = stageRef.current;
    const gesture = gestureRef.current;
    if (!stage || !gesture) return;

    const rect = stage.getBoundingClientRect();
    const entries = Array.from(pointersRef.current.values());

    if (gesture.type === 'pinch' && entries.length >= 2) {
      const [p1, p2] = entries;
      const currentDist = Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const currentMidX = (p1.x + p2.x) / 2;
      const currentMidY = (p1.y + p2.y) / 2;

      const scaleRatio = currentDist / gesture.startDistance;
      const nextScale = clampFloat(
        gesture.startDraft.scale * scaleRatio,
        MIN_SCALE,
        MAX_SCALE
      );

      const { overflowX, overflowY } = getEffectiveImageBox(
        naturalSizeRef.current.w,
        naturalSizeRef.current.h,
        rect.width,
        rect.height,
        gesture.startDraft.fit,
        nextScale
      );

      const dx = currentMidX - gesture.startMidX;
      const dy = currentMidY - gesture.startMidY;

      const nextX = clampFloat(
        gesture.startDraft.posX - (dx / overflowX) * 100,
        0,
        100
      );
      const nextY = clampFloat(
        gesture.startDraft.posY - (dy / overflowY) * 100,
        0,
        100
      );

      setDraft({
        ...gesture.startDraft,
        posX: nextX,
        posY: nextY,
        scale: nextScale,
      });
      flashZoomBadge();
      return;
    }

    if (gesture.type === 'pan' && entries.length >= 1) {
      const p = entries[0];
      const { overflowX, overflowY } = getEffectiveImageBox(
        naturalSizeRef.current.w,
        naturalSizeRef.current.h,
        rect.width,
        rect.height,
        gesture.startDraft.fit,
        gesture.startDraft.scale
      );

      const dx = p.x - gesture.startX;
      const dy = p.y - gesture.startY;

      const nextX = clampFloat(
        gesture.startDraft.posX - (dx / overflowX) * 100,
        0,
        100
      );
      const nextY = clampFloat(
        gesture.startDraft.posY - (dy / overflowY) * 100,
        0,
        100
      );

      setDraft({
        ...gesture.startDraft,
        posX: nextX,
        posY: nextY,
      });
    }
  };

  const handlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);
    beginGestureFromActivePointers();
  };

  const isDraftDefault =
    draft.fit === DEFAULT_BANNER_SETTINGS.banner_fit &&
    Math.round(draft.posX) === DEFAULT_BANNER_SETTINGS.banner_pos_x &&
    Math.round(draft.posY) === DEFAULT_BANNER_SETTINGS.banner_pos_y &&
    Math.round(draft.scale) === DEFAULT_BANNER_SETTINGS.banner_scale;

  return (
    <div className="space-y-3">
      {/* Independent file input */}
      <input
        ref={fileInputRef}
        id={`${idPrefix}-banner-file`}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES}
        className="sr-only"
        onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
      />

      {/* Empty state — never reuses the Player Card Image */}
      {!bannerImageUrl ? (
        <div className="rounded-2xl border border-dashed border-black/[0.15] bg-[#F8F9FA]/60 px-4 py-6 text-center space-y-3">
          <div className="w-10 h-10 rounded-xl bg-white text-[#D90429] border border-black/[0.06] flex items-center justify-center mx-auto">
            <ImagePlus className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#111827]">
              {markedForRemoval
                ? 'Banner image will be removed on save'
                : 'No separate banner uploaded'}
            </p>
            <p className="text-[11px] text-[#6B7280] max-w-xs mx-auto">
              {markedForRemoval
                ? 'Save changes to finish removing it, upload a new photo, or restore the previous banner.'
                : 'Upload a separate horizontal photo for the Player Detail hero banner.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <label
              htmlFor={`${idPrefix}-banner-file`}
              className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              <ImagePlus className="w-4 h-4" />
              <span>Upload Banner Image</span>
            </label>
            {markedForRemoval && onUndoRemoveBanner && (
              <button
                type="button"
                onClick={onUndoRemoveBanner}
                className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Keep Current</span>
              </button>
            )}
          </div>
        </div>
      ) : isEditingCrop ? (
        /* Native iPhone-Style Direct-Touch Banner Crop Editor */
        <div className="space-y-3">
          {/* Fixed-Ratio Crop Frame matching exact Player Detail Banner height & radius */}
          <div
            ref={stageRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            className={`relative w-full h-[200px] min-[360px]:h-[215px] sm:h-[250px] rounded-[20px] overflow-hidden bg-[#111827] border-2 border-[#D90429]/80 shadow-[0_6px_24px_rgba(15,23,42,0.14)] touch-none select-none ${
              isInteracting ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            {/* Blurred ambient layer when in smart_contain mode */}
            {draft.fit === 'smart_contain' && (
              <>
                <img
                  src={bannerImageUrl}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className="absolute inset-0 w-full h-full object-cover scale-125 blur-2xl saturate-125 brightness-[0.8] pointer-events-none select-none"
                  style={{
                    objectPosition: `${draft.posX}% ${draft.posY}%`,
                  }}
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-black/15 pointer-events-none"
                />
              </>
            )}

            {/* Foreground image moving and zooming directly under fingers/cursor */}
            <div className="relative z-[1] w-full h-full flex items-center justify-center overflow-hidden pointer-events-none">
              <img
                src={bannerImageUrl}
                alt={playerName || 'Crop banner'}
                referrerPolicy="no-referrer"
                draggable={false}
                onLoad={(e) => {
                  const el = e.currentTarget;
                  if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                    setNaturalSize({
                      w: el.naturalWidth,
                      h: el.naturalHeight,
                    });
                  }
                }}
                className={
                  draft.fit === 'cover'
                    ? 'w-full h-full object-cover select-none'
                    : 'w-full h-full object-contain select-none'
                }
                style={{
                  objectPosition: `${draft.posX}% ${draft.posY}%`,
                  transform: `scale(${draft.scale / 100})`,
                  transformOrigin: `${draft.posX}% ${draft.posY}%`,
                }}
              />
            </div>

            {/* Subtle iPhone-style rule-of-thirds crop frame grid */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 z-[2] transition-opacity duration-200 ${
                isInteracting ? 'opacity-90' : 'opacity-45'
              }`}
            >
              <span className="absolute inset-y-0 left-1/3 border-l border-white/60" />
              <span className="absolute inset-y-0 left-2/3 border-l border-white/60" />
              <span className="absolute inset-x-0 top-1/3 border-t border-white/60" />
              <span className="absolute inset-x-0 top-2/3 border-t border-white/60" />
            </div>

            {/* Crisp white corner frame brackets */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[3]">
              <span className="absolute top-2.5 left-2.5 w-4 h-4 border-t-[2.5px] border-l-[2.5px] border-white/95 rounded-tl-md" />
              <span className="absolute top-2.5 right-2.5 w-4 h-4 border-t-[2.5px] border-r-[2.5px] border-white/95 rounded-tr-md" />
              <span className="absolute bottom-2.5 left-2.5 w-4 h-4 border-b-[2.5px] border-l-[2.5px] border-white/95 rounded-bl-md" />
              <span className="absolute bottom-2.5 right-2.5 w-4 h-4 border-b-[2.5px] border-r-[2.5px] border-white/95 rounded-br-md" />
            </div>

            {/* Transient zoom readout shown only while pinching/scrolling/resetting */}
            {showZoomBadge && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-[4] px-2.5 py-0.5 rounded-md bg-black/70 text-white text-[11px] font-semibold tabular-nums backdrop-blur-sm"
              >
                {Math.round(draft.scale)}%
              </span>
            )}
          </div>

          {/* Concise gesture hint + compact fit toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-[#6B7280]">
              Drag to move · Pinch or scroll to zoom
            </p>
            <div className="inline-flex rounded-lg border border-black/[0.1] bg-[#F8F9FA] p-0.5">
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, fit: 'cover' }))}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  draft.fit === 'cover'
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Fill
              </button>
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({ ...prev, fit: 'smart_contain' }))
                }
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  draft.fit === 'smart_contain'
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Smart Fit
              </button>
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, fit: 'contain' }))}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  draft.fit === 'contain'
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Full
              </button>
            </div>
          </div>

          {/* Simple Reset / Cancel / Apply bar */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={handleResetCrop}
              disabled={isDraftDefault}
              className="min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] disabled:opacity-40 text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCancelCrop}
                className="min-h-[38px] px-3.5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
              <button
                type="button"
                onClick={handleApplyCrop}
                className="min-h-[38px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Apply</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Live Detail-Page Preview + Compact Actions */
        <div className="space-y-2.5">
          <div
            role="button"
            tabIndex={0}
            aria-label="Tap to adjust banner crop and position"
            onClick={openCropEditor}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openCropEditor();
              }
            }}
            className="cursor-pointer rounded-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429]"
          >
            <TrainingPlayerBanner
              imageUrl={bannerImageUrl}
              alt={playerName || 'Banner preview'}
              fit={values.fit}
              posX={values.posX}
              posY={values.posY}
              scale={values.scale}
            >
              <span
                aria-hidden="true"
                className="absolute top-3 left-3 z-10 w-9 h-9 rounded-full bg-white/95 text-[#111827] shadow-[0_2px_10px_rgba(15,23,42,0.12)] border border-black/[0.06] flex items-center justify-center pointer-events-none"
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={2.2} />
              </span>
            </TrainingPlayerBanner>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openCropEditor}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Crop className="w-3.5 h-3.5" />
              <span>Crop &amp; Position</span>
            </button>

            <label
              htmlFor={`${idPrefix}-banner-file`}
              className="min-h-[38px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <ImagePlus className="w-3.5 h-3.5 text-[#D90429]" />
              <span>Replace</span>
            </label>

            <button
              type="button"
              onClick={onRemoveBanner}
              className="min-h-[38px] px-3.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {hasPendingFile && !hasSavedBanner ? 'Clear' : 'Remove'}
              </span>
            </button>
          </div>

          {hasPendingFile && (
            <p className="text-[11px] font-medium text-emerald-700">
              Ready to save with this player.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
