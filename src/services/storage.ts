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

export const DM_MEDIA_BUCKET = 'dm-media';
export const DM_IMAGE_MAX_BYTES = MAX_IMAGE_BYTES;
export const DM_VOICE_MAX_BYTES = 5 * 1024 * 1024; // 5MB
export const DM_VOICE_MAX_DURATION_SECONDS = 30;
export const DM_VOICE_MAX_DURATION_MS = DM_VOICE_MAX_DURATION_SECONDS * 1000;
export const DM_VOICE_MIN_DURATION_MS = 400;
export const DM_SIGNED_URL_TTL_SECONDS = 3600;
const DM_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ALLOWED_DM_AUDIO_TYPES = new Set([
  'audio/mp4',
  'audio/webm',
  'audio/ogg',
  'audio/mpeg',
  'audio/aac',
]);

const DM_IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif)$/i;
const DM_VOICE_EXT_RE = /\.(m4a|mp4|webm|ogg|mp3|aac)$/i;

export function normalizeDmAudioMimeType(rawMimeType: string): string {
  const base = (rawMimeType || '').split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-m4a' || base === 'audio/m4a') {
    return 'audio/mp4';
  }
  if (base === 'audio/mp3') {
    return 'audio/mpeg';
  }
  if (base === 'audio/x-aac') {
    return 'audio/aac';
  }
  return base;
}

export function isAllowedDmImageMimeType(mimeType: string): boolean {
  return ALLOWED_IMAGE_TYPES.has(mimeType);
}

export function isAllowedDmVoiceMimeType(mimeType: string): boolean {
  return ALLOWED_DM_AUDIO_TYPES.has(normalizeDmAudioMimeType(mimeType));
}

export function getSafeDmAudioExt(mimeType: string): string {
  const normalized = normalizeDmAudioMimeType(mimeType);
  if (normalized === 'audio/mp4') return 'm4a';
  if (normalized === 'audio/webm') return 'webm';
  if (normalized === 'audio/ogg') return 'ogg';
  if (normalized === 'audio/mpeg') return 'mp3';
  if (normalized === 'audio/aac') return 'aac';
  return 'm4a';
}

export function validateDmImageFile(file: File): void {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error(
      'Only JPEG, PNG, WebP, and GIF images are allowed. Videos and other files are not supported.'
    );
  }
  if (file.size <= 0) {
    throw new Error('The selected image file is empty.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Image size must be 5 MB or smaller.');
  }
}

export function validateDmVoiceBlob(
  blob: Blob,
  mimeType: string,
  durationMs: number
): { normalizedMimeType: string; safeExt: string; durationMs: number } {
  const normalizedMimeType = normalizeDmAudioMimeType(mimeType || blob.type);
  if (!ALLOWED_DM_AUDIO_TYPES.has(normalizedMimeType)) {
    throw new Error(
      'Unsupported voice recording format. Only safe audio formats are allowed.'
    );
  }
  if (!blob || blob.size <= 0) {
    throw new Error('Voice recording is empty.');
  }
  if (blob.size > DM_VOICE_MAX_BYTES) {
    throw new Error('Voice message size must be 5 MB or smaller.');
  }
  if (!Number.isFinite(durationMs) || durationMs < DM_VOICE_MIN_DURATION_MS) {
    throw new Error('Recording is too short. Please hold or speak a little longer.');
  }
  if (durationMs > DM_VOICE_MAX_DURATION_MS + 500) {
    throw new Error('Voice messages cannot exceed 30 seconds.');
  }

  return {
    normalizedMimeType,
    safeExt: getSafeDmAudioExt(normalizedMimeType),
    durationMs: Math.min(DM_VOICE_MAX_DURATION_MS, Math.max(1, Math.round(durationMs))),
  };
}

function isValidDmMediaPathInternal(
  storagePath: string,
  extPattern: RegExp,
  expectedConversationId?: string
): boolean {
  const clean = storagePath.trim();
  if (
    !clean ||
    clean.startsWith('/') ||
    clean.includes('..') ||
    clean.includes('\\')
  ) {
    return false;
  }
  const parts = clean.split('/');
  if (parts.length !== 3) return false;
  const [convId, senderId, filename] = parts;
  if (!DM_UUID_PATTERN.test(convId) || !DM_UUID_PATTERN.test(senderId)) {
    return false;
  }
  if (expectedConversationId && convId !== expectedConversationId) {
    return false;
  }
  if (!filename || !extPattern.test(filename)) {
    return false;
  }
  return true;
}

export function isValidDmMediaPath(
  storagePath: string,
  expectedConversationId?: string
): boolean {
  return (
    isValidDmMediaPathInternal(
      storagePath,
      DM_IMAGE_EXT_RE,
      expectedConversationId
    ) ||
    isValidDmMediaPathInternal(
      storagePath,
      DM_VOICE_EXT_RE,
      expectedConversationId
    )
  );
}

