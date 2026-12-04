import { memo, useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Forward,
  Heart,
  ImageOff,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Trash2,
  User,
} from 'lucide-react';
import { formatCompactCount, formatRelativeTime } from '../lib/formatters';
import type { PostWithRelations } from '../types/database';
import { Avatar } from './Avatar';

interface PostCardProps {
  post: PostWithRelations;
  currentUserId: string | null;
  onOpenProfile: (userId: string) => void;
  onToggleLike: (post: PostWithRelations) => Promise<void>;
  onToggleSave: (post: PostWithRelations) => Promise<void>;
  onOpenComments: (post: PostWithRelations) => void;
  onVotePoll: (postId: string, pollId: string, optionId: string) => Promise<void>;
  onDeletePost?: (postId: string) => Promise<void>;
}

export const PostCard = memo(function PostCard({
  post,
  currentUserId,
  onOpenProfile,
  onToggleLike,
  onToggleSave,
  onOpenComments,
  onVotePoll,
  onDeletePost,
}: PostCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [votingOptionId, setVotingOptionId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const isOwner = Boolean(currentUserId && post.author_id === currentUserId);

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

  const handleDelete = async () => {
    if (!onDeletePost || deleting) return;
    setDeleting(true);
    try {
      await onDeletePost(post.id);
    } finally {
      setDeleting(false);
      setMenuOpen(false);
    }
  };

  const highestVotes = useMemo(
    () =>
      post.poll
        ? Math.max(...post.poll.options.map((o) => o.votes_count), 0)
        : 0,
    [post.poll]
  );

  return (
    <>
      <article className="bg-white rounded-2xl border border-black/[0.06] shadow-[0_1px_3px_rgba(0,0,0,0.03)] p-4 sm:p-5">
        {/* Post Header */}
        <div className="flex items-start justify-between gap-3">
          <button
            type="button"
            onClick={() => onOpenProfile(post.author.id)}
            className="flex items-center gap-3 min-w-0 text-left group"
          >
            <Avatar
              src={post.author.avatar_url}
              name={post.author.username}
              size="md"
            />
            <div className="min-w-0">
              <p className="font-display font-bold text-[15px] text-[#111827] truncate group-hover:underline">
                {post.author.username}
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
                  {isOwner && onDeletePost && (
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDelete()}
                      className="w-full px-3.5 py-2.5 text-left text-sm text-[#D90429] hover:bg-red-50 flex items-center gap-2.5 disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>{deleting ? 'Deleting...' : 'Delete post'}</span>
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

        {/* Post Image */}
        {post.image_url && (
          <div className="mt-3 w-full max-w-[380px] aspect-square rounded-xl overflow-hidden bg-[#F3F4F6] border border-black/[0.06]">
            {imageError ? (
              <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#6B7280]">
                <ImageOff className="w-6 h-6" />
                <span className="text-xs">Image unavailable</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                className="block w-full h-full focus-visible:outline-none"
                aria-label="Expand post image"
              >
                <img
                  src={post.image_url}
                  alt={`Post media by ${post.author.username}`}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => setImageError(true)}
                  className="w-full h-full object-cover block"
                />
              </button>
            )}
          </div>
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
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F3F4F6] hover:bg-[#E5E7EB] flex items-center gap-3 text-left transition-colors"
                    >
                      <span className="text-sm font-medium text-[#111827] min-w-[72px] max-w-[130px] truncate">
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
                    className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#F3F4F6] flex items-center gap-3 ${
                      isSelected ? 'ring-1 ring-[#D90429]/40' : ''
                    }`}
                  >
                    <span className="text-sm font-medium text-[#111827] min-w-[72px] max-w-[130px] truncate flex items-center gap-1.5">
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
                ? ' · Log in to vote'
                : !post.poll.user_voted_option_id
                  ? ' · Tap an option to vote'
                  : ''}
            </p>
          </div>
        )}

        {/* Action Bar */}
        <div className="mt-3.5 pt-1 flex items-center justify-between">
          <div className="flex items-center gap-5">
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
      </article>

      {/* Lightbox for full image view */}
      {lightboxOpen && post.image_url && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setLightboxOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            className="absolute top-4 right-4 px-4 py-2 rounded-full bg-white/15 text-white text-sm font-medium hover:bg-white/25"
          >
            Close
          </button>
          <img
            src={post.image_url}
            alt={`Post media by ${post.author.username}`}
            decoding="async"
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[88vh] rounded-xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
});
