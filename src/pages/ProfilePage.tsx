import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  MessageCircle,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { LazyImage } from '../components/LazyImage';
import { PostCard } from '../components/PostCard';
import { VirtualizedFeedList } from '../components/VirtualizedFeedList';
import { useAuth } from '../context/AuthContext';
import { formatCompactCount } from '../lib/formatters';
import { getFeedPostThumbnailUrl } from '../lib/imageUtils';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  getRelationshipWithUser,
  respondToFriendRequest,
  sendFriendRequest,
  toggleFollowUser,
} from '../services/friends';
import {
  deletePost,
  getSavedPostsPage,
  getUserLikedPostsPage,
  getUserPostsPage,
  getUserRepliedPostsPage,
  type PostCursor,
  type PostsPageResult,
  togglePostLike,
  toggleSavePost,
  voteOnPoll,
} from '../services/posts';
import {
  getProfileById,
  getProfileStats,
  updateProfile,
} from '../services/profiles';
import { uploadAvatarImage } from '../services/storage';
import type {
  FriendshipRecord,
  PostWithRelations,
  Profile,
  ProfileStats,
} from '../types/database';

interface ProfilePageProps {
  targetUserId: string | null;
  onBack?: () => void;
  onOpenProfile: (userId: string) => void;
  onOpenComments: (post: PostWithRelations) => void;
  onStartMessage: (user: Profile) => Promise<void>;
  onRequireAuth: (
    reason: string,
    onSuccess?: (userId: string) => void
  ) => void;
  onOpenAuth: (step: 'login' | 'signup') => void;
  commentCountDelta?: { postId: string; delta: number; seq: number } | null;
}

type ProfileTab = 'posts' | 'replies' | 'likes' | 'saved';

