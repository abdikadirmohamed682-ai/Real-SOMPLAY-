const THUMB_FULL_MARKER_RE = /__full\.(webp|jpg|jpeg)(\?.*)?$/i;

/**
 * Returns the lightweight feed thumbnail URL for images uploaded with the
 * dual-variant (`__full` + `__thumb`) pipeline. Legacy URLs and external URLs
 * are returned untouched so existing uploaded images never break or 404.
 */
export function getFeedPostThumbnailUrl(imageUrl: string): string {
  const trimmed = imageUrl.trim();
  if (!trimmed) return trimmed;
  if (THUMB_FULL_MARKER_RE.test(trimmed)) {
    return trimmed.replace(THUMB_FULL_MARKER_RE, '__thumb.$1$2');
  }
  return trimmed;
}

export function canvasToOptimizedBlob(
  canvas: HTMLCanvasElement,
  preferredQuality: number
): Promise<{ blob: Blob; mimeType: 'image/webp' | 'image/jpeg'; ext: 'webp' | 'jpg' }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.type === 'image/webp') {
          resolve({ blob: webpBlob, mimeType: 'image/webp', ext: 'webp' });
          return;
        }
        canvas.toBlob(
          (jpegBlob) => {
            if (jpegBlob) {
              resolve({ blob: jpegBlob, mimeType: 'image/jpeg', ext: 'jpg' });
            } else {
              reject(new Error('Failed to encode image.'));
            }
          },
          'image/jpeg',
          preferredQuality
        );
      },
      'image/webp',
      preferredQuality
    );
  });
}

function loadImageElementFromFile(file: File): Promise<{ img: HTMLImageElement; revoke: () => void }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, revoke: () => URL.revokeObjectURL(objectUrl) });
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to decode selected image.'));
    };
    img.src = objectUrl;
  });
}

/**
 * Generates a lightweight square feed thumbnail (480x480 WebP/JPEG) from a
 * cropped post image file. Returns null if encoding fails or source is GIF.
 */
export async function createPostThumbnailFile(
  sourceFile: File,
  targetSizePx = 480,
  quality = 0.78
): Promise<File | null> {
  if (sourceFile.type === 'image/gif') return null;

  let loaded: { img: HTMLImageElement; revoke: () => void } | null = null;
  try {
    loaded = await loadImageElementFromFile(sourceFile);
    const { img } = loaded;
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    if (!natW || !natH) return null;

    const minSide = Math.min(natW, natH);
    const outSize = Math.min(targetSizePx, minSide);
    const sx = Math.max(0, (natW - minSide) / 2);
    const sy = Math.max(0, (natH - minSide) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outSize, outSize);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, outSize, outSize);

    const { blob, mimeType, ext } = await canvasToOptimizedBlob(canvas, quality);
    if (blob.size >= sourceFile.size) {
      return null;
    }

    const baseName = sourceFile.name.replace(/\.[^.]+$/, '') || 'somplay-thumb';
    return new File([blob], `${baseName}__thumb.${ext}`, { type: mimeType });
  } catch {
    return null;
  } finally {
    loaded?.revoke();
  }
}

/**
 * Resizes and compresses oversized avatar uploads client-side so profile avatars
 * remain lightweight without losing visual sharpness.
 */
export async function compressAvatarFile(
  sourceFile: File,
  maxDimensionPx = 320,
  quality = 0.82
): Promise<File> {
  if (sourceFile.type === 'image/gif') {
    return sourceFile;
  }

  let loaded: { img: HTMLImageElement; revoke: () => void } | null = null;
  try {
    loaded = await loadImageElementFromFile(sourceFile);
    const { img } = loaded;
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    if (!natW || !natH) return sourceFile;

    const minSide = Math.min(natW, natH);
    const outSize = Math.min(maxDimensionPx, minSide);
    const sx = Math.max(0, (natW - minSide) / 2);
    const sy = Math.max(0, (natH - minSide) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return sourceFile;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outSize, outSize);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, outSize, outSize);

    const { blob, mimeType, ext } = await canvasToOptimizedBlob(canvas, quality);
    if (blob.size >= sourceFile.size && sourceFile.size <= 150 * 1024) {
      return sourceFile;
    }

    const baseName = sourceFile.name.replace(/\.[^.]+$/, '') || 'avatar';
    return new File([blob], `${baseName}.${ext}`, { type: mimeType });
  } catch {
    return sourceFile;
  } finally {
    loaded?.revoke();
  }
}
