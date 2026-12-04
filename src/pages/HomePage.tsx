import { useCallback, useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, RefreshCw } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { CoinsPacksSection } from '../components/coins/CoinsPacksSection';
import { PlayerTrainingSection } from '../components/PlayerTrainingSection';
import { PostCard } from '../components/PostCard';
import { TournamentSection } from '../components/tournament/TournamentSection';
import { useAuth } from '../context/AuthContext';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  deletePost,
  getFeedPosts,
  subscribeToFeedUpdates,
  togglePostLike,
  toggleSavePost,
  voteOnPoll,
} from '../services/posts';
import {
  DEFAULT_SETTINGS_BUNDLE,
  getStoreSettings,
  subscribeToStoreSettings,
} from '../services/storeManagement';
import type {
  HomeFeedTab,
  PostWithRelations,
} from '../types/database';

interface HomePageProps {
  activeTab?: HomeFeedTab;
  onTabChange?: (tab: HomeFeedTab) => void;
  onSelectTrainingPlayer: (playerId: string) => void;
  onOpenTrainingAdmin: () => void;
  onOpenCoinsCategory: (category: 'discount' | 'coins' | 'player') => void;
  onOpenCoinsAdmin: () => void;
  onOpenEmployeeDashboard?: () => void;
  onOpenCreate: (focusImage?: boolean) => void;
  onOpenProfile: (userId: string) => void;
  onOpenComments: (post: PostWithRelations) => void;
  onRequireAuth: (
    reason: string,
    onSuccess?: (userId: string) => void
  ) => void;
  feedRefreshKey: number;
  communityVisitKey?: number;
  isOrdersModalOpen?: boolean;
}

const DEFAULT_TABS: Array<{ id: HomeFeedTab; label: string }> = [
  { id: 'community', label: 'Community' },
  { id: 'coins_packs', label: 'Coins & Player' },
  { id: 'player_training', label: 'Player Training' },
  { id: 'tournament', label: 'Tournament' },
];

