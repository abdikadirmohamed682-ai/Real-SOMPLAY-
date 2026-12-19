import {
  compressAvatarFile,
  createPostThumbnailFile,
} from '../lib/imageUtils';
import { requireSupabase } from '../lib/supabase';

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
const IMMUTABLE_CACHE_CONTROL = '31536000';

function validateImageFile(file: File): void {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Only JPEG, PNG, WebP, and GIF images are allowed.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Image size must be 5 MB or smaller.');
  }
}

function getSafeImageExt(file: File): string {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return ext;
  if (file.type === 'image/webp') return 'webp';
  if (file.type === 'image/png') return 'png';
  if (file.type === 'image/gif') return 'gif';
  return 'jpg';
}

function createUniqueId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildStoragePath(userId: string, file: File): string {
  const safeExt = getSafeImageExt(file);
  return `${userId}/${createUniqueId()}.${safeExt}`;
}

export async function uploadPostImage(userId: string, file: File): Promise<string> {
  validateImageFile(file);
  const client = requireSupabase();

  const thumbFile = await createPostThumbnailFile(file);
  const fullExt = getSafeImageExt(file);
  const thumbExt = thumbFile ? getSafeImageExt(thumbFile) : null;

  // Dual-variant upload (__full + __thumb) only when both share the same extension
  // so getFeedPostThumbnailUrl can deterministically derive the thumbnail URL without probing.
  if (thumbFile && thumbExt === fullExt && (fullExt === 'webp' || fullExt === 'jpg' || fullExt === 'jpeg')) {
    const baseId = createUniqueId();
    const fullPath = `${userId}/${baseId}__full.${fullExt}`;
    const thumbPath = `${userId}/${baseId}__thumb.${thumbExt}`;

    const [fullUpload, thumbUpload] = await Promise.all([
      client.storage.from('post-images').upload(fullPath, file, {
        contentType: file.type,
        cacheControl: IMMUTABLE_CACHE_CONTROL,
        upsert: false,
      }),
      client.storage.from('post-images').upload(thumbPath, thumbFile, {
        contentType: thumbFile.type,
        cacheControl: IMMUTABLE_CACHE_CONTROL,
        upsert: false,
      }),
    ]);

    if (fullUpload.error) throw fullUpload.error;

    if (!thumbUpload.error) {
      const { data } = client.storage.from('post-images').getPublicUrl(fullPath);
      return data.publicUrl;
    }

    // If thumbnail upload failed, fall through to return fullPath cleanly without breaking publishing
    const { data } = client.storage.from('post-images').getPublicUrl(fullPath);
    return data.publicUrl;
  }

  const path = buildStoragePath(userId, file);
  const { error } = await client.storage.from('post-images').upload(path, file, {
    contentType: file.type,
    cacheControl: IMMUTABLE_CACHE_CONTROL,
    upsert: false,
  });

  if (error) throw error;

  const { data } = client.storage.from('post-images').getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadAvatarImage(userId: string, file: File): Promise<string> {
  validateImageFile(file);
  const compressed = await compressAvatarFile(file);
  validateImageFile(compressed);

  const client = requireSupabase();
  const path = buildStoragePath(userId, compressed);

  const { error } = await client.storage.from('avatars').upload(path, compressed, {
    contentType: compressed.type,
    cacheControl: IMMUTABLE_CACHE_CONTROL,
    upsert: true,
  });

  if (error) throw error;

  const { data } = client.storage.from('avatars').getPublicUrl(path);
  return data.publicUrl;
}

export const PLAYER_IMAGES_BUCKET = 'player-images';
export const STORE_PRODUCT_IMAGES_BUCKET = 'store-product-images';
export const PAYMENT_QR_BUCKET = 'store-payment-qr';

export function extractStoragePathFromPublicUrl(
  publicUrl: string,
  bucket: string
): string | null {
  const cleanUrl = publicUrl.trim();
  if (!cleanUrl) return null;

  const marker = `/storage/v1/object/public/${bucket}/`;
  const altMarker = `/object/public/${bucket}/`;

  let rawPath = '';
  const markerIdx = cleanUrl.indexOf(marker);
  if (markerIdx !== -1) {
    rawPath = cleanUrl.slice(markerIdx + marker.length);
  } else {
    const altIdx = cleanUrl.indexOf(altMarker);
    if (altIdx === -1) return null;
    rawPath = cleanUrl.slice(altIdx + altMarker.length);
  }

  const withoutQuery = rawPath.split(/[?#]/)[0] ?? '';
  let decoded = withoutQuery;
  try {
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    decoded = withoutQuery;
  }

  const trimmed = decoded.trim();
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes('..')) {
    return null;
  }
  return trimmed;
}

async function removeBucketObject(
  bucket: string,
  storagePath: string
): Promise<void> {
  const clean = storagePath.trim();
  if (!clean || clean.startsWith('/') || clean.includes('..')) {
    return;
  }
  const client = requireSupabase();
  const { error } = await client.storage.from(bucket).remove([clean]);
  if (error && !/not found/i.test(error.message ?? '')) {
    throw error;
  }
}

export const POST_IMAGES_BUCKET = 'post-images';

export async function removePostImageByUrl(publicUrl: string): Promise<void> {
  const fullPath = extractStoragePathFromPublicUrl(
    publicUrl,
    POST_IMAGES_BUCKET
  );
  if (!fullPath) return;

  const pathsToRemove = [fullPath];
  if (fullPath.includes('__full.')) {
    pathsToRemove.push(fullPath.replace('__full.', '__thumb.'));
  }

  const client = requireSupabase();
  const { error } = await client.storage
    .from(POST_IMAGES_BUCKET)
    .remove(pathsToRemove);
  if (error && !/not found/i.test(error.message ?? '')) {
    throw error;
  }
}

export async function uploadTrainingPlayerImage(
  userId: string,
  file: File
): Promise<string> {
  validateImageFile(file);
  const client = requireSupabase();
  const path = buildStoragePath(userId, file);

  const { error } = await client.storage
    .from(PLAYER_IMAGES_BUCKET)
    .upload(path, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    });

  if (error) {
    const msg = error.message ?? '';
    if (/bucket not found/i.test(msg)) {
      throw new Error(
        'Player images storage is currently unavailable. Please contact an administrator.'
      );
    }
    throw error;
  }

  const { data } = client.storage
    .from(PLAYER_IMAGES_BUCKET)
    .getPublicUrl(path);
  return data.publicUrl;
}

export async function removeTrainingPlayerImageByUrl(
  publicUrl: string
): Promise<boolean> {
  const path = extractStoragePathFromPublicUrl(publicUrl, PLAYER_IMAGES_BUCKET);
  if (!path) return false;
  await removeBucketObject(PLAYER_IMAGES_BUCKET, path);
  return true;
}

export async function uploadTrainingPlayerBannerImage(
  userId: string,
  file: File
): Promise<string> {
  validateImageFile(file);
  const client = requireSupabase();
  const path = `banners/${buildStoragePath(userId, file)}`;

  const { error } = await client.storage
    .from(PLAYER_IMAGES_BUCKET)
    .upload(path, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    });

  if (error) {
    const msg = error.message ?? '';
    if (/bucket not found/i.test(msg)) {
      throw new Error(
        'Player banner storage is currently unavailable. Please contact an administrator.'
      );
    }
    throw error;
  }

  const { data } = client.storage
    .from(PLAYER_IMAGES_BUCKET)
    .getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadStoreProductImage(
  userId: string,
  file: File
): Promise<string> {
  validateImageFile(file);
  const client = requireSupabase();
  const path = buildStoragePath(userId, file);

  const { error } = await client.storage
    .from(STORE_PRODUCT_IMAGES_BUCKET)
    .upload(path, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    });

  if (error) {
    const msg = error.message ?? '';
    if (/bucket not found/i.test(msg)) {
      throw new Error(
        'Store product images storage is currently unavailable. Please contact an administrator.'
      );
    }
    throw error;
  }

  const { data } = client.storage
    .from(STORE_PRODUCT_IMAGES_BUCKET)
    .getPublicUrl(path);
  return data.publicUrl;
}

