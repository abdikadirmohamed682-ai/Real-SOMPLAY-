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

export interface ProfileCropConfirmResult {
  croppedFile: File;
  previewUrl: string;
}

interface ProfileImageCropModalProps {
  open: boolean;
  sourceFile: File | null;
  onCancel: () => void;
  onConfirm: (result: ProfileCropConfirmResult) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function clampFrameOffsets(
  nx: number,
  ny: number,
  zoom: number,
  frameW: number,
  frameH: number,
  natural: { width: number; height: number } | null
): { x: number; y: number } {
  if (
    !natural ||
    frameW <= 0 ||
    frameH <= 0 ||
    natural.width <= 0 ||
    natural.height <= 0
  ) {
    return { x: 0, y: 0 };
  }
  const baseScale = Math.max(frameW / natural.width, frameH / natural.height);
  const drawW = natural.width * baseScale * zoom;
  const drawH = natural.height * baseScale * zoom;
  const maxX = Math.max(0, (drawW - frameW) / 2);
  const maxY = Math.max(0, (drawH - frameH) / 2);
  return {
    x: clamp(nx, -maxX, maxX),
    y: clamp(ny, -maxY, maxY),
  };
}

export function ProfileImageCropModal({
  open,
  sourceFile,
  onCancel,
  onConfirm,
}: ProfileImageCropModalProps) {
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
  const [frameBox, setFrameBox] = useState<{ width: number; height: number }>({
    width: 280,
    height: 280,
  });
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isInteracting, setIsInteracting] = useState(false);
  const [previewClean, setPreviewClean] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [cropError, setCropError] = useState<string | null>(null);

