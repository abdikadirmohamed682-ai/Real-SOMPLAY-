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

export async function getUserConversations(
  currentUserId: string
): Promise<ConversationSummary[]> {
  const client = requireSupabase();

  // 1. Get conversations current user participates in
  const { data: myParticipations, error: partErr } = await client
    .from('conversation_participants')
    .select('conversation_id, last_read_at')
    .eq('user_id', currentUserId);

  if (partErr) throw partErr;
  if (!myParticipations || myParticipations.length === 0) return [];

  const convIds = myParticipations.map(
    (p: { conversation_id: string }) => p.conversation_id
  );
  const lastReadMap = new Map<string, string>(
    myParticipations.map((p: { conversation_id: string; last_read_at: string }) => [
      p.conversation_id,
      p.last_read_at,
    ])
  );

  // 2. Fetch conversation metadata, other participants, and recent messages
  const [convsRes, otherParticipantsRes, messagesRes] = await Promise.all([
    client
      .from('conversations')
      .select('id, updated_at')
      .in('id', convIds)
      .order('updated_at', { ascending: false }),
    client
      .from('conversation_participants')
      .select(
        `
        conversation_id,
        user_id,
        profile:profiles!conversation_participants_user_id_fkey(${PUBLIC_PROFILE_COLUMNS})
      `
      )
      .in('conversation_id', convIds)
      .neq('user_id', currentUserId),
    client
      .from('messages')
      .select('*')
      .in('conversation_id', convIds)
      .order('created_at', { ascending: false }),
  ]);

  if (convsRes.error) throw convsRes.error;
  if (otherParticipantsRes.error) throw otherParticipantsRes.error;
  if (messagesRes.error) throw messagesRes.error;

  const otherProfileByConv = new Map<string, Profile>();
  for (const row of (otherParticipantsRes.data ?? []) as unknown as Array<{
    conversation_id: string;
    profile: Profile;
  }>) {
    if (row.profile) {
      otherProfileByConv.set(row.conversation_id, row.profile);
    }
  }

  const lastMessageByConv = new Map<string, DirectMessage>();
  const unreadCountByConv = new Map<string, number>();

  for (const msg of (messagesRes.data ?? []) as DirectMessage[]) {
    if (!lastMessageByConv.has(msg.conversation_id)) {
      lastMessageByConv.set(msg.conversation_id, msg);
    }

    const lastRead = lastReadMap.get(msg.conversation_id);
    if (
      msg.sender_id !== currentUserId &&
      (!lastRead || new Date(msg.created_at) > new Date(lastRead))
    ) {
      unreadCountByConv.set(
        msg.conversation_id,
        (unreadCountByConv.get(msg.conversation_id) ?? 0) + 1
      );
    }
  }

  const summaries: ConversationSummary[] = [];
  for (const conv of convsRes.data ?? []) {
    const otherUser = otherProfileByConv.get(conv.id);
    if (!otherUser) continue;
    summaries.push({
      id: conv.id,
      updated_at: conv.updated_at,
      other_user: otherUser,
      last_message: lastMessageByConv.get(conv.id) ?? null,
      unread_count: unreadCountByConv.get(conv.id) ?? 0,
    });
  }

  return summaries;
}

export async function getConversationMessages(
  conversationId: string
): Promise<DirectMessage[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return (data ?? []) as DirectMessage[];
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

export function subscribeToInboxUpdates(
  userId: string,
  onInboxUpdate: () => void
): () => void {
  const client = supabase;
  if (!client) return () => {};

  let timer: number | null = null;
  const triggerDebounced = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      onInboxUpdate();
    }, 300);
  };

  const channel = client
    .channel(createRealtimeChannelName(`inbox:${userId}`))
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'messages',
      },
      triggerDebounced
    )
    .subscribe();

  return () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    void client.removeChannel(channel);
  };
}
