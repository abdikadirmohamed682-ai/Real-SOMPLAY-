import { requireSupabase } from '../lib/supabase';

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB

function validateImageFile(file: File): void {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Only JPEG, PNG, WebP, and GIF images are allowed.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Image size must be 5 MB or smaller.');
  }
}

function buildStoragePath(userId: string, file: File): string {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext) ? ext : 'jpg';
  const uniqueId =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return `${userId}/${uniqueId}.${safeExt}`;
}

export async function uploadPostImage(userId: string, file: File): Promise<string> {
  validateImageFile(file);
  const client = requireSupabase();
  const path = buildStoragePath(userId, file);

  const { error } = await client.storage.from('post-images').upload(path, file, {
    contentType: file.type,
    cacheControl: '3600',
    upsert: false,
  });

  if (error) throw error;

  const { data } = client.storage.from('post-images').getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadAvatarImage(userId: string, file: File): Promise<string> {
  validateImageFile(file);
  const client = requireSupabase();
  const path = buildStoragePath(userId, file);

  const { error } = await client.storage.from('avatars').upload(path, file, {
    contentType: file.type,
    cacheControl: '3600',
    upsert: true,
  });

  if (error) throw error;

  const { data } = client.storage.from('avatars').getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadTrainingPlayerImage(
  userId: string,
  file: File
): Promise<string> {
  validateImageFile(file);
  const client = requireSupabase();
  const path = buildStoragePath(userId, file);

  const { error } = await client.storage.from('player-images').upload(path, file, {
    contentType: file.type,
    cacheControl: '3600',
    upsert: false,
  });

  if (error) throw error;

  const { data } = client.storage.from('player-images').getPublicUrl(path);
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
    .from('store-product-images')
    .upload(path, file, {
      contentType: file.type,
      cacheControl: '3600',
      upsert: false,
    });

  if (error) throw error;

  const { data } = client.storage
    .from('store-product-images')
    .getPublicUrl(path);
  return data.publicUrl;
}
