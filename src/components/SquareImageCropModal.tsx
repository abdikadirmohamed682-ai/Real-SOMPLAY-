import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { canvasToOptimizedBlob } from '../lib/imageUtils';
import { useCustomerI18n } from '../context/LanguageContext';

export interface CropState {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

export interface CropConfirmResult {
  croppedFile: File;
  previewUrl: string;
  cropState: CropState;
}

export type CropFitMode = 'cover' | 'contain';

interface SquareImageCropModalProps {
  open: boolean;
  sourceFile: File | null;
  initialState?: CropState | null;
  title?: string;
  subtitle?: string;
  confirmLabel?: string;
  defaultOutputName?: string;
  allowPreviewToggle?: boolean;
  fitMode?: CropFitMode;
  backgroundColor?: string;
  onCancel: () => void;
  onConfirm: (result: CropConfirmResult) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const MAX_OUTPUT_PX = 1080;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function computeBaseScale(
  frameSize: number,
  natural: { width: number; height: number },
  fitMode: CropFitMode
): number {
  const scaleX = frameSize / natural.width;
  const scaleY = frameSize / natural.height;
  return fitMode === 'contain'
    ? Math.min(scaleX, scaleY)
    : Math.max(scaleX, scaleY);
}

function clampOffsets(
  nx: number,
  ny: number,
  zoom: number,
  frameSize: number,
  natural: { width: number; height: number } | null,
  fitMode: CropFitMode
): { x: number; y: number } {
  if (!natural || frameSize <= 0 || natural.width <= 0 || natural.height <= 0) {
    return { x: 0, y: 0 };
  }
  const baseScale = computeBaseScale(frameSize, natural, fitMode);
  const drawW = natural.width * baseScale * zoom;
  const drawH = natural.height * baseScale * zoom;
  const maxX = Math.max(0, (drawW - frameSize) / 2);
  const maxY = Math.max(0, (drawH - frameSize) / 2);
  return {
    x: clamp(nx, -maxX, maxX),
    y: clamp(ny, -maxY, maxY),
  };
}

export function SquareImageCropModal({
  open,
  sourceFile,
  initialState = null,
  title = 'Adjust Image',
  subtitle,
  confirmLabel = 'Apply Crop',
  defaultOutputName = 'somplay-image',
  allowPreviewToggle = true,
  fitMode = 'cover',
  backgroundColor,
  onCancel,
  onConfirm,
}: SquareImageCropModalProps) {
  const { t } = useCustomerI18n();
  const resolvedSubtitle = subtitle ?? t('squareCropSubtitle');
  const resolvedBackgroundColor =
    backgroundColor ?? (fitMode === 'contain' ? '#000000' : '#FFFFFF');
  const frameRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map()
  );

  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [frameSize, setFrameSize] = useState(320);
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isInteracting, setIsInteracting] = useState(false);
  const [previewClean, setPreviewClean] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [cropError, setCropError] = useState<string | null>(null);

  // Refs synced with live values for multi-touch/pointer move handlers
  const zoomRef = useRef(zoom);
  const offsetRef = useRef(offset);
  const frameSizeRef = useRef(frameSize);
  const naturalSizeRef = useRef(naturalSize);
  const fitModeRef = useRef(fitMode);
  zoomRef.current = zoom;
  offsetRef.current = offset;
  frameSizeRef.current = frameSize;
  naturalSizeRef.current = naturalSize;
  fitModeRef.current = fitMode;

