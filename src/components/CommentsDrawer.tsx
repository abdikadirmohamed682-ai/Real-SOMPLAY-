import React, { useEffect, useState } from 'react';
import { Send, Trash2, X } from 'lucide-react';
import { formatRelativeTime } from '../lib/formatters';
import {
  addPostComment,
  deletePostComment,
  getPostComments,
} from '../services/posts';
import type { PostComment, PostWithRelations } from '../types/database';
import { Avatar } from './Avatar';

interface CommentsDrawerProps {
  post: PostWithRelations;
  currentUserId: string | null;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
  onCommentCountChange: (postId: string, delta: number) => void;
  onRequireAuth: (reason: string) => void;
}

export function CommentsDrawer({
  post,
  currentUserId,
  onClose,
  onOpenProfile,
  onCommentCountChange,
  onRequireAuth,
}: CommentsDrawerProps) {
  const [comments, setComments] = useState<PostComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const list = await getPostComments(post.id);
        if (active) setComments(list);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Unable to load comments.'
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
  }, [post.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId) {
      onRequireAuth('comment on posts');
      return;
    }
    if (!content.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await addPostComment({
        postId: post.id,
        authorId: currentUserId,
        content,
      });
      setComments((prev) => [...prev, created]);
      setContent('');
      onCommentCountChange(post.id, 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to post comment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await deletePostComment(commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      onCommentCountChange(post.id, -1);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to delete comment.'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end md:items-center justify-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Comments"
    >
      <div
        className="w-full md:max-w-lg bg-white rounded-t-3xl md:rounded-2xl max-h-[85dvh] flex flex-col overflow-hidden shadow-xl"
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

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {loading ? (
            <p className="text-sm text-[#6B7280] py-6 text-center">
              Loading comments...
            </p>
          ) : error ? (
            <p className="text-sm text-[#D90429] py-4 text-center">{error}</p>
          ) : comments.length === 0 ? (
            <p className="text-sm text-[#6B7280] py-8 text-center">
              No comments yet. Start the discussion.
            </p>
          ) : (
            comments.map((comment) => (
              <div key={comment.id} className="flex items-start gap-3">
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

                <div className="flex-1 min-w-0 bg-[#F8F9FA] rounded-2xl px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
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
                  <p className="mt-1 text-sm text-[#111827] break-words whitespace-pre-wrap">
                    {comment.content}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>

        {currentUserId ? (
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="p-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-black/[0.06] bg-white flex items-center gap-2.5"
          >
            <input
              type="text"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write a comment..."
              className="flex-1 min-h-[44px] px-4 rounded-full bg-[#F3F4F6] text-sm text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#D90429]/30"
            />
            <button
              type="submit"
              disabled={!content.trim() || submitting}
              aria-label="Send comment"
              className="min-h-[44px] min-w-[44px] rounded-full bg-[#D90429] hover:bg-[#B80322] text-white flex items-center justify-center disabled:opacity-40 transition-colors"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        ) : (
          <div className="p-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-black/[0.06] bg-white flex items-center justify-between gap-3">
            <p className="text-xs text-[#6B7280]">
              Log in or create an account to join the discussion.
            </p>
            <button
              type="button"
              onClick={() => onRequireAuth('comment on posts')}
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
