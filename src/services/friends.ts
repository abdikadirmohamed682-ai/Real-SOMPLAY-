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

const POSTGREST_ROW_PAGE_CAP = 1000;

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

  const [friendshipsRes, followingRes, followersRes, myConvsRes] =
    await Promise.all([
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
      client
        .from('follows')
        .select('following_id')
        .eq('follower_id', currentUserId),
      client
        .from('follows')
        .select('follower_id')
        .eq('following_id', currentUserId),
      client
        .from('conversation_participants')
        .select('conversation_id')
        .eq('user_id', currentUserId),
    ]);

  if (friendshipsRes.error) throw friendshipsRes.error;
  if (followingRes.error) throw followingRes.error;
  if (followersRes.error) throw followersRes.error;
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

  // Condition B: Mutual following (user follows other AND other follows user)
  const followingIds = new Set<string>(
    (followingRes.data ?? []).map((r: { following_id: string }) => r.following_id)
  );
  const followerIds = new Set<string>(
    (followersRes.data ?? []).map((r: { follower_id: string }) => r.follower_id)
  );
  const mutualFollowIds = new Set<string>();
  for (const id of followingIds) {
    if (id !== currentUserId && followerIds.has(id)) {
      mutualFollowIds.add(id);
    }
  }

  // Condition A: Mutual communication (both participants sent >= 1 private message)
  const myConvIds = (myConvsRes.data ?? []).map(
    (r: { conversation_id: string }) => r.conversation_id
  );
  const mutualMessageIds = new Set<string>();

  if (myConvIds.length > 0) {
    const [otherParticipantsRes, sentMsgsRes, receivedMsgsRes] =
      await Promise.all([
        client
          .from('conversation_participants')
          .select('conversation_id, user_id')
          .in('conversation_id', myConvIds)
          .neq('user_id', currentUserId),
        client
          .from('messages')
          .select('conversation_id')
          .in('conversation_id', myConvIds)
          .eq('sender_id', currentUserId),
        client
          .from('messages')
          .select('conversation_id, sender_id')
          .in('conversation_id', myConvIds)
          .neq('sender_id', currentUserId),
      ]);

    if (otherParticipantsRes.error) throw otherParticipantsRes.error;
    if (sentMsgsRes.error) throw sentMsgsRes.error;
    if (receivedMsgsRes.error) throw receivedMsgsRes.error;

    const otherUsersByConv = new Map<string, string[]>();
    for (const row of (otherParticipantsRes.data ?? []) as Array<{
      conversation_id: string;
      user_id: string;
    }>) {
      const list = otherUsersByConv.get(row.conversation_id) ?? [];
      list.push(row.user_id);
      otherUsersByConv.set(row.conversation_id, list);
    }

    const sentConvIds = new Set<string>(
      (sentMsgsRes.data ?? []).map(
        (r: { conversation_id: string }) => r.conversation_id
      )
    );
    const receivedSendersByConv = new Map<string, Set<string>>();
    for (const row of (receivedMsgsRes.data ?? []) as Array<{
      conversation_id: string;
      sender_id: string;
    }>) {
      const senders = receivedSendersByConv.get(row.conversation_id) ?? new Set<string>();
      senders.add(row.sender_id);
      receivedSendersByConv.set(row.conversation_id, senders);
    }

    const hitsRowCap =
      (sentMsgsRes.data?.length ?? 0) >= POSTGREST_ROW_PAGE_CAP ||
      (receivedMsgsRes.data?.length ?? 0) >= POSTGREST_ROW_PAGE_CAP;

    const unconfirmedConvs: Array<[string, string[]]> = [];

    for (const [convId, otherIds] of otherUsersByConv.entries()) {
      const hasMyMsg = sentConvIds.has(convId);
      const senders = receivedSendersByConv.get(convId);
      let convConfirmed = false;

      if (hasMyMsg && senders) {
        for (const otherId of otherIds) {
          if (senders.has(otherId)) {
            mutualMessageIds.add(otherId);
            convConfirmed = true;
          }
        }
      }

      if (hitsRowCap && !convConfirmed) {
        unconfirmedConvs.push([convId, otherIds]);
      }
    }

    // Fallback check for accounts with >= 1000 messages so older mutual chats aren't missed
    if (unconfirmedConvs.length > 0) {
      await Promise.all(
        unconfirmedConvs.map(async ([convId, otherIds]) => {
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
        })
      );
    }
  }

  const eligibleIds = Array.from(
    new Set([...mutualFollowIds, ...mutualMessageIds])
  ).filter((id) => id !== currentUserId);

  let friends: EligibleFriend[] = [];
  if (eligibleIds.length > 0) {
    const { data: profilesData, error: profilesError } = await client
      .from('profiles')
      .select(PUBLIC_PROFILE_COLUMNS)
      .in('id', eligibleIds);

    if (profilesError) throw profilesError;

    friends = ((profilesData ?? []) as Profile[])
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
