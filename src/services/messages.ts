import {
  createRealtimeChannelName,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import type {
  ConversationSummary,
  DirectMessage,
  Profile,
} from '../types/database';
import { PUBLIC_PROFILE_COLUMNS } from './profiles';

export async function getOrCreateDirectConversation(
  targetUserId: string
): Promise<string> {
  const client = requireSupabase();
  const { data, error } = await client.rpc(
    'get_or_create_direct_conversation',
    { target_user_id: targetUserId }
  );

  if (error) throw error;
  return data as string;
}

function chunkIds<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function mapInBatches<T, R>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const batchResults = await Promise.all(batch.map(fn));
    results.push(...batchResults);
  }
  return results;
}

function isConversationUnreadCandidate(
  convUpdatedAt: string,
  lastReadAt: string | undefined
): boolean {
  if (!lastReadAt) return true;
  const updatedMs = new Date(convUpdatedAt).getTime();
  const lastReadMs = new Date(lastReadAt).getTime();
  if (Number.isNaN(updatedMs) || Number.isNaN(lastReadMs)) return true;
  return updatedMs > lastReadMs;
}

async function countUnreadForConversation(
  conversationId: string,
  currentUserId: string,
  lastReadAt: string | undefined
): Promise<number> {
  const client = requireSupabase();
  let query = client
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .neq('sender_id', currentUserId);

  if (lastReadAt) {
    query = query.gt('created_at', lastReadAt);
  }

  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

export async function getUnreadMessagesCount(
  currentUserId: string
): Promise<number> {
  const client = requireSupabase();

  const { data: myParticipations, error: partErr } = await client
    .from('conversation_participants')
    .select('conversation_id, last_read_at')
    .eq('user_id', currentUserId);

  if (partErr) throw partErr;
  if (!myParticipations || myParticipations.length === 0) return 0;

  const convIds = myParticipations.map(
    (p: { conversation_id: string }) => p.conversation_id
  );
  const lastReadMap = new Map<string, string>(
    myParticipations.map(
      (p: { conversation_id: string; last_read_at: string }) => [
        p.conversation_id,
        p.last_read_at,
      ]
    )
  );

  const convChunks = chunkIds(convIds, 200);
  const convRowsList = await Promise.all(
    convChunks.map(async (chunk) => {
      const { data, error } = await client
        .from('conversations')
        .select('id, updated_at')
        .in('id', chunk);
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; updated_at: string }>;
    })
  );

  const candidates = convRowsList
    .flat()
    .filter((conv) =>
      isConversationUnreadCandidate(conv.updated_at, lastReadMap.get(conv.id))
    );

  if (candidates.length === 0) return 0;

  const counts = await mapInBatches(candidates, 10, (conv) =>
    countUnreadForConversation(conv.id, currentUserId, lastReadMap.get(conv.id))
  );

  return counts.reduce((sum, n) => sum + n, 0);
}

export interface ConversationsPageResult {
  conversations: ConversationSummary[];
  hasMore: boolean;
}

