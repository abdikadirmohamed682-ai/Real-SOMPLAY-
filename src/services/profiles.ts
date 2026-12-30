import { requireSupabase } from '../lib/supabase';
import {
  escapePostgresLikePattern,
  generateUsernameCandidates,
  normalizeUsername,
  validateUsernameFormat,
} from '../lib/username';
import type { Profile, ProfileStats } from '../types/database';

export const PUBLIC_PROFILE_COLUMNS =
  'id, username, full_name, bio, avatar_url, is_verified, created_at, updated_at';

export class UsernameTakenError extends Error {
  readonly code = 'USERNAME_TAKEN';
  constructor(
    message = 'This username is already taken. Please choose another one.'
  ) {
    super(message);
    this.name = 'UsernameTakenError';
  }
}

export function isDatabaseUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; message?: unknown; details?: unknown };
  if (record.code === '23505') return true;
  const msg = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  return (
    msg.includes('duplicate key') ||
    msg.includes('unique constraint') ||
    msg.includes('profiles_username_key') ||
    msg.includes('idx_profiles_username')
  );
}

export function isMissingRpcOrColumnError(
  err: unknown,
  symbolName?: string
): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; message?: unknown };
  const code = typeof record.code === 'string' ? record.code : '';
  const message =
    typeof record.message === 'string' ? record.message.toLowerCase() : '';
  if (
    code === 'PGRST202' ||
    code === 'PGRST204' ||
    code === '42883' ||
    code === '42703'
  ) {
    return true;
  }
  if (symbolName && message.includes(symbolName.toLowerCase())) {
    return true;
  }
  return false;
}

