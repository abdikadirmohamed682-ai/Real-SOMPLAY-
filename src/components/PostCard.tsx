import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  Check,
  Forward,
  Heart,
  ImageOff,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Repeat2,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useCustomerI18n } from '../context/LanguageContext';
import { formatCompactCount, formatRelativeTime } from '../lib/formatters';
import { getFeedPostThumbnailUrl } from '../lib/imageUtils';
import type { PostWithRelations } from '../types/database';
import { Avatar } from './Avatar';
import { LazyImage } from './LazyImage';
import { VerifiedBadge } from './VerifiedBadge';

interface PostCardProps {
  post: PostWithRelations;
  currentUserId: string | null;
  isAdmin?: boolean;
  priority?: boolean;
  onOpenProfile: (userId: string) => void;
  onToggleLike: (post: PostWithRelations) => Promise<void>;
  onToggleSave: (post: PostWithRelations) => Promise<void>;
  onOpenComments: (post: PostWithRelations) => void;
  onVotePoll: (postId: string, pollId: string, optionId: string) => Promise<void>;
  onDeletePost?: (postId: string) => Promise<void>;
  onToggleRepost?: (post: PostWithRelations) => Promise<void> | void;
  repostFeedback?: string | null;
}

export const PostCard = memo(function PostCard({
  post,
  currentUserId,
  isAdmin = false,
  priority = false,
  onOpenProfile,
  onToggleLike,
  onToggleSave,
  onOpenComments,
  onVotePoll,
  onDeletePost,
  onToggleRepost,
  repostFeedback = null,
}: PostCardProps) {
  const { t } = useCustomerI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [viewerImageUrl, setViewerImageUrl] = useState<string | null>(null);
  const [votingOptionId, setVotingOptionId] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleCloseViewer = useCallback(() => {
    setViewerImageUrl(null);
  }, []);

  const feedImageUrl = useMemo(
    () => (post.image_url ? getFeedPostThumbnailUrl(post.image_url) : null),
    [post.image_url]
  );

  const isOwner = Boolean(currentUserId && post.author_id === currentUserId);
  const canDelete = Boolean((isOwner || isAdmin) && onDeletePost);
  const authorDisplayName =
    post.author.full_name?.trim() || post.author.username;

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/?post=${post.id}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${post.author.username} on SOMPLAY`,
          text: post.content ?? 'View post on SOMPLAY',
          url: shareUrl,
        });
        return;
      } catch {
        // User cancelled or native share unavailable; fall back to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleVote = async (optionId: string) => {
    if (!post.poll || post.poll.user_voted_option_id || votingOptionId) return;
    setVotingOptionId(optionId);
    try {
      await onVotePoll(post.id, post.poll.id, optionId);
    } finally {
      setVotingOptionId(null);
    }
  };

  const handleRequestDelete = () => {
    if (!canDelete || deleting) return;
    setMenuOpen(false);
    setDeleteError(null);
    setConfirmDeleteOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!onDeletePost || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDeletePost(post.id);
      setConfirmDeleteOpen(false);
    } catch (err) {
      setDeleteError(
        err instanceof Error && err.message.trim()
          ? err.message
          : t('postDeleteFailed')
      );
    } finally {
      setDeleting(false);
    }
  };

  useEffect(() => {
    if (!confirmDeleteOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) {
        e.stopPropagation();
        setConfirmDeleteOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmDeleteOpen, deleting]);

  const highestVotes = useMemo(
    () =>
      post.poll
        ? Math.max(...post.poll.options.map((o) => o.votes_count), 0)
        : 0,
    [post.poll]
  );

  return (
    <>
      <article
        id={`profile-post-${post.id}`}
        className="bg-white rounded-2xl border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.03)] p-4 sm:p-5"
      >
        {post.reposted_by && (
          <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-[#6B7280]">
            <Repeat2 className="w-3.5 h-3.5 shrink-0 text-[#D90429]" />
            <span className="truncate">
              {t('postRepostedBy', {
                name:
                  post.reposted_by.full_name?.trim() ||
                  post.reposted_by.username,
              })}
            </span>
          </div>
        )}

        {/* Post Header */}
        <div className="flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={() => onOpenProfile(post.author.id)}
            className="flex items-center gap-3 min-w-0 text-left group"
          >
            <Avatar
              src={post.author.avatar_url}
              name={authorDisplayName}
              size="md"
            />
            <div className="min-w-0">
              <p className="font-display font-bold text-[15px] text-[#111827] flex items-center gap-1 min-w-0">
                <span className="truncate group-hover:underline">
                  {authorDisplayName}
                </span>
                <VerifiedBadge isVerified={post.author.is_verified} size="sm" />
              </p>
              <p className="text-xs text-[#6B7280] flex items-center gap-1.5 tabular-nums">
                <span>{formatRelativeTime(post.created_at)}</span>
                <span aria-hidden="true">·</span>
                <span>{post.category || 'eFootball'}</span>
              </p>
            </div>
          </button>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Post options"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>

            {menuOpen && (
              <>
                <div
                  className="fixed inset-0 z-10"
                  onClick={() => setMenuOpen(false)}
                />
                <div className="absolute right-0 top-10 z-20 w-44 rounded-xl bg-white border border-black/[0.08] shadow-lg py-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenProfile(post.author.id);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-sm text-[#111827] hover:bg-[#F3F4F6] flex items-center gap-2.5"
                  >
                    <User className="w-4 h-4 text-[#6B7280]" />
                    <span>View profile</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void handleShare();
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-sm text-[#111827] hover:bg-[#F3F4F6] flex items-center gap-2.5"
                  >
                    <Link2 className="w-4 h-4 text-[#6B7280]" />
                    <span>Copy link</span>
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={handleRequestDelete}
                      className="w-full px-3.5 py-2.5 text-left text-sm text-[#D90429] hover:bg-red-50 flex items-center gap-2.5 disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Delete post</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Post Body Text */}
        {post.content && (
          <p className="mt-3 text-[15px] leading-relaxed text-[#111827] whitespace-pre-wrap break-words">
            {post.content}
          </p>
        )}

        {/* Post Video (when backend video_url is present) */}
        {post.video_url ? (
          <div className="mt-3 w-full max-w-[380px] aspect-square rounded-xl overflow-hidden bg-black border border-black/[0.06]">
            <video
              src={post.video_url}
              poster={feedImageUrl ?? undefined}
              controls
              playsInline
              preload="metadata"
              className="w-full h-full object-cover"
            />
          </div>
        ) : (
          /* Post Image */
          post.image_url &&
          feedImageUrl && (
            <div className="mt-3 w-full max-w-[380px] aspect-square rounded-xl overflow-hidden bg-[#F3F4F6] border border-black/[0.06]">
              {imageError ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#6B7280]">
                  <ImageOff className="w-6 h-6" />
                  <span className="text-xs">{t('postImageUnavailable')}</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setViewerImageUrl(post.image_url)}
                  className="block w-full h-full focus-visible:outline-none cursor-zoom-in"
                  aria-label="Expand post image"
                >
                  <LazyImage
                    src={feedImageUrl}
                    fallbackSrc={post.image_url}
                    alt={`Post media by ${post.author.username}`}
                    eager={priority}
                    width={380}
                    height={380}
                    onFatalError={() => setImageError(true)}
                  />
                </button>
              )}
            </div>
          )
        )}

        {/* Poll */}
        {post.poll && (
          <div className="mt-3 space-y-2.5">
            {post.poll.question && (
              <p className="text-[15px] font-medium text-[#111827]">
                {post.poll.question}
              </p>
            )}

            <div className="space-y-2">
              {post.poll.options.map((option) => {
                const total = post.poll!.total_votes;
                const isGuest = !currentUserId;
                const hasVoted = Boolean(post.poll!.user_voted_option_id);
                const showResults = hasVoted || isGuest;
                const isSelected = post.poll!.user_voted_option_id === option.id;
                const pct =
                  total > 0 ? Math.round((option.votes_count / total) * 100) : 0;
                const isLeading =
                  showResults &&
                  option.votes_count > 0 &&
                  option.votes_count === highestVotes;

                if (!showResults) {
                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={Boolean(votingOptionId)}
                      onClick={() => void handleVote(option.id)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F3F4F6] hover:bg-[#E5E7EB] border border-transparent hover:border-[#D90429]/30 text-left text-sm font-medium text-[#111827] flex items-center justify-between transition-colors disabled:opacity-60"
                    >
                      <span className="truncate">{option.label}</span>
                      {votingOptionId === option.id && (
                        <span className="text-xs text-[#6B7280] ml-2">
                          Voting...
                        </span>
                      )}
                    </button>
                  );
                }

                if (isGuest) {
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => void handleVote(option.id)}
                      className="w-full min-h-[44px] px-3 sm:px-3.5 py-2.5 rounded-xl bg-[#F3F4F6] hover:bg-[#E5E7EB] flex items-center gap-2 sm:gap-3 text-left transition-colors"
                    >
                      <span className="text-sm font-medium text-[#111827] min-w-[60px] max-w-[115px] sm:min-w-[72px] sm:max-w-[140px] truncate">
                        {option.label}
                      </span>

                      <div className="flex-1 h-2.5 rounded-full bg-[#E5E7EB] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            isLeading ? 'bg-[#D90429]' : 'bg-[#9CA3AF]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      <span className="text-xs font-semibold text-[#111827] tabular-nums w-10 text-right shrink-0">
                        {pct}%
                      </span>
                    </button>
                  );
                }

                return (
                  <div
                    key={option.id}
                    className={`w-full min-h-[44px] px-3 sm:px-3.5 py-2.5 rounded-xl bg-[#F3F4F6] flex items-center gap-2 sm:gap-3 ${
                      isSelected ? 'ring-1 ring-[#D90429]/40' : ''
                    }`}
                  >
                    <span className="text-sm font-medium text-[#111827] min-w-[60px] max-w-[115px] sm:min-w-[72px] sm:max-w-[140px] truncate flex items-center gap-1.5">
                      {isSelected && (
                        <Check className="w-3.5 h-3.5 text-[#D90429] shrink-0" />
                      )}
                      <span className="truncate">{option.label}</span>
                    </span>

                    <div className="flex-1 h-2.5 rounded-full bg-[#E5E7EB] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isSelected || isLeading
                            ? 'bg-[#D90429]'
                            : 'bg-[#9CA3AF]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <span className="text-xs font-semibold text-[#111827] tabular-nums w-10 text-right shrink-0">
                      {pct}%
                    </span>
                  </div>
                );
              })}
            </div>

            <p className="text-xs text-[#6B7280] tabular-nums">
              {post.poll.total_votes}{' '}
              {post.poll.total_votes === 1 ? 'vote' : 'votes'}
              {!currentUserId
                ? ` · ${t('postPollLoginHint')}`
                : !post.poll.user_voted_option_id
                  ? ` · ${t('postPollTapHint')}`
                  : ''}
            </p>
          </div>
        )}

        {/* Action Bar */}
        <div className="mt-3.5 pt-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3.5 sm:gap-5">
            <button
              type="button"
              onClick={() => void onToggleLike(post)}
              aria-label={post.is_liked ? 'Unlike post' : 'Like post'}
              className={`min-h-[40px] flex items-center gap-1.5 text-sm font-medium transition-colors ${
                post.is_liked
                  ? 'text-[#D90429]'
                  : 'text-[#374151] hover:text-[#D90429]'
              }`}
            >
              <Heart
                className="w-5 h-5"
                strokeWidth={1.9}
                fill={post.is_liked ? '#D90429' : 'none'}
              />
              <span className="tabular-nums">
                {formatCompactCount(post.likes_count)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onOpenComments(post)}
              aria-label="Open comments"
              className="min-h-[40px] flex items-center gap-1.5 text-sm font-medium text-[#374151] hover:text-[#111827] transition-colors"
            >
              <MessageCircle className="w-5 h-5" strokeWidth={1.9} />
              <span className="tabular-nums">
                {formatCompactCount(post.comments_count)}
              </span>
            </button>

            {onToggleRepost && (
              <button
                type="button"
                disabled={isOwner}
                onClick={() => void onToggleRepost(post)}
                aria-label={
                  isOwner
                    ? 'You can only repost posts from other users'
                    : post.is_reposted
                      ? 'Undo repost'
                      : 'Repost'
                }
                aria-pressed={Boolean(post.is_reposted)}
                title={
                  isOwner
                    ? 'You can only repost posts published by other users'
                    : post.is_reposted
                      ? 'Undo repost'
                      : 'Repost'
                }
                className={`min-h-[40px] flex items-center gap-1.5 text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                  post.is_reposted
                    ? 'text-[#D90429]'
                    : 'text-[#374151] hover:text-[#D90429]'
                }`}
              >
                <Repeat2 className="w-5 h-5" strokeWidth={1.9} />
                <span className="tabular-nums">
                  {formatCompactCount(post.reposts_count ?? 0)}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleShare()}
              aria-label="Share post"
              className="min-h-[40px] flex items-center gap-1.5 text-sm font-medium text-[#374151] hover:text-[#111827] transition-colors"
            >
              <Forward className="w-5 h-5" strokeWidth={1.9} />
              {shareCopied && (
                <span className="text-xs text-[#D90429] font-medium">
                  Copied
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void onToggleSave(post)}
            aria-label={post.is_saved ? 'Remove from saved' : 'Save post'}
            className={`min-h-[40px] min-w-[40px] flex items-center justify-end transition-colors ${
              post.is_saved
                ? 'text-[#111827]'
                : 'text-[#374151] hover:text-[#111827]'
            }`}
          >
            <Bookmark
              className="w-5 h-5"
              strokeWidth={1.9}
              fill={post.is_saved ? '#111827' : 'none'}
            />
          </button>
        </div>

        {repostFeedback && (
          <p
            role="status"
            className="mt-2 px-3 py-2 rounded-xl bg-[#F8F9FA] border border-black/[0.08] text-xs text-[#374151]"
          >
            {repostFeedback}
          </p>
        )}
      </article>

      {/* Lightbox for full image view */}
      <PostImageLightbox
        imageUrl={viewerImageUrl}
        authorUsername={post.author.username}
        onClose={handleCloseViewer}
      />

      {confirmDeleteOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed vv-overlay z-[100] bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`delete-post-title-${post.id}`}
            onClick={() => {
              if (!deleting) setConfirmDeleteOpen(false);
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[360px] bg-white rounded-2xl border border-black/[0.08] shadow-[0_24px_60px_rgba(0,0,0,0.2)] p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-full bg-red-50 border border-red-200 flex items-center justify-center text-[#D90429] shrink-0">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3
                      id={`delete-post-title-${post.id}`}
                      className="font-display text-base font-bold text-[#111827]"
                    >
                      Delete post?
                    </h3>
                    <p className="text-xs text-[#6B7280]">
                      @{post.author.username}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDeleteOpen(false)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#6B7280] hover:bg-[#F3F4F6] disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs text-[#4B5563] leading-relaxed">
                {isAdmin && !isOwner
                  ? t('postDeleteAdminConfirm')
                  : t('postDeleteConfirm')}
              </p>

              {deleteError && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-[#B91C1C]"
                >
                  {deleteError}
                </div>
              )}

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDeleteOpen(false)}
                  className="flex-1 min-h-[42px] rounded-full border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="flex-1 min-h-[42px] rounded-full bg-[#D90429] hover:bg-[#B80322] disabled:opacity-60 text-white font-display font-bold text-xs shadow-[0_2px_8px_rgba(217,4,41,0.22)] transition-colors"
                >
                  {deleting ? 'Deleting...' : 'Delete post'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
});

interface PostImageLightboxProps {
  imageUrl: string | null;
  authorUsername: string;
  onClose: () => void;
}

const LIGHTBOX_TRANSITION_MS = 200;

function PostImageLightbox({
  imageUrl,
  authorUsername,
  onClose,
}: PostImageLightboxProps) {
  const { t } = useCustomerI18n();
  const [renderedUrl, setRenderedUrl] = useState<string | null>(imageUrl);
  const [visible, setVisible] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{
    w: number;
    h: number;
  } | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (imageUrl) {
      setRenderedUrl((prev) => {
        if (prev !== imageUrl) {
          setImageLoaded(false);
          setImageError(false);
          setNaturalSize(null);
        }
        return imageUrl;
      });
      setVisible(false);
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          setVisible(true);
        });
      });
    } else {
      setVisible(false);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setRenderedUrl(null);
        setImageLoaded(false);
        setImageError(false);
        setNaturalSize(null);
      }, LIGHTBOX_TRANSITION_MS);
    }

    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [imageUrl]);

  useEffect(() => {
    if (!imageUrl || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [imageUrl, onClose]);

  useEffect(() => {
    if (!renderedUrl || typeof document === 'undefined') return;

    const body = document.body;
    const html = document.documentElement;
    const savedScrollY = window.scrollY;
    const savedScrollX = window.scrollX;
    const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);

    const prevBodyPosition = body.style.position;
    const prevBodyTop = body.style.top;
    const prevBodyLeft = body.style.left;
    const prevBodyRight = body.style.right;
    const prevBodyWidth = body.style.width;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyPaddingRight = body.style.paddingRight;
    const prevHtmlOverflow = html.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;

    body.dataset.scrollLocked = 'true';
    body.dataset.lockedScrollY = String(savedScrollY);
    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    body.style.position = 'fixed';
    body.style.top = `-${savedScrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      const existingPadding =
        Number.parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${existingPadding + scrollbarWidth}px`;
    }

    return () => {
      delete body.dataset.scrollLocked;
      delete body.dataset.lockedScrollY;
      html.style.overflow = prevHtmlOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.position = prevBodyPosition;
      body.style.top = prevBodyTop;
      body.style.left = prevBodyLeft;
      body.style.right = prevBodyRight;
      body.style.width = prevBodyWidth;
      body.style.overflow = prevBodyOverflow;
      body.style.paddingRight = prevBodyPaddingRight;
      window.scrollTo({ top: savedScrollY, left: savedScrollX, behavior: 'auto' });
    };
  }, [renderedUrl]);

  const handleImgRef = useCallback((node: HTMLImageElement | null) => {
    if (
      node &&
      node.complete &&
      node.naturalWidth > 0 &&
      node.naturalHeight > 0
    ) {
      setNaturalSize({ w: node.naturalWidth, h: node.naturalHeight });
      setImageLoaded(true);
    }
  }, []);

  if (!renderedUrl || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      className={`fixed vv-overlay z-[100] bg-black/95 flex items-center justify-center p-4 pt-16 pb-14 sm:p-10 overscroll-contain touch-none select-none transition-opacity duration-200 ease-out ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Full-screen image by ${authorUsername}`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label="Close image viewer"
        className="fixed top-[max(0.875rem,env(safe-area-inset-top,0px))] right-[max(0.875rem,env(safe-area-inset-right,0px))] z-20 min-h-[44px] min-w-[44px] rounded-full bg-white/15 hover:bg-white/25 active:bg-white/30 text-white flex items-center justify-center backdrop-blur-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75"
      >
        <X className="w-5 h-5" strokeWidth={2.25} />
      </button>

      {!imageLoaded && !imageError && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <div className="w-9 h-9 rounded-full border-2 border-white/25 border-t-white animate-spin" />
        </div>
      )}

      {imageError ? (
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex flex-col items-center justify-center gap-2.5 px-6 py-8 rounded-2xl bg-white/10 text-white/90"
        >
          <ImageOff className="w-7 h-7 text-white/70" />
          <p className="text-sm font-medium">
            {t('postLightboxError')}
          </p>
        </div>
      ) : (
        <img
          ref={handleImgRef}
          src={renderedUrl}
          alt={`Post media by ${authorUsername}`}
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (naturalWidth > 0 && naturalHeight > 0) {
              setNaturalSize({ w: naturalWidth, h: naturalHeight });
            }
            setImageLoaded(true);
          }}
          onError={() => {
            setImageError(true);
            setImageLoaded(true);
          }}
          onClick={(e) => e.stopPropagation()}
          style={
            naturalSize && naturalSize.h > 0
              ? {
                  width: `min(92vw, calc(84dvh * ${(naturalSize.w / naturalSize.h).toFixed(4)}))`,
                  height: 'auto',
                }
              : undefined
          }
          className={`max-w-[92vw] max-h-[84dvh] sm:max-w-[88vw] sm:max-h-[86dvh] object-contain rounded-lg shadow-2xl transition-[opacity,transform] duration-200 ease-out ${
            imageLoaded && visible
              ? 'opacity-100 scale-100'
              : imageLoaded
                ? 'opacity-0 scale-[0.96]'
                : 'opacity-0 scale-[0.96] pointer-events-none'
          }`}
        />
      )}
    </div>,
    document.body
  );
}
