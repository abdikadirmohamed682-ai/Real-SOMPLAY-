import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { formatRelativeTime } from '../lib/formatters';
import { isSupabaseConfigured } from '../lib/supabase';
import { searchPosts } from '../services/posts';
import { searchProfiles } from '../services/profiles';
import type { PostWithRelations, Profile } from '../types/database';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';
import { useCustomerI18n } from '../context/LanguageContext';

interface SearchModalProps {
  currentUserId: string | null;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
}

export function SearchModal({
  currentUserId,
  onClose,
  onOpenProfile,
}: SearchModalProps) {
  const { t } = useCustomerI18n();
  const [query, setQuery] = useState('');
  const [players, setPlayers] = useState<Profile[]>([]);
  const [posts, setPosts] = useState<PostWithRelations[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !isSupabaseConfigured) {
      setPlayers([]);
      setPosts([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const [foundPlayers, foundPosts] = await Promise.all([
          searchProfiles(trimmed),
          searchPosts(trimmed, currentUserId),
        ]);
        setPlayers(foundPlayers);
        setPosts(foundPosts);
      } catch {
        setPlayers([]);
        setPosts([]);
      } finally {
        setLoading(false);
      }
    }, 250);

    return () => window.clearTimeout(timer);
  }, [query, currentUserId]);

  return (
    <div
      className="fixed vv-overlay z-50 bg-black/45 backdrop-blur-[2px] flex items-start justify-center pt-0 md:pt-16 md:px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Search"
    >
      <div
        className="w-full md:max-w-xl bg-white md:rounded-2xl h-[var(--vvh,100dvh)] md:h-auto md:max-h-[min(75dvh,calc(var(--vvh,100dvh)-5rem))] pt-safe md:pt-0 flex flex-col overflow-hidden shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-3 min-[360px]:px-4 py-3 border-b border-black/[0.06] flex items-center gap-2.5 min-[360px]:gap-3">
          <Search className="w-5 h-5 text-[#6B7280] shrink-0" />
          <input
            type="search"
            autoFocus
            enterKeyHint="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            placeholder={t('searchPlaceholder')}
            className="flex-1 min-w-0 min-h-[40px] text-base sm:text-sm text-[#111827] placeholder:text-[#6B7280] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#6B7280] hover:bg-[#F3F4F6] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {!query.trim() ? (
            <p className="text-sm text-[#6B7280] text-center py-8">
              {t('searchEmptyPrompt')}
            </p>
          ) : loading ? (
            <p className="text-sm text-[#6B7280] text-center py-8">
              {t('searchLoading')}
            </p>
          ) : players.length === 0 && posts.length === 0 ? (
            <p className="text-sm text-[#6B7280] text-center py-8">
              {t('searchNoMatches')}
            </p>
          ) : (
            <>
              {players.length > 0 && (
                <section className="space-y-2">
                  <h3 className="font-display text-xs font-semibold text-[#6B7280]">
                    Players
                  </h3>
                  <div className="divide-y divide-black/[0.05]">
                    {players.map((player) => (
                      <button
                        key={player.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenProfile(player.id);
                        }}
                        className="w-full py-2.5 flex items-center gap-3 text-left hover:bg-[#F8F9FA] rounded-xl px-2 transition-colors"
                      >
                        <Avatar
                          src={player.avatar_url}
                          name={player.username}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="font-display text-sm font-bold text-[#111827] flex items-center gap-1 min-w-0">
                            <span className="truncate">{player.username}</span>
                            <VerifiedBadge
                              isVerified={player.is_verified}
                              size="sm"
                            />
                          </p>
                          {player.bio && (
                            <p className="text-xs text-[#6B7280] truncate">
                              {player.bio}
                            </p>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {posts.length > 0 && (
                <section className="space-y-2">
                  <h3 className="font-display text-xs font-semibold text-[#6B7280]">
                    Posts
                  </h3>
                  <div className="space-y-2">
                    {posts.map((post) => (
                      <button
                        key={post.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenProfile(post.author.id);
                        }}
                        className="w-full p-3 rounded-xl bg-[#F8F9FA] hover:bg-[#F1F3F5] text-left transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-xs font-bold text-[#111827] flex items-center gap-1 min-w-0">
                            <span className="truncate">
                              {post.author.username}
                            </span>
                            <VerifiedBadge
                              isVerified={post.author.is_verified}
                              size="xs"
                            />
                          </span>
                          <span className="text-[11px] text-[#6B7280] tabular-nums">
                            {formatRelativeTime(post.created_at)}
                          </span>
                        </div>
                        {post.content && (
                          <p className="mt-1 text-sm text-[#374151] line-clamp-2">
                            {post.content}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