  const zoomRef = useRef(zoom);
  const offsetRef = useRef(offset);
  const frameBoxRef = useRef(frameBox);
  const naturalSizeRef = useRef(naturalSize);
  zoomRef.current = zoom;
  offsetRef.current = offset;
  frameBoxRef.current = frameBox;
  naturalSizeRef.current = naturalSize;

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
    setZoom(MIN_ZOOM);
    setOffset({ x: 0, y: 0 });
    zoomRef.current = MIN_ZOOM;
    offsetRef.current = { x: 0, y: 0 };
    activePointersRef.current.clear();

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [open, sourceFile]);

  useEffect(() => {
    if (!open) return;
    const node = frameRef.current;
    if (!node) return;

    const updateSize = () => {
      const width = node.clientWidth;
      const height = node.clientHeight;
      if (width > 0 && height > 0) {
        setFrameBox({ width, height });
        frameBoxRef.current = { width, height };
        setOffset((prev) =>
          clampFrameOffsets(
            prev.x,
            prev.y,
            zoomRef.current,
            width,
            height,
            naturalSizeRef.current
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

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, exporting, onCancel]);

  const applyZoom = useCallback(
    (nextZoomRaw: number, focalClientX?: number, focalClientY?: number) => {
      const nat = naturalSizeRef.current;
      const { width: fW, height: fH } = frameBoxRef.current;
      const prevZoom = zoomRef.current;
      const prevOffset = offsetRef.current;
      const nextZoom = clamp(nextZoomRaw, MIN_ZOOM, MAX_ZOOM);

      if (!nat || fW <= 0 || fH <= 0) {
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
        const fx = focalClientX - (rect.left + fW / 2);
        const fy = focalClientY - (rect.top + fH / 2);
        targetX = fx - ((fx - prevOffset.x) / prevZoom) * nextZoom;
        targetY = fy - ((fy - prevOffset.y) / prevZoom) * nextZoom;
      }

      const clamped = clampFrameOffsets(
        targetX,
        targetY,
        nextZoom,
        fW,
        fH,
        nat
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
    const nat = { width: img.naturalWidth, height: img.naturalHeight };
    setNaturalSize(nat);
    naturalSizeRef.current = nat;

    const fW = frameRef.current?.clientWidth || frameBoxRef.current.width;
    const fH = frameRef.current?.clientHeight || frameBoxRef.current.height;
    if (fW > 0 && fH > 0) {
      setFrameBox({ width: fW, height: fH });
      frameBoxRef.current = { width: fW, height: fH };
    }

    const clamped = clampFrameOffsets(
      offsetRef.current.x,
      offsetRef.current.y,
      zoomRef.current,
      fW,
      fH,
      nat
    );
    offsetRef.current = clamped;
    setOffset(clamped);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (exporting || !naturalSizeRef.current) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture optional
    }
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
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

      const clamped = clampFrameOffsets(
        offsetRef.current.x + dx,
        offsetRef.current.y + dy,
        zoomRef.current,
        frameBoxRef.current.width,
        frameBoxRef.current.height,
        naturalSizeRef.current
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
        const { width: fW, height: fH } = frameBoxRef.current;
        const rect = frameRef.current?.getBoundingClientRect();

        if (rect && fW > 0 && fH > 0) {
          const fx = prevMidX - (rect.left + fW / 2);
          const fy = prevMidY - (rect.top + fH / 2);
          const panDx = nextMidX - prevMidX;
          const panDy = nextMidY - prevMidY;
          const targetX =
            fx + panDx - ((fx - offsetRef.current.x) / prevZoom) * nextZoom;
          const targetY =
            fy + panDy - ((fy - offsetRef.current.y) / prevZoom) * nextZoom;

          const clamped = clampFrameOffsets(
            targetX,
            targetY,
            nextZoom,
            fW,
            fH,
            naturalSizeRef.current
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
      // Release optional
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
    const { width: fW, height: fH } = frameBoxRef.current;
    if (!img || !nat || !sourceFile || fW <= 0 || fH <= 0 || exporting) return;

    setExporting(true);
    setCropError(null);
    try {
      const baseScale = Math.max(fW / nat.width, fH / nat.height);
      const totalScale = baseScale * zoomRef.current;
      const drawW = nat.width * totalScale;
      const drawH = nat.height * totalScale;
      const imgLeft = fW / 2 + offsetRef.current.x - drawW / 2;
      const imgTop = fH / 2 + offsetRef.current.y - drawH / 2;

      const sW = fW / totalScale;
      const sH = fH / totalScale;
      const sx = clamp(-imgLeft / totalScale, 0, Math.max(0, nat.width - sW));
      const sy = clamp(-imgTop / totalScale, 0, Math.max(0, nat.height - sH));
      const boundedSW = Math.min(sW, nat.width - sx);
      const boundedSH = Math.min(sH, nat.height - sy);

      const outW = Math.max(1, Math.min(640, Math.round(boundedSW)));
      const outH = outW;

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Unable to initialize image cropper.');
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        img,
        sx,
        sy,
        boundedSW,
        boundedSH,
        0,
        0,
        outW,
        outH
      );

      const { blob, mimeType, ext } = await canvasToOptimizedBlob(canvas, 0.85);
      if (blob.size > 5 * 1024 * 1024) {
        throw new Error(
          'Cropped image exceeds 5 MB limit. Try zooming or another image.'
        );
      }

      const baseName =
        sourceFile.name.replace(/\.[^.]+$/, '') || 'somplay-avatar';
      const croppedFile = new File([blob], `${baseName}.${ext}`, {
        type: mimeType,
      });
      const previewUrl = URL.createObjectURL(croppedFile);

      onConfirm({ croppedFile, previewUrl });
    } catch (err) {
      setCropError(
        err instanceof Error ? err.message : 'Unable to crop image. Try again.'
      );
    } finally {
      setExporting(false);
    }
  };

  if (!open || !sourceFile) return null;

  const baseScale =
    naturalSize && frameBox.width > 0 && frameBox.height > 0
      ? Math.max(
          frameBox.width / naturalSize.width,
          frameBox.height / naturalSize.height
        )
      : 1;
  const totalScale = baseScale * zoom;
  const drawW = naturalSize ? naturalSize.width * totalScale : 0;
  const drawH = naturalSize ? naturalSize.height * totalScale : 0;
  const imgLeft = frameBox.width / 2 + offset.x - drawW / 2;
  const imgTop = frameBox.height / 2 + offset.y - drawH / 2;

  return (
    <div
      className="fixed vv-overlay z-[80] bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-2.5 min-[360px]:p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Crop Profile Picture"
      onClick={() => {
        if (!exporting) onCancel();
      }}
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl border border-black/[0.08] shadow-2xl overflow-hidden flex flex-col min-h-0 max-h-[calc(var(--vvh,100dvh)-1.25rem)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-black/[0.06] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#111827] truncate">
              Crop Profile Picture
            </h2>
            <p className="text-[11px] text-[#6B7280] truncate">
              Fixed circular frame · Drag and zoom to fit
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

        <div className="bg-[#0F172A] px-3 py-4 sm:px-6 sm:py-6 flex items-center justify-center shrink-0">
          <div
            ref={frameRef}
            data-internal-crop-stage="true"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            onWheel={handleWheel}
            className="relative overflow-hidden select-none touch-none bg-black cursor-grab active:cursor-grabbing w-[min(100%,290px,40dvh)] aspect-square rounded-full ring-2 ring-white/85"
          >
            {sourceUrl && (
              <img
                ref={imgRef}
                src={sourceUrl}
                alt="Avatar crop preview"
                onLoad={handleImageLoad}
                onError={() =>
                  setCropError(
                    'Unable to read this image. Please choose a JPEG, PNG, WebP, or GIF file.'
                  )
                }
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

            {!previewClean && (
              <div
                className={`pointer-events-none absolute inset-0 rounded-full border-2 transition-colors ${
                  isInteracting ? 'border-white' : 'border-white/85'
                }`}
              />
            )}
          </div>
        </div>

        <div className="p-4 space-y-3.5 bg-white overflow-y-auto">
          <div className="flex items-center justify-between gap-2 text-xs text-[#6B7280]">
            <span>Drag to move · Pinch or slide to zoom</span>
            <div className="flex items-center gap-3 shrink-0">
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
              <span>{exporting ? 'Cropping...' : 'Apply Crop'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
