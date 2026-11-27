import { requireSupabase } from '../lib/supabase';
import type { Profile, ProfileStats } from '../types/database';

export const PUBLIC_PROFILE_COLUMNS =
  'id, username, full_name, bio, avatar_url, created_at, updated_at';

export async function getProfileById(userId: string): Promise<Profile | null> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('profiles')
    .select(PUBLIC_PROFILE_COLUMNS)
    .eq('id', userId)
    .maybeSingle();

  if (error) throw error;
  return data as Profile | null;
}

async function fetchOwnProfileSafely(userId: string): Promise<Profile | null> {
  const client = requireSupabase();
  const { data: rpcData, error: rpcError } = await client.rpc('get_my_profile');

  if (!rpcError) {
    if (rpcData && typeof rpcData === 'object' && 'id' in rpcData && rpcData.id) {
      return rpcData as Profile;
    }
    return null;
  }

  // Graceful fallback only if migration 010 has not been applied yet
  const code =
    typeof (rpcError as { code?: unknown }).code === 'string'
      ? (rpcError as { code: string }).code
      : '';
  const message =
    typeof (rpcError as { message?: unknown }).message === 'string'
      ? (rpcError as { message: string }).message
      : '';

  if (
    code === 'PGRST202' ||
    code === '42883' ||
    message.includes('get_my_profile')
  ) {
    const { data: existing, error: fetchError } = await client
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (fetchError) throw fetchError;
    return (existing as Profile | null) ?? null;
  }

  throw rpcError;
}

export async function ensureUserProfile(params: {
  id: string;
  email?: string;
  username?: string;
  fullName?: string;
}): Promise<Profile> {
  const client = requireSupabase();
  const existing = await fetchOwnProfileSafely(params.id);
  if (existing) return existing;

  const baseName = (
    params.username ||
    params.email?.split('@')[0] ||
    'player'
  )
    .replace(/[^A-Za-z0-9_]/g, '_')
    .slice(0, 22);

  const fallbackUsername =
    baseName.length >= 3
      ? baseName
      : `${baseName}_${params.id.slice(0, 4)}`;

  const { data, error } = await client
    .from('profiles')
    .insert({
      id: params.id,
      username: fallbackUsername,
      full_name: params.fullName || fallbackUsername,
      bio: '',
    })
    .select(PUBLIC_PROFILE_COLUMNS)
    .single();

  if (error) {
    const code =
      typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : '';

    if (code === '23505') {
      const raced = await fetchOwnProfileSafely(params.id);
      if (raced) return raced;

      const uniqueUsername = `${(baseName || 'player').slice(0, 18)}_${params.id.replace(/-/g, '').slice(0, 8)}`;
      const retry = await client
        .from('profiles')
        .insert({
          id: params.id,
          username: uniqueUsername,
          full_name: params.fullName || uniqueUsername,
          bio: '',
        })
        .select(PUBLIC_PROFILE_COLUMNS)
        .single();

      if (retry.error) {
        const afterRetry = await fetchOwnProfileSafely(params.id);
        if (afterRetry) return afterRetry;
        throw retry.error;
      }

      const fullRetryOwn = await fetchOwnProfileSafely(params.id);
      return fullRetryOwn ?? (retry.data as Profile);
    }

    throw error;
  }

  const fullOwn = await fetchOwnProfileSafely(params.id);
  return fullOwn ?? (data as Profile);
}

export async function updateProfile(
  userId: string,
  updates: {
    username?: string;
    full_name?: string;
    bio?: string;
    avatar_url?: string | null;
  }
): Promise<Profile> {
  const client = requireSupabase();

  if (updates.username !== undefined) {
    const clean = updates.username.trim();
    if (!/^[A-Za-z0-9_]{3,30}$/.test(clean)) {
      throw new Error(
        'Username must be 3–30 characters using only letters, numbers, and underscores.'
      );
    }
  }

  const { data, error } = await client
    .from('profiles')
    .update({
      ...updates,
      username: updates.username?.trim(),
      full_name: updates.full_name?.trim(),
      bio: updates.bio?.trim(),
    })
    .eq('id', userId)
    .select(PUBLIC_PROFILE_COLUMNS)
    .single();

  if (error) throw error;
  const fullOwn = await fetchOwnProfileSafely(userId);
  return fullOwn ?? (data as Profile);
}

export async function getProfileStats(userId: string): Promise<ProfileStats> {
  const client = requireSupabase();

  const [postsRes, followersRes, followingRes] = await Promise.all([
    client
      .from('posts')
      .select('id', { count: 'exact', head: true })
      .eq('author_id', userId),
    client
      .from('follows')
      .select('follower_id', { count: 'exact', head: true })
      .eq('following_id', userId),
    client
      .from('follows')
      .select('following_id', { count: 'exact', head: true })
      .eq('follower_id', userId),
  ]);

  if (postsRes.error) throw postsRes.error;
  if (followersRes.error) throw followersRes.error;
  if (followingRes.error) throw followingRes.error;

  return {
    posts_count: postsRes.count ?? 0,
    followers_count: followersRes.count ?? 0,
    following_count: followingRes.count ?? 0,
  };
}

export async function searchProfiles(query: string): Promise<Profile[]> {
  const client = requireSupabase();
  const trimmed = query.trim();
  if (!trimmed) return [];

  const { data, error } = await client
    .from('profiles')
    .select(PUBLIC_PROFILE_COLUMNS)
    .or(`username.ilike.%${trimmed}%,full_name.ilike.%${trimmed}%`)
    .limit(20);

  if (error) throw error;
  return (data ?? []) as Profile[];
}

export async function touchLastSeen(userId: string): Promise<void> {
  const client = requireSupabase();
  await client
    .from('profiles')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', userId);
}
