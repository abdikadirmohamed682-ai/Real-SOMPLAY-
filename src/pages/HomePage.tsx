import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { TabSectionLoadingFallback } from '../components/LoadingFallback';
import { PostCard } from '../components/PostCard';
import { VirtualizedFeedList } from '../components/VirtualizedFeedList';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';

const CoinsPacksSection = lazy(() =>
  import('../components/coins/CoinsPacksSection').then((m) => ({
    default: m.CoinsPacksSection,
  }))
);
const PlayerTrainingSection = lazy(() =>
  import('../components/PlayerTrainingSection').then((m) => ({
    default: m.PlayerTrainingSection,
  }))
);
const TournamentSection = lazy(() =>
  import('../components/tournament/TournamentSection').then((m) => ({
    default: m.TournamentSection,
  }))
);
import { isSupabaseConfigured } from '../lib/supabase';
import {
  deletePost,
  getFeedPostsPage,
  getPostById,
  getPostsByIds,
  getSinglePollTotals,
  subscribeToFeedUpdates,
  togglePostLike,
  toggleSavePost,
  voteOnPoll,
  type PostChangeEvent,
  type PostCursor,
} from '../services/posts';
import {
  DEFAULT_SETTINGS_BUNDLE,
  getStoreSettings,
  subscribeToStoreSettings,
} from '../services/storeManagement';
import type {
  HomeFeedTab,
  PostWithRelations,
  StoreSettingsBundle,
} from '../types/database';
import type { PurchaseAuthRequestInput } from '../components/coins/CoinsPacksSection';
import type { PendingPurchaseIntent } from '../lib/purchaseIntent';

interface HomePageProps {
  activeTab?: HomeFeedTab;
  onTabChange?: (tab: HomeFeedTab) => void;
  onSelectTrainingPlayer: (playerId: string) => void;
  onOpenTrainingAdmin: () => void;
  onOpenCoinsCategory: (category: 'discount' | 'coins' | 'player') => void;
  onOpenCoinsAdmin: () => void;
  onOpenEmployeeDashboard?: () => void;
  staffUnreadCount?: number;
  onOpenCreate: (focusImage?: boolean) => void;
  onOpenProfile: (userId: string) => void;
  onOpenComments: (post: PostWithRelations) => void;
  onRequireAuth: (
    reason: string,
    onSuccess?: (userId: string) => void
  ) => void;
  onRequirePurchaseAuth?: (input: PurchaseAuthRequestInput) => void;
  pendingPurchase?: PendingPurchaseIntent | null;
  onConsumePendingPurchase?: (intentId: string) => void;
  feedRefreshKey: number;
  communityVisitKey?: number;
  isOrdersModalOpen?: boolean;
  commentCountDelta?: { postId: string; delta: number; seq: number } | null;
}

const DEFAULT_TABS: Array<{ id: HomeFeedTab; label: string }> = [
  { id: 'community', label: 'Community' },
  { id: 'coins_packs', label: 'Coins & Player' },
  { id: 'player_training', label: 'Player Training' },
  { id: 'tournament', label: 'Tournament' },
];

const FEED_PAGE_SIZE = 12;

interface CachedCommunityFeed {
  viewerId: string | null;
  refreshKey: number;
  posts: PostWithRelations[];
  nextCursor: PostCursor | null;
  hasMorePosts: boolean;
  scrollY: number;
}

let communityFeedCache: CachedCommunityFeed | null = null;

