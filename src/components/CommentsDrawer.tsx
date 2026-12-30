import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Reply, Send, Trash2, X } from 'lucide-react';
import { useCustomerI18n } from '../context/LanguageContext';
import { formatRelativeTime } from '../lib/formatters';
import {
  addPostComment,
  deletePostComment,
  getPostCommentsByIds,
  getPostCommentsPage,
  type PostCursor,
} from '../services/posts';
import type { PostComment, PostWithRelations } from '../types/database';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

interface CommentsDrawerProps {
  post: PostWithRelations;
  currentUserId: string | null;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
  onCommentCountChange: (postId: string, delta: number) => void;
  onRequireAuth: (reason: string) => void;
}

const COMMENTS_PAGE_SIZE = 20;

export function CommentsDrawer({
  post,
  currentUserId,
  onClose,
  onOpenProfile,
  onCommentCountChange,
  onRequireAuth,
}: CommentsDrawerProps) {
  const { t } = useCustomerI18n();
  const [comments, setComments] = useState<PostComment[]>([]);
  const [referencedParents, setReferencedParents] = useState<
    Record<string, PostComment>
  >({});
  const [replyTarget, setReplyTarget] = useState<PostComment | null>(null);
  const [hasOlderComments, setHasOlderComments] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const oldestCursorRef = useRef<PostCursor | null>(null);
  const loadingOlderRef = useRef(false);
  const fetchedParentIdsRef = useRef<Set<string>>(new Set());
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const commentsEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    commentsEndRef.current?.scrollIntoView({ behavior, block: 'end' });
  }, []);

  useEffect(() => {
    let active = true;
    oldestCursorRef.current = null;
    loadingOlderRef.current = false;
    fetchedParentIdsRef.current.clear();
    setHasOlderComments(false);
    setReplyTarget(null);
    setReferencedParents({});

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const page = await getPostCommentsPage(post.id, {
          limit: COMMENTS_PAGE_SIZE,
        });
        if (!active) return;
        setComments(page.comments);
        setHasOlderComments(page.hasMore);
        oldestCursorRef.current = page.oldestCursor;
        window.requestAnimationFrame(() => scrollToBottom('auto'));
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : t('commentsLoadFailed')
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [post.id, scrollToBottom, t]);

  // Fetch any missing parent comments strictly within this post so replies always show context
  useEffect(() => {
    const loadedIds = new Set(comments.map((c) => c.id));
    const missingParentIds: string[] = [];
    for (const c of comments) {
      const parentId = c.parent_comment_id;
      if (
        parentId &&
        !loadedIds.has(parentId) &&
        !referencedParents[parentId] &&
        !fetchedParentIdsRef.current.has(parentId)
      ) {
        fetchedParentIdsRef.current.add(parentId);
        missingParentIds.push(parentId);
      }
    }
    if (missingParentIds.length === 0) return;

    let active = true;
    void getPostCommentsByIds(post.id, missingParentIds)
      .then((fetched) => {
        if (!active || fetched.length === 0) return;
        setReferencedParents((prev) => {
          const next = { ...prev };
          for (const item of fetched) {
            if (item.post_id === post.id && !item.parent_comment_id) {
              next[item.id] = item;
            }
          }
          return next;
        });
      })
      .catch(() => {
        // Keep safe fallback rendering if parent lookup fails
      });

    return () => {
      active = false;
    };
  }, [comments, referencedParents, post.id]);

  const { commentById, topLevelComments, repliesByParentId, orphanReplies } =
    useMemo(() => {
      const byId = new Map<string, PostComment>();
      for (const refParent of Object.values(referencedParents)) {
        if (refParent.post_id === post.id) {
          byId.set(refParent.id, refParent);
        }
      }
      for (const c of comments) {
        if (c.post_id === post.id) {
          byId.set(c.id, c);
        }
      }

      const tops: PostComment[] = [];
      const repliesMap = new Map<string, PostComment[]>();
      const orphans: PostComment[] = [];
      const topIds = new Set<string>();

      for (const c of comments) {
        if (!c.parent_comment_id) {
          tops.push(c);
          topIds.add(c.id);
        }
      }

      for (const c of comments) {
        const parentId = c.parent_comment_id;
        if (!parentId) continue;
        if (topIds.has(parentId)) {
          const list = repliesMap.get(parentId) ?? [];
          list.push(c);
          repliesMap.set(parentId, list);
        } else {
          orphans.push(c);
        }
      }

      return {
        commentById: byId,
        topLevelComments: tops,
        repliesByParentId: repliesMap,
        orphanReplies: orphans,
      };
    }, [comments, referencedParents, post.id]);

  const handleLoadOlderComments = useCallback(async () => {
    if (
      loadingOlderRef.current ||
      !hasOlderComments ||
      !oldestCursorRef.current
    ) {
      return;
    }
    const container = scrollContainerRef.current;
    const prevScrollHeight = container?.scrollHeight ?? 0;
    const prevScrollTop = container?.scrollTop ?? 0;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setError(null);
    try {
      const page = await getPostCommentsPage(post.id, {
        limit: COMMENTS_PAGE_SIZE,
        beforeCursor: oldestCursorRef.current,
      });
      oldestCursorRef.current = page.oldestCursor;
      setHasOlderComments(page.hasMore);
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const uniqueOlder = page.comments.filter((c) => !seen.has(c.id));
        return [...uniqueOlder, ...prev];
      });
      window.requestAnimationFrame(() => {
        if (!container) return;
        const delta = container.scrollHeight - prevScrollHeight;
        container.scrollTop = prevScrollTop + delta;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('commentsLoadOlderFailed')
      );
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [hasOlderComments, post.id, t]);

  const handleSelectReply = useCallback(
    (comment: PostComment) => {
      if (!currentUserId) {
        onRequireAuth(t('authReasonCommentPost'));
        return;
      }
      // Strictly 1-level replies on top-level comments belonging to this post
      if (comment.post_id !== post.id || comment.parent_comment_id) {
        return;
      }
      setReplyTarget(comment);
      setError(null);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    },
    [currentUserId, onRequireAuth, post.id, t]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId) {
      onRequireAuth(t('authReasonCommentPost'));
      return;
    }
    if (!content.trim() || submitting) return;

    if (
      replyTarget &&
      (replyTarget.post_id !== post.id || replyTarget.parent_comment_id)
    ) {
      setReplyTarget(null);
      setError('Replies can only be added to top-level comments on this post.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await addPostComment({
        postId: post.id,
        authorId: currentUserId,
        content,
        parentCommentId: replyTarget?.id ?? null,
      });
      setComments((prev) => [...prev, created]);
      setContent('');
      const createdReply = Boolean(replyTarget);
      setReplyTarget(null);
      onCommentCountChange(post.id, 1);
      window.requestAnimationFrame(() => {
        if (createdReply) {
          document
            .getElementById(`comment-${created.id}`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          scrollToBottom('smooth');
        }
      });
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const rawMessage = err instanceof Error ? err.message : '';
      if (
        replyTarget &&
        (code === 'PGRST204' ||
          code === '42703' ||
          rawMessage.includes('parent_comment_id'))
      ) {
        setError(
          'Comment replies are not enabled in the database yet. Please apply the comment reply SQL first.'
        );
      } else {
        setError(rawMessage || t('commentsSendFailed'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await deletePostComment(commentId);
      setComments((prev) =>
        prev
          .filter((c) => c.id !== commentId)
          .map((c) =>
            c.parent_comment_id === commentId
              ? { ...c, parent_comment_id: null }
              : c
          )
      );
      setReferencedParents((prev) => {
        if (!(commentId in prev)) return prev;
        const next = { ...prev };
        delete next[commentId];
        return next;
      });
      if (replyTarget?.id === commentId) {
        setReplyTarget(null);
      }
      onCommentCountChange(post.id, -1);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('commentsDeleteFailed')
      );
    }
  };

  const renderCommentCard = (
    comment: PostComment,
    options?: { isReply?: boolean; parentComment?: PostComment | null }
  ) => {
    const isReply = Boolean(options?.isReply);
    const parentComment = options?.parentComment ?? null;

    return (
      <div
        id={`comment-${comment.id}`}
        className="flex items-start gap-2.5 sm:gap-3"
      >
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenProfile(comment.author.id);
          }}
          className="shrink-0"
        >
          <Avatar
            src={comment.author.avatar_url}
            name={comment.author.username}
            size="xs"
          />
        </button>

        <div className="flex-1 min-w-0">
          <div className="bg-[#F8F9FA] rounded-2xl px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenProfile(comment.author.id);
                    }}
                    className="font-display text-xs font-bold text-[#111827] truncate hover:underline"
                  >
                    {comment.author.username}
                  </button>
                  <VerifiedBadge
                    isVerified={comment.author.is_verified}
                    size="xs"
                  />
                </div>
                <span className="text-[11px] text-[#6B7280] tabular-nums shrink-0">
                  {formatRelativeTime(comment.created_at)}
                </span>
              </div>

              {comment.author_id === currentUserId && (
                <button
                  type="button"
                  onClick={() => void handleDeleteComment(comment.id)}
                  aria-label="Delete comment"
                  className="text-[#6B7280] hover:text-[#D90429] p-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {isReply && (
              <div className="mt-1.5 rounded-lg bg-white/80 border-l-2 border-[#D90429] px-2.5 py-1.5">
                <p className="text-[11px] font-semibold text-[#D90429] truncate leading-tight">
                  {parentComment
                    ? parentComment.author.username
                    : 'Original comment'}
                </p>
                <p className="text-xs text-[#4B5563] truncate mt-0.5 leading-snug">
                  {parentComment ? parentComment.content : 'Comment unavailable'}
                </p>
              </div>
            )}

            <p className="mt-1 text-sm text-[#111827] break-words whitespace-pre-wrap">
              {comment.content}
            </p>
          </div>

          {!isReply && !comment.parent_comment_id && (
            <div className="mt-1 pl-2">
              <button
                type="button"
                onClick={() => handleSelectReply(comment)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#6B7280] hover:text-[#111827] transition-colors py-0.5"
              >
                <Reply className="w-3 h-3" aria-hidden="true" />
                <span>Reply</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed vv-overlay z-50 bg-black/45 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Comments"
    >
      <div
        className="w-full md:max-w-lg bg-white rounded-t-3xl md:rounded-2xl min-h-0 vv-drawer-max-h flex flex-col overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="md:hidden w-10 h-1.5 bg-[#D1D5DB] rounded-full mx-auto mt-2.5" />

        <div className="px-5 py-3.5 border-b border-black/[0.06] flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#111827]">
            Comments
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comments"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div
          ref={scrollContainerRef}
          onScroll={(e) => {
            if (
              !loading &&
              !loadingOlderRef.current &&
              hasOlderComments &&
              e.currentTarget.scrollTop <= 60
            ) {
              void handleLoadOlderComments();
            }
          }}
          className="flex-1 overflow-y-auto px-5 py-4 space-y-4"
        >
          {loading ? (
            <p className="text-sm text-[#6B7280] py-6 text-center">
              {t('commentsLoading')}
            </p>
          ) : error && comments.length === 0 ? (
            <p className="text-sm text-[#D90429] py-4 text-center">{error}</p>
          ) : comments.length === 0 ? (
            <p className="text-sm text-[#6B7280] py-8 text-center">
              {t('commentsEmpty')}
            </p>
          ) : (
            <>
              {error && (
                <p className="text-xs text-[#D90429] text-center">{error}</p>
              )}

              {hasOlderComments && (
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => void handleLoadOlderComments()}
                    disabled={loadingOlder}
                    className="min-h-[34px] px-3.5 rounded-full border border-black/[0.1] bg-[#F8F9FA] hover:bg-[#F3F4F6] text-xs font-semibold text-[#374151] disabled:opacity-50"
                  >
                    {loadingOlder
                      ? 'Loading older comments...'
                      : 'Load older comments'}
                  </button>
                </div>
              )}

              {orphanReplies.map((reply) => (
                <div key={reply.id} className="space-y-2">
                  {renderCommentCard(reply, {
                    isReply: true,
                    parentComment: reply.parent_comment_id
                      ? commentById.get(reply.parent_comment_id) ?? null
                      : null,
                  })}
                </div>
              ))}

              {topLevelComments.map((comment) => {
                const replies = repliesByParentId.get(comment.id) ?? [];
                return (
                  <div key={comment.id} className="space-y-2">
                    {renderCommentCard(comment)}

                    {replies.length > 0 && (
                      <div className="ml-8 pl-3 border-l-2 border-black/[0.08] space-y-2.5">
                        {replies.map((reply) => (
                          <div key={reply.id}>
                            {renderCommentCard(reply, {
                              isReply: true,
                              parentComment: comment,
                            })}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
          <div ref={commentsEndRef} />
        </div>

        {currentUserId ? (
          <div className="border-t border-black/[0.06] bg-white pb-[env(safe-area-inset-bottom,0px)]">
            {replyTarget && (
              <div className="px-3.5 pt-2.5 pb-1 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1 rounded-xl bg-[#F8F9FA] border-l-2 border-[#D90429] px-3 py-1.5">
                  <p className="text-[11px] font-semibold text-[#D90429] truncate leading-tight">
                    Replying to {replyTarget.author.username}
                  </p>
                  <p className="text-xs text-[#4B5563] truncate mt-0.5 leading-snug">
                    {replyTarget.content}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  aria-label="Cancel reply"
                  className="min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="p-3.5 flex items-center gap-2.5"
            >
              <input
                ref={inputRef}
                type="text"
                enterKeyHint="send"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && replyTarget) {
                    setReplyTarget(null);
                  }
                }}
                placeholder={
                  replyTarget
                    ? `Reply to ${replyTarget.author.username}...`
                    : t('commentsPlaceholder')
                }
                className="flex-1 min-w-0 min-h-[44px] px-4 rounded-full bg-[#F3F4F6] text-base sm:text-sm text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#D90429]/30"
              />
              <button
                type="submit"
                disabled={!content.trim() || submitting}
                aria-label="Send comment"
                className="min-h-[44px] min-w-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        ) : (
          <div className="p-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-black/[0.06] bg-white flex items-center justify-between gap-3">
            <p className="text-xs text-[#6B7280]">
              {t('commentsLoginPrompt')}
            </p>
            <button
              type="button"
              onClick={() => onRequireAuth(t('authReasonCommentPost'))}
              className="min-h-[40px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold shrink-0 transition-colors"
            >
              Comment
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
