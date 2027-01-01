import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Loader2,
  RefreshCw,
  Search,
  Settings2,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCustomerI18n } from '../context/LanguageContext';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  getCardCategoryLabel,
  getTrainingPlayersPage,
  searchTrainingPlayers,
  subscribeToTrainingUpdates,
  toReadableTrainingError,
  TRAINING_CARD_CATEGORIES,
  type TrainingPlayersPageCursor,
} from '../services/playerTraining';
import {
  cancelPredictiveImagePreloads,
  clearPrimedTrainingSeed,
  getFreshPrimedTrainingSeed,
  isTrainingImageLoaded,
  markTrainingImageLoaded,
  PLAYER_TRAINING_BATCH_SIZE,
  PREDICTIVE_PRELOAD_COUNT,
} from '../services/playerTrainingPreload';
import type { TrainingCardCategory, TrainingPlayer } from '../types/database';

interface PlayerTrainingSectionProps {
  onSelectPlayer: (playerId: string) => void;
  onOpenAdmin?: () => void;
  isActive?: boolean;
}

type GalleryCategoryFilter = 'all' | TrainingCardCategory;

const SENTINEL_ROOT_MARGIN = '600px 0px';
const FAST_SCROLL_THRESHOLD_PX = 650;
const MAX_REALTIME_REFRESH_SIZE = 60;
const PLAYER_SEARCH_DEBOUNCE_MS = 220;
const PLAYER_SEARCH_LIMIT = 40;

const CATEGORY_FILTER_ITEMS: Array<{
  key: GalleryCategoryFilter;
  label: string;
}> = [
  { key: 'all', label: 'All' },
  ...TRAINING_CARD_CATEGORIES.map((c) => ({ key: c.key, label: c.label })),
];

function mergeUniquePlayers(
  existing: TrainingPlayer[],
  incoming: TrainingPlayer[]
): TrainingPlayer[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((item) => item.id));
  const additions: TrainingPlayer[] = [];
  for (const candidate of incoming) {
    if (!seen.has(candidate.id)) {
      seen.add(candidate.id);
      additions.push(candidate);
    }
  }
  return additions.length > 0 ? [...existing, ...additions] : existing;
}

interface TrainingGalleryCardProps {
  player: TrainingPlayer;
  index: number;
  hasImageError: boolean;
  onSelect: (playerId: string) => void;
  onImageError: (playerId: string) => void;
}

