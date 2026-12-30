import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  MessageCircle,
  Users,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import { useUsersPresence } from '../hooks/useUsersPresence';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  type FriendsOverview,
  getFriendsOverview,
  removeFriendship,
  respondToFriendRequest,
} from '../services/friends';
import type { Profile } from '../types/database';

interface FriendsPageProps {
  onOpenProfile: (userId: string) => void;
  onStartMessage: (user: Profile) => Promise<void>;
  onRequireAuth: (
    reason: string,
    onSuccess?: (userId: string) => void
  ) => void;
}

export function FriendsPage({
  onOpenProfile,
  onStartMessage,
  onRequireAuth,
}: FriendsPageProps) {
  const { user } = useAuth();
  const { t } = useCustomerI18n();
  const [overview, setOverview] = useState<FriendsOverview | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [error, setError] = useState<string | null>(null);
  const [requestsExpanded, setRequestsExpanded] = useState(false);
  const [showAllFriends, setShowAllFriends] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    if (!isSupabaseConfigured || !user) {
      setOverview({
        incomingRequests: [],
        outgoingRequests: [],
        friends: [],
        followingIds: new Set<string>(),
      });
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await getFriendsOverview(user.id);
      setOverview(data);
      if (data.incomingRequests.length > 0) {
        setRequestsExpanded(true);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('friendsLoadFailed')
      );
    } finally {
      setLoading(false);
    }
  }, [user, t]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRespondRequest = async (
    friendshipId: string,
    decision: 'accepted' | 'declined'
  ) => {
    if (busyId) return;
    setBusyId(`req:${friendshipId}`);
    try {
      await respondToFriendRequest(friendshipId, decision);
      await loadOverview();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('friendsRespondFailed')
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveFriend = async (friendshipId: string) => {
    if (busyId) return;
    setBusyId(`remove:${friendshipId}`);
    try {
      await removeFriendship(friendshipId);
      await loadOverview();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('friendsCancelFailed')
      );
    } finally {
      setBusyId(null);
    }
  };

  const incomingCount = overview?.incomingRequests.length ?? 0;
  const friends = overview?.friends ?? [];
  const visibleFriends = showAllFriends ? friends : friends.slice(0, 10);
  const visibleFriendIds = useMemo(
    () => visibleFriends.map(({ profile: friend }) => friend.id),
    [visibleFriends]
  );
  const { isOnline } = useUsersPresence(visibleFriendIds, {
    enabled: Boolean(user),
  });

  return (
    <div className="w-full flex-1 flex flex-col bg-white md:bg-transparent px-4 md:px-0 py-4 space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold text-[#111827] tracking-tight">
          Friends
        </h1>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-3 animate-pulse">
          <div className="h-44 rounded-2xl bg-white border border-black/[0.06]" />
        </div>
      ) : !user ? (
        <section className="bg-white rounded-2xl border border-black/[0.06] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold text-[#111827]">
              Your Friends
            </h2>
            <p className="text-xs text-[#6B7280]">
              {t('friendsGuestDesc')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onRequireAuth(t('authReasonViewFriends'))}
            className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold shrink-0 transition-colors"
          >
            Log In
          </button>
        </section>
      ) : (
        <>
          {incomingCount > 0 && (
            <section className="bg-white rounded-2xl border border-black/[0.06] overflow-hidden">
              <button
                type="button"
                onClick={() => setRequestsExpanded((prev) => !prev)}
                className="w-full p-4 bg-[#F3F4F6]/70 hover:bg-[#F3F4F6] flex items-center justify-between gap-3 transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-full bg-[#D90429]/10 text-[#D90429] flex items-center justify-center shrink-0">
                    <Users className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-display text-[15px] font-bold text-[#111827]">
                      Friend Requests
                    </p>
                    <p className="text-xs text-[#6B7280] tabular-nums">
                      {t('friendsPendingCount', {
                        count: incomingCount,
                        noun:
                          incomingCount === 1
                            ? t('desktopPendingRequestSingular')
                            : t('desktopPendingRequestPlural'),
                      })}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="min-w-[24px] h-6 px-2 rounded-full bg-[#D90429] text-white text-xs font-bold tabular-nums flex items-center justify-center">
                    {incomingCount}
                  </span>
                  {requestsExpanded ? (
                    <ChevronDown className="w-5 h-5 text-[#6B7280]" />
                  ) : (
                    <ChevronRight className="w-5 h-5 text-[#6B7280]" />
                  )}
                </div>
              </button>

              {requestsExpanded && (
                <div className="divide-y divide-black/[0.05]">
                  {overview!.incomingRequests.map((req) => {
                    const sender = req.requester;
                    if (!sender) return null;
                    const isBusy = busyId === `req:${req.id}`;
                    return (
                      <div
                        key={req.id}
                        className="px-3 min-[360px]:px-4 py-3 flex items-center justify-between gap-2 sm:gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenProfile(sender.id)}
                          className="flex items-center gap-2.5 sm:gap-3 min-w-0 text-left"
                        >
                          <Avatar
                            src={sender.avatar_url}
                            name={sender.username}
                            size="md"
                          />
                          <div className="min-w-0">
                            <p className="font-display text-sm font-bold text-[#111827] flex items-center gap-1 min-w-0">
                              <span className="truncate">
                                {sender.username}
                              </span>
                              <VerifiedBadge
                                isVerified={sender.is_verified}
                                size="xs"
                              />
                            </p>
                            <p className="text-xs text-[#6B7280] truncate">
                              {t('friendsSentYouRequest')}
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleRespondRequest(req.id, 'accepted')
                            }
                            className="min-h-[38px] px-2.5 sm:px-3.5 rounded-lg bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Accept</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleRespondRequest(req.id, 'declined')
                            }
                            aria-label="Decline request"
                            className="min-h-[38px] min-w-[38px] rounded-lg border border-black/[0.1] text-[#6B7280] hover:bg-[#F3F4F6] flex items-center justify-center disabled:opacity-50"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {(overview?.outgoingRequests.length ?? 0) > 0 && (
            <section className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
              <h2 className="font-display text-base font-bold text-[#111827]">
                Sent Requests ({overview!.outgoingRequests.length})
              </h2>
              <div className="divide-y divide-black/[0.05]">
                {overview!.outgoingRequests.map((req) => {
                  const target = req.addressee;
                  if (!target) return null;
                  return (
                    <div
                      key={req.id}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenProfile(target.id)}
                        className="flex items-center gap-3 min-w-0 text-left"
                      >
                        <Avatar
                          src={target.avatar_url}
                          name={target.username}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="font-display text-sm font-bold text-[#111827] flex items-center gap-1 min-w-0">
                            <span className="truncate">
                              {target.username}
                            </span>
                            <VerifiedBadge
                              isVerified={target.is_verified}
                              size="xs"
                            />
                          </p>
                          <p className="text-xs text-[#6B7280]">Pending</p>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={busyId === `remove:${req.id}`}
                        onClick={() => void handleRemoveFriend(req.id)}
                        className="min-h-[36px] px-3 rounded-lg border border-black/[0.1] text-xs font-medium text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6]"
                      >
                        Cancel
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-[#111827] tabular-nums">
                Your Friends ({friends.length})
              </h2>
              {friends.length > 10 && (
                <button
                  type="button"
                  onClick={() => setShowAllFriends((prev) => !prev)}
                  className="text-xs font-medium text-[#6B7280] hover:text-[#111827]"
                >
                  {showAllFriends ? 'Show less' : 'See all'}
                </button>
              )}
            </div>

            {visibleFriends.length === 0 ? (
              <div className="py-8 px-4 text-center space-y-1.5">
                <div className="w-11 h-11 rounded-full bg-[#F3F4F6] text-[#6B7280] flex items-center justify-center mx-auto mb-2">
                  <Users className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-[#111827]">
                  {t('friendsListEmpty')}
                </p>
                <p className="text-xs text-[#6B7280]">
                  {t('friendsEmptyDesc')}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-black/[0.05]">
                {visibleFriends.map(({ profile: friend }) => {
                  const online = isOnline(friend.id);
                  return (
                    <div
                      key={friend.id}
                      className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-2.5 sm:gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenProfile(friend.id)}
                        className="flex items-center gap-2.5 sm:gap-3 min-w-0 text-left group"
                      >
                        <Avatar
                          src={friend.avatar_url}
                          name={friend.username}
                          size="md"
                          isOnline={online}
                        />
                        <div className="min-w-0">
                          <p className="font-display text-[15px] font-bold text-[#111827] flex items-center gap-1 min-w-0">
                            <span className="truncate group-hover:underline">
                              {friend.username}
                            </span>
                            <VerifiedBadge
                              isVerified={friend.is_verified}
                              size="sm"
                            />
                          </p>
                          <p
                            className={`text-xs truncate ${
                              online
                                ? 'text-emerald-700 font-medium'
                                : 'text-[#6B7280]'
                            }`}
                          >
                            {online ? 'Online' : 'Offline'}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => void onStartMessage(friend)}
                        className="min-h-[38px] px-2.5 min-[360px]:px-4 rounded-lg border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 shrink-0 transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Message</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