  // Create/revoke object URL for selected source file
  useEffect(() => {
    if (!open || !sourceFile) {
      setSourceUrl(null);
      setNaturalSize(null);
      setCropError(null);
      setPreviewClean(false);
      return;
    }

    const url = URL.createObjectURL(sourceFile);
    setSourceUrl(url);
    setNaturalSize(null);
    setCropError(null);
    setPreviewClean(false);
    const startZoom = initialState
      ? clamp(initialState.zoom, MIN_ZOOM, MAX_ZOOM)
      : MIN_ZOOM;
    setZoom(startZoom);
    setOffset(
      initialState
        ? { x: initialState.offsetX, y: initialState.offsetY }
        : { x: 0, y: 0 }
    );
    activePointersRef.current.clear();

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [open, sourceFile, initialState]);

  // Measure fixed 1:1 square frame responsively
  useEffect(() => {
    if (!open) return;
    const node = frameRef.current;
    if (!node) return;

    const updateSize = () => {
      const size = node.clientWidth;
      if (size > 0) {
        setFrameSize(size);
        setOffset((prev) =>
          clampOffsets(
            prev.x,
            prev.y,
            zoomRef.current,
            size,
            naturalSizeRef.current,
            fitModeRef.current
          )
        );
      }
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }

    const observer = new ResizeObserver(updateSize);
    observer.observe(node);
    return () => observer.disconnect();
  }, [open]);

  // Lock page scroll and support Escape key while open
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, exporting, onCancel]);

  const applyZoom = useCallback(
    (nextZoomRaw: number, focalClientX?: number, focalClientY?: number) => {
      const nat = naturalSizeRef.current;
      const fSize = frameSizeRef.current;
      const prevZoom = zoomRef.current;
      const prevOffset = offsetRef.current;
      const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);

      if (!nat || fSize <= 0) {
        setZoom(nextZoom);
        return;
      }

      let targetX = (prevOffset.x / prevZoom) * nextZoom;
      let targetY = (prevOffset.y / prevZoom) * nextZoom;

      if (
        focalClientX !== undefined &&
        focalClientY !== undefined &&
        frameRef.current
      ) {
        const rect = frameRef.current.getBoundingClientRect();
        const fx = focalClientX - (rect.left + fSize / 2);
        const fy = focalClientY - (rect.top + fSize / 2);
        targetX = fx - ((fx - prevOffset.x) / prevZoom) * nextZoom;
        targetY = fy - ((fy - prevOffset.y) / prevZoom) * nextZoom;
      }

      const clamped = clampOffsets(
        targetX,
        targetY,
        nextZoom,
        fSize,
        nat,
        fitModeRef.current
      );
      zoomRef.current = nextZoom;
      offsetRef.current = clamped;
      setZoom(nextZoom);
      setOffset(clamped);
    },
    []
  );

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const nat = {
      width: img.naturalWidth,
      height: img.naturalHeight,
    };
    setNaturalSize(nat);
    naturalSizeRef.current = nat;

    const fSize = frameRef.current?.clientWidth || frameSizeRef.current;
    if (fSize > 0) {
      setFrameSize(fSize);
      frameSizeRef.current = fSize;
    }

    const clamped = clampOffsets(
      offsetRef.current.x,
      offsetRef.current.y,
      zoomRef.current,
      fSize,
      nat,
      fitModeRef.current
    );
    offsetRef.current = clamped;
    setOffset(clamped);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (exporting || !naturalSizeRef.current) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Capture optional
    }
    activePointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
    });
    setIsInteracting(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pointers = activePointersRef.current;
    if (!pointers.has(e.pointerId) || !naturalSizeRef.current) return;

    if (pointers.size === 1) {
      const prev = pointers.get(e.pointerId)!;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const clamped = clampOffsets(
        offsetRef.current.x + dx,
        offsetRef.current.y + dy,
        zoomRef.current,
        frameSizeRef.current,
        naturalSizeRef.current,
        fitModeRef.current
      );
      offsetRef.current = clamped;
      setOffset(clamped);
      return;
    }

    if (pointers.size >= 2) {
      const entries = Array.from(pointers.entries());
      const [idA, ptA] = entries[0];
      const [idB, ptB] = entries[1];

      const prevPtA = ptA;
      const prevPtB = ptB;
      const nextPtA =
        idA === e.pointerId ? { x: e.clientX, y: e.clientY } : ptA;
      const nextPtB =
        idB === e.pointerId ? { x: e.clientX, y: e.clientY } : ptB;

      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const prevDist = Math.hypot(
        prevPtB.x - prevPtA.x,
        prevPtB.y - prevPtA.y
      );
      const nextDist = Math.hypot(
        nextPtB.x - nextPtA.x,
        nextPtB.y - nextPtA.y
      );
      const prevMidX = (prevPtA.x + prevPtB.x) / 2;
      const prevMidY = (prevPtA.y + prevPtB.y) / 2;
      const nextMidX = (nextPtA.x + nextPtB.x) / 2;
      const nextMidY = (nextPtA.y + nextPtB.y) / 2;

      if (prevDist > 4) {
        const prevZoom = zoomRef.current;
        const nextZoom = clamp(
          prevZoom * (nextDist / prevDist),
          MIN_ZOOM,
          MAX_ZOOM
        );
        const fSize = frameSizeRef.current;
        const rect = frameRef.current?.getBoundingClientRect();

        if (rect && fSize > 0) {
          const fx = prevMidX - (rect.left + fSize / 2);
          const fy = prevMidY - (rect.top + fSize / 2);
          const panDx = nextMidX - prevMidX;
          const panDy = nextMidY - prevMidY;
          const targetX =
            fx + panDx - ((fx - offsetRef.current.x) / prevZoom) * nextZoom;
          const targetY =
            fy + panDy - ((fy - offsetRef.current.y) / prevZoom) * nextZoom;

          const clamped = clampOffsets(
            targetX,
            targetY,
            nextZoom,
            fSize,
            naturalSizeRef.current,
            fitModeRef.current
          );
          zoomRef.current = nextZoom;
          offsetRef.current = clamped;
          setZoom(nextZoom);
          setOffset(clamped);
        }
      }
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }
    if (activePointersRef.current.size === 0) {
      setIsInteracting(false);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (exporting || !naturalSizeRef.current) return;
    e.preventDefault();
    const delta = -e.deltaY * 0.002;
    applyZoom(zoomRef.current + delta, e.clientX, e.clientY);
  };

  const handleReset = () => {
    zoomRef.current = MIN_ZOOM;
    offsetRef.current = { x: 0, y: 0 };
    setZoom(MIN_ZOOM);
    setOffset({ x: 0, y: 0 });
  };

  const handleConfirmCrop = async () => {
    const img = imgRef.current;
    const nat = naturalSizeRef.current;
    const fSize = frameSizeRef.current;
    if (!img || !nat || !sourceFile || fSize <= 0 || exporting) return;

    setExporting(true);
    setCropError(null);
    try {
      const activeFitMode = fitModeRef.current;
      const baseScale = computeBaseScale(fSize, nat, activeFitMode);
      const totalScale = baseScale * zoomRef.current;
      const drawW = nat.width * totalScale;
      const drawH = nat.height * totalScale;
      const imgLeft = fSize / 2 + offsetRef.current.x - drawW / 2;
      const imgTop = fSize / 2 + offsetRef.current.y - drawH / 2;

      const canvas = document.createElement('canvas');
      let outputPx: number;

      if (activeFitMode === 'contain') {
        const longestSide = Math.max(nat.width, nat.height);
        outputPx = Math.max(1, Math.min(MAX_OUTPUT_PX, Math.round(longestSide)));
        canvas.width = outputPx;
        canvas.height = outputPx;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error(t('cropUnableToInit'));
        }

        // Bake solid background (black letterboxing by default) into the final 1:1 image
        ctx.fillStyle = resolvedBackgroundColor;
        ctx.fillRect(0, 0, outputPx, outputPx);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        const visibleLeft = Math.max(0, imgLeft);
        const visibleTop = Math.max(0, imgTop);
        const visibleRight = Math.min(fSize, imgLeft + drawW);
        const visibleBottom = Math.min(fSize, imgTop + drawH);
        const visibleW = Math.max(0, visibleRight - visibleLeft);
        const visibleH = Math.max(0, visibleBottom - visibleTop);

        if (visibleW > 0 && visibleH > 0) {
          const sx = clamp((visibleLeft - imgLeft) / totalScale, 0, nat.width);
          const sy = clamp((visibleTop - imgTop) / totalScale, 0, nat.height);
          const sw = clamp(visibleW / totalScale, 0, nat.width - sx);
          const sh = clamp(visibleH / totalScale, 0, nat.height - sy);

          const ratio = outputPx / fSize;
          ctx.drawImage(
            img,
            sx,
            sy,
            sw,
            sh,
            visibleLeft * ratio,
            visibleTop * ratio,
            visibleW * ratio,
            visibleH * ratio
          );
        }
      } else {
        const sSize = fSize / totalScale;
        const sx = clamp(
          -imgLeft / totalScale,
          0,
          Math.max(0, nat.width - sSize)
        );
        const sy = clamp(
          -imgTop / totalScale,
          0,
          Math.max(0, nat.height - sSize)
        );
        const boundedSSize = Math.min(sSize, nat.width - sx, nat.height - sy);

        outputPx = Math.max(
          1,
          Math.min(MAX_OUTPUT_PX, Math.round(boundedSSize))
        );
        canvas.width = outputPx;
        canvas.height = outputPx;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error(t('cropUnableToInit'));
        }

        // Fill solid backing so transparent PNGs/WebPs render without dark gaps
        ctx.fillStyle = resolvedBackgroundColor;
        ctx.fillRect(0, 0, outputPx, outputPx);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          img,
          sx,
          sy,
          boundedSSize,
          boundedSSize,
          0,
          0,
          outputPx,
          outputPx
        );
      }

      const exportQuality = activeFitMode === 'contain' ? 0.88 : 0.84;
      const { blob, mimeType, ext } = await canvasToOptimizedBlob(
        canvas,
        exportQuality
      );

      if (blob.size > 5 * 1024 * 1024) {
        throw new Error(t('cropSizeError'));
      }

      const baseName =
        sourceFile.name.replace(/\.[^.]+$/, '') || defaultOutputName;
      const croppedFile = new File([blob], `${baseName}.${ext}`, {
        type: mimeType,
      });
      const previewUrl = URL.createObjectURL(croppedFile);

      onConfirm({
        croppedFile,
        previewUrl,
        cropState: {
          zoom: zoomRef.current,
          offsetX: offsetRef.current.x,
          offsetY: offsetRef.current.y,
        },
      });
    } catch (err) {
      setCropError(err instanceof Error ? err.message : t('cropGenericFailed'));
    } finally {
      setExporting(false);
    }
  };

  if (!open || !sourceFile) return null;

  const baseScale =
    naturalSize && frameSize > 0
      ? computeBaseScale(frameSize, naturalSize, fitMode)
      : 1;
  const totalScale = baseScale * zoom;
  const drawW = naturalSize ? naturalSize.width * totalScale : 0;
  const drawH = naturalSize ? naturalSize.height * totalScale : 0;
  const imgLeft = frameSize / 2 + offset.x - drawW / 2;
  const imgTop = frameSize / 2 + offset.y - drawH / 2;

  return (
    <div
      className="fixed vv-overlay z-[70] bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-2.5 min-[360px]:p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={() => {
        if (!exporting) onCancel();
      }}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-black/[0.08] shadow-2xl overflow-hidden flex flex-col min-h-0 max-h-[calc(var(--vvh,100dvh)-1.25rem)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-black/[0.06] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827] truncate">
              {title}
            </h2>
            <p className="text-[11px] text-[#6B7280] truncate">
              {resolvedSubtitle}
            </p>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={onCancel}
            aria-label="Cancel crop"
            className="min-h-[38px] min-w-[38px] rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] disabled:opacity-50 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Fixed 1:1 Square Cropping Stage */}
        <div className="bg-[#0F172A] px-3 py-3 sm:px-6 sm:py-5 flex items-center justify-center shrink-0">
          <div
            ref={frameRef}
            data-internal-crop-stage="true"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            onWheel={handleWheel}
            className={`relative w-[min(100%,340px,42dvh)] aspect-square overflow-hidden select-none touch-none bg-black cursor-grab active:cursor-grabbing ${
              previewClean ? 'rounded-xl' : 'rounded-sm'
            }`}
          >
            {sourceUrl && (
              <img
                ref={imgRef}
                src={sourceUrl}
                alt="Crop preview"
                onLoad={handleImageLoad}
                onError={() => setCropError(t('cropUnableToRead'))}
                draggable={false}
                style={
                  naturalSize
                    ? {
                        width: `${drawW}px`,
                        height: `${drawH}px`,
                        transform: `translate3d(${imgLeft}px, ${imgTop}px, 0)`,
                      }
                    : { opacity: 0 }
                }
                className="absolute top-0 left-0 max-w-none max-h-none pointer-events-none select-none will-change-transform"
              />
            )}

            {!naturalSize && !cropError && (
              <div className="absolute inset-0 flex items-center justify-center text-white/75">
                <Loader2 className="w-6 h-6 animate-spin" />
              </div>
            )}

            {/* Cropping Guides (hidden cleanly while Preview mode is toggled on) */}
            {!previewClean && (
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute inset-0 border-2 border-white shadow-[inset_0_0_0_1px_rgba(0,0,0,0.2)]" />

                <div
                  className={`absolute inset-y-0 left-1/3 w-px transition-colors ${
                    isInteracting ? 'bg-white/55' : 'bg-white/25'
                  }`}
                />
                <div
                  className={`absolute inset-y-0 left-2/3 w-px transition-colors ${
                    isInteracting ? 'bg-white/55' : 'bg-white/25'
                  }`}
                />
                <div
                  className={`absolute inset-x-0 top-1/3 h-px transition-colors ${
                    isInteracting ? 'bg-white/55' : 'bg-white/25'
                  }`}
                />
                <div
                  className={`absolute inset-x-0 top-2/3 h-px transition-colors ${
                    isInteracting ? 'bg-white/55' : 'bg-white/25'
                  }`}
                />

                <span className="absolute top-0 left-0 w-5 h-5 border-t-[4px] border-l-[4px] border-white" />
                <span className="absolute top-0 right-0 w-5 h-5 border-t-[4px] border-r-[4px] border-white" />
                <span className="absolute bottom-0 left-0 w-5 h-5 border-b-[4px] border-l-[4px] border-white" />
                <span className="absolute bottom-0 right-0 w-5 h-5 border-b-[4px] border-r-[4px] border-white" />
              </div>
            )}
          </div>
        </div>

        {/* Zoom, Preview & Reposition Controls */}
        <div className="p-4 space-y-3.5 bg-white overflow-y-auto">
          <div className="flex items-center justify-between gap-2 text-xs text-[#6B7280]">
            <span>{t('cropDragPinchHint')}</span>
            <div className="flex items-center gap-3 shrink-0">
              {allowPreviewToggle && (
                <button
                  type="button"
                  disabled={exporting || !naturalSize}
                  onClick={() => setPreviewClean((prev) => !prev)}
                  className={`inline-flex items-center gap-1 font-semibold transition-colors disabled:opacity-50 ${
                    previewClean
                      ? 'text-[#D90429]'
                      : 'text-[#111827] hover:text-[#D90429]'
                  }`}
                >
                  {previewClean ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>{previewClean ? 'Show Guides' : 'Preview'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={exporting}
                onClick={handleReset}
                className="inline-flex items-center gap-1 font-semibold text-[#111827] hover:text-[#D90429] disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={exporting || zoom <= MIN_ZOOM}
              onClick={() => applyZoom(zoom - 0.2)}
              aria-label="Zoom out"
              className="min-h-[38px] min-w-[38px] rounded-xl border border-black/[0.1] bg-[#F9FAFB] hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
            >
              <ZoomOut className="w-4 h-4" />
            </button>

            <input
              type="range"
              aria-label="Zoom level"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              value={zoom}
              disabled={exporting || !naturalSize}
              onChange={(e) => applyZoom(Number(e.target.value))}
              className="flex-1 h-2 rounded-lg appearance-none bg-[#E5E7EB] accent-[#D90429] cursor-pointer"
            />

            <button
              type="button"
              disabled={exporting || zoom >= MAX_ZOOM}
              onClick={() => applyZoom(zoom + 0.2)}
              aria-label="Zoom in"
              className="min-h-[38px] min-w-[38px] rounded-xl border border-black/[0.1] bg-[#F9FAFB] hover:bg-[#F3F4F6] text-[#111827] flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
            >
              <ZoomIn className="w-4 h-4" />
            </button>

            <span className="w-10 text-right text-xs font-mono font-semibold text-[#374151] tabular-nums shrink-0">
              {zoom.toFixed(1)}x
            </span>
          </div>

          {cropError && (
            <p role="alert" className="text-xs text-[#D90429] font-medium">
              {cropError}
            </p>
          )}

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={exporting}
              onClick={onCancel}
              className="flex-1 min-h-[44px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs sm:text-sm font-semibold text-[#374151] disabled:opacity-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={exporting || !naturalSize}
              onClick={() => void handleConfirmCrop()}
              className="flex-[1.5] min-h-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-55 text-white font-display font-bold text-xs sm:text-sm shadow-[0_2px_8px_rgba(217,4,41,0.22)] inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              {exporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>{exporting ? 'Cropping...' : confirmLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