export function HomePage({
  activeTab: controlledTab,
  onTabChange,
  onSelectTrainingPlayer,
  onOpenTrainingAdmin,
  onOpenCoinsCategory,
  onOpenCoinsAdmin,
  onOpenEmployeeDashboard,
  onOpenCreate,
  onOpenProfile,
  onOpenComments,
  onRequireAuth,
  feedRefreshKey,
  communityVisitKey = 0,
  isOrdersModalOpen = false,
}: HomePageProps) {
  const { user, profile } = useAuth();
  const [internalTab, setInternalTab] = useState<HomeFeedTab>('community');
  const activeTab = controlledTab ?? internalTab;
  const [storeTabLabel, setStoreTabLabel] = useState(
    DEFAULT_SETTINGS_BUNDLE.website_content.store_tab_label
  );

  const setActiveTab = useCallback(
    (nextTab: HomeFeedTab) => {
      if (onTabChange) {
        onTabChange(nextTab);
      } else {
        setInternalTab(nextTab);
      }
    },
    [onTabChange]
  );

  const [posts, setPosts] = useState<PostWithRelations[]>([]);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeTabRef = useRef<HomeFeedTab>(activeTab);
  const feedDirtyRef = useRef(false);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    if (communityVisitKey > 0) {
      setActiveTab('community');
    }
  }, [communityVisitKey, setActiveTab]);

  useEffect(() => {
    let active = true;
    const loadTabLabel = async () => {
      try {
        const bundle = await getStoreSettings();
        if (active && bundle.website_content.store_tab_label.trim()) {
          setStoreTabLabel(bundle.website_content.store_tab_label);
        }
      } catch {
        // Keep default tab label
      }
    };
    void loadTabLabel();
    const unsub = subscribeToStoreSettings(() => {
      void loadTabLabel();
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const loadFeed = useCallback(
    async (silent = false) => {
      if (!isSupabaseConfigured) {
        setPosts([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const feed = await getFeedPosts(user?.id ?? null);
        setPosts(feed);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to load community feed.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user?.id]
  );

  useEffect(() => {
    feedDirtyRef.current = false;
    void loadFeed(false);
  }, [loadFeed, feedRefreshKey]);

  useEffect(() => {
    if (activeTab === 'community' && feedDirtyRef.current) {
      feedDirtyRef.current = false;
      void loadFeed(true);
    }
  }, [activeTab, loadFeed]);

  useEffect(() => {
    const unsubscribe = subscribeToFeedUpdates(() => {
      if (activeTabRef.current !== 'community') {
        feedDirtyRef.current = true;
        return;
      }
      void loadFeed(true);
    });
    return unsubscribe;
  }, [loadFeed]);

  const handleToggleLike = useCallback(
    async (post: PostWithRelations) => {
      if (!user) {
        onRequireAuth('like posts', async (authedUserId) => {
          await togglePostLike(post.id, authedUserId, false);
          void loadFeed(true);
        });
        return;
      }
      const optimisticLiked = !post.is_liked;
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? {
                ...p,
                is_liked: optimisticLiked,
                likes_count: Math.max(0, p.likes_count + (optimisticLiked ? 1 : -1)),
              }
            : p
        )
      );

      try {
        await togglePostLike(post.id, user.id, post.is_liked);
      } catch {
        setPosts((prev) =>
          prev.map((p) => (p.id === post.id ? post : p))
        );
      }
    },
    [user, onRequireAuth, loadFeed]
  );

  const handleToggleSave = useCallback(
    async (post: PostWithRelations) => {
      if (!user) {
        onRequireAuth('save posts', async (authedUserId) => {
          await toggleSavePost(post.id, authedUserId, false);
          void loadFeed(true);
        });
        return;
      }
      const optimisticSaved = !post.is_saved;
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id ? { ...p, is_saved: optimisticSaved } : p
        )
      );

      try {
        await toggleSavePost(post.id, user.id, post.is_saved);
      } catch {
        setPosts((prev) =>
          prev.map((p) => (p.id === post.id ? post : p))
        );
      }
    },
    [user, onRequireAuth, loadFeed]
  );

  const handleVotePoll = useCallback(
    async (postId: string, pollId: string, optionId: string) => {
      if (!user) {
        onRequireAuth('vote in polls', async (authedUserId) => {
          await voteOnPoll(pollId, optionId, authedUserId);
          void loadFeed(true);
        });
        return;
      }
      await voteOnPoll(pollId, optionId, user.id);
      setPosts((prev) =>
        prev.map((p) => {
          if (p.id !== postId || !p.poll) return p;
          return {
            ...p,
            poll: {
              ...p.poll,
              total_votes: p.poll.total_votes + 1,
              user_voted_option_id: optionId,
              options: p.poll.options.map((opt) =>
                opt.id === optionId
                  ? { ...opt, votes_count: opt.votes_count + 1 }
                  : opt
              ),
            },
          };
        })
      );
    },
    [user, onRequireAuth, loadFeed]
  );

  const handleDeletePost = useCallback(async (postId: string) => {
    await deletePost(postId);
    setPosts((prev) => prev.filter((p) => p.id !== postId));
  }, []);

  return (
    <div className="w-full flex-1 flex flex-col">
      {/* Top 4 Text Tabs */}
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-white border-b border-black/[0.07]">
        <div
          role="tablist"
          aria-label="Home sections"
          className="flex items-center justify-between sm:justify-start sm:gap-6 px-4 overflow-x-auto no-scrollbar"
        >
          {DEFAULT_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            const label =
              tab.id === 'coins_packs' ? storeTabLabel : tab.label;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`relative py-3.5 text-[13px] sm:text-sm whitespace-nowrap shrink-0 transition-colors ${
                  isActive
                    ? 'font-display font-bold text-[#111827]'
                    : 'font-medium text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {label}
                {isActive && (
                  <span
                    className={`absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full ${
                      tab.id === 'tournament' ? 'bg-[#1B4332]' : 'bg-[#D90429]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'community' ? (
        <div className="flex-1 flex flex-col px-2.5 md:px-0 py-3 md:py-4 space-y-3">
          {/* Quick Composer Trigger Strip */}
          <div className="bg-white rounded-2xl border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.03)] px-3.5 py-2.5 flex items-center gap-3">
            <button
              type="button"
              onClick={() =>
                profile
                  ? onOpenProfile(profile.id)
                  : onRequireAuth('access your profile')
              }
              className="shrink-0"
              aria-label={profile ? 'Open your profile' : 'Log in'}
            >
              <Avatar
                src={profile?.avatar_url}
                name={profile?.username || 'Guest'}
                size="sm"
              />
            </button>

            <button
              type="button"
              onClick={() => onOpenCreate(false)}
              className="flex-1 min-h-[42px] px-4 rounded-full bg-[#F3F4F6] hover:bg-[#ECEEF1] text-left text-sm text-[#6B7280] transition-colors truncate"
            >
              What&rsquo;s on your mind?
            </button>

            <button
              type="button"
              onClick={() => onOpenCreate(true)}
              aria-label="Create post with image"
              className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-[#D90429] hover:bg-red-50 transition-colors shrink-0"
            >
              <ImageIcon className="w-5 h-5" strokeWidth={2} />
            </button>
          </div>

          {error && (
            <div className="bg-white rounded-2xl border border-red-200 p-4 flex items-center justify-between gap-3">
              <p className="text-sm text-[#B91C1C]">{error}</p>
              <button
                type="button"
                onClick={() => void loadFeed(false)}
                className="px-3 py-1.5 rounded-lg bg-[#F3F4F6] text-xs font-semibold text-[#111827] hover:bg-[#E5E7EB] shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {loading ? (
            <div className="space-y-3.5">
              {[0, 1, 2].map((skeleton) => (
                <div
                  key={skeleton}
                  className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3 animate-pulse"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-full bg-[#E5E7EB]" />
                    <div className="space-y-1.5 flex-1">
                      <div className="h-3.5 w-28 bg-[#E5E7EB] rounded" />
                      <div className="h-3 w-20 bg-[#F3F4F6] rounded" />
                    </div>
                  </div>
                  <div className="h-4 w-3/4 bg-[#F3F4F6] rounded" />
                  <div className="h-44 w-full bg-[#F3F4F6] rounded-xl" />
                </div>
              ))}
            </div>
          ) : posts.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center bg-white rounded-2xl border border-black/[0.06] p-8 text-center space-y-3">
              <h2 className="font-display text-base font-bold text-[#111827]">
                Community Feed is Empty
              </h2>
              <p className="text-sm text-[#6B7280] max-w-sm mx-auto">
                Be the first player to share a squad, match update, or tactical
                poll with the SOMPLAY community.
              </p>
              <div className="pt-1 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenCreate(false)}
                  className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold transition-colors"
                >
                  Create Post
                </button>
                <button
                  type="button"
                  onClick={() => void loadFeed(true)}
                  disabled={refreshing}
                  className="min-h-[42px] px-4 rounded-xl border border-black/[0.1] text-sm font-medium text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
                  />
                  <span>Refresh</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              {posts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  currentUserId={user?.id ?? null}
                  onOpenProfile={onOpenProfile}
                  onToggleLike={handleToggleLike}
                  onToggleSave={handleToggleSave}
                  onOpenComments={onOpenComments}
                  onVotePoll={handleVotePoll}
                  onDeletePost={user ? handleDeletePost : undefined}
                />
              ))}
            </div>
          )}
        </div>
      ) : activeTab === 'player_training' ? (
        <PlayerTrainingSection
          onSelectPlayer={onSelectTrainingPlayer}
          onOpenAdmin={onOpenTrainingAdmin}
        />
      ) : activeTab === 'tournament' ? (
        <TournamentSection
          onOpenProfile={onOpenProfile}
          onRequireAuth={onRequireAuth}
        />
      ) : (
        <CoinsPacksSection
          onOpenCategory={onOpenCoinsCategory}
          onOpenAdmin={onOpenCoinsAdmin}
          onOpenEmployeeDashboard={onOpenEmployeeDashboard}
          isExternalOrderModalOpen={isOrdersModalOpen}
        />
      )}
    </div>
  );
}