export function formatProfileError(err: unknown, fallback: string): string {
  if (err instanceof UsernameTakenError) {
    return err.message;
  }
  if (isDatabaseUniqueViolation(err)) {
    return 'This username is already taken. Please choose another one.';
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'Network error. Please check your internet connection and try again.';
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    if (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('load failed')
    ) {
      return 'Network error. Please check your internet connection and try again.';
    }
    return err.message;
  }
  return fallback;
}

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
  if (isMissingRpcOrColumnError(rpcError, 'get_my_profile')) {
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
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 22);

  const fallbackUsername =
    baseName.length >= 3
      ? baseName
      : `${baseName}_${params.id.replace(/-/g, '').slice(0, 4)}`;

  const initialFullName = params.fullName?.trim() ?? '';

  const { data, error } = await client
    .from('profiles')
    .insert({
      id: params.id,
      username: fallbackUsername,
      full_name: initialFullName,
      bio: '',
    })
    .select(PUBLIC_PROFILE_COLUMNS)
    .single();

  if (error) {
    if (isDatabaseUniqueViolation(error)) {
      const raced = await fetchOwnProfileSafely(params.id);
      if (raced) return raced;

      const uniqueUsername = `${(baseName || 'player').slice(0, 18)}_${params.id.replace(/-/g, '').slice(0, 8)}`;
      const retry = await client
        .from('profiles')
        .insert({
          id: params.id,
          username: uniqueUsername,
          full_name: initialFullName,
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

export interface UsernameAvailabilityCheck {
  available: boolean;
  normalized: string;
}

/**
 * Checks whether a single normalized username is available in `public.profiles`,
 * excluding `excludeUserId` (so a user editing their own profile keeps their
 * current username without false self-collision).
 */
export async function checkUsernameAvailability(
  rawUsername: string,
  excludeUserId?: string | null
): Promise<UsernameAvailabilityCheck> {
  const validation = validateUsernameFormat(rawUsername);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid username.');
  }
  const normalized = validation.normalized;
  const client = requireSupabase();

  // Prefer Migration 016 exact case-insensitive RPC when available
  const { data: rpcData, error: rpcError } = await client.rpc(
    'check_username_available',
    {
      p_username: normalized,
      p_exclude_user_id: excludeUserId ?? null,
    }
  );

  if (!rpcError && typeof rpcData === 'boolean') {
    return { available: rpcData, normalized };
  }

  if (rpcError && !isMissingRpcOrColumnError(rpcError, 'check_username_available')) {
    throw rpcError;
  }

  // Fallback on existing public.profiles read policy + escaped LIKE pattern
  const pattern = escapePostgresLikePattern(normalized);
  const { data, error } = await client
    .from('profiles')
    .select('id, username')
    .ilike('username', pattern)
    .limit(10);

  if (error) throw error;

  const isTaken = (data ?? []).some(
    (row) =>
      row.id !== excludeUserId &&
      typeof row.username === 'string' &&
      row.username.toLowerCase() === normalized
  );

  return {
    available: !isTaken,
    normalized,
  };
}

/**
 * Queries Supabase to determine which candidate usernames are already taken.
 */
export async function findTakenUsernames(
  candidates: string[],
  excludeUserId?: string | null
): Promise<Set<string>> {
  const uniqueNormalized = Array.from(
    new Set(
      candidates
        .map((c) => normalizeUsername(c))
        .filter((c) => validateUsernameFormat(c).valid)
    )
  );

  if (uniqueNormalized.length === 0) {
    return new Set<string>();
  }

  const client = requireSupabase();

  // Prefer Migration 016 exact batch RPC when available
  const { data: rpcData, error: rpcError } = await client.rpc(
    'find_taken_usernames',
    {
      p_usernames: uniqueNormalized,
      p_exclude_user_id: excludeUserId ?? null,
    }
  );

  if (!rpcError && Array.isArray(rpcData)) {
    return new Set(
      rpcData
        .map((item) => (typeof item === 'string' ? item.toLowerCase() : ''))
        .filter(Boolean)
    );
  }

  if (rpcError && !isMissingRpcOrColumnError(rpcError, 'find_taken_usernames')) {
    throw rpcError;
  }

  const candidateSet = new Set(uniqueNormalized);
  const orClause = uniqueNormalized
    .map((candidate) => `username.ilike.${escapePostgresLikePattern(candidate)}`)
    .join(',');

  const { data, error } = await client
    .from('profiles')
    .select('id, username')
    .or(orClause)
    .limit(Math.max(50, uniqueNormalized.length * 3));

  if (error) throw error;

  const taken = new Set<string>();
  for (const row of data ?? []) {
    if (row.id === excludeUserId) continue;
    if (typeof row.username !== 'string') continue;
    const lower = row.username.toLowerCase();
    if (candidateSet.has(lower)) {
      taken.add(lower);
    }
  }

  return taken;
}

/**
 * Generates candidate variations from `desiredUsername` and verifies every
 * single returned suggestion against Supabase before returning it.
 */
export async function findVerifiedAvailableSuggestions(
  desiredUsername: string,
  options?: {
    displayName?: string;
    excludeUserId?: string | null;
    maxSuggestions?: number;
  }
): Promise<string[]> {
  const maxSuggestions = options?.maxSuggestions ?? 5;
  const available: string[] = [];
  const seen = new Set<string>();

  for (let pass = 0; pass < 2 && available.length < maxSuggestions; pass += 1) {
    const candidates = generateUsernameCandidates(desiredUsername, {
      displayName: options?.displayName,
      pass,
    }).filter((c) => !seen.has(c));

    if (candidates.length === 0) continue;
    for (const c of candidates) seen.add(c);

    const taken = await findTakenUsernames(candidates, options?.excludeUserId);
    for (const candidate of candidates) {
      if (!taken.has(candidate)) {
        available.push(candidate);
        if (available.length >= maxSuggestions) break;
      }
    }
  }

  return available;
}

export async function completeUserProfile(params: {
  userId: string;
  fullName: string;
  username: string;
  bio?: string;
  avatarUrl?: string | null;
}): Promise<Profile> {
  const client = requireSupabase();
  const cleanFullName = params.fullName.trim();
  if (!cleanFullName) {
    throw new Error('Display name is required.');
  }

  const usernameValidation = validateUsernameFormat(params.username);
  if (!usernameValidation.valid) {
    throw new Error(usernameValidation.error || 'Please enter a valid username.');
  }
  const cleanUsername = usernameValidation.normalized;
  const cleanBio = (params.bio ?? '').trim();

  // Pre-check availability before attempting update (database constraint still guards races)
  const availability = await checkUsernameAvailability(
    cleanUsername,
    params.userId
  );
  if (!availability.available) {
    throw new UsernameTakenError();
  }

  // Try atomic Migration 016 RPC first
  const { data: rpcData, error: rpcError } = await client.rpc(
    'complete_my_profile',
    {
      p_full_name: cleanFullName,
      p_username: cleanUsername,
      p_bio: cleanBio,
      p_avatar_url: params.avatarUrl ?? null,
    }
  );

  let updatedProfile: Profile | null = null;

  if (!rpcError) {
    if (rpcData && typeof rpcData === 'object' && 'id' in rpcData) {
      updatedProfile = rpcData as Profile;
    }
  } else if (isMissingRpcOrColumnError(rpcError, 'complete_my_profile')) {
    const updatePayload: {
      full_name: string;
      username: string;
      bio: string;
      avatar_url?: string | null;
    } = {
      full_name: cleanFullName,
      username: cleanUsername,
      bio: cleanBio,
    };
    if (params.avatarUrl !== undefined) {
      updatePayload.avatar_url = params.avatarUrl;
    }

    const { data, error } = await client
      .from('profiles')
      .update(updatePayload)
      .eq('id', params.userId)
      .select(PUBLIC_PROFILE_COLUMNS)
      .single();

    if (error) {
      if (isDatabaseUniqueViolation(error)) {
        throw new UsernameTakenError();
      }
      throw error;
    }

    updatedProfile = (await fetchOwnProfileSafely(params.userId)) ?? (data as Profile);
  } else {
    if (isDatabaseUniqueViolation(rpcError)) {
      throw new UsernameTakenError();
    }
    throw rpcError;
  }

  // Persist completion marker in Supabase Auth user_metadata as well
  const { error: authMetaError } = await client.auth.updateUser({
    data: {
      profile_completed: true,
      full_name: cleanFullName,
      username: cleanUsername,
    },
  });
  if (authMetaError) {
    throw authMetaError;
  }

  const finalProfile =
    updatedProfile ?? (await fetchOwnProfileSafely(params.userId));
  if (!finalProfile) {
    throw new Error('Unable to load your updated profile.');
  }
  return finalProfile;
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

  let normalizedUsername: string | undefined;
  if (updates.username !== undefined) {
    const validation = validateUsernameFormat(updates.username);
    if (!validation.valid) {
      throw new Error(
        validation.error ||
          'Username must be 3–30 characters using only lowercase letters, numbers, and underscores.'
      );
    }
    normalizedUsername = validation.normalized;

    const availability = await checkUsernameAvailability(
      normalizedUsername,
      userId
    );
    if (!availability.available) {
      throw new UsernameTakenError();
    }
  }

  const cleanFullName =
    updates.full_name !== undefined ? updates.full_name.trim() : undefined;
  if (updates.full_name !== undefined && !cleanFullName) {
    throw new Error('Display name is required.');
  }

  const payload: {
    username?: string;
    full_name?: string;
    bio?: string;
    avatar_url?: string | null;
  } = {};

  if (normalizedUsername !== undefined) payload.username = normalizedUsername;
  if (cleanFullName !== undefined) payload.full_name = cleanFullName;
  if (updates.bio !== undefined) payload.bio = updates.bio.trim();
  if (updates.avatar_url !== undefined) payload.avatar_url = updates.avatar_url;

  const { data, error } = await client
    .from('profiles')
    .update(payload)
    .eq('id', userId)
    .select(PUBLIC_PROFILE_COLUMNS)
    .single();

  if (error) {
    if (isDatabaseUniqueViolation(error)) {
      throw new UsernameTakenError();
    }
    throw error;
  }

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

  const escaped = escapePostgresLikePattern(trimmed);
  const { data, error } = await client
    .from('profiles')
    .select(PUBLIC_PROFILE_COLUMNS)
    .or(`username.ilike.%${escaped}%,full_name.ilike.%${escaped}%`)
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

export interface VerifiedUserSearchResult {
  id: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
  is_verified: boolean;
  created_at: string;
}

export interface SetUserVerifiedResult {
  id: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
  is_verified: boolean;
  updated_at: string;
}

export async function adminSearchUsersForVerification(params?: {
  query?: string;
  verifiedOnly?: boolean;
  limit?: number;
}): Promise<VerifiedUserSearchResult[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc(
    'admin_search_users_for_verification',
    {
      p_query: (params?.query ?? '').trim(),
      p_verified_only: Boolean(params?.verifiedOnly),
      p_limit: params?.limit ?? 25,
    }
  );
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as VerifiedUserSearchResult[];
}

export async function adminSetUserVerified(
  userId: string,
  isVerified: boolean
): Promise<SetUserVerifiedResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('admin_set_user_verified', {
    p_user_id: userId,
    p_is_verified: isVerified,
  });
  if (error) throw error;

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') {
    throw new Error('Verification update did not return the updated account.');
  }
  return row as SetUserVerifiedResult;
}

