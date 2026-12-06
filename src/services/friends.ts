import { requireSupabase } from '../lib/supabase';
import type { FriendshipRecord, Profile } from '../types/database';
import { PUBLIC_PROFILE_COLUMNS } from './profiles';

export interface EligibleFriend {
  profile: Profile;
  isMutualFollow: boolean;
  isMutualMessage: boolean;
}

export interface FriendsOverview {
  incomingRequests: FriendshipRecord[];
  outgoingRequests: FriendshipRecord[];
  friends: EligibleFriend[];
  followingIds: Set<string>;
}

export interface DesktopFriendsSidebarSummary {
  pendingCount: number;
  friends: EligibleFriend[];
}

function chunkList<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function runBatched<T, R>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const out = await Promise.all(batch.map(fn));
    results.push(...out);
  }
  return results;
}

async function resolveMutualFollowIds(
  currentUserId: string
): Promise<{ followingIds: Set<string>; mutualFollowIds: Set<string> }> {
  const client = requireSupabase();
  const { data: followingRows, error: followingErr } = await client
    .from('follows')
    .select('following_id')
    .eq('follower_id', currentUserId);

  if (followingErr) throw followingErr;

  const followingIds = new Set<string>(
    (followingRows ?? [])
      .map((r: { following_id: string }) => r.following_id)
      .filter((id) => id !== currentUserId)
  );

  const mutualFollowIds = new Set<string>();
  const followingList = Array.from(followingIds);
  if (followingList.length > 0) {
    const chunks = chunkList(followingList, 200);
    const results = await Promise.all(
      chunks.map(async (chunk) => {
        const { data, error } = await client
          .from('follows')
          .select('follower_id')
          .eq('following_id', currentUserId)
          .in('follower_id', chunk);
        if (error) throw error;
        return (data ?? []) as Array<{ follower_id: string }>;
      })
    );
    for (const rows of results) {
      for (const row of rows) {
        if (row.follower_id !== currentUserId) {
          mutualFollowIds.add(row.follower_id);
        }
      }
    }
  }

  return { followingIds, mutualFollowIds };
}

async function resolveMutualMessageIdsForConversations(
  currentUserId: string,
  convEntries: Array<[string, string[]]>,
  alreadyConfirmedIds: Set<string>
): Promise<Set<string>> {
  const client = requireSupabase();
  const mutualMessageIds = new Set<string>();

  const pendingEntries = convEntries.filter(([, otherIds]) =>
    otherIds.some((id) => !alreadyConfirmedIds.has(id))
  );

  if (pendingEntries.length === 0) return mutualMessageIds;

  await runBatched(pendingEntries, 10, async ([convId, otherIds]) => {
    const [mineRes, theirsRes] = await Promise.all([
      client
        .from('messages')
        .select('id')
        .eq('conversation_id', convId)
        .eq('sender_id', currentUserId)
        .limit(1),
      client
        .from('messages')
        .select('sender_id')
        .eq('conversation_id', convId)
        .neq('sender_id', currentUserId)
        .limit(otherIds.length === 1 ? 1 : 20),
    ]);

    if (
      !mineRes.error &&
      !theirsRes.error &&
      (mineRes.data?.length ?? 0) > 0 &&
      (theirsRes.data?.length ?? 0) > 0
    ) {
      for (const row of theirsRes.data as Array<{ sender_id: string }>) {
        if (otherIds.includes(row.sender_id)) {
          mutualMessageIds.add(row.sender_id);
        }
      }
    }
  });

  return mutualMessageIds;
}

