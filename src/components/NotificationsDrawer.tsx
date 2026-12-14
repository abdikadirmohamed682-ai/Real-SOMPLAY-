import { useEffect, useState } from 'react';
import { Bell, CheckCheck, X } from 'lucide-react';
import { formatRelativeTime } from '../lib/formatters';
import {
  getNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from '../services/notifications';
import type { AppNotification, AppRoute } from '../types/database';
import { Avatar } from './Avatar';
import { useCustomerI18n } from '../context/LanguageContext';
import type { CustomerMessageKey } from '../i18n/customer';

interface NotificationsDrawerProps {
  currentUserId: string;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
  onNavigate: (route: AppRoute) => void;
  onCountsChanged: () => void;
}

function getNotificationCopy(
  type: AppNotification['type'],
  t: (key: CustomerMessageKey) => string
): string {
  switch (type) {
    case 'like':
      return t('notifLikedPost');
    case 'comment':
      return t('notifCommentedPost');
    case 'follow':
      return t('notifStartedFollowing');
    case 'friend_request':
      return t('notifSentFriendRequest');
    case 'friend_accept':
      return t('notifAcceptedFriendRequest');
    default:
      return t('notifInteracted');
  }
}

export function NotificationsDrawer({
  currentUserId,
  onClose,
  onOpenProfile,
  onNavigate,
  onCountsChanged,
}: NotificationsDrawerProps) {
  const { t } = useCustomerI18n();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const list = await getNotifications(currentUserId);
        if (active) setItems(list);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [currentUserId]);

  const handleMarkAll = async () => {
    await markAllNotificationsAsRead(currentUserId);
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    onCountsChanged();
  };

  const handleNotificationClick = async (item: AppNotification) => {
    if (!item.is_read) {
      await markNotificationAsRead(item.id);
      setItems((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n))
      );
      onCountsChanged();
    }
    onClose();
    if (item.type === 'friend_request' || item.type === 'friend_accept') {
      onNavigate('friends');
    } else {
      onOpenProfile(item.actor.id);
    }
  };

  return (
    <div
      className="fixed vv-overlay z-50 bg-black/45 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Notifications"
    >
      <div
        className="w-full md:max-w-lg bg-white rounded-t-3xl md:rounded-2xl min-h-0 max-h-[min(82dvh,calc(var(--vvh,100dvh)-0.75rem))] flex flex-col overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="md:hidden w-10 h-1.5 bg-[#D1D5DB] rounded-full mx-auto mt-2.5" />

        <div className="px-5 py-3.5 border-b border-black/[0.06] flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-[#111827]">
            Notifications
          </h2>
          <div className="flex items-center gap-1">
            {items.some((n) => !n.is_read) && (
              <button
                type="button"
                onClick={() => void handleMarkAll()}
                className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-[#D90429] hover:bg-red-50 flex items-center gap-1.5"
              >
                <CheckCheck className="w-4 h-4" />
                <span>Mark all read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#6B7280] hover:bg-[#F3F4F6]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-black/[0.05] pb-safe">
          {loading ? (
            <p className="text-sm text-[#6B7280] text-center py-10">
              {t('notifLoading')}
            </p>
          ) : items.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-2">
              <div className="w-11 h-11 rounded-full bg-[#F3F4F6] text-[#6B7280] flex items-center justify-center mx-auto">
                <Bell className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-[#111827]">
                {t('notificationsEmpty')}
              </p>
              <p className="text-xs text-[#6B7280]">
                {t('notificationsEmptyHint')}
              </p>
            </div>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleNotificationClick(item)}
                className={`w-full px-5 py-3.5 flex items-center gap-3 text-left transition-colors ${
                  item.is_read
                    ? 'bg-white hover:bg-[#F8F9FA]'
                    : 'bg-[#D90429]/[0.04] hover:bg-[#D90429]/[0.07]'
                }`}
              >
                <Avatar
                  src={item.actor.avatar_url}
                  name={item.actor.username}
                  size="sm"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-[#111827] leading-snug">
                    <span className="font-display font-bold">
                      {item.actor.username}
                    </span>{' '}
                    <span className="text-[#374151]">
                      {getNotificationCopy(item.type, t)}
                    </span>
                  </p>
                  <p className="text-xs text-[#6B7280] mt-0.5 tabular-nums">
                    {formatRelativeTime(item.created_at)}
                  </p>
                </div>
                {!item.is_read && (
                  <span className="w-2 h-2 rounded-full bg-[#D90429] shrink-0" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