export async function getUserConversationsPage(
  currentUserId: string,
  options?: { limit?: number; offset?: number; unreadOnly?: boolean }
): Promise<ConversationsPageResult> {
  const client = requireSupabase();
  const limit = Math.max(1, options?.limit ?? 25);
  const offset = Math.max(0, options?.offset ?? 0);
  const unreadOnly = options?.unreadOnly ?? false;

  // 1. Get conversations current user participates in
  const { data: myParticipations, error: partErr } = await client
    .from('conversation_participants')
    .select('conversation_id, last_read_at')
    .eq('user_id', currentUserId);

  if (partErr) throw partErr;
  if (!myParticipations || myParticipations.length === 0) {
    return { conversations: [], hasMore: false };
  }

  const convIds = myParticipations.map(
    (p: { conversation_id: string }) => p.conversation_id
  );
  const lastReadMap = new Map<string, string>(
    myParticipations.map(
      (p: { conversation_id: string; last_read_at: string }) => [
        p.conversation_id,
        p.last_read_at,
      ]
    )
  );

  // 2. Fetch ordered conversation metadata (no message history downloaded)
  let allConvs: Array<{ id: string; updated_at: string }> = [];
  if (convIds.length <= 200) {
    const { data, error } = await client
      .from('conversations')
      .select('id, updated_at')
      .in('id', convIds)
      .order('updated_at', { ascending: false });
    if (error) throw error;
    allConvs = (data ?? []) as Array<{ id: string; updated_at: string }>;
  } else {
    const chunks = chunkIds(convIds, 200);
    const results = await Promise.all(
      chunks.map(async (chunk) => {
        const { data, error } = await client
          .from('conversations')
          .select('id, updated_at')
          .in('id', chunk);
        if (error) throw error;
        return (data ?? []) as Array<{ id: string; updated_at: string }>;
      })
    );
    allConvs = results
      .flat()
      .sort(
        (a, b) =>
          new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
      );
  }

  const filteredConvs = unreadOnly
    ? allConvs.filter((conv) =>
        isConversationUnreadCandidate(conv.updated_at, lastReadMap.get(conv.id))
      )
    : allConvs;

  const pageConvs = filteredConvs.slice(offset, offset + limit);
  const hasMore = filteredConvs.length > offset + limit;
  if (pageConvs.length === 0) {
    return { conversations: [], hasMore: false };
  }

  const pageConvIds = pageConvs.map((c) => c.id);

  // 3. Fetch only other participants + latest single message + head-count unread for this page
  const [otherParticipantsRes, pageMetaList] = await Promise.all([
    client
      .from('conversation_participants')
      .select(
        `
        conversation_id,
        user_id,
        profile:profiles!conversation_participants_user_id_fkey(${PUBLIC_PROFILE_COLUMNS})
      `
      )
      .in('conversation_id', pageConvIds)
      .neq('user_id', currentUserId),
    mapInBatches(pageConvs, 10, async (conv) => {
      const lastRead = lastReadMap.get(conv.id);
      const maybeUnread = isConversationUnreadCandidate(conv.updated_at, lastRead);

      const [latestRes, unreadCount] = await Promise.all([
        client
          .from('messages')
          .select('*')
          .eq('conversation_id', conv.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        maybeUnread
          ? countUnreadForConversation(conv.id, currentUserId, lastRead)
          : Promise.resolve(0),
      ]);

      if (latestRes.error) throw latestRes.error;
      return {
        convId: conv.id,
        lastMessage: (latestRes.data as DirectMessage | null) ?? null,
        unreadCount,
      };
    }),
  ]);

  if (otherParticipantsRes.error) throw otherParticipantsRes.error;

  const otherProfileByConv = new Map<string, Profile>();
  for (const row of (otherParticipantsRes.data ?? []) as unknown as Array<{
    conversation_id: string;
    profile: Profile;
  }>) {
    if (row.profile) {
      otherProfileByConv.set(row.conversation_id, row.profile);
    }
  }

  const metaByConv = new Map(pageMetaList.map((m) => [m.convId, m]));

  const summaries: ConversationSummary[] = [];
  for (const conv of pageConvs) {
    const otherUser = otherProfileByConv.get(conv.id);
    if (!otherUser) continue;
    const meta = metaByConv.get(conv.id);
    const unreadCount = meta?.unreadCount ?? 0;
    if (unreadOnly && unreadCount === 0) continue;
    summaries.push({
      id: conv.id,
      updated_at: conv.updated_at,
      other_user: otherUser,
      last_message: meta?.lastMessage ?? null,
      unread_count: unreadCount,
    });
  }

  return { conversations: summaries, hasMore };
}

export async function getUserConversations(
  currentUserId: string
): Promise<ConversationSummary[]> {
  const { conversations } = await getUserConversationsPage(currentUserId, {
    limit: 100,
    offset: 0,
  });
  return conversations;
}

export interface MessageCursor {
  createdAt: string;
  id: string;
}

export interface ConversationMessagesPageResult {
  messages: DirectMessage[];
  hasMore: boolean;
  nextCursor: MessageCursor | null;
}

function buildMessageCompositeLtFilter(cursor: MessageCursor): string {
  return `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt.${cursor.id})`;
}

export async function getConversationMessagesPage(
  conversationId: string,
  options?: { limit?: number; cursor?: MessageCursor; beforeCreatedAt?: string }
): Promise<ConversationMessagesPageResult> {
  const client = requireSupabase();
  const limit = Math.max(1, options?.limit ?? 50);

  let query = client
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);

  if (options?.cursor) {
    query = query.or(buildMessageCompositeLtFilter(options.cursor));
  } else if (options?.beforeCreatedAt) {
    query = query.lt('created_at', options.beforeCreatedAt);
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as DirectMessage[];
  const hasMore = rows.length > limit;
  const pageDesc = rows.slice(0, limit);
  const oldest = pageDesc[pageDesc.length - 1];
  const pageRows = pageDesc.reverse();

  return {
    messages: pageRows,
    hasMore,
    nextCursor:
      hasMore && oldest
        ? { createdAt: oldest.created_at, id: oldest.id }
        : null,
  };
}

export async function getConversationMessages(
  conversationId: string
): Promise<DirectMessage[]> {
  const { messages } = await getConversationMessagesPage(conversationId, {
    limit: 200,
  });
  return messages;
}

export async function sendDirectMessage(params: {
  conversationId: string;
  senderId: string;
  content: string;
}): Promise<DirectMessage> {
  const client = requireSupabase();
  const trimmed = params.content.trim();
  if (!trimmed) {
    throw new Error('Message cannot be empty.');
  }

  const { data, error } = await client
    .from('messages')
    .insert({
      conversation_id: params.conversationId,
      sender_id: params.senderId,
      content: trimmed,
    })
    .select('*')
    .single();

  if (error) throw error;
  return data as DirectMessage;
}

export async function markConversationRead(
  conversationId: string,
  userId: string
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('conversation_participants')
    .update({ last_read_at: new Date().toISOString() })
    .eq('conversation_id', conversationId)
    .eq('user_id', userId);

  if (error) throw error;
}

export function subscribeToConversationMessages(
  conversationId: string,
  onNewMessage: (message: DirectMessage) => void
): () => void {
  const client = supabase;
  if (!client) return () => {};

  const channel = client
    .channel(createRealtimeChannelName(`messages:${conversationId}`))
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        if (payload.new) {
          onNewMessage(payload.new as DirectMessage);
        }
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

export interface InboxUpdateMeta {
  conversationId?: string;
  senderId?: string;
}

interface InboxSharedChannelEntry {
  listeners: Set<(meta?: InboxUpdateMeta) => void>;
  timer: number | null;
  lastMeta: InboxUpdateMeta | undefined;
  cleanup: () => void;
}

const inboxSharedChannels = new Map<string, InboxSharedChannelEntry>();

export function subscribeToInboxUpdates(
  userId: string,
  onInboxUpdate: (meta?: InboxUpdateMeta) => void
): () => void {
  const client = supabase;
  if (!client || !userId) return () => {};

  let entry = inboxSharedChannels.get(userId);
  if (!entry) {
    const listeners = new Set<(meta?: InboxUpdateMeta) => void>();
    const channel = client
      .channel(createRealtimeChannelName(`inbox:${userId}`))
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
        },
        (payload) => {
          const row = payload.new as
            | { conversation_id?: string; sender_id?: string }
            | undefined;
          const meta: InboxUpdateMeta | undefined = row
            ? {
                conversationId: row.conversation_id,
                senderId: row.sender_id,
              }
            : undefined;
          const current = inboxSharedChannels.get(userId);
          if (!current) return;
          // If multiple messages arrive within the debounce window, only keep
          // single-message meta when all belong to the same event; otherwise clear.
          if (current.timer !== null) {
            window.clearTimeout(current.timer);
            current.lastMeta = undefined;
          } else {
            current.lastMeta = meta;
          }
          current.timer = window.setTimeout(() => {
            current.timer = null;
            const dispatchMeta = current.lastMeta;
            current.lastMeta = undefined;
            for (const listener of Array.from(current.listeners)) {
              listener(dispatchMeta);
            }
          }, 300);
        }
      )
      .subscribe();

    entry = {
      listeners,
      timer: null,
      lastMeta: undefined,
      cleanup: () => {
        if (entry && entry.timer !== null) {
          window.clearTimeout(entry.timer);
          entry.timer = null;
        }
        void client.removeChannel(channel);
      },
    };
    inboxSharedChannels.set(userId, entry);
  }

  entry.listeners.add(onInboxUpdate);

  return () => {
    const current = inboxSharedChannels.get(userId);
    if (!current) return;
    current.listeners.delete(onInboxUpdate);
    if (current.listeners.size === 0) {
      inboxSharedChannels.delete(userId);
      current.cleanup();
    }
  };
}