export async function getDesktopFriendsSidebar(
  currentUserId: string | null,
  maxFriends = 4
): Promise<DesktopFriendsSidebarSummary> {
  if (!currentUserId) {
    return { pendingCount: 0, friends: [] };
  }

  const client = requireSupabase();

  const [pendingRes, followData, myConvsRes] = await Promise.all([
    client
      .from('friendships')
      .select('id', { count: 'exact', head: true })
      .eq('addressee_id', currentUserId)
      .eq('status', 'pending'),
    resolveMutualFollowIds(currentUserId),
    client
      .from('conversation_participants')
      .select('conversation_id')
      .eq('user_id', currentUserId),
  ]);

  if (pendingRes.error) throw pendingRes.error;
  if (myConvsRes.error) throw myConvsRes.error;

  const { mutualFollowIds } = followData;
  const myConvIds = (myConvsRes.data ?? []).map(
    (r: { conversation_id: string }) => r.conversation_id
  );

  let mutualMessageIds = new Set<string>();
  if (myConvIds.length > 0) {
    // Only inspect up to the 12 most recently active conversations for the sidebar
    let recentConvIds = myConvIds;
    if (myConvIds.length > 12) {
      const convChunks = chunkList(myConvIds, 200);
      const convMetaLists = await Promise.all(
        convChunks.map(async (chunk) => {
          const { data, error } = await client
            .from('conversations')
            .select('id, updated_at')
            .in('id', chunk);
          if (error) throw error;
          return (data ?? []) as Array<{ id: string; updated_at: string }>;
        })
      );
      recentConvIds = convMetaLists
        .flat()
        .sort(
          (a, b) =>
            new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
        )
        .slice(0, 12)
        .map((c) => c.id);
    }

    const { data: otherParts, error: otherErr } = await client
      .from('conversation_participants')
      .select('conversation_id, user_id')
      .in('conversation_id', recentConvIds)
      .neq('user_id', currentUserId);

    if (otherErr) throw otherErr;

    const otherUsersByConv = new Map<string, string[]>();
    for (const row of (otherParts ?? []) as Array<{
      conversation_id: string;
      user_id: string;
    }>) {
      const list = otherUsersByConv.get(row.conversation_id) ?? [];
      list.push(row.user_id);
      otherUsersByConv.set(row.conversation_id, list);
    }

    mutualMessageIds = await resolveMutualMessageIdsForConversations(
      currentUserId,
      Array.from(otherUsersByConv.entries()),
      mutualFollowIds
    );
  }

  const eligibleIds = Array.from(
    new Set([...mutualFollowIds, ...mutualMessageIds])
  ).filter((id) => id !== currentUserId);

  let friends: EligibleFriend[] = [];
  if (eligibleIds.length > 0) {
    const idChunks = chunkList(eligibleIds, 200);
    const profilesList = await Promise.all(
      idChunks.map(async (chunk) => {
        const { data, error } = await client
          .from('profiles')
          .select(PUBLIC_PROFILE_COLUMNS)
          .in('id', chunk)
          .order('last_seen_at', { ascending: false })
          .limit(maxFriends);
        if (error) throw error;
        return (data ?? []) as Profile[];
      })
    );

    friends = profilesList
      .flat()
      .map((profile) => ({
        profile,
        isMutualFollow: mutualFollowIds.has(profile.id),
        isMutualMessage: mutualMessageIds.has(profile.id),
      }))
      .sort((a, b) => {
        const bSeen = b.profile.last_seen_at
          ? new Date(b.profile.last_seen_at).getTime()
          : 0;
        const aSeen = a.profile.last_seen_at
          ? new Date(a.profile.last_seen_at).getTime()
          : 0;
        const seenDiff = bSeen - aSeen;
        if (seenDiff !== 0) return seenDiff;
        return a.profile.username.localeCompare(b.profile.username);
      })
      .slice(0, maxFriends);
  }

  return {
    pendingCount: pendingRes.count ?? 0,
    friends,
  };
}

export async function getFriendsOverview(
  currentUserId: string | null
): Promise<FriendsOverview> {
  if (!currentUserId) {
    return {
      incomingRequests: [],
      outgoingRequests: [],
      friends: [],
      followingIds: new Set<string>(),
    };
  }

  const client = requireSupabase();

  const [friendshipsRes, followData, myConvsRes] = await Promise.all([
    client
      .from('friendships')
      .select(
        `
        *,
        requester:profiles!friendships_requester_id_fkey(${PUBLIC_PROFILE_COLUMNS}),
        addressee:profiles!friendships_addressee_id_fkey(${PUBLIC_PROFILE_COLUMNS})
      `
      )
      .or(`requester_id.eq.${currentUserId},addressee_id.eq.${currentUserId}`)
      .eq('status', 'pending')
      .order('updated_at', { ascending: false }),
    resolveMutualFollowIds(currentUserId),
    client
      .from('conversation_participants')
      .select('conversation_id')
      .eq('user_id', currentUserId),
  ]);

  if (friendshipsRes.error) throw friendshipsRes.error;
  if (myConvsRes.error) throw myConvsRes.error;

  const friendships = (friendshipsRes.data ?? []) as unknown as FriendshipRecord[];
  const incomingRequests: FriendshipRecord[] = [];
  const outgoingRequests: FriendshipRecord[] = [];

  for (const f of friendships) {
    if (f.addressee_id === currentUserId) {
      incomingRequests.push(f);
    } else if (f.requester_id === currentUserId) {
      outgoingRequests.push(f);
    }
  }

  const { followingIds, mutualFollowIds } = followData;

  // Condition A: Mutual communication (both participants sent >= 1 private message)
  const myConvIds = (myConvsRes.data ?? []).map(
    (r: { conversation_id: string }) => r.conversation_id
  );
  let mutualMessageIds = new Set<string>();

  if (myConvIds.length > 0) {
    const convChunks = chunkList(myConvIds, 200);
    const otherParticipantsLists = await Promise.all(
      convChunks.map(async (chunk) => {
        const { data, error } = await client
          .from('conversation_participants')
          .select('conversation_id, user_id')
          .in('conversation_id', chunk)
          .neq('user_id', currentUserId);
        if (error) throw error;
        return (data ?? []) as Array<{
          conversation_id: string;
          user_id: string;
        }>;
      })
    );

    const otherUsersByConv = new Map<string, string[]>();
    for (const row of otherParticipantsLists.flat()) {
      const list = otherUsersByConv.get(row.conversation_id) ?? [];
      list.push(row.user_id);
      otherUsersByConv.set(row.conversation_id, list);
    }

    mutualMessageIds = await resolveMutualMessageIdsForConversations(
      currentUserId,
      Array.from(otherUsersByConv.entries()),
      mutualFollowIds
    );
  }

  const eligibleIds = Array.from(
    new Set([...mutualFollowIds, ...mutualMessageIds])
  ).filter((id) => id !== currentUserId);

  let friends: EligibleFriend[] = [];
  if (eligibleIds.length > 0) {
    const idChunks = chunkList(eligibleIds, 200);
    const profilesLists = await Promise.all(
      idChunks.map(async (chunk) => {
        const { data, error } = await client
          .from('profiles')
          .select(PUBLIC_PROFILE_COLUMNS)
          .in('id', chunk);
        if (error) throw error;
        return (data ?? []) as Profile[];
      })
    );

    friends = profilesLists
      .flat()
      .map((profile) => ({
        profile,
        isMutualFollow: mutualFollowIds.has(profile.id),
        isMutualMessage: mutualMessageIds.has(profile.id),
      }))
      .sort((a, b) => {
        const bSeen = b.profile.last_seen_at
          ? new Date(b.profile.last_seen_at).getTime()
          : 0;
        const aSeen = a.profile.last_seen_at
          ? new Date(a.profile.last_seen_at).getTime()
          : 0;
        const seenDiff = bSeen - aSeen;
        if (seenDiff !== 0) return seenDiff;
        return a.profile.username.localeCompare(b.profile.username);
      });
  }

  return {
    incomingRequests,
    outgoingRequests,
    friends,
    followingIds,
  };
}