const TrainingGalleryCard = memo(function TrainingGalleryCard({
  player,
  index,
  hasImageError,
  onSelect,
  onImageError,
}: TrainingGalleryCardProps) {
  // Prioritize visible viewport cards (0..5 across 2 dense mobile rows), keep near-fold cards eager, lazy-load farther down
  const isViewportPriority = index < 6;
  const isNearFold = index < PREDICTIVE_PRELOAD_COUNT;
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [isLoaded, setIsLoaded] = useState(() =>
    isTrainingImageLoaded(player.image_url)
  );

  useEffect(() => {
    const alreadyKnown = isTrainingImageLoaded(player.image_url);
    const alreadyComplete = Boolean(
      imgRef.current?.complete && imgRef.current.naturalWidth > 0
    );
    if (alreadyKnown || alreadyComplete) {
      markTrainingImageLoaded(player.image_url);
      setIsLoaded(true);
    } else {
      setIsLoaded(false);
    }
  }, [player.image_url]);

  const handleClick = useCallback(() => {
    onSelect(player.id);
  }, [onSelect, player.id]);

  const handleLoad = useCallback(() => {
    markTrainingImageLoaded(player.image_url);
    setIsLoaded(true);
  }, [player.image_url]);

  const handleError = useCallback(() => {
    onImageError(player.id);
  }, [onImageError, player.id]);

  return (
    <button
      type="button"
      aria-label={player.name}
      title={player.name}
      onClick={handleClick}
      className="group relative w-full aspect-[3/4] rounded-none overflow-hidden bg-[#F3F4F6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429] transition-transform active:scale-[0.985]"
    >
      {player.image_url && !hasImageError ? (
        <>
          {!isLoaded && (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[#F3F4F6] animate-pulse"
            />
          )}
          <img
            ref={imgRef}
            src={player.image_url}
            alt={`${player.name} — eFootball Player Training Build | SOMPLAY`}
            loading={isNearFold ? 'eager' : 'lazy'}
            fetchPriority={
              isViewportPriority ? 'high' : isNearFold ? 'auto' : 'low'
            }
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={handleLoad}
            onError={handleError}
            className={`w-full h-full object-cover object-top transition-all duration-300 group-hover:scale-[1.02] ${
              isLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </>
      ) : (
        <div className="w-full h-full bg-[#F8F9FA] flex flex-col items-center justify-center gap-1 text-[#9CA3AF] px-1.5">
          <User className="w-7 h-7 sm:w-8 sm:h-8" />
          <span className="text-[10px] sm:text-[11px] font-medium text-[#6B7280] truncate max-w-full">
            {player.name}
          </span>
        </div>
      )}
    </button>
  );
});

export function PlayerTrainingSection({
  onSelectPlayer,
  onOpenAdmin,
  isActive = true,
}: PlayerTrainingSectionProps) {
  const { isTrainingStaff } = useAuth();
  const { t } = useCustomerI18n();
  const [players, setPlayers] = useState<TrainingPlayer[]>([]);
  const [selectedCategory, setSelectedCategory] =
    useState<GalleryCategoryFilter>('all');
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [failedImageIds, setFailedImageIds] = useState<Record<string, boolean>>(
    {}
  );
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<TrainingPlayer[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [settledSearchQuery, setSettledSearchQuery] = useState('');

  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const dirtyRef = useRef(false);
  const selectedCategoryRef = useRef<GalleryCategoryFilter>(selectedCategory);
  selectedCategoryRef.current = selectedCategory;
  const playersRef = useRef<TrainingPlayer[]>(players);
  playersRef.current = players;
  const cursorRef = useRef<TrainingPlayersPageCursor | null>(null);
  const hasMoreRef = useRef(false);
  hasMoreRef.current = hasMore;
  const loadMoreErrorRef = useRef<string | null>(null);
  loadMoreErrorRef.current = loadMoreError;
  const inFlightRef = useRef(false);
  const initialReadyRef = useRef(false);
  const hasUserScrolledRef = useRef(false);
  const requestGenerationRef = useRef(0);
  const searchGenerationRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isSearchOpenRef = useRef(isSearchOpen);
  isSearchOpenRef.current = isSearchOpen;
  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  const trimmedSearchQuery = searchQuery.trim().replace(/\s+/g, ' ');
  const isShowingSearchResults = isSearchOpen && trimmedSearchQuery.length > 0;

  const loadNextBatch = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    if (!initialReadyRef.current) return;
    if (inFlightRef.current || !hasMoreRef.current) return;

    const generation = requestGenerationRef.current;
    const category = selectedCategoryRef.current;
    const cursor = cursorRef.current;

    inFlightRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);

    try {
      const result = await getTrainingPlayersPage({
        category,
        limit: PLAYER_TRAINING_BATCH_SIZE,
        cursor,
      });
      if (generation !== requestGenerationRef.current) return;

      cursorRef.current = result.nextCursor;
      setHasMore(result.hasMore);
      setPlayers((prev) => mergeUniquePlayers(prev, result.players));
    } catch (err) {
      if (generation !== requestGenerationRef.current) return;
      setLoadMoreError(toReadableTrainingError(err, t('trainingLoadFailed')));
    } finally {
      if (generation === requestGenerationRef.current) {
        inFlightRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [t]);

  const loadInitialAvailable = useCallback(
    async (
      category: GalleryCategoryFilter,
      options?: { usePrimedCache?: boolean }
    ) => {
      const generation = requestGenerationRef.current + 1;
      requestGenerationRef.current = generation;
      initialReadyRef.current = false;
      hasUserScrolledRef.current = false;

      if (!isSupabaseConfigured) {
        inFlightRef.current = false;
        cursorRef.current = null;
        setPlayers([]);
        setHasMore(false);
        setLoading(false);
        setLoadingMore(false);
        setError(null);
        setLoadMoreError(null);
        return;
      }

      // Stop background low-priority preloading so active Player Training requests get full priority
      cancelPredictiveImagePreloads();
      setError(null);
      setLoadMoreError(null);
      setLoadingMore(false);

      // Instant, non-blocking reuse if a fresh prefetched seed is ALREADY resolved in memory.
      // Never waits for an in-flight background preload!
      if (category === 'all' && options?.usePrimedCache !== false) {
        const readySeed = getFreshPrimedTrainingSeed();
        if (readySeed) {
          cursorRef.current = readySeed.nextCursor;
          hasMoreRef.current = readySeed.hasMore;
          setPlayers(readySeed.players);
          setHasMore(readySeed.hasMore);
          setLoading(false);
          initialReadyRef.current = true;
          inFlightRef.current = false;

          // If more records exist beyond the prefetched seed, fetch the next available page immediately in the background
          if (readySeed.hasMore && readySeed.nextCursor) {
            void loadNextBatch();
          }
          return;
        }
      }

      // Otherwise fetch up to 10 directly and render whatever is returned immediately (1, 2, 3, 5, 10...)
      inFlightRef.current = true;
      setLoading(true);
      setPlayers([]);
      setHasMore(false);
      cursorRef.current = null;

      try {
        const result = await getTrainingPlayersPage({
          category,
          limit: PLAYER_TRAINING_BATCH_SIZE,
          cursor: null,
        });
        if (generation !== requestGenerationRef.current) return;

        cursorRef.current = result.nextCursor;
        hasMoreRef.current = result.hasMore;
        setHasMore(result.hasMore);
        setPlayers(result.players);
      } catch (err) {
        if (generation !== requestGenerationRef.current) return;
        setError(toReadableTrainingError(err, t('trainingLoadFailed')));
      } finally {
        if (generation === requestGenerationRef.current) {
          inFlightRef.current = false;
          initialReadyRef.current = true;
          setLoading(false);
        }
      }
    },
    [loadNextBatch, t]
  );

  const refreshCurrentWindow = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    clearPrimedTrainingSeed();

    const generation = requestGenerationRef.current + 1;
    requestGenerationRef.current = generation;
    const category = selectedCategoryRef.current;
    const windowSize = Math.min(
      Math.max(PLAYER_TRAINING_BATCH_SIZE, playersRef.current.length),
      MAX_REALTIME_REFRESH_SIZE
    );

    inFlightRef.current = true;
    try {
      const result = await getTrainingPlayersPage({
        category,
        limit: windowSize,
        cursor: null,
      });
      if (generation !== requestGenerationRef.current) return;

      cursorRef.current = result.nextCursor;
      hasMoreRef.current = result.hasMore;
      setHasMore(result.hasMore);
      setPlayers(result.players);
      setError(null);
      setLoadMoreError(null);
      initialReadyRef.current = true;
    } catch {
      // Keep currently displayed players visible on background realtime refresh failure
    } finally {
      if (generation === requestGenerationRef.current) {
        inFlightRef.current = false;
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  const runPlayerSearch = useCallback(
    async (rawQuery: string, options?: { silent?: boolean }) => {
      const cleaned = rawQuery.trim().replace(/\s+/g, ' ');
      if (!cleaned) {
        searchGenerationRef.current += 1;
        setSearchResults([]);
        setSettledSearchQuery('');
        setSearchError(null);
        setSearchLoading(false);
        return;
      }

      if (!isSupabaseConfigured) {
        setSearchResults([]);
        setSettledSearchQuery(cleaned);
        setSearchError(null);
        setSearchLoading(false);
        return;
      }

      const generation = searchGenerationRef.current + 1;
      searchGenerationRef.current = generation;
      if (!options?.silent) {
        setSearchLoading(true);
        setSearchError(null);
      }

      try {
        const matches = await searchTrainingPlayers(
          cleaned,
          PLAYER_SEARCH_LIMIT
        );
        if (generation !== searchGenerationRef.current) return;
        setSearchResults(matches);
        setSettledSearchQuery(cleaned);
        setSearchError(null);
      } catch (err) {
        if (generation !== searchGenerationRef.current) return;
        if (!options?.silent) {
          setSearchError(
            toReadableTrainingError(err, 'Unable to search players right now.')
          );
          setSettledSearchQuery(cleaned);
        }
      } finally {
        if (generation === searchGenerationRef.current) {
          setSearchLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    void loadInitialAvailable(selectedCategory, {
      usePrimedCache: selectedCategory === 'all',
    });
  }, [loadInitialAvailable, selectedCategory]);

  useEffect(() => {
    if (!isSearchOpen) return;
    const frameId = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [isSearchOpen]);

  useEffect(() => {
    if (!isSearchOpen) return;
    const cleaned = searchQuery.trim().replace(/\s+/g, ' ');
    if (!cleaned) {
      searchGenerationRef.current += 1;
      setSearchResults([]);
      setSettledSearchQuery('');
      setSearchError(null);
      setSearchLoading(false);
      return;
    }

    setSearchLoading(true);
    setSearchError(null);
    const timer = window.setTimeout(() => {
      void runPlayerSearch(cleaned);
    }, PLAYER_SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isSearchOpen, runPlayerSearch, searchQuery]);

  useEffect(() => {
    const unsubscribe = subscribeToTrainingUpdates(() => {
      clearPrimedTrainingSeed();
      if (!isActiveRef.current) {
        dirtyRef.current = true;
        return;
      }
      void refreshCurrentWindow();
      if (isSearchOpenRef.current && searchQueryRef.current.trim()) {
        void runPlayerSearch(searchQueryRef.current, { silent: true });
      }
    });
    return unsubscribe;
  }, [refreshCurrentWindow, runPlayerSearch]);

  useEffect(() => {
    if (isActive && dirtyRef.current) {
      dirtyRef.current = false;
      void refreshCurrentWindow();
      if (isSearchOpenRef.current && searchQueryRef.current.trim()) {
        void runPlayerSearch(searchQueryRef.current, { silent: true });
      }
    }
  }, [isActive, refreshCurrentWindow, runPlayerSearch]);

  // Progressive loading: fetch next available page of up to 10 before user reaches bottom
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    if (!hasMore || loading || !isActive || isShowingSearchResults) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting) return;
        if (!hasUserScrolledRef.current) return;
        if (!hasMoreRef.current || inFlightRef.current) return;
        if (loadMoreErrorRef.current) return;
        void loadNextBatch();
      },
      { rootMargin: SENTINEL_ROOT_MARGIN, threshold: 0 }
    );

    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [
    hasMore,
    isActive,
    isShowingSearchResults,
    loadNextBatch,
    loading,
    players.length,
  ]);

  // Fast-scroll safeguard: trigger next page immediately if user jumps close to the bottom
  useEffect(() => {
    if (!isActive || isShowingSearchResults) return;

    const checkProximity = () => {
      scrollRafRef.current = null;
      if (!isActiveRef.current) return;
      if (!initialReadyRef.current) return;
      if (!hasMoreRef.current || inFlightRef.current) return;
      if (loadMoreErrorRef.current) return;

      const sentinel = sentinelRef.current;
      if (!sentinel) return;
      const rect = sentinel.getBoundingClientRect();
      if (rect.top <= window.innerHeight + FAST_SCROLL_THRESHOLD_PX) {
        void loadNextBatch();
      }
    };

    const handleScroll = () => {
      hasUserScrolledRef.current = true;
      if (scrollRafRef.current === null) {
        scrollRafRef.current = window.requestAnimationFrame(checkProximity);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [isActive, isShowingSearchResults, loadNextBatch]);

  const handleImageError = useCallback((playerId: string) => {
    setFailedImageIds((prev) =>
      prev[playerId] ? prev : { ...prev, [playerId]: true }
    );
  }, []);

  const handleSelectCategory = useCallback((next: GalleryCategoryFilter) => {
    setSelectedCategory((prev) => (prev === next ? prev : next));
  }, []);

  const handleOpenSearch = useCallback(() => {
    setIsSearchOpen(true);
  }, []);

  const handleCloseSearch = useCallback(() => {
    searchGenerationRef.current += 1;
    setIsSearchOpen(false);
    setSearchQuery('');
    setSearchResults([]);
    setSettledSearchQuery('');
    setSearchError(null);
    setSearchLoading(false);
  }, []);

  const handleClearSearch = useCallback(() => {
    searchGenerationRef.current += 1;
    setSearchQuery('');
    setSearchResults([]);
    setSettledSearchQuery('');
    setSearchError(null);
    setSearchLoading(false);
    searchInputRef.current?.focus();
  }, []);

  const isWaitingForSearchResults =
    isShowingSearchResults &&
    (searchLoading || settledSearchQuery !== trimmedSearchQuery);

  return (
    <div className="flex-1 flex flex-col bg-white md:rounded-2xl md:border md:border-black/[0.06] md:my-3 px-3 pt-0 pb-3 sm:px-4 sm:pt-0 sm:pb-4">
      {/* Compact Category Filter Bar + Side Icon-Only Player Search + Staff Manage Icon */}
      <div className="-mx-3 px-3 sm:-mx-4 sm:px-4 mb-2.5 border-b border-black/[0.06] flex items-center gap-1.5 min-h-[42px]">
        {isSearchOpen ? (
          <div
            role="search"
            aria-label="Search players"
            className="flex-1 min-w-0 flex items-center gap-2 py-1"
          >
            <button
              type="button"
              onClick={handleCloseSearch}
              aria-label="Close player search"
              title="Back"
              className="w-7 h-7 sm:w-8 sm:h-8 -ml-1 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] flex items-center justify-center shrink-0 transition-colors active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429]/40"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="flex-1 min-w-0 flex items-center gap-2 h-8 px-2.5 rounded-lg bg-[#F5F6F8] focus-within:bg-[#EFEFF2] transition-colors">
              <Search
                className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0"
                strokeWidth={2}
              />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    handleCloseSearch();
                  }
                }}
                placeholder="Search players..."
                aria-label="Search players by name"
                enterKeyHint="search"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                className="flex-1 min-w-0 bg-transparent text-[16px] sm:text-[13px] font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none"
              />
              {searchLoading ? (
                <Loader2 className="w-3.5 h-3.5 text-[#9CA3AF] animate-spin shrink-0" />
              ) : searchQuery.length > 0 ? (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  aria-label="Clear search"
                  className="w-5 h-5 rounded-full text-[#6B7280] hover:text-[#111827] hover:bg-black/[0.06] flex items-center justify-center shrink-0 transition-colors focus:outline-none"
                >
                  <X className="w-3 h-3" strokeWidth={2.5} />
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <div className="relative flex-1 min-w-0">
              <div
                role="tablist"
                aria-label="Player card categories"
                className="flex items-center gap-4 overflow-x-auto no-scrollbar pr-5"
              >
                {CATEGORY_FILTER_ITEMS.map((item) => {
                  const isSelected = selectedCategory === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => handleSelectCategory(item.key)}
                      className={`relative py-2.5 text-xs sm:text-[13px] whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:text-[#D90429] ${
                        isSelected
                          ? 'font-display font-bold text-[#111827]'
                          : 'font-medium text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      {item.label}
                      {isSelected && (
                        <span className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[#D90429]" />
                      )}
                    </button>
                  );
                })}
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute right-0 top-0 bottom-[1px] w-6 bg-gradient-to-l from-white to-transparent"
              />
            </div>

            <div className="flex items-center gap-1 shrink-0 pl-1.5 border-l border-black/[0.08]">
              <button
                type="button"
                onClick={handleOpenSearch}
                aria-label="Search players"
                title="Search players"
                className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] flex items-center justify-center shrink-0 transition-colors active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429]/40"
              >
                <Search className="w-[15px] h-[15px] sm:w-4 sm:h-4" strokeWidth={2} />
              </button>

              {isTrainingStaff && onOpenAdmin && (
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  aria-label="Manage Players"
                  title="Manage Players"
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#D90429] hover:bg-[#B80322] text-white flex items-center justify-center shrink-0 transition-all active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D90429] focus-visible:ring-offset-1"
                >
                  <Settings2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {isShowingSearchResults ? (
        <>
          {searchError && (
            <div className="mb-3 rounded-2xl border border-red-200 bg-red-50/60 px-4 py-3 flex items-center justify-between gap-3">
              <p className="text-sm text-[#B91C1C]">{searchError}</p>
              <button
                type="button"
                onClick={() => void runPlayerSearch(trimmedSearchQuery)}
                className="min-h-[36px] px-3 rounded-xl bg-white border border-black/[0.08] text-xs font-semibold text-[#111827] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {isWaitingForSearchResults && searchResults.length === 0 ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 sm:gap-2">
              {[0, 1, 2, 3, 4, 5].map((item) => (
                <div
                  key={`search-skeleton-${item}`}
                  className="w-full aspect-[3/4] rounded-none bg-[#F3F4F6] animate-pulse"
                />
              ))}
            </div>
          ) : searchResults.length === 0 && !searchError ? (
            <div className="flex-1 flex flex-col items-center justify-center py-12 px-4 text-center space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-[#F8F9FA] text-[#6B7280] flex items-center justify-center">
                <Search className="w-5 h-5" />
              </div>
              <p className="font-display text-sm font-bold text-[#111827]">
                No players found
              </p>
              <p className="text-xs text-[#6B7280] max-w-xs break-words">
                No player cards match &ldquo;{trimmedSearchQuery}&rdquo;.
              </p>
              <button
                type="button"
                onClick={handleClearSearch}
                className="mt-1 min-h-[36px] px-4 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] transition-colors"
              >
                Clear Search
              </button>
            </div>
          ) : (
            <>
              <div
                className={`grid grid-cols-3 sm:grid-cols-4 gap-1.5 sm:gap-2 transition-opacity ${
                  isWaitingForSearchResults ? 'opacity-65' : 'opacity-100'
                }`}
              >
                {searchResults.map((player, index) => (
                  <TrainingGalleryCard
                    key={player.id}
                    player={player}
                    index={index}
                    hasImageError={Boolean(failedImageIds[player.id])}
                    onSelect={onSelectPlayer}
                    onImageError={handleImageError}
                  />
                ))}
              </div>
              {!isWaitingForSearchResults && searchResults.length > 0 && (
                <p className="pt-4 pb-1 text-center text-xs text-[#9CA3AF]">
                  {searchResults.length === 1
                    ? '1 player found'
                    : `${searchResults.length} players found`}
                </p>
              )}
            </>
          )}
        </>
      ) : (
        <>
          {error && (
            <div className="mb-3 rounded-2xl border border-red-200 bg-red-50/60 px-4 py-3 flex items-center justify-between gap-3">
              <p className="text-sm text-[#B91C1C]">{error}</p>
              <button
                type="button"
                onClick={() => {
                  clearPrimedTrainingSeed();
                  void loadInitialAvailable(selectedCategory, {
                    usePrimedCache: false,
                  });
                }}
                className="min-h-[36px] px-3 rounded-xl bg-white border border-black/[0.08] text-xs font-semibold text-[#111827] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 sm:gap-2">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((item) => (
                <div
                  key={item}
                  className="w-full aspect-[3/4] rounded-none bg-[#F3F4F6] animate-pulse"
                />
              ))}
            </div>
          ) : players.length === 0 ? (
            selectedCategory === 'all' ? (
              <div className="flex-1 flex flex-col items-center justify-center py-14 px-4 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-[#F8F9FA] text-[#D90429] flex items-center justify-center">
                  <User className="w-6 h-6" />
                </div>
                <p className="font-display text-base font-bold text-[#111827]">
                  No Players Added Yet
                </p>
                <p className="text-sm text-[#6B7280] max-w-xs">
                  {t('trainingEmptyDesc')}
                </p>
                {isTrainingStaff && onOpenAdmin && (
                  <button
                    type="button"
                    onClick={onOpenAdmin}
                    className="mt-1 min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold transition-colors"
                  >
                    Add First Player
                  </button>
                )}
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center py-12 px-4 text-center space-y-3">
                <div className="w-11 h-11 rounded-2xl bg-[#F8F9FA] text-[#6B7280] flex items-center justify-center">
                  <User className="w-5 h-5" />
                </div>
                <p className="font-display text-sm font-bold text-[#111827]">
                  No {getCardCategoryLabel(selectedCategory)} Players Yet
                </p>
                <p className="text-xs text-[#6B7280] max-w-xs">
                  {t('trainingEmpty')}
                </p>
                <button
                  type="button"
                  onClick={() => handleSelectCategory('all')}
                  className="min-h-[38px] px-4 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] transition-colors"
                >
                  Show All Players
                </button>
              </div>
            )
          ) : (
            <>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 sm:gap-2">
                {players.map((player, index) => (
                  <TrainingGalleryCard
                    key={player.id}
                    player={player}
                    index={index}
                    hasImageError={Boolean(failedImageIds[player.id])}
                    onSelect={onSelectPlayer}
                    onImageError={handleImageError}
                  />
                ))}
                {loadingMore &&
                  [0, 1, 2, 3].map((skeletonIdx) => (
                    <div
                      key={`skeleton-batch-${skeletonIdx}`}
                      aria-hidden="true"
                      className="w-full aspect-[3/4] rounded-none bg-[#F3F4F6] animate-pulse"
                    />
                  ))}
              </div>

              {loadMoreError && (
                <div className="mt-3 rounded-xl border border-red-200 bg-red-50/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <p className="text-xs text-[#B91C1C]">{loadMoreError}</p>
                  <button
                    type="button"
                    onClick={() => void loadNextBatch()}
                    className="min-h-[32px] px-3 rounded-lg bg-white border border-black/[0.08] text-xs font-semibold text-[#111827] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5 shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                </div>
              )}

              {hasMore && (
                <div
                  ref={sentinelRef}
                  aria-hidden="true"
                  className="h-4 w-full"
                />
              )}

              {!hasMore && !loadingMore && !loadMoreError && (
                <p className="pt-4 pb-1 text-center text-xs text-[#9CA3AF]">
                  All players loaded
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
