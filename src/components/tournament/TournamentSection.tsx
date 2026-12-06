import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Trophy } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  TOURNAMENT_COMING_SOON,
  getTournamentSnapshot,
  subscribeToTournamentUpdates,
  toReadableTournamentError,
} from '../../services/tournament';
import type {
  TournamentPageTab,
  TournamentSnapshot,
} from '../../types/database';
import { TournamentBracketPage } from './TournamentBracketPage';
import { TournamentMatchesPage } from './TournamentMatchesPage';
import { TournamentOverviewPage } from './TournamentOverviewPage';
import { TournamentRegistrationPage } from './TournamentRegistrationPage';

interface TournamentSectionProps {
  onOpenProfile: (userId: string) => void;
  onRequireAuth: (
    reason: string,
    onSuccess?: (userId: string) => void | Promise<void>
  ) => void;
  isActive?: boolean;
}

const TOURNAMENT_PAGES: Array<{ id: TournamentPageTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'registration', label: 'Registration' },
  { id: 'bracket', label: 'Bracket' },
  { id: 'matches', label: 'Matches' },
];

export function TournamentSection({
  onOpenProfile,
  onRequireAuth,
  isActive = true,
}: TournamentSectionProps) {
  const { user, isTrainingStaff } = useAuth();
  const [activePage, setActivePage] = useState<TournamentPageTab>('overview');
  const [selectedTournamentId, setSelectedTournamentId] = useState<
    string | null
  >(null);
  const [focusedMatchId, setFocusedMatchId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<TournamentSnapshot>({
    tournaments: [],
    activeTournament: null,
    registrations: [],
    matches: [],
  });
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const dirtyRef = useRef(false);

  const loadTournament = useCallback(
    async (silent = false, overrideId?: string | null) => {
      if (!isSupabaseConfigured) {
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);

      try {
        const next = await getTournamentSnapshot(
          overrideId !== undefined ? overrideId : selectedTournamentId
        );
        setSnapshot(next);
        if (next.activeTournament && !selectedTournamentId) {
          setSelectedTournamentId(next.activeTournament.id);
        }
      } catch (err) {
        setError(
          toReadableTournamentError(err, 'Unable to load tournament data.')
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedTournamentId]
  );

  useEffect(() => {
    if (TOURNAMENT_COMING_SOON) return;
    void loadTournament(false);
  }, [loadTournament]);

  const activeTournamentId = snapshot.activeTournament?.id ?? null;

  useEffect(() => {
    if (TOURNAMENT_COMING_SOON || !activeTournamentId) return;
    const unsubscribe = subscribeToTournamentUpdates(activeTournamentId, () => {
      if (!isActiveRef.current) {
        dirtyRef.current = true;
        return;
      }
      void loadTournament(true, activeTournamentId);
    });
    return unsubscribe;
  }, [activeTournamentId, loadTournament]);

  useEffect(() => {
    if (TOURNAMENT_COMING_SOON || !isActive || !dirtyRef.current) return;
    dirtyRef.current = false;
    void loadTournament(true, activeTournamentId);
  }, [isActive, activeTournamentId, loadTournament]);

  if (TOURNAMENT_COMING_SOON) {
    return (
      <div className="flex-1 flex flex-col bg-[#F4F7F5]/60 px-2.5 md:px-0 py-6 md:py-10">
        <div className="w-full max-w-xl mx-auto bg-white rounded-2xl border border-[#1B4332]/15 px-6 py-10 md:px-10 md:py-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-[#1B4332] text-white flex items-center justify-center mx-auto">
            <Trophy className="w-6 h-6" />
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#2D6A4F]">
              SOMPLAY Tournament
            </p>
            <h1 className="font-display text-2xl font-bold text-[#111827] tracking-tight">
              Tournaments Coming Soon
            </h1>
            <p className="text-sm text-[#4B5563] max-w-md mx-auto leading-relaxed">
              We&rsquo;re preparing exciting tournaments for the SOMPLAY
              community. This section will be available soon.
            </p>
          </div>

          <p className="text-xs font-semibold text-[#1B4332] pt-1">
            Stay tuned!
          </p>
        </div>
      </div>
    );
  }

  const handleOpenMatchFromBracket = (matchId: string) => {
    setFocusedMatchId(matchId);
    setActivePage('matches');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="flex-1 flex flex-col bg-[#F4F7F5]/60 px-2.5 md:px-0 py-3 md:py-4 space-y-3.5">
      {/* Calm Dark-Grass Green Tournament Navigation Header */}
      <div className="bg-white rounded-2xl border border-[#1B4332]/15 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#1B4332] text-white flex items-center justify-center shrink-0">
              <Trophy className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#2D6A4F]">
                SOMPLAY Tournament
              </p>
              {snapshot.tournaments.length > 1 ? (
                <select
                  value={snapshot.activeTournament?.id ?? ''}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedTournamentId(nextId);
                    void loadTournament(false, nextId);
                  }}
                  aria-label="Select tournament edition"
                  className="font-display text-sm font-bold text-[#111827] bg-transparent focus:outline-none cursor-pointer"
                >
                  {snapshot.tournaments.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="font-display text-sm font-bold text-[#111827] truncate">
                  {snapshot.activeTournament?.title ?? 'Tournament'}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadTournament(true)}
            disabled={refreshing}
            aria-label="Refresh tournament data"
            className="min-h-[34px] px-2.5 rounded-lg border border-black/[0.08] text-xs font-medium text-[#374151] hover:bg-[#F4F7F5] inline-flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>

        {/* 4 Separate Tournament Sub-Pages */}
        <nav
          aria-label="Tournament pages"
          className="grid grid-cols-4 gap-1.5 bg-[#F4F7F5] p-1 rounded-xl border border-[#1B4332]/10"
        >
          {TOURNAMENT_PAGES.map((page) => {
            const isSelected = activePage === page.id;
            return (
              <button
                key={page.id}
                type="button"
                onClick={() => setActivePage(page.id)}
                className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap truncate ${
                  isSelected
                    ? 'bg-[#1B4332] text-white shadow-xs'
                    : 'text-[#374151] hover:text-[#111827] hover:bg-white/70'
                }`}
              >
                {page.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-white rounded-2xl border border-red-200 p-4 flex items-center justify-between gap-3">
          <p className="text-xs text-[#B91C1C] leading-relaxed">{error}</p>
          <button
            type="button"
            onClick={() => void loadTournament(false)}
            className="min-h-[34px] px-3 rounded-lg bg-[#F3F4F6] text-xs font-semibold text-[#111827] hover:bg-[#E5E7EB] shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-black/[0.06] p-6 space-y-4 animate-pulse">
          <div className="h-5 w-48 bg-[#E5ECE8] rounded" />
          <div className="h-4 w-full bg-[#F4F7F5] rounded" />
          <div className="grid grid-cols-3 gap-3">
            <div className="h-16 bg-[#F4F7F5] rounded-xl" />
            <div className="h-16 bg-[#F4F7F5] rounded-xl" />
            <div className="h-16 bg-[#F4F7F5] rounded-xl" />
          </div>
        </div>
      ) : !snapshot.activeTournament ? (
        <div className="bg-white rounded-2xl border border-[#1B4332]/15 p-8 text-center space-y-2">
          <Trophy className="w-7 h-7 text-[#1B4332] mx-auto" />
          <h2 className="font-display text-base font-bold text-[#111827]">
            No Active Tournament Configured
          </h2>
          <p className="text-xs text-[#6B7280] max-w-md mx-auto">
            {error
              ? 'Resolve the database error above and click Retry.'
              : 'Run supabase/migrations/007_tournament_system.sql in Supabase SQL Editor to initialize the tournament schema.'}
          </p>
        </div>
      ) : (
        <>
          {activePage === 'overview' && (
            <TournamentOverviewPage
              tournament={snapshot.activeTournament}
              registrations={snapshot.registrations}
              matches={snapshot.matches}
              isStaff={isTrainingStaff}
              onNavigateTab={setActivePage}
              onOpenProfile={onOpenProfile}
              onTournamentCreated={(newId) => {
                setSelectedTournamentId(newId);
                void loadTournament(false, newId);
              }}
              onRefresh={() => loadTournament(true, snapshot.activeTournament?.id)}
            />
          )}

          {activePage === 'registration' && (
            <TournamentRegistrationPage
              tournament={snapshot.activeTournament}
              registrations={snapshot.registrations}
              matches={snapshot.matches}
              currentUserId={user?.id ?? null}
              isStaff={isTrainingStaff}
              onOpenProfile={onOpenProfile}
              onOpenMatch={handleOpenMatchFromBracket}
              onRequireAuth={onRequireAuth}
              onRefresh={() => loadTournament(true, snapshot.activeTournament?.id)}
            />
          )}

          {activePage === 'bracket' && (
            <TournamentBracketPage
              tournament={snapshot.activeTournament}
              matches={snapshot.matches}
              onSelectMatch={handleOpenMatchFromBracket}
              onOpenProfile={onOpenProfile}
            />
          )}

          {activePage === 'matches' && (
            <TournamentMatchesPage
              tournament={snapshot.activeTournament}
              matches={snapshot.matches}
              isStaff={isTrainingStaff}
              focusedMatchId={focusedMatchId}
              onClearFocusedMatch={() => setFocusedMatchId(null)}
              onOpenProfile={onOpenProfile}
              onRefresh={() => loadTournament(true, snapshot.activeTournament?.id)}
            />
          )}
        </>
      )}
    </div>
  );
}
