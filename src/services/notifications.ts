import {
  createRealtimeChannelName,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import type { AppNotification, NotificationType } from '../types/database';
import { PUBLIC_PROFILE_COLUMNS } from './profiles';

const BELL_NOTIFICATION_TYPES: NotificationType[] = [
  'like',
  'comment',
  'follow',
  'friend_request',
  'friend_accept',
];

export async function getNotifications(userId: string): Promise<AppNotification[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('notifications')
    .select(
      `
      *,
      actor:profiles!notifications_actor_id_fkey(${PUBLIC_PROFILE_COLUMNS})
    `
    )
    .eq('recipient_id', userId)
    .in('type', BELL_NOTIFICATION_TYPES)
    .order('created_at', { ascending: false })
    .limit(40);

  if (error) throw error;
  return ((data ?? []) as unknown as AppNotification[]).filter((item) =>
    BELL_NOTIFICATION_TYPES.includes(item.type)
  );
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const client = requireSupabase();
  const { count, error } = await client
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('recipient_id', userId)
    .eq('is_read', false)
    .in('type', BELL_NOTIFICATION_TYPES);

  if (error) throw error;
  return count ?? 0;
}

export async function markNotificationAsRead(notificationId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('notifications')
    .update({ is_read: true })
    .eq('id', notificationId);

  if (error) throw error;
}

export async function markAllNotificationsAsRead(userId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('notifications')
    .update({ is_read: true })
    .eq('recipient_id', userId)
    .eq('is_read', false)
    .in('type', BELL_NOTIFICATION_TYPES);

  if (error) throw error;
}

export function subscribeToNotifications(
  userId: string,
  onNewNotification: () => void
): () => void {
  const client = supabase;
  if (!client) return () => {};

  let timer: number | null = null;
  const triggerDebounced = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      onNewNotification();
    }, 250);
  };

  const channel = client
    .channel(createRealtimeChannelName(`notifications:${userId}`))
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'notifications',
        filter: `recipient_id=eq.${userId}`,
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
