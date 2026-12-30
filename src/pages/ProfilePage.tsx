import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Camera,
  ChevronLeft,
  Heart,
  LayoutGrid,
  MessageCircle,
  Pencil,
  Play,
  Repeat2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { LazyImage } from '../components/LazyImage';
import { PostCard } from '../components/PostCard';
import { ProfileImageCropModal } from '../components/ProfileImageCropModal';
import { UsernameField } from '../components/UsernameField';
import { VerifiedBadge } from '../components/VerifiedBadge';
import { VirtualizedFeedList } from '../components/VirtualizedFeedList';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import { useUsernameAvailability } from '../hooks/useUsernameAvailability';
import { useUsersPresence } from '../hooks/useUsersPresence';
import { formatCompactCount } from '../lib/formatters';
import { getFeedPostThumbnailUrl } from '../lib/imageUtils';
import {
  focusFieldAndScroll,
  handleSequentialFieldKeyDown,
} from '../lib/mobileFormNavigation';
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
  getUserRepostedPostsPage,
  MissingBackendFeatureError,
  REPOST_BACKEND_AVAILABLE,
  togglePostLike,
  togglePostRepost,
  toggleSavePost,
  voteOnPoll,
  type PostCursor,
  type PostsPageResult,
} from '../services/posts';
import {
  formatProfileError,
  getProfileById,
  getProfileStats,
  isDatabaseUniqueViolation,
  updateProfile,
  UsernameTakenError,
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

type ProfileTab = 'posts' | 'reposts' | 'likes' | 'saved';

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
  const { user, profile: ownProfile, isAdmin, refreshProfile } = useAuth();
  const { t } = useCustomerI18n();
  const isOwner = Boolean(user && targetUserId && user.id === targetUserId);

  const [profileData, setProfileData] = useState<Profile | null>(null);
  const presenceUserIds = useMemo(
    () => (profileData?.id ? [profileData.id] : []),
    [profileData?.id]
  );
  const { isOnline } = useUsersPresence(presenceUserIds, {
    enabled: Boolean(user && profileData?.id),
  });
  const profileIsOnline = profileData ? isOnline(profileData.id) : false;
  const [stats, setStats] = useState<ProfileStats>({
    posts_count: 0,
    followers_count: 0,
    following_count: 0,
  });
  const [activeTab, setActiveTab] = useState<ProfileTab>('posts');
  const [posts, setPosts] = useState<PostWithRelations[]>([]);
  const postsRef = useRef<PostWithRelations[]>(posts);
  postsRef.current = posts;
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [friendship, setFriendship] = useState<FriendshipRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [repostFeedbackByPostId, setRepostFeedbackByPostId] = useState<
    Record<string, string>
  >({});

  // Edit profile modal state
  const [editOpen, setEditOpen] = useState(false);
  const [editFullName, setEditFullName] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [editBio, setEditBio] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [cropSession, setCropSession] = useState<{
    open: boolean;
    file: File | null;
  }>({ open: false, file: null });
  const [savingProfile, setSavingProfile] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const editFullNameRef = useRef<HTMLInputElement | null>(null);
  const editUsernameRef = useRef<HTMLInputElement | null>(null);
  const editBioRef = useRef<HTMLTextAreaElement | null>(null);
  const uploadedAvatarCacheRef = useRef<{ file: File; url: string } | null>(
    null
  );
  const blobUrlsRef = useRef<string[]>([]);

  const editUsernameCheck = useUsernameAvailability({
    value: editUsername,
    displayName: editFullName,
    excludeUserId: user?.id ?? null,
    initialUsername: profileData?.username ?? null,
    enabled: editOpen,
  });
  const lastCommentDeltaSeqRef = useRef(0);
  const paginationCursorRef = useRef<PostCursor | null>(null);
  const postsRequestSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const PROFILE_PAGE_SIZE = 12;

  const registerBlobUrl = useCallback((url: string) => {
    if (url.startsWith('blob:')) {
      blobUrlsRef.current.push(url);
    }
  }, []);

  const revokeTempBlobUrls = useCallback(() => {
    for (const url of blobUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    blobUrlsRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      revokeTempBlobUrls();
    };
  }, [revokeTempBlobUrls]);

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
        err instanceof Error ? err.message : t('profileLoadFailed')
      );
    } finally {
      setLoading(false);
    }
  }, [targetUserId, user, isOwner, t]);

  const loadTabPosts = useCallback(
    async (tab: ProfileTab) => {
      const requestSeq = ++postsRequestSeqRef.current;
      paginationCursorRef.current = null;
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
        } else if (tab === 'reposts') {
          result = await getUserRepostedPostsPage(targetUserId, viewerId, {
            limit: PROFILE_PAGE_SIZE,
          });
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
        paginationCursorRef.current = result.nextCursor ?? null;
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
      !paginationCursorRef.current ||
      !targetUserId ||
      !isSupabaseConfigured
    ) {
      return;
    }
    const requestSeq = postsRequestSeqRef.current;
    const viewerId = user?.id ?? null;
    const cursor = paginationCursorRef.current;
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
      } else if (activeTab === 'reposts') {
        result = await getUserRepostedPostsPage(targetUserId, viewerId, {
          limit: PROFILE_PAGE_SIZE,
          cursor,
        });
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
      paginationCursorRef.current = result.nextCursor ?? null;
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const appended = result.posts.filter((p) => !seen.has(p.id));
        return [...prev, ...appended];
      });
      setHasMorePosts(result.hasMore);
    } catch {
      if (requestSeq === postsRequestSeqRef.current) {
        setLoadMoreError(t('homeFeedLoadMoreFailed'));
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
    t,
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
    setRepostFeedbackByPostId({});
    void loadProfileHeader();
  }, [loadProfileHeader]);

  useEffect(() => {
    if (!REPOST_BACKEND_AVAILABLE && activeTab === 'reposts') {
      setActiveTab('posts');
      return;
    }
    void loadTabPosts(activeTab);
  }, [activeTab, loadTabPosts]);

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
      onRequireAuth(t('authReasonFollow'), async (authedUserId) => {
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
      onRequireAuth(t('authReasonSendFriendRequest'), async (authedUserId) => {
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

  const closeEditModal = useCallback(() => {
    setCropSession({ open: false, file: null });
    setEditOpen(false);
    revokeTempBlobUrls();
  }, [revokeTempBlobUrls]);

  const openEditModal = () => {
    if (!profileData) return;
    revokeTempBlobUrls();
    uploadedAvatarCacheRef.current = null;
    setEditFullName(profileData.full_name || '');
    setEditUsername(profileData.username);
    setEditBio(profileData.bio || '');
    setAvatarFile(null);
    setAvatarPreview(profileData.avatar_url);
    setCropSession({ open: false, file: null });
    setEditError(null);
    setEditOpen(true);
  };

  const handleSelectAvatar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setEditError(t('completeProfileAvatarInvalidType'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setEditError(t('completeProfileAvatarTooLarge'));
      return;
    }
    setEditError(null);
    setCropSession({ open: true, file });
  };

  const handleConfirmCrop = (result: {
    croppedFile: File;
    previewUrl: string;
  }) => {
    registerBlobUrl(result.previewUrl);
    uploadedAvatarCacheRef.current = null;
    setAvatarFile(result.croppedFile);
    setAvatarPreview(result.previewUrl);
    setCropSession({ open: false, file: null });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingProfile) return;

    setEditError(null);

    const trimmedFullName = editFullName.trim();
    if (!trimmedFullName) {
      setEditError(t('profileEditNameRequired'));
      focusFieldAndScroll(editFullNameRef.current);
      return;
    }

    const verified = await editUsernameCheck.verifyBeforeSubmit();
    if (!verified.ok) {
      focusFieldAndScroll(editUsernameRef.current);
      return;
    }

    setSavingProfile(true);
    try {
      let nextAvatarUrl = profileData?.avatar_url ?? null;
      if (avatarFile) {
        if (uploadedAvatarCacheRef.current?.file === avatarFile) {
          nextAvatarUrl = uploadedAvatarCacheRef.current.url;
        } else {
          nextAvatarUrl = await uploadAvatarImage(user.id, avatarFile);
          uploadedAvatarCacheRef.current = {
            file: avatarFile,
            url: nextAvatarUrl,
          };
        }
      }

      const updated = await updateProfile(user.id, {
        full_name: trimmedFullName,
        username: verified.normalized,
        bio: editBio,
        avatar_url: nextAvatarUrl,
      });

      setProfileData(updated);
      await refreshProfile();
      closeEditModal();
    } catch (err) {
      if (err instanceof UsernameTakenError || isDatabaseUniqueViolation(err)) {
        await editUsernameCheck.markTakenFromServerRace(verified.normalized);
        focusFieldAndScroll(editUsernameRef.current);
      } else {
        setEditError(
          formatProfileError(err, t('profileEditSaveFailed'))
        );
        focusFieldAndScroll(editUsernameRef.current);
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleToggleLike = useCallback(
    async (post: PostWithRelations) => {
      if (!user) {
        onRequireAuth(t('authReasonLikePost'), async (authedUserId) => {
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
    [user, onRequireAuth, loadTabPosts, t]
  );

  const handleToggleSave = useCallback(
    async (post: PostWithRelations) => {
      if (!user) {
        onRequireAuth(t('authReasonSavePost'), async (authedUserId) => {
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
    [user, onRequireAuth, loadTabPosts, t]
  );

  const handleToggleRepost = useCallback(
    async (post: PostWithRelations) => {
      if (!user) {
        onRequireAuth(t('authReasonRepost'));
        return;
      }
      try {
        const nextReposted = await togglePostRepost({
          postId: post.id,
          userId: user.id,
          authorId: post.author_id,
          currentlyReposted: Boolean(post.is_reposted),
        });
        setPosts((prev) =>
          prev.map((p) =>
            p.id === post.id
              ? {
                  ...p,
                  is_reposted: nextReposted,
                  reposts_count: Math.max(
                    0,
                    (p.reposts_count ?? 0) + (nextReposted ? 1 : -1)
                  ),
                }
              : p
          )
        );
      } catch (err) {
        const message =
          err instanceof MissingBackendFeatureError || err instanceof Error
            ? err.message
            : t('profileRepostFailed');
        setRepostFeedbackByPostId((prev) => ({
          ...prev,
          [post.id]: message,
        }));
      }
    },
    [user, onRequireAuth, t]
  );

  const handleVotePoll = useCallback(
    async (postId: string, pollId: string, optionId: string) => {
      if (!user) {
        onRequireAuth(t('authReasonVotePoll'), async (authedUserId) => {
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
    [user, onRequireAuth, loadTabPosts, t]
  );

  const handleDeletePost = useCallback(
    async (postId: string) => {
      const targetPost = postsRef.current.find((p) => p.id === postId);
      await deletePost(postId, { imageUrl: targetPost?.image_url ?? null });
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      if (!targetPost || targetPost.author_id === targetUserId) {
        setStats((prev) => ({
          ...prev,
          posts_count: Math.max(0, prev.posts_count - 1),
        }));
      }
    },
    [targetUserId]
  );

  const mediaPosts = useMemo(
    () =>
      activeTab === 'posts'
        ? posts.filter(
            (p) =>
              Boolean(p.image_url) ||
              Boolean(p.video_url) ||
              p.post_type === 'video'
          )
        : [],
    [activeTab, posts]
  );

  const renderProfilePost = useCallback(
    (post: PostWithRelations, index: number) => (
      <PostCard
        post={post}
        currentUserId={user?.id ?? null}
        isAdmin={isAdmin}
        priority={index < 2}
        onOpenProfile={onOpenProfile}
        onToggleLike={handleToggleLike}
        onToggleSave={handleToggleSave}
        onToggleRepost={REPOST_BACKEND_AVAILABLE ? handleToggleRepost : undefined}
        repostFeedback={
          REPOST_BACKEND_AVAILABLE ? (repostFeedbackByPostId[post.id] ?? null) : null
        }
        onOpenComments={onOpenComments}
        onVotePoll={handleVotePoll}
        onDeletePost={isOwner || isAdmin ? handleDeletePost : undefined}
      />
    ),
    [
      user?.id,
      isAdmin,
      onOpenProfile,
      handleToggleLike,
      handleToggleSave,
      handleToggleRepost,
      repostFeedbackByPostId,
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
              {t('profileGuestDesc')}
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
      <div className="w-full flex-1 flex flex-col md:py-4 space-y-4 animate-pulse">
        <div className="bg-white md:rounded-2xl border-b md:border border-black/[0.06] overflow-hidden p-4 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-2 pt-1">
              <div className="h-5 w-36 bg-[#E5E7EB] rounded" />
              <div className="h-3.5 w-24 bg-[#F3F4F6] rounded" />
            </div>
            <div className="w-20 h-20 rounded-full bg-[#E5E7EB] shrink-0" />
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
            {error || t('profileNotFound')}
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

  const displayName = profileData.full_name?.trim() || profileData.username;

  const tabs: Array<{
    id: ProfileTab;
    label: string;
    icon: typeof LayoutGrid;
  }> = [
    { id: 'posts', label: 'Posts', icon: LayoutGrid },
    ...(REPOST_BACKEND_AVAILABLE
      ? [{ id: 'reposts' as const, label: 'Reposts', icon: Repeat2 }]
      : []),
    { id: 'likes', label: 'Likes', icon: Heart },
    ...(isOwner ? [{ id: 'saved' as const, label: 'Saved', icon: Bookmark }] : []),
  ];

  return (
    <div className="w-full flex-1 flex flex-col">
      {!isOwner && onBack && (
        <div className="sticky top-14 md:top-0 z-20 bg-white/95 backdrop-blur-sm border-b border-black/[0.06] px-2.5 sm:px-4 h-12 flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full hover:bg-[#F3F4F6] text-[#111827] shrink-0"
            aria-label="Go back"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-display font-bold text-sm text-[#111827] truncate">
              {displayName}
            </span>
            <VerifiedBadge isVerified={profileData.is_verified} size="sm" />
          </div>
        </div>
      )}

      <div className="bg-white md:rounded-2xl border-b md:border border-black/[0.06] overflow-hidden md:mt-3">
        {/* Profile Identity, Avatar, Stats, Bio & Section Icons */}
        <div className="px-3.5 min-[360px]:px-4 sm:px-6 pt-4 sm:pt-5 pb-0">
          {/* Identity Row + Circular Profile Picture */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              {isOwner && (
                <button
                  type="button"
                  onClick={openEditModal}
                  aria-label="Edit Profile"
                  className="inline-flex items-center gap-1.5 min-h-[28px] px-2.5 rounded-full border border-black/[0.1] bg-[#F8F9FA] hover:bg-[#F1F3F5] text-[11px] font-semibold text-[#111827] transition-colors"
                >
                  <Pencil className="w-3 h-3 text-[#111827]" strokeWidth={2.2} />
                  <span>Edit Profile</span>
                </button>
              )}

              <h1 className="font-display text-lg sm:text-xl font-extrabold text-[#111827] leading-tight flex items-center gap-1.5 min-w-0">
                <span className="truncate">{displayName}</span>
                <VerifiedBadge isVerified={profileData.is_verified} size="md" />
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                <p className="text-xs sm:text-sm text-[#6B7280] truncate">
                  @{profileData.username}
                </p>
                {user && (
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs shrink-0 ${
                      profileIsOnline
                        ? 'text-emerald-700 font-medium'
                        : 'text-[#6B7280]'
                    }`}
                  >
                    <span className="text-[#D1D5DB]" aria-hidden="true">
                      &middot;
                    </span>
                    <span>{profileIsOnline ? 'Online' : 'Offline'}</span>
                  </span>
                )}
              </div>
            </div>

            <Avatar
              src={profileData.avatar_url}
              name={displayName}
              size="xl"
              isOnline={profileIsOnline}
              className="sm:w-24 sm:h-24 shrink-0"
            />
          </div>

          {/* Non-owner Action Controls */}
          {!isOwner && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleToggleFollow()}
                className={`min-h-[38px] px-4 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 ${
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
                className="min-h-[38px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Message</span>
              </button>
              {(!friendship || friendship.status === 'declined') && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleFriendAction()}
                  className="min-h-[38px] px-3.5 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add Friend</span>
                </button>
              )}
              {friendship?.status === 'accepted' && (
                <span className="min-h-[38px] px-3.5 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold inline-flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Friends</span>
                </span>
              )}
              {friendship?.status === 'pending' &&
                (friendship.addressee_id === user?.id ? (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleFriendAction()}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#111827] text-white text-xs font-semibold"
                  >
                    Accept Friend Request
                  </button>
                ) : (
                  <span className="text-xs text-[#6B7280]">
                    {t('profileFriendRequestSent')}
                  </span>
                ))}
            </div>
          )}

          {/* Stats Row */}
          <div className="mt-4 grid grid-cols-3 text-center py-2">
            <div>
              <p className="font-display text-base sm:text-lg font-bold text-[#111827] tabular-nums">
                {formatCompactCount(stats.following_count)}
              </p>
              <p className="text-xs text-[#6B7280]">Following</p>
            </div>
            <div>
              <p className="font-display text-base sm:text-lg font-bold text-[#111827] tabular-nums">
                {formatCompactCount(stats.followers_count)}
              </p>
              <p className="text-xs text-[#6B7280]">Followers</p>
            </div>
            <div>
              <p className="font-display text-base sm:text-lg font-bold text-[#111827] tabular-nums">
                {formatCompactCount(stats.posts_count)}
              </p>
              <p className="text-xs text-[#6B7280]">Posts</p>
            </div>
          </div>

          {/* User Bio */}
          {profileData.bio && (
            <p className="mt-1.5 pb-2 text-sm text-[#111827] leading-relaxed whitespace-pre-wrap break-words">
              {profileData.bio}
            </p>
          )}

          <div
            role="tablist"
            aria-label="Profile sections"
            className={`mt-2 grid ${
              tabs.length === 4
                ? 'grid-cols-4'
                : tabs.length === 3
                  ? 'grid-cols-3'
                  : 'grid-cols-2'
            } border-t border-black/[0.05]`}
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={tab.label}
                  title={tab.label}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative min-h-[46px] flex items-center justify-center transition-colors ${
                    active
                      ? 'text-[#111827]'
                      : 'text-[#9CA3AF] hover:text-[#374151]'
                  }`}
                >
                  <Icon
                    className="w-5 h-5"
                    strokeWidth={active ? 2.3 : 1.9}
                    fill={
                      active && (tab.id === 'likes' || tab.id === 'saved')
                        ? 'currentColor'
                        : 'none'
                    }
                  />
                  {active && (
                    <span className="absolute bottom-0 left-4 right-4 sm:left-8 sm:right-8 h-[2.5px] bg-[#D90429] rounded-full" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Preserved 3-Column Post Grid with Video View-Count Overlays */}
      {activeTab === 'posts' && mediaPosts.length > 0 && (
        <div className="px-2.5 md:px-0 pt-3.5">
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl overflow-hidden">
            {mediaPosts.slice(0, 6).map((mediaPost) => {
              const isVideoPost =
                mediaPost.post_type === 'video' || Boolean(mediaPost.video_url);
              const thumbSrc = mediaPost.image_url
                ? getFeedPostThumbnailUrl(mediaPost.image_url)
                : null;
              return (
                <button
                  key={`grid-${mediaPost.id}`}
                  type="button"
                  onClick={() => {
                    const target = document.getElementById(
                      `profile-post-${mediaPost.id}`
                    );
                    target?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'center',
                    });
                  }}
                  aria-label={
                    isVideoPost
                      ? `View video post (${formatCompactCount(
                          mediaPost.views_count ?? 0
                        )} views)`
                      : `View post by ${profileData.username}`
                  }
                  className="group relative aspect-square bg-[#E5E7EB] overflow-hidden text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429]"
                >
                  {thumbSrc ? (
                    <LazyImage
                      src={thumbSrc}
                      fallbackSrc={mediaPost.image_url!}
                      alt={`Post media by ${profileData.username}`}
                      width={220}
                      height={220}
                    />
                  ) : mediaPost.video_url ? (
                    <video
                      src={mediaPost.video_url}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                  ) : null}

                  {isVideoPost && (
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2 pt-5 pb-1.5 flex items-center gap-1 text-white">
                      <Play className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                      <span className="text-[11px] font-semibold tabular-nums leading-none drop-shadow-sm">
                        {formatCompactCount(mediaPost.views_count ?? 0)}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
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
          <div className="flex-1 flex flex-col items-center justify-center bg-white rounded-2xl border border-black/[0.06] p-8 text-center space-y-2">
            {activeTab === 'reposts' && (
              <Repeat2 className="w-6 h-6 text-[#9CA3AF]" strokeWidth={1.8} />
            )}
            <p className="text-sm font-medium text-[#374151]">
              {activeTab === 'posts'
                ? t('profilePostsEmpty')
                : activeTab === 'reposts'
                  ? t('profileRepostsEmpty')
                  : activeTab === 'likes'
                    ? t('profileLikesEmpty')
                    : t('profileSavedEmpty')}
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
                {t('profileEndOfPosts')}
              </p>
            )}
          </>
        )}
      </div>

      {/* Edit Profile Modal */}
      {editOpen && (
        <div
          className="fixed vv-overlay z-50 bg-black/45 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
          onClick={closeEditModal}
          role="dialog"
          aria-modal="true"
          aria-label="Edit Profile"
        >
          <div
            className="w-full md:max-w-md vv-modal-max-h overflow-y-auto overscroll-contain bg-white rounded-t-3xl md:rounded-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#111827]">
                Edit Profile
              </h2>
              <button
                type="button"
                onClick={closeEditModal}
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
              {/* Profile Picture Picker + Fixed Circular Crop */}
              <div className="flex items-center gap-4">
                <Avatar
                  src={avatarPreview}
                  name={editFullName || editUsername || 'Player'}
                  size="xl"
                />
                <div className="space-y-1">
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
                    <span>{avatarPreview ? 'Change Photo' : 'Upload Photo'}</span>
                  </button>
                  <p className="text-[11px] text-[#6B7280]">
                    {t('profileEditCropHint')}
                  </p>
                </div>
              </div>

              <div>
                <label
                  htmlFor="edit-fullname"
                  className="block text-xs font-medium text-[#374151] mb-1.5"
                >
                  Display Name <span className="text-[#D90429]">*</span>
                </label>
                <input
                  ref={editFullNameRef}
                  id="edit-fullname"
                  type="text"
                  required
                  maxLength={50}
                  enterKeyHint="next"
                  value={editFullName}
                  onChange={(e) => {
                    setEditFullName(e.target.value);
                    if (editError) setEditError(null);
                  }}
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      nextTarget: editUsernameRef.current,
                    })
                  }
                  placeholder={t('profileEditNamePlaceholder')}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.1] text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                />
              </div>

              <UsernameField
                id="edit-username"
                inputRef={editUsernameRef}
                value={editUsername}
                onChange={(nextVal) => {
                  setEditUsername(nextVal);
                  if (editError) setEditError(null);
                }}
                onSelectSuggestion={(suggested) => {
                  setEditError(null);
                  setEditUsername(suggested);
                }}
                status={editUsernameCheck.status}
                message={editUsernameCheck.message}
                suggestions={editUsernameCheck.suggestions}
                loadingSuggestions={editUsernameCheck.loadingSuggestions}
                onRetryCheck={editUsernameCheck.retry}
                disabled={savingProfile}
                enterKeyHint="next"
                onKeyDown={(e) =>
                  handleSequentialFieldKeyDown(e, {
                    nextTarget: editBioRef.current,
                  })
                }
              />

              <div>
                <label
                  htmlFor="edit-bio"
                  className="block text-xs font-medium text-[#374151] mb-1.5"
                >
                  Short Biography
                </label>
                <textarea
                  ref={editBioRef}
                  id="edit-bio"
                  rows={3}
                  maxLength={160}
                  enterKeyHint="done"
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  placeholder={t('profileEditBioPlaceholder')}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-black/[0.1] text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#D90429] resize-none"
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
                  onClick={closeEditModal}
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

      {/* Circular Avatar Crop Modal */}
      <ProfileImageCropModal
        open={cropSession.open}
        sourceFile={cropSession.file}
        onCancel={() => setCropSession({ open: false, file: null })}
        onConfirm={handleConfirmCrop}
      />
    </div>
  );
}