export function ProfilePage({
  targetUserId,
  onBack,
  onOpenProfile,
  onOpenComments,
  onStartMessage,
  onRequireAuth,
  onOpenAuth,
  commentCountDelta = null,
}: ProfilePageProps) {
  const { user, profile: ownProfile, refreshProfile } = useAuth();
  const isOwner = Boolean(user && targetUserId && user.id === targetUserId);

  const [profileData, setProfileData] = useState<Profile | null>(null);
  const [stats, setStats] = useState<ProfileStats>({
    posts_count: 0,
    followers_count: 0,
    following_count: 0,
  });
  const [activeTab, setActiveTab] = useState<ProfileTab>('posts');
  const [posts, setPosts] = useState<PostWithRelations[]>([]);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [friendship, setFriendship] = useState<FriendshipRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Edit profile modal state
  const [editOpen, setEditOpen] = useState(false);
  const [editUsername, setEditUsername] = useState('');
  const [editBio, setEditBio] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const lastCommentDeltaSeqRef = useRef(0);
  const paginationCursorRef = useRef<{
    cursor: PostCursor | null;
    repliedIds: Set<string>;
  }>({ cursor: null, repliedIds: new Set() });
  const postsRequestSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const PROFILE_PAGE_SIZE = 12;

  const loadProfileHeader = useCallback(async () => {
    if (!targetUserId || !isSupabaseConfigured) {
      setProfileData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [fetchedProfile, fetchedStats] = await Promise.all([
        getProfileById(targetUserId),
        getProfileStats(targetUserId),
      ]);
      setProfileData(fetchedProfile);
      setStats(fetchedStats);

      if (user && !isOwner) {
        const rel = await getRelationshipWithUser(user.id, targetUserId);
        setIsFollowing(rel.isFollowing);
        setFriendship(rel.friendship);
      } else {
        setIsFollowing(false);
        setFriendship(null);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load profile.'
      );
    } finally {
      setLoading(false);
    }
  }, [targetUserId, user, isOwner]);

  const loadTabPosts = useCallback(
    async (tab: ProfileTab) => {
      const requestSeq = ++postsRequestSeqRef.current;
      paginationCursorRef.current = { cursor: null, repliedIds: new Set() };
      loadingMoreRef.current = false;
      setHasMorePosts(false);
      setLoadMoreError(null);

      if (!targetUserId || !isSupabaseConfigured) {
        setPosts([]);
        setLoadingPosts(false);
        return;
      }
      setLoadingPosts(true);
      try {
        let result: PostsPageResult = { posts: [], hasMore: false, nextCursor: null };
        const viewerId = user?.id ?? null;
        if (tab === 'posts') {
          result = await getUserPostsPage(targetUserId, viewerId, {
            limit: PROFILE_PAGE_SIZE,
          });
        } else if (tab === 'replies') {
          result = await getUserRepliedPostsPage(targetUserId, viewerId, {
            limit: PROFILE_PAGE_SIZE,
          });
          paginationCursorRef.current.repliedIds = new Set(
            result.posts.map((p) => p.id)
          );
        } else if (tab === 'likes') {
          result = await getUserLikedPostsPage(targetUserId, viewerId, {
            limit: PROFILE_PAGE_SIZE,
          });
        } else if (tab === 'saved' && isOwner && user) {
          result = await getSavedPostsPage(user.id, {
            limit: PROFILE_PAGE_SIZE,
          });
        }
        if (requestSeq !== postsRequestSeqRef.current) return;
        paginationCursorRef.current.cursor = result.nextCursor ?? null;
        setPosts(result.posts);
        setHasMorePosts(result.hasMore);
      } catch {
        if (requestSeq !== postsRequestSeqRef.current) return;
        setPosts([]);
        setHasMorePosts(false);
      } finally {
        if (requestSeq === postsRequestSeqRef.current) {
          setLoadingPosts(false);
        }
      }
    },
    [targetUserId, user, isOwner]
  );

  const handleLoadMoreTabPosts = useCallback(async () => {
    if (
      loadingMoreRef.current ||
      loadingMorePosts ||
      !hasMorePosts ||
      !paginationCursorRef.current.cursor ||
      !targetUserId ||
      !isSupabaseConfigured
    ) {
      return;
    }
    const requestSeq = postsRequestSeqRef.current;
    const viewerId = user?.id ?? null;
    const cursor = paginationCursorRef.current.cursor;
    loadingMoreRef.current = true;
    setLoadingMorePosts(true);
    setLoadMoreError(null);
    try {
      let result: PostsPageResult = { posts: [], hasMore: false, nextCursor: null };
      if (activeTab === 'posts') {
        result = await getUserPostsPage(targetUserId, viewerId, {
          limit: PROFILE_PAGE_SIZE,
          cursor,
        });
      } else if (activeTab === 'replies') {
        result = await getUserRepliedPostsPage(targetUserId, viewerId, {
          limit: PROFILE_PAGE_SIZE,
          cursor,
          excludePostIds: paginationCursorRef.current.repliedIds,
        });
        for (const p of result.posts) {
          paginationCursorRef.current.repliedIds.add(p.id);
        }
      } else if (activeTab === 'likes') {
        result = await getUserLikedPostsPage(targetUserId, viewerId, {
          limit: PROFILE_PAGE_SIZE,
          cursor,
        });
      } else if (activeTab === 'saved' && isOwner && user) {
        result = await getSavedPostsPage(user.id, {
          limit: PROFILE_PAGE_SIZE,
          cursor,
        });
      }

      if (requestSeq !== postsRequestSeqRef.current) return;
      paginationCursorRef.current.cursor = result.nextCursor ?? null;
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const appended = result.posts.filter((p) => !seen.has(p.id));
        return [...prev, ...appended];
      });
      setHasMorePosts(result.hasMore);
    } catch {
      if (requestSeq === postsRequestSeqRef.current) {
        setLoadMoreError('Unable to load more posts.');
      }
    } finally {
      if (requestSeq === postsRequestSeqRef.current) {
        loadingMoreRef.current = false;
        setLoadingMorePosts(false);
      }
    }
  }, [
    activeTab,
    hasMorePosts,
    isOwner,
    loadingMorePosts,
    targetUserId,
    user,
  ]);

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || !hasMorePosts || loadingPosts || loadMoreError) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void handleLoadMoreTabPosts();
        }
      },
      { rootMargin: '500px 0px' }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMorePosts, loadingPosts, loadMoreError, handleLoadMoreTabPosts]);

  useEffect(() => {
    setActiveTab('posts');
    void loadProfileHeader();
  }, [loadProfileHeader]);

  useEffect(() => {
    void loadTabPosts(activeTab);
  }, [activeTab, loadTabPosts]);

  // Keep owner profile synced when AuthContext updates
  useEffect(() => {
    if (isOwner && ownProfile) {
      setProfileData(ownProfile);
    }
  }, [isOwner, ownProfile]);

  useEffect(() => {
    if (
      !commentCountDelta ||
      commentCountDelta.seq === lastCommentDeltaSeqRef.current
    ) {
      return;
    }
    lastCommentDeltaSeqRef.current = commentCountDelta.seq;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === commentCountDelta.postId
          ? {
              ...p,
              comments_count: Math.max(
                0,
                p.comments_count + commentCountDelta.delta
              ),
            }
          : p
      )
    );
  }, [commentCountDelta]);

  const handleToggleFollow = async () => {
    if (!targetUserId) return;
    if (!user) {
      onRequireAuth('follow players', async (authedUserId) => {
        await toggleFollowUser(authedUserId, targetUserId, false);
        void loadProfileHeader();
      });
      return;
    }
    if (isOwner || actionBusy) return;
    setActionBusy(true);
    try {
      const next = await toggleFollowUser(user.id, targetUserId, isFollowing);
      setIsFollowing(next);
      setStats((prev) => ({
        ...prev,
        followers_count: Math.max(0, prev.followers_count + (next ? 1 : -1)),
      }));
    } finally {
      setActionBusy(false);
    }
  };

  const handleFriendAction = async () => {
    if (!targetUserId) return;
    if (!user) {
      onRequireAuth('send friend requests', async (authedUserId) => {
        await sendFriendRequest(authedUserId, targetUserId);
        void loadProfileHeader();
      });
      return;
    }
    if (isOwner || actionBusy) return;
    setActionBusy(true);
    try {
      if (!friendship || friendship.status === 'declined') {
        const created = await sendFriendRequest(user.id, targetUserId);
        setFriendship(created);
      } else if (
        friendship.status === 'pending' &&
        friendship.addressee_id === user.id
      ) {
        await respondToFriendRequest(friendship.id, 'accepted');
        setFriendship({ ...friendship, status: 'accepted' });
      }
    } finally {
      setActionBusy(false);
    }
  };

  const openEditModal = () => {
    if (!profileData) return;
    setEditUsername(profileData.username);
    setEditBio(profileData.bio || '');
    setAvatarFile(null);
    setAvatarPreview(profileData.avatar_url);
    setEditError(null);
    setEditOpen(true);
  };

  const handleSelectAvatar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setEditError('Select an image file (JPEG, PNG, WebP, GIF).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setEditError('Avatar image must be 5 MB or smaller.');
      return;
    }
    setEditError(null);
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingProfile) return;
    setSavingProfile(true);
    setEditError(null);
    try {
      let nextAvatarUrl = profileData?.avatar_url ?? null;
      if (avatarFile) {
        nextAvatarUrl = await uploadAvatarImage(user.id, avatarFile);
      }

      const updated = await updateProfile(user.id, {
        username: editUsername,
        bio: editBio,
        avatar_url: nextAvatarUrl,
      });

      setProfileData(updated);
      await refreshProfile();
      setEditOpen(false);
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'Unable to save profile.'
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleToggleLike = useCallback(
    async (post: PostWithRelations) => {
      if (!user) {
        onRequireAuth('like posts', async (authedUserId) => {
          await togglePostLike(post.id, authedUserId, false);
          void loadTabPosts(activeTabRef.current);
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
                likes_count: Math.max(
                  0,
                  p.likes_count + (optimisticLiked ? 1 : -1)
                ),
              }
            : p
        )
      );
      try {
        await togglePostLike(post.id, user.id, post.is_liked);
      } catch {
        setPosts((prev) => prev.map((p) => (p.id === post.id ? post : p)));
      }
    },
    [user, onRequireAuth, loadTabPosts]
  );

  const handleToggleSave = useCallback(
    async (post: PostWithRelations) => {
      if (!user) {
        onRequireAuth('save posts', async (authedUserId) => {
          await toggleSavePost(post.id, authedUserId, false);
          void loadTabPosts(activeTabRef.current);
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
        setPosts((prev) => prev.map((p) => (p.id === post.id ? post : p)));
      }
    },
    [user, onRequireAuth, loadTabPosts]
  );

  const handleVotePoll = useCallback(
    async (postId: string, pollId: string, optionId: string) => {
      if (!user) {
        onRequireAuth('vote in polls', async (authedUserId) => {
          await voteOnPoll(pollId, optionId, authedUserId);
          void loadTabPosts(activeTabRef.current);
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
    [user, onRequireAuth, loadTabPosts]
  );

  const handleDeletePost = useCallback(async (postId: string) => {
    await deletePost(postId);
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    setStats((prev) => ({
      ...prev,
      posts_count: Math.max(0, prev.posts_count - 1),
    }));
  }, []);

  const mediaPosts = useMemo(
    () =>
      activeTab === 'posts'
        ? posts.filter((p) => Boolean(p.image_url))
        : [],
    [activeTab, posts]
  );

  const renderProfilePost = useCallback(
    (post: PostWithRelations, index: number) => (
      <PostCard
        post={post}
        currentUserId={user?.id ?? null}
        priority={index < 2}
        onOpenProfile={onOpenProfile}
        onToggleLike={handleToggleLike}
        onToggleSave={handleToggleSave}
        onOpenComments={onOpenComments}
        onVotePoll={handleVotePoll}
        onDeletePost={isOwner ? handleDeletePost : undefined}
      />
    ),
    [
      user?.id,
      onOpenProfile,
      handleToggleLike,
      handleToggleSave,
      onOpenComments,
      handleVotePoll,
      isOwner,
      handleDeletePost,
    ]
  );

  if (!targetUserId) {
    return (
      <div className="w-full flex-1 flex flex-col p-2.5 md:px-0 md:py-4">
        <div className="flex-1 flex flex-col items-center justify-center bg-white rounded-2xl border border-black/[0.06] p-8 text-center space-y-4">
          <Avatar name="Guest" size="xl" className="mx-auto" />
          <div className="space-y-1.5 max-w-xs mx-auto">
            <h1 className="font-display text-lg font-bold text-[#111827]">
              Your SOMPLAY Profile
            </h1>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              Log in or create an account to manage your profile, publish posts,
              and track your followers.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold transition-colors"
            >
              Log In
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('signup')}
              className="min-h-[42px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-[#111827] text-xs font-semibold transition-colors"
            >
              Create Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="w-full flex-1 flex flex-col p-2.5 md:px-0 md:py-4 space-y-4 animate-pulse">
        <div className="bg-white rounded-2xl border border-black/[0.06] p-5 space-y-4">
          <div className="flex items-center gap-4">
            <div className="w-20 h-20 rounded-full bg-[#E5E7EB]" />
            <div className="space-y-2 flex-1">
              <div className="h-5 w-32 bg-[#E5E7EB] rounded" />
              <div className="h-3.5 w-24 bg-[#F3F4F6] rounded" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error || !profileData) {
    return (
      <div className="w-full flex-1 flex flex-col p-2.5 md:px-0 md:py-4">
        <div className="flex-1 flex flex-col items-center justify-center bg-white rounded-2xl border border-black/[0.06] p-8 text-center space-y-3">
          <p className="text-sm text-[#D90429]">
            {error || 'Player profile not found.'}
          </p>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="px-4 py-2 rounded-xl bg-[#F3F4F6] text-sm font-medium text-[#111827]"
            >
              Go Back
            </button>
          )}
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: ProfileTab; label: string }> = [
    { id: 'posts', label: 'Posts' },
    { id: 'replies', label: 'Replies' },
    { id: 'likes', label: 'Likes' },
    ...(isOwner ? [{ id: 'saved' as const, label: 'Saved' }] : []),
  ];

  return (
    <div className="w-full flex-1 flex flex-col">
      {!isOwner && onBack && (
        <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-white border-b border-black/[0.06] px-2 h-12 flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#111827] hover:bg-[#F3F4F6]"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          <span className="font-display font-bold text-base text-[#111827] truncate">
            {profileData.username}
          </span>
        </div>
      )}

      <div className="bg-white border-b border-black/[0.06] px-4 sm:px-6 pt-5 pb-0">
        {/* Identity + Primary Action */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <Avatar
              src={profileData.avatar_url}
              name={profileData.username}
              size="xl"
            />
            <div className="min-w-0">
              <h1 className="font-display text-xl font-bold text-[#111827] truncate">
                {profileData.username}
              </h1>
              <p className="text-sm text-[#6B7280] truncate">
                @{profileData.username}
              </p>
            </div>
          </div>

          {isOwner ? (
            <button
              type="button"
              onClick={openEditModal}
              className="min-h-[40px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] shrink-0 transition-colors"
            >
              Edit Profile
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleToggleFollow()}
                className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 ${
                  isFollowing
                    ? 'bg-[#F3F4F6] text-[#111827] hover:bg-[#E5E7EB]'
                    : 'bg-[#D90429] text-white hover:bg-[#B80322]'
                }`}
              >
                {isFollowing ? 'Following' : 'Follow'}
              </button>
              <button
                type="button"
                onClick={() => void onStartMessage(profileData)}
                aria-label={`Message ${profileData.username}`}
                className="min-h-[40px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Message</span>
              </button>
            </div>
          )}
        </div>

        {/* Friend Status Action for non-owner */}
        {!isOwner && (
          <div className="mt-3">
            {friendship?.status === 'accepted' ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#374151]">
                <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                <span>Connected as friends</span>
              </span>
            ) : friendship?.status === 'pending' ? (
              friendship.addressee_id === user?.id ? (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleFriendAction()}
                  className="min-h-[36px] px-3.5 rounded-lg bg-[#111827] text-white text-xs font-semibold"
                >
                  Accept Friend Request
                </button>
              ) : (
                <span className="text-xs text-[#6B7280]">
                  Friend request sent
                </span>
              )
            ) : (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleFriendAction()}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#D90429] hover:underline"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add Friend</span>
              </button>
            )}
          </div>
        )}

        {/* Stats Row */}
        <div className="mt-5 grid grid-cols-3 text-center py-2">
          <div>
            <p className="font-display text-lg font-bold text-[#111827] tabular-nums">
              {formatCompactCount(stats.posts_count)}
            </p>
            <p className="text-xs text-[#6B7280]">Posts</p>
          </div>
          <div>
            <p className="font-display text-lg font-bold text-[#111827] tabular-nums">
              {formatCompactCount(stats.followers_count)}
            </p>
            <p className="text-xs text-[#6B7280]">Followers</p>
          </div>
          <div>
            <p className="font-display text-lg font-bold text-[#111827] tabular-nums">
              {formatCompactCount(stats.following_count)}
            </p>
            <p className="text-xs text-[#6B7280]">Following</p>
          </div>
        </div>

        {/* Short Biography */}
        {profileData.bio && (
          <p className="mt-2 pb-2 text-sm text-[#111827] leading-relaxed whitespace-pre-wrap">
            {profileData.bio}
          </p>
        )}

        {/* Profile Sub-Tabs */}
        <div className="mt-3 grid grid-cols-3 sm:flex sm:gap-8">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative py-3 text-sm text-center whitespace-nowrap transition-colors ${
                  active
                    ? 'font-display font-bold text-[#D90429]'
                    : 'font-medium text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#D90429] rounded-full" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Squad / Uploaded Images Grid on Posts Tab */}
      {activeTab === 'posts' && mediaPosts.length > 0 && (
        <div className="px-2.5 md:px-0 pt-3.5">
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl overflow-hidden">
            {mediaPosts.slice(0, 6).map((mediaPost) => (
              <div
                key={`grid-${mediaPost.id}`}
                className="aspect-square bg-[#E5E7EB] overflow-hidden"
              >
                <LazyImage
                  src={getFeedPostThumbnailUrl(mediaPost.image_url!)}
                  fallbackSrc={mediaPost.image_url!}
                  alt={`Squad or post image by ${profileData.username}`}
                  width={220}
                  height={220}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Profile Post Stream */}
      <div className="flex-1 flex flex-col px-2.5 md:px-0 py-3.5 space-y-3.5">
        {loadingPosts ? (
          <div className="space-y-3.5">
            {[0, 1].map((skeleton) => (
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
              </div>
            ))}
          </div>
        ) : posts.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center bg-white rounded-2xl border border-black/[0.06] p-8 text-center">
            <p className="text-sm text-[#6B7280]">
              {activeTab === 'posts'
                ? 'No posts published yet.'
                : activeTab === 'replies'
                  ? 'No post replies yet.'
                  : activeTab === 'likes'
                    ? 'No liked posts yet.'
                    : 'No saved posts yet.'}
            </p>
          </div>
        ) : (
          <>
            <VirtualizedFeedList
              items={posts}
              renderItem={renderProfilePost}
            />
            {hasMorePosts ? (
              <div ref={loadMoreSentinelRef} className="pt-1 flex flex-col items-center gap-2">
                {loadMoreError && (
                  <p className="text-xs text-[#B91C1C]">{loadMoreError}</p>
                )}
                <button
                  type="button"
                  onClick={() => void handleLoadMoreTabPosts()}
                  disabled={loadingMorePosts}
                  className="min-h-[42px] px-5 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] disabled:opacity-50 transition-colors"
                >
                  {loadingMorePosts
                    ? 'Loading...'
                    : loadMoreError
                      ? 'Retry loading more'
                      : 'Load more'}
                </button>
              </div>
            ) : (
              <p className="pt-2 pb-1 text-center text-xs text-[#9CA3AF]">
                End of posts
              </p>
            )}
          </>
        )}
      </div>

      {/* Edit Profile Modal */}
      {editOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end md:items-center justify-center"
          onClick={() => setEditOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Edit Profile"
        >
          <div
            className="w-full md:max-w-md bg-white rounded-t-3xl md:rounded-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#111827]">
                Edit Profile
              </h2>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveProfile(e)}
              className="space-y-4"
            >
              <div className="flex items-center gap-4">
                <Avatar
                  src={avatarPreview}
                  name={editUsername || 'Player'}
                  size="xl"
                />
                <div>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={handleSelectAvatar}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    className="min-h-[40px] px-4 rounded-xl border border-black/[0.12] bg-[#F8F9FA] hover:bg-[#F1F3F5] text-xs font-semibold text-[#111827] inline-flex items-center gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Change Photo</span>
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit-username"
                  className="block text-xs font-medium text-[#374151] mb-1.5"
                >
                  Username
                </label>
                <input
                  id="edit-username"
                  type="text"
                  required
                  minLength={3}
                  maxLength={30}
                  pattern="[A-Za-z0-9_]+"
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.1] text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-bio"
                  className="block text-xs font-medium text-[#374151] mb-1.5"
                >
                  Short Biography
                </label>
                <textarea
                  id="edit-bio"
                  rows={3}
                  maxLength={160}
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  placeholder="eFootball Player. Play. Connect. Grow."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-black/[0.1] text-sm text-[#111827] focus:outline-none focus:border-[#D90429] resize-none"
                />
              </div>

              {editError && (
                <p className="text-xs text-[#D90429]" role="alert">
                  {editError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditOpen(false)}
                  className="min-h-[42px] px-4 rounded-xl text-sm font-medium text-[#6B7280] hover:bg-[#F3F4F6]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold disabled:opacity-50"
                >
                  {savingProfile ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