export async function getRelationshipWithUser(
  currentUserId: string,
  targetUserId: string
): Promise<{
  isFollowing: boolean;
  friendship: FriendshipRecord | null;
}> {
  const client = requireSupabase();

  const [followRes, friendshipRes] = await Promise.all([
    client
      .from('follows')
      .select('follower_id')
      .eq('follower_id', currentUserId)
      .eq('following_id', targetUserId)
      .maybeSingle(),
    client
      .from('friendships')
      .select('*')
      .or(
        `and(requester_id.eq.${currentUserId},addressee_id.eq.${targetUserId}),and(requester_id.eq.${targetUserId},addressee_id.eq.${currentUserId})`
      )
      .maybeSingle(),
  ]);

  if (followRes.error) throw followRes.error;
  if (friendshipRes.error) throw friendshipRes.error;

  return {
    isFollowing: Boolean(followRes.data),
    friendship: (friendshipRes.data as FriendshipRecord | null) ?? null,
  };
}

export async function toggleFollowUser(
  currentUserId: string,
  targetUserId: string,
  currentlyFollowing: boolean
): Promise<boolean> {
  const client = requireSupabase();
  if (currentlyFollowing) {
    const { error } = await client
      .from('follows')
      .delete()
      .eq('follower_id', currentUserId)
      .eq('following_id', targetUserId);
    if (error) throw error;
    return false;
  } else {
    const { error } = await client.from('follows').insert({
      follower_id: currentUserId,
      following_id: targetUserId,
    });
    if (error) throw error;
    return true;
  }
}

export async function sendFriendRequest(
  requesterId: string,
  addresseeId: string
): Promise<FriendshipRecord> {
  const client = requireSupabase();

  // Check if a declined or reverse record exists first
  const { data: existing, error: lookupError } = await client
    .from('friendships')
    .select('*')
    .or(
      `and(requester_id.eq.${requesterId},addressee_id.eq.${addresseeId}),and(requester_id.eq.${addresseeId},addressee_id.eq.${requesterId})`
    )
    .maybeSingle();

  if (lookupError) throw lookupError;

  if (existing) {
    if (existing.status === 'accepted') {
      return existing as FriendshipRecord;
    }
    if (existing.status === 'pending') {
      return existing as FriendshipRecord;
    }
    // Remove declined row before creating a fresh pending request so participants remain immutable on UPDATE
    const { error: deleteErr } = await client
      .from('friendships')
      .delete()
      .eq('id', existing.id);
    if (deleteErr) throw deleteErr;
  }

  const { data, error } = await client
    .from('friendships')
    .insert({
      requester_id: requesterId,
      addressee_id: addresseeId,
      status: 'pending',
    })
    .select('*')
    .single();

  if (error) throw error;
  return data as FriendshipRecord;
}

export async function respondToFriendRequest(
  friendshipId: string,
  decision: 'accepted' | 'declined'
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('friendships')
    .update({ status: decision })
    .eq('id', friendshipId);

  if (error) throw error;
}

export async function removeFriendship(friendshipId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('friendships')
    .delete()
    .eq('id', friendshipId);

  if (error) throw error;
}