export async function removeStoreProductImageByUrl(
  publicUrl: string
): Promise<boolean> {
  const path = extractStoragePathFromPublicUrl(
    publicUrl,
    STORE_PRODUCT_IMAGES_BUCKET
  );
  if (!path) return false;
  await removeBucketObject(STORE_PRODUCT_IMAGES_BUCKET, path);
  return true;
}

export async function uploadPaymentQrImage(
  userId: string,
  file: File
): Promise<{ publicUrl: string; path: string }> {
  validateImageFile(file);
  const client = requireSupabase();
  const path = `qr/${buildStoragePath(userId, file)}`;

  const { error } = await client.storage
    .from(PAYMENT_QR_BUCKET)
    .upload(path, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    });

  if (error) {
    const msg = error.message ?? '';
    if (/bucket not found/i.test(msg)) {
      throw new Error(
        'Payment QR storage is currently unavailable. Please contact an administrator.'
      );
    }
    throw error;
  }

  const { data } = client.storage.from(PAYMENT_QR_BUCKET).getPublicUrl(path);
  return {
    publicUrl: data.publicUrl,
    path,
  };
}

export async function removePaymentQrImage(storagePath: string): Promise<void> {
  const clean = storagePath.trim();
  if (
    !clean ||
    clean.startsWith('/') ||
    clean.includes('..') ||
    !clean.startsWith('qr/')
  ) {
    return;
  }
  await removeBucketObject(PAYMENT_QR_BUCKET, clean);
}

