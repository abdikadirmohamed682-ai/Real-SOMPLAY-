import { isSupabaseConfigured, supabase } from '../lib/supabase';

export const PRESENCE_BATCH_SIZE = 50;
export const PRESENCE_REFRESH_INTERVAL_MS = 60_000;

export interface UserPresenceRow {
  user_id: string;
  is_online: boolean;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizePresenceUserIds(userIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of userIds) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || !UUID_REGEX.test(id) || seen.has(id)) continue;
    seen.add(id);
    normalized.push(id);
  }
  return normalized;
}

function chunkIds(ids: string[], size: number): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
}

/**
 * Fetches online status for up to any number of users via the
 * public.get_users_presence(p_user_ids uuid[]) RPC in batches of at most 50.
 * Never reads profiles.last_seen_at directly and fails closed (omitted / false)
 * when the RPC fails or is unavailable.
 */
export async function getUsersPresence(
  userIds: readonly string[]
): Promise<Record<string, boolean>> {
  const uniqueIds = normalizePresenceUserIds(userIds);
  if (uniqueIds.length === 0 || !isSupabaseConfigured || !supabase) {
    return {};
  }

  const chunks = chunkIds(uniqueIds, PRESENCE_BATCH_SIZE);
  const result: Record<string, boolean> = {};

  for (const chunk of chunks) {
    try {
      const { data, error } = await supabase.rpc('get_users_presence', {
        p_user_ids: chunk,
      });
      if (error || !Array.isArray(data)) {
        continue;
      }
      for (const row of data as UserPresenceRow[]) {
        if (row && typeof row.user_id === 'string') {
          result[row.user_id] = row.is_online === true;
        }
      }
    } catch {
      // Fail closed: leave users from this failed batch offline (false / omitted)
    }
  }

  return result;
}

export function isUserOnline(
  presenceMap: Record<string, boolean>,
  userId?: string | null
): boolean {
  return Boolean(userId && presenceMap[userId] === true);
}