export function isValidDmImagePath(
  storagePath: string,
  expectedConversationId?: string
): boolean {
  return isValidDmMediaPathInternal(
    storagePath,
    DM_IMAGE_EXT_RE,
    expectedConversationId
  );
}

export function isValidDmVoicePath(
  storagePath: string,
  expectedConversationId?: string
): boolean {
  return isValidDmMediaPathInternal(
    storagePath,
    DM_VOICE_EXT_RE,
    expectedConversationId
  );
}

export async function uploadDmImage(
  conversationId: string,
  senderId: string,
  file: File
): Promise<{ path: string; mimeType: string; sizeBytes: number }> {
  validateDmImageFile(file);
  if (!DM_UUID_PATTERN.test(conversationId) || !DM_UUID_PATTERN.test(senderId)) {
    throw new Error('Invalid conversation or user identifier.');
  }

  const client = requireSupabase();
  const safeExt = getSafeImageExt(file);
  const path = `${conversationId}/${senderId}/${createUniqueId()}.${safeExt}`;

  const { error } = await client.storage
    .from(DM_MEDIA_BUCKET)
    .upload(path, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    });

  if (error) {
    const msg = error.message ?? '';
    if (/bucket not found/i.test(msg)) {
      throw new Error(
        'Private DM media storage is not configured yet. Please apply the DM media SQL first.'
      );
    }
    throw error;
  }

  return {
    path,
    mimeType: file.type,
    sizeBytes: file.size,
  };
}

export async function uploadDmVoice(
  conversationId: string,
  senderId: string,
  blob: Blob,
  mimeType: string,
  durationMs: number
): Promise<{
  path: string;
  mimeType: string;
  sizeBytes: number;
  durationMs: number;
}> {
  const validated = validateDmVoiceBlob(blob, mimeType, durationMs);
  if (!DM_UUID_PATTERN.test(conversationId) || !DM_UUID_PATTERN.test(senderId)) {
    throw new Error('Invalid conversation or user identifier.');
  }

  const client = requireSupabase();
  const path = `${conversationId}/${senderId}/${createUniqueId()}.${validated.safeExt}`;
  const audioFile = new File(
    [blob],
    `voice-${Date.now()}.${validated.safeExt}`,
    { type: validated.normalizedMimeType }
  );

  const { error } = await client.storage
    .from(DM_MEDIA_BUCKET)
    .upload(path, audioFile, {
      contentType: validated.normalizedMimeType,
      cacheControl: '3600',
      upsert: false,
    });

  if (error) {
    const msg = error.message ?? '';
    if (/bucket not found/i.test(msg)) {
      throw new Error(
        'Private DM media storage is not configured yet. Please apply the DM voice SQL first.'
      );
    }
    if (/mime type/i.test(msg)) {
      throw new Error(
        'Voice message format is not allowed by storage yet. Please apply the DM voice SQL update to dm-media.'
      );
    }
    throw error;
  }

  return {
    path,
    mimeType: validated.normalizedMimeType,
    sizeBytes: audioFile.size,
    durationMs: validated.durationMs,
  };
}

export async function removeDmImage(storagePath: string): Promise<void> {
  if (!isValidDmMediaPath(storagePath)) {
    return;
  }
  await removeBucketObject(DM_MEDIA_BUCKET, storagePath);
}

export async function removeDmMedia(storagePath: string): Promise<void> {
  if (!isValidDmMediaPath(storagePath)) {
    return;
  }
  await removeBucketObject(DM_MEDIA_BUCKET, storagePath);
}

export async function createDmImageSignedUrl(
  storagePath: string,
  expiresInSeconds = DM_SIGNED_URL_TTL_SECONDS
): Promise<string | null> {
  if (!isValidDmMediaPath(storagePath)) return null;
  const client = requireSupabase();
  const { data, error } = await client.storage
    .from(DM_MEDIA_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    return null;
  }
  return data.signedUrl;
}

export async function createDmImageSignedUrls(
  storagePaths: readonly string[],
  expectedConversationId?: string,
  expiresInSeconds = DM_SIGNED_URL_TTL_SECONDS
): Promise<Record<string, string>> {
  const uniquePaths = Array.from(
    new Set(
      storagePaths
        .map((p) => p.trim())
        .filter((p) => isValidDmMediaPath(p, expectedConversationId))
    )
  );
  if (uniquePaths.length === 0) return {};

  const client = requireSupabase();
  const result: Record<string, string> = {};

  for (let i = 0; i < uniquePaths.length; i += 50) {
    const chunk = uniquePaths.slice(i, i + 50);
    const { data, error } = await client.storage
      .from(DM_MEDIA_BUCKET)
      .createSignedUrls(chunk, expiresInSeconds);

    if (error || !Array.isArray(data)) {
      continue;
    }

    for (const item of data) {
      if (
        item &&
        typeof item.path === 'string' &&
        typeof item.signedUrl === 'string' &&
        item.signedUrl
      ) {
        result[item.path] = item.signedUrl;
      }
    }
  }

  return result;
}