export function HomePage({
  activeTab: controlledTab,
  onTabChange,
  onSelectTrainingPlayer,
  onOpenTrainingAdmin,
  onOpenCoinsCategory,
  onOpenCoinsAdmin,
  onOpenEmployeeDashboard,
  staffUnreadCount = 0,
  onOpenCreate,
  onOpenProfile,
  onOpenComments,
  onRequireAuth,
  onRequirePurchaseAuth,
  pendingPurchase = null,
  onConsumePendingPurchase,
  feedRefreshKey,
  communityVisitKey = 0,
  isOrdersModalOpen = false,
  commentCountDelta = null,
}: HomePageProps) {
  const { user, profile, isAdmin } = useAuth();
  const { t } = useCustomerI18n();
  const [internalTab, setInternalTab] = useState<HomeFeedTab>('community');
  const activeTab = controlledTab ?? internalTab;
  const [visitedTabs, setVisitedTabs] = useState<Set<HomeFeedTab>>(
    () => new Set([activeTab])
  );
  const [storeSettings, setStoreSettings] = useState<StoreSettingsBundle>(
    DEFAULT_SETTINGS_BUNDLE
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

  useEffect(() => {
    setVisitedTabs((prev) => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  const communityVisited = visitedTabs.has('community');

  const viewerId = user?.id ?? null;
  const initialCacheMatch =
    communityFeedCache &&
    communityFeedCache.viewerId === viewerId &&
    communityFeedCache.refreshKey === feedRefreshKey
      ? communityFeedCache
      : null;

  const [posts, setPosts] = useState<PostWithRelations[]>(
    () => initialCacheMatch?.posts ?? []
  );
  const [hasMorePosts, setHasMorePosts] = useState(
    () => initialCacheMatch?.hasMorePosts ?? false
  );
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [pendingNewPostIds, setPendingNewPostIds] = useState<string[]>([]);
  const [loadingPendingPosts, setLoadingPendingPosts] = useState(false);
  const [loading, setLoading] = useState(
    isSupabaseConfigured && activeTab === 'community' && !initialCacheMatch
  );
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeTabRef = useRef<HomeFeedTab>(activeTab);
  const feedDirtyRef = useRef(false);
  const postsRef = useRef<PostWithRelations[]>(posts);
  postsRef.current = posts;
  const cursorRef = useRef<PostCursor | null>(
    initialCacheMatch?.nextCursor ?? null
  );
  const hasMoreRef = useRef(hasMorePosts);
  hasMoreRef.current = hasMorePosts;
  const loadingMoreRef = useRef(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollRestoreRef = useRef<number | null>(
    initialCacheMatch ? initialCacheMatch.scrollY : null
  );
  const skipInitialCacheLoadRef = useRef(Boolean(initialCacheMatch));
  const feedRefreshKeyRef = useRef(feedRefreshKey);
  feedRefreshKeyRef.current = feedRefreshKey;
  const dirtyUpdatedPostIdsRef = useRef<Set<string>>(new Set());
  const recentLocalPollVotesRef = useRef<Map<string, number>>(new Map());
  const pollRefreshTimersRef = useRef<Map<string, number>>(new Map());
  const dirtyPollIdsRef = useRef<Set<string>>(new Set());
  const lastCommentDeltaSeqRef = useRef(0);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    if (communityVisitKey > 0) {
      setActiveTab('community');
    }
  }, [communityVisitKey, setActiveTab]);

  useEffect(() => {
    const updateScroll = () => {
      if (document.body.dataset.scrollLocked === 'true') return;
      if (activeTabRef.current === 'community' && communityFeedCache) {
        communityFeedCache.scrollY = window.scrollY;
      }
    };
    window.addEventListener('scroll', updateScroll, { passive: true });
    return () => {
      updateScroll();
      window.removeEventListener('scroll', updateScroll);
    };
  }, []);

  useEffect(() => {
    if (!communityVisited || loading) return;
    const effectiveScrollY =
      document.body.dataset.scrollLocked === 'true'
        ? Number(document.body.dataset.lockedScrollY) || 0
        : window.scrollY;
    communityFeedCache = {
      viewerId: user?.id ?? null,
      refreshKey: feedRefreshKeyRef.current,
      posts,
      nextCursor: cursorRef.current,
      hasMorePosts,
      scrollY:
        pendingScrollRestoreRef.current ??
        (activeTabRef.current === 'community'
          ? effectiveScrollY
          : communityFeedCache?.scrollY ?? 0),
    };
  }, [communityVisited, loading, posts, hasMorePosts, user?.id]);

  useEffect(() => {
    if (
      activeTab === 'community' &&
      !loading &&
      pendingScrollRestoreRef.current !== null
    ) {
      const targetY = pendingScrollRestoreRef.current;
      pendingScrollRestoreRef.current = null;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'auto' });
      });
    }
  }, [activeTab, loading]);

  const loadStoreSettings = useCallback(async () => {
    try {
      const bundle = await getStoreSettings();
      setStoreSettings(bundle);
      return bundle;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void loadStoreSettings();
    const unsub = subscribeToStoreSettings(() => {
      void loadStoreSettings();
    });
    return unsub;
  }, [loadStoreSettings]);

  const storeTabLabel =
    storeSettings.website_content.store_tab_label.trim() ||
    DEFAULT_SETTINGS_BUNDLE.website_content.store_tab_label;

  useEffect(() => {
    if (!commentCountDelta || commentCountDelta.seq === lastCommentDeltaSeqRef.current) {
      return;
    }
    lastCommentDeltaSeqRef.current = commentCountDelta.seq;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === commentCountDelta.postId
          ? {
              ...p,
              comments_count: Math.max(0, p.comments_count + commentCountDelta.delta),
            }
          : p
      )
    );
  }, [commentCountDelta]);

  const loadFeed = useCallback(
    async (silent = false) => {
      if (!isSupabaseConfigured) {
        setPosts([]);
        cursorRef.current = null;
        setHasMorePosts(false);
        setLoadMoreError(null);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      setLoadMoreError(null);
      try {
        const page = await getFeedPostsPage(user?.id ?? null, {
          limit: FEED_PAGE_SIZE,
        });
        cursorRef.current = page.nextCursor ?? null;
        setPosts(page.posts);
        setHasMorePosts(page.hasMore);
        setPendingNewPostIds([]);
        dirtyUpdatedPostIdsRef.current.clear();
        communityFeedCache = {
          viewerId: user?.id ?? null,
          refreshKey: feedRefreshKeyRef.current,
          posts: page.posts,
          nextCursor: page.nextCursor ?? null,
          hasMorePosts: page.hasMore,
          scrollY: silent ? window.scrollY : 0,
        };
      } catch (err) {
        setError(
          err instanceof Error ? err.message : t('homeFeedLoadFailed')
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user?.id, t]
  );

  const handleLoadMorePosts = useCallback(async () => {
    if (
      loadingMoreRef.current ||
      loadingMorePosts ||
      !hasMorePosts ||
      !cursorRef.current ||
      !isSupabaseConfigured
    ) {
      return;
    }
    loadingMoreRef.current = true;
    setLoadingMorePosts(true);
    setLoadMoreError(null);
    try {
      const page = await getFeedPostsPage(user?.id ?? null, {
        limit: FEED_PAGE_SIZE,
        cursor: cursorRef.current,
      });
      cursorRef.current = page.nextCursor ?? null;
      setPosts((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const appended = page.posts.filter((p) => !existingIds.has(p.id));
        return [...prev, ...appended];
      });
      setHasMorePosts(page.hasMore);
    } catch (err) {
      setLoadMoreError(
        err instanceof Error ? err.message : t('homeFeedLoadMoreFailed')
      );
    } finally {
      loadingMoreRef.current = false;
      setLoadingMorePosts(false);
    }
  }, [hasMorePosts, loadingMorePosts, user?.id, t]);

  const applyPendingNewPosts = useCallback(
    async (idsToFetch: string[], scrollToTop = false) => {
      const uniqueIds = Array.from(new Set(idsToFetch)).filter(
        (id) => !postsRef.current.some((p) => p.id === id)
      );
      setPendingNewPostIds([]);
      if (uniqueIds.length === 0) return;

      if (uniqueIds.length > 25) {
        await loadFeed(true);
        if (scrollToTop) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        return;
      }

      setLoadingPendingPosts(true);
      try {
        const fetched = await getPostsByIds(uniqueIds, user?.id ?? null);
        if (fetched.length > 0) {
          fetched.sort(
            (a, b) =>
              new Date(b.created_at).getTime() -
              new Date(a.created_at).getTime()
          );
          setPosts((prev) => {
            const existing = new Set(prev.map((p) => p.id));
            const fresh = fetched.filter((p) => !existing.has(p.id));
            return fresh.length > 0 ? [...fresh, ...prev] : prev;
          });
        }
        if (scrollToTop) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } catch {
        setPendingNewPostIds((prev) =>
          Array.from(new Set([...uniqueIds, ...prev]))
        );
      } finally {
        setLoadingPendingPosts(false);
      }
    },
    [loadFeed, user?.id]
  );

  const refreshSinglePost = useCallback(
    async (postId: string, overrideUserId?: string | null) => {
      try {
        const updated = await getPostById(
          postId,
          overrideUserId !== undefined ? overrideUserId : (user?.id ?? null)
        );
        if (!updated) return;
        setPosts((prev) =>
          prev.map((p) => (p.id === postId ? updated : p))
        );
      } catch {
        // Ignore silent single-post refresh error
      }
    },
    [user?.id]
  );

  const refreshSinglePoll = useCallback(
    async (pollId: string) => {
      try {
        const totals = await getSinglePollTotals(pollId, user?.id ?? null);
        setPosts((prev) =>
          prev.map((p) => {
            if (!p.poll || p.poll.id !== pollId) return p;
            return {
              ...p,
              poll: {
                ...p.poll,
                total_votes: totals.totalVotes,
                user_voted_option_id:
                  totals.userVotedOptionId ?? p.poll.user_voted_option_id,
                options: p.poll.options.map((opt) => ({
                  ...opt,
                  votes_count:
                    totals.optionCounts.get(opt.id) ?? opt.votes_count,
                })),
              },
            };
          })
        );
      } catch {
        // Ignore silent poll refresh error
      }
    },
    [user?.id]
  );

  useEffect(() => {
    if (!communityVisited) return;
    if (
      skipInitialCacheLoadRef.current &&
      communityFeedCache &&
      communityFeedCache.viewerId === (user?.id ?? null) &&
      communityFeedCache.refreshKey === feedRefreshKey
    ) {
      skipInitialCacheLoadRef.current = false;
      return;
    }
    skipInitialCacheLoadRef.current = false;
    feedDirtyRef.current = false;
    dirtyPollIdsRef.current.clear();
    dirtyUpdatedPostIdsRef.current.clear();
    void loadFeed(false);
  }, [communityVisited, loadFeed, feedRefreshKey, user?.id]);

  useEffect(() => {
    if (activeTab !== 'community') return;

    if (feedDirtyRef.current) {
      feedDirtyRef.current = false;
      dirtyPollIdsRef.current.clear();
      dirtyUpdatedPostIdsRef.current.clear();
      void loadFeed(true);
      return;
    }

    if (dirtyUpdatedPostIdsRef.current.size > 0) {
      const updatedIds = Array.from(dirtyUpdatedPostIdsRef.current).filter(
        (id) => postsRef.current.some((p) => p.id === id)
      );
      dirtyUpdatedPostIdsRef.current.clear();
      if (updatedIds.length > 0) {
        void getPostsByIds(updatedIds, user?.id ?? null)
          .then((fetched) => {
            if (fetched.length === 0) return;
            const byId = new Map(fetched.map((p) => [p.id, p]));
            setPosts((prev) => prev.map((p) => byId.get(p.id) ?? p));
          })
          .catch(() => {
            // Ignore silent update error
          });
      }
    }

    if (dirtyPollIdsRef.current.size > 0) {
      const pendingPollIds = Array.from(dirtyPollIdsRef.current);
      dirtyPollIdsRef.current.clear();
      for (const pollId of pendingPollIds) {
        void refreshSinglePoll(pollId);
      }
    }
  }, [activeTab, loadFeed, refreshSinglePoll, user?.id]);

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (
      activeTab !== 'community' ||
      !sentinel ||
      !hasMorePosts ||
      loading ||
      Boolean(loadMoreError) ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            void handleLoadMorePosts();
            break;
          }
        }
      },
      { rootMargin: '600px 0px' }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [activeTab, hasMorePosts, loading, loadMoreError, handleLoadMorePosts]);

  useEffect(() => {
    const unsubscribe = subscribeToFeedUpdates({
      onPostEvents: (events: PostChangeEvent[]) => {
        const deletedIds = new Set<string>();
        const updatedIds = new Set<string>();
        const insertedIds: string[] = [];

        for (const ev of events) {
          if (!ev.postId) continue;
          if (ev.eventType === 'DELETE') {
            deletedIds.add(ev.postId);
            updatedIds.delete(ev.postId);
          } else if (ev.eventType === 'UPDATE') {
            if (
              !deletedIds.has(ev.postId) &&
              postsRef.current.some((p) => p.id === ev.postId)
            ) {
              updatedIds.add(ev.postId);
            }
          } else if (ev.eventType === 'INSERT') {
            if (
              !deletedIds.has(ev.postId) &&
              !postsRef.current.some((p) => p.id === ev.postId) &&
              !insertedIds.includes(ev.postId)
            ) {
              insertedIds.push(ev.postId);
            }
          }
        }

        if (deletedIds.size > 0) {
          setPosts((prev) => prev.filter((p) => !deletedIds.has(p.id)));
          setPendingNewPostIds((prev) =>
            prev.filter((id) => !deletedIds.has(id))
          );
        }

        if (updatedIds.size > 0) {
          if (activeTabRef.current !== 'community') {
            for (const id of updatedIds) {
              dirtyUpdatedPostIdsRef.current.add(id);
            }
          } else {
            void getPostsByIds(Array.from(updatedIds), user?.id ?? null)
              .then((fetched) => {
                if (fetched.length === 0) return;
                const byId = new Map(fetched.map((p) => [p.id, p]));
                setPosts((prev) => prev.map((p) => byId.get(p.id) ?? p));
              })
              .catch(() => {
                // Ignore silent update failure
              });
          }
        }

        if (insertedIds.length > 0) {
          const effectiveScrollY =
            document.body.dataset.scrollLocked === 'true'
              ? Number(document.body.dataset.lockedScrollY) || 0
              : window.scrollY;
          if (activeTabRef.current === 'community' && effectiveScrollY < 160) {
            void applyPendingNewPosts(insertedIds, false);
          } else {
            setPendingNewPostIds((prev) => {
              const seen = new Set(prev);
              const merged = [...insertedIds.filter((id) => !seen.has(id)), ...prev];
              return merged;
            });
          }
        }
      },
      onPollVote: ({ pollId, userId: voterId }) => {
        if (!pollId) return;
        if (voterId && user?.id && voterId === user.id) return;
        const localVotedAt = recentLocalPollVotesRef.current.get(pollId);
        if (localVotedAt && Date.now() - localVotedAt < 5000) return;

        const hasVisiblePoll = postsRef.current.some(
          (p) => p.poll?.id === pollId
        );
        if (!hasVisiblePoll) return;

        if (activeTabRef.current !== 'community') {
          dirtyPollIdsRef.current.add(pollId);
          return;
        }

        const existingTimer = pollRefreshTimersRef.current.get(pollId);
        if (existingTimer !== undefined) {
          window.clearTimeout(existingTimer);
        }
        const timer = window.setTimeout(() => {
          pollRefreshTimersRef.current.delete(pollId);
          void refreshSinglePoll(pollId);
        }, 350);
        pollRefreshTimersRef.current.set(pollId, timer);
      },
    });
    return () => {
      for (const timer of pollRefreshTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      pollRefreshTimersRef.current.clear();
      unsubscribe();
    };
  }, [applyPendingNewPosts, refreshSinglePoll, user?.id]);

  const handleToggleLike = useCallback(
    async (post: PostWithRelations) => {
      if (!user) {
        onRequireAuth(t('authReasonLikePost'), async (authedUserId) => {
          await togglePostLike(post.id, authedUserId, false);
          void refreshSinglePost(post.id, authedUserId);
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
    [user, onRequireAuth, refreshSinglePost, t]
  );

  const handleToggleSave = useCallback(
    async (post: PostWithRelations) => {
      if (!user) {
        onRequireAuth(t('authReasonSavePost'), async (authedUserId) => {
          await toggleSavePost(post.id, authedUserId, false);
          void refreshSinglePost(post.id, authedUserId);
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
    [user, onRequireAuth, refreshSinglePost, t]
  );

  const handleVotePoll = useCallback(
    async (postId: string, pollId: string, optionId: string) => {
      if (!user) {
        onRequireAuth(t('authReasonVotePoll'), async (authedUserId) => {
          recentLocalPollVotesRef.current.set(pollId, Date.now());
          await voteOnPoll(pollId, optionId, authedUserId);
          void refreshSinglePost(postId, authedUserId);
        });
        return;
      }
      recentLocalPollVotesRef.current.set(pollId, Date.now());
      try {
        await voteOnPoll(pollId, optionId, user.id);
      } catch (err) {
        recentLocalPollVotesRef.current.delete(pollId);
        throw err;
      }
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
    [user, onRequireAuth, refreshSinglePost, t]
  );

  const handleDeletePost = useCallback(async (postId: string) => {
    const target = postsRef.current.find((p) => p.id === postId);
    await deletePost(postId, { imageUrl: target?.image_url ?? null });
    setPosts((prev) => prev.filter((p) => p.id !== postId));
  }, []);

  const renderFeedPost = useCallback(
    (post: PostWithRelations, index: number) => (
      <PostCard
        post={post}
        currentUserId={user?.id ?? null}
        isAdmin={isAdmin}
        priority={index < 2}
        onOpenProfile={onOpenProfile}
        onToggleLike={handleToggleLike}
        onToggleSave={handleToggleSave}
        onOpenComments={onOpenComments}
        onVotePoll={handleVotePoll}
        onDeletePost={user ? handleDeletePost : undefined}
      />
    ),
    [
      user,
      isAdmin,
      onOpenProfile,
      handleToggleLike,
      handleToggleSave,
      onOpenComments,
      handleVotePoll,
      handleDeletePost,
    ]
  );

  return (
    <div className="w-full flex-1 flex flex-col">
      {/* Top 4 Text Tabs */}
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-white border-b border-black/[0.07]">
        <div
          role="tablist"
          aria-label="Home sections"
          className="flex items-center justify-between sm:justify-start gap-3.5 sm:gap-6 px-3 min-[360px]:px-4 overflow-x-auto no-scrollbar"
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
                className={`relative py-3.5 text-[12.5px] min-[360px]:text-[13px] sm:text-sm whitespace-nowrap shrink-0 transition-colors ${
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

      {visitedTabs.has('community') && (
        <div
          aria-hidden={activeTab !== 'community'}
          className={
            activeTab === 'community'
              ? 'flex-1 flex flex-col px-2.5 md:px-0 py-3 md:py-4 space-y-3'
              : 'hidden'
          }
        >
          {/* Quick Composer Trigger Strip */}
          <div className="bg-white rounded-2xl border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.03)] px-3.5 py-2.5 flex items-center gap-3">
            <button
              type="button"
              onClick={() =>
                profile
                  ? onOpenProfile(profile.id)
                  : onRequireAuth(t('authReasonAccessProfile'))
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
              {t('homeComposerPlaceholder')}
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
                {t('homeFeedEmptyBody')}
              </p>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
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
              {pendingNewPostIds.length > 0 && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={loadingPendingPosts}
                    onClick={() =>
                      void applyPendingNewPosts(pendingNewPostIds, true)
                    }
                    className="min-h-[38px] px-4 rounded-xl border border-[#D90429]/25 bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#D90429] inline-flex items-center gap-1.5 shadow-sm transition-colors disabled:opacity-50"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                    <span>
                      {loadingPendingPosts
                        ? 'Loading new posts...'
                        : `Show ${pendingNewPostIds.length} new ${
                            pendingNewPostIds.length === 1 ? 'post' : 'posts'
                          }`}
                    </span>
                  </button>
                </div>
              )}

              <VirtualizedFeedList
                items={posts}
                renderItem={renderFeedPost}
              />

              <div ref={loadMoreSentinelRef} className="pt-1 flex justify-center">
                {loadMoreError ? (
                  <button
                    type="button"
                    onClick={() => void handleLoadMorePosts()}
                    className="min-h-[42px] px-5 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-xs font-semibold text-[#B91C1C] transition-colors"
                  >
                    Retry loading more posts
                  </button>
                ) : hasMorePosts ? (
                  <button
                    type="button"
                    onClick={() => void handleLoadMorePosts()}
                    disabled={loadingMorePosts}
                    className="min-h-[42px] px-5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] disabled:opacity-50 transition-colors"
                  >
                    {loadingMorePosts ? 'Loading more posts...' : 'Load more posts'}
                  </button>
                ) : (
                  <p className="py-2 text-xs text-[#6B7280]">
                    {t('homeFeedCaughtUp')}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {visitedTabs.has('player_training') && (
        <div
          aria-hidden={activeTab !== 'player_training'}
          className={
            activeTab === 'player_training' ? 'flex-1 flex flex-col' : 'hidden'
          }
        >
          <Suspense fallback={<TabSectionLoadingFallback />}>
            <PlayerTrainingSection
              onSelectPlayer={onSelectTrainingPlayer}
              onOpenAdmin={onOpenTrainingAdmin}
              isActive={activeTab === 'player_training'}
            />
          </Suspense>
        </div>
      )}

      {visitedTabs.has('tournament') && (
        <div
          aria-hidden={activeTab !== 'tournament'}
          className={
            activeTab === 'tournament' ? 'flex-1 flex flex-col' : 'hidden'
          }
        >
          <Suspense fallback={<TabSectionLoadingFallback />}>
            <TournamentSection
              onOpenProfile={onOpenProfile}
              onRequireAuth={onRequireAuth}
              isActive={activeTab === 'tournament'}
            />
          </Suspense>
        </div>
      )}

      {visitedTabs.has('coins_packs') && (
        <div
          aria-hidden={activeTab !== 'coins_packs'}
          className={
            activeTab === 'coins_packs' ? 'flex-1 flex flex-col' : 'hidden'
          }
        >
          <Suspense fallback={<TabSectionLoadingFallback />}>
            <CoinsPacksSection
              onOpenCategory={onOpenCoinsCategory}
              onOpenAdmin={onOpenCoinsAdmin}
              onOpenEmployeeDashboard={onOpenEmployeeDashboard}
              staffUnreadCount={staffUnreadCount}
              isExternalOrderModalOpen={isOrdersModalOpen}
              externalSettings={storeSettings}
              onRefreshSettings={loadStoreSettings}
              isActive={activeTab === 'coins_packs'}
              onRequirePurchaseAuth={onRequirePurchaseAuth}
              pendingPurchase={pendingPurchase}
              onConsumePendingPurchase={onConsumePendingPurchase}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}
