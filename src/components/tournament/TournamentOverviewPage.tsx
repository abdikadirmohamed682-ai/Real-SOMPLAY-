import { useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  Lock,
  Plus,
  Shuffle,
  SlidersHorizontal,
  Trophy,
  Unlock,
  Users,
} from 'lucide-react';
import { Avatar } from '../Avatar';
import { handleSequentialFieldKeyDown } from '../../lib/mobileFormNavigation';
import {
  formatMatchDate,
  getPlayerDisplayName,
  staffCreateTournament,
  staffRunTournamentDraw,
  staffSetRegistrationStatus,
  staffUpdateTournamentInfo,
} from '../../services/tournament';
import type {
  Tournament,
  TournamentMatch,
  TournamentPageTab,
  TournamentRegistration,
} from '../../types/database';

interface TournamentOverviewPageProps {
  tournament: Tournament;
  registrations: TournamentRegistration[];
  matches: TournamentMatch[];
  isStaff: boolean;
  onNavigateTab: (tab: TournamentPageTab) => void;
  onOpenProfile: (userId: string) => void;
  onTournamentCreated: (newId: string) => void;
  onRefresh: () => Promise<void>;
}

function getTournamentStatusLabel(tournament: Tournament): string {
  if (tournament.champion_user_id || tournament.status === 'completed') {
    return 'Completed';
  }
  if (tournament.draw_completed || tournament.status === 'in_progress') {
    return 'In Progress';
  }
  if (tournament.registration_open && tournament.status === 'registration_open') {
    return 'Registration Open';
  }
  return 'Registration Closed';
}

export function TournamentOverviewPage({
  tournament,
  registrations,
  matches,
  isStaff,
  onNavigateTab,
  onOpenProfile,
  onTournamentCreated,
  onRefresh,
}: TournamentOverviewPageProps) {
  const activeCount = registrations.filter((r) => r.status === 'active').length;
  const remainingSpots = Math.max(0, tournament.max_players - activeCount);
  const completedMatchesCount = matches.filter(
    (m) => m.winner_id !== null
  ).length;

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [confirmDrawOpen, setConfirmDrawOpen] = useState(false);

  // Edit tournament details state
  const [editingInfo, setEditingInfo] = useState(false);
  const [editTitle, setEditTitle] = useState(tournament.title);
  const [editDescription, setEditDescription] = useState(
    tournament.description
  );
  const [editStartDate, setEditStartDate] = useState(
    tournament.start_date ?? ''
  );

  // Create new tournament edition state
  const [creatingNew, setCreatingNew] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newStartDate, setNewStartDate] = useState('');

  const handleToggleRegistration = async () => {
    setBusyAction('toggle_reg');
    setActionError(null);
    setActionSuccess(null);
    try {
      await staffSetRegistrationStatus(
        tournament.id,
        !tournament.registration_open
      );
      await onRefresh();
      setActionSuccess(
        !tournament.registration_open
          ? 'Registration is now open.'
          : 'Registration is now closed.'
      );
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Unable to update registration status.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunDraw = async () => {
    setBusyAction('run_draw');
    setActionError(null);
    setActionSuccess(null);
    try {
      await staffRunTournamentDraw(tournament.id);
      setConfirmDrawOpen(false);
      await onRefresh();
      setActionSuccess(
        'Random 32-player draw completed. All 31 knockout matchups are scheduled.'
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to start tournament draw.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('save_info');
    setActionError(null);
    setActionSuccess(null);
    try {
      await staffUpdateTournamentInfo({
        tournamentId: tournament.id,
        title: editTitle,
        description: editDescription,
        startDate: editStartDate || null,
      });
      setEditingInfo(false);
      await onRefresh();
      setActionSuccess('Tournament details updated.');
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Unable to save tournament details.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('create_new');
    setActionError(null);
    setActionSuccess(null);
    try {
      const createdId = await staffCreateTournament({
        title: newTitle,
        description: newDescription,
        startDate: newStartDate || null,
      });
      setCreatingNew(false);
      setNewTitle('');
      setNewDescription('');
      setNewStartDate('');
      onTournamentCreated(createdId);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to create tournament.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const statusLabel = getTournamentStatusLabel(tournament);
  const progressPercent = Math.min(
    100,
    Math.round((activeCount / tournament.max_players) * 100)
  );

  return (
    <div className="space-y-4">
      {/* Main Overview Card */}
      <div className="bg-white rounded-2xl border border-[#1B4332]/12 overflow-hidden">
        <div className="bg-[#1B4332] text-white px-5 py-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#D8E8DF]">
              {statusLabel} · 32-Player Knockout
            </span>
            {tournament.start_date && (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#E8F1EC]">
                <Calendar className="w-3.5 h-3.5" />
                Starts {formatMatchDate(tournament.start_date)}
              </span>
            )}
          </div>
          <h2 className="mt-2 font-display text-xl font-bold text-white leading-snug">
            {tournament.title}
          </h2>
          {tournament.description && (
            <p className="mt-1.5 text-sm text-[#DCE9E2] leading-relaxed">
              {tournament.description}
            </p>
          )}
        </div>

        {/* Capacity & Progress Summary */}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-2.5 sm:gap-3">
            <div className="rounded-xl bg-[#F4F7F5] border border-[#1B4332]/10 p-2.5 sm:p-3">
              <p className="text-[11px] font-medium text-[#4B5563]">
                Registered
              </p>
              <p className="mt-1 font-display text-base sm:text-lg font-bold text-[#1B4332] tabular-nums">
                {activeCount} / {tournament.max_players}
              </p>
            </div>

            <div className="rounded-xl bg-[#F4F7F5] border border-[#1B4332]/10 p-2.5 sm:p-3">
              <p className="text-[11px] font-medium text-[#4B5563]">
                Remaining
              </p>
              <p className="mt-1 font-display text-base sm:text-lg font-bold text-[#111827] tabular-nums">
                {remainingSpots}
              </p>
            </div>

            <div className="rounded-xl bg-[#F4F7F5] border border-[#1B4332]/10 p-2.5 sm:p-3">
              <p className="text-[11px] font-medium text-[#4B5563]">
                Matches Decided
              </p>
              <p className="mt-1 font-display text-base sm:text-lg font-bold text-[#111827] tabular-nums">
                {tournament.draw_completed
                  ? `${completedMatchesCount} / ${matches.length}`
                  : '0 / 31'}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[#4B5563]">
              <span>Draw Readiness</span>
              <span className="font-semibold text-[#1B4332] tabular-nums">
                {tournament.draw_completed
                  ? 'Draw Completed'
                  : `${activeCount} of 32 Active Players`}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#E5ECE8] overflow-hidden">
              <div
                className="h-full bg-[#1B4332] transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* Quick Section Navigation */}
          <div className="pt-1 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('registration')}
              className="min-h-[42px] px-4 rounded-xl bg-[#1B4332] hover:bg-[#143326] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
            >
              <Users className="w-4 h-4" />
              <span>Registration</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('bracket')}
              className="min-h-[42px] px-4 rounded-xl border border-[#1B4332]/20 bg-white hover:bg-[#F4F7F5] text-[#1B4332] text-sm font-semibold transition-colors"
            >
              View Bracket
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('matches')}
              className="min-h-[42px] px-4 rounded-xl border border-[#1B4332]/20 bg-white hover:bg-[#F4F7F5] text-[#1B4332] text-sm font-semibold transition-colors"
            >
              Match Schedule
            </button>
          </div>
        </div>
      </div>

      {/* Champion Banner (only when Final winner is confirmed) */}
      {tournament.champion_user_id && tournament.champion_profile && (
        <div className="bg-white rounded-2xl border border-[#1B4332]/25 p-4 sm:p-5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#1B4332] text-white flex items-center justify-center shrink-0">
              <Trophy className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#2D6A4F]">
                Tournament Champion
              </p>
              <button
                type="button"
                onClick={() => onOpenProfile(tournament.champion_user_id!)}
                className="font-display text-base font-bold text-[#111827] hover:underline truncate block text-left"
              >
                {getPlayerDisplayName(tournament.champion_profile)}
              </button>
              <p className="text-xs text-[#6B7280] truncate">
                @{tournament.champion_profile.username}
              </p>
            </div>
          </div>
          <Avatar
            src={tournament.champion_profile.avatar_url}
            name={tournament.champion_profile.username}
            size="md"
          />
        </div>
      )}

      {/* Format & Rules Summary */}
      <div className="bg-white rounded-2xl border border-black/[0.06] p-5 space-y-3">
        <h3 className="font-display text-sm font-bold text-[#111827]">
          Format & Schedule Rules
        </h3>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl bg-[#F8F9FA] p-3">
            <dt className="text-xs font-semibold text-[#1B4332]">
              32-Player Knockout
            </dt>
            <dd className="mt-1 text-xs text-[#4B5563] leading-relaxed">
              Round of 32 → Round of 16 → Quarter-Finals → Semi-Finals → Final.
              Left and right bracket sides meet in one Final.
            </dd>
          </div>
          <div className="rounded-xl bg-[#F8F9FA] p-3">
            <dt className="text-xs font-semibold text-[#1B4332]">
              Two-Leg Matchups
            </dt>
            <dd className="mt-1 text-xs text-[#4B5563] leading-relaxed">
              Every round features First Leg and Second Leg on the same matchday
              with a scheduled break between legs.
            </dd>
          </div>
          <div className="rounded-xl bg-[#F8F9FA] p-3">
            <dt className="text-xs font-semibold text-[#1B4332]">
              Days 1–8 + Day 9 Final
            </dt>
            <dd className="mt-1 text-xs text-[#4B5563] leading-relaxed">
              Maximum of 8 two-leg matchups scheduled per day across Days 1–8,
              concluding with the Championship Final on Day 9.
            </dd>
          </div>
          <div className="rounded-xl bg-[#F8F9FA] p-3">
            <dt className="text-xs font-semibold text-[#1B4332]">
              Verified Progression
            </dt>
            <dd className="mt-1 text-xs text-[#4B5563] leading-relaxed">
              Winners advance by aggregate score, or recorded staff tie-break /
              walkover decision in cases of withdrawal or absence.
            </dd>
          </div>
        </dl>
      </div>

      {/* Staff Administration Panel */}
      {isStaff && (
        <div className="bg-white rounded-2xl border border-[#1B4332]/20 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[#111827]">
                Staff Tournament Controls
              </h3>
              <p className="text-xs text-[#6B7280]">
                Manage registration capacity, execute the 32-player draw, or
                update edition details.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditTitle(tournament.title);
                  setEditDescription(tournament.description);
                  setEditStartDate(tournament.start_date ?? '');
                  setEditingInfo((prev) => !prev);
                  setCreatingNew(false);
                }}
                className="min-h-[38px] px-3 rounded-lg border border-black/[0.1] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6] inline-flex items-center gap-1.5"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Edit Details</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingNew((prev) => !prev);
                  setEditingInfo(false);
                }}
                className="min-h-[38px] px-3 rounded-lg border border-[#1B4332]/25 text-xs font-semibold text-[#1B4332] hover:bg-[#F4F7F5] inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Edition</span>
              </button>
            </div>
          </div>

          {actionError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]">
              {actionError}
            </div>
          )}

          {actionSuccess && (
            <div className="rounded-xl bg-[#F4F7F5] border border-[#1B4332]/20 px-3.5 py-2.5 text-xs text-[#1B4332] font-medium flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{actionSuccess}</span>
            </div>
          )}

          {/* Primary Staff Action Buttons */}
          <div className="flex flex-wrap items-center gap-2.5">
            {!tournament.draw_completed && (
              <button
                type="button"
                disabled={
                  busyAction !== null ||
                  (!tournament.registration_open &&
                    activeCount >= tournament.max_players)
                }
                onClick={() => void handleToggleRegistration()}
                className="min-h-[42px] px-4 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#F4F7F5] disabled:opacity-50 text-sm font-semibold text-[#1B4332] inline-flex items-center gap-2 transition-colors"
              >
                {tournament.registration_open ? (
                  <>
                    <Lock className="w-4 h-4" />
                    <span>Close Registration</span>
                  </>
                ) : (
                  <>
                    <Unlock className="w-4 h-4" />
                    <span>Open Registration</span>
                  </>
                )}
              </button>
            )}

            {!tournament.draw_completed && !confirmDrawOpen && (
              <button
                type="button"
                disabled={busyAction !== null || activeCount !== 32}
                onClick={() => setConfirmDrawOpen(true)}
                className="min-h-[42px] px-4 rounded-xl bg-[#1B4332] hover:bg-[#143326] disabled:bg-[#9CA3AF] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <Shuffle className="w-4 h-4" />
                <span>
                  {activeCount === 32
                    ? 'Start Random 32-Player Draw'
                    : `Draw Requires 32 Players (${activeCount}/32)`}
                </span>
              </button>
            )}
          </div>

          {confirmDrawOpen && !tournament.draw_completed && (
            <div className="rounded-xl bg-[#F4F7F5] border border-[#1B4332]/25 p-4 space-y-3">
              <p className="text-sm font-semibold text-[#111827]">
                Confirm Random 32-Player Draw
              </p>
              <p className="text-xs text-[#4B5563] leading-relaxed">
                This randomly pairs all 32 active registered players into 16
                Round-of-32 matchups and locks the knockout bracket for this
                tournament. This action runs once and cannot be re-randomized.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleRunDraw()}
                  className="min-h-[40px] px-4 rounded-lg bg-[#1B4332] hover:bg-[#143326] disabled:opacity-60 text-white text-xs font-semibold"
                >
                  {busyAction === 'run_draw'
                    ? 'Running Draw...'
                    : 'Confirm & Generate Bracket'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => setConfirmDrawOpen(false)}
                  className="min-h-[40px] px-4 rounded-lg border border-black/[0.1] bg-white text-xs font-semibold text-[#374151]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Edit Details Form */}
          {editingInfo && (
            <form
              onSubmit={(e) => void handleSaveDetails(e)}
              className="rounded-xl bg-[#F8F9FA] border border-black/[0.08] p-4 space-y-3"
            >
              <p className="text-xs font-bold text-[#111827]">
                Update Tournament Details
              </p>
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Title
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    enterKeyHint="next"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    onKeyDown={(e) =>
                      handleSequentialFieldKeyDown(e, {
                        scopeEl: e.currentTarget.form,
                      })
                    }
                    className="w-full min-h-[40px] px-3 rounded-lg border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Day 1 Start Date (optional)
                  </label>
                  <input
                    type="date"
                    enterKeyHint="done"
                    value={editStartDate}
                    onChange={(e) => setEditStartDate(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="min-h-[40px] px-4 rounded-lg bg-[#1B4332] hover:bg-[#143326] text-white text-xs font-semibold"
                >
                  {busyAction === 'save_info' ? 'Saving...' : 'Save Changes'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingInfo(false)}
                  className="min-h-[40px] px-4 rounded-lg border border-black/[0.1] bg-white text-xs font-semibold text-[#374151]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Create New Tournament Edition Form */}
          {creatingNew && (
            <form
              onSubmit={(e) => void handleCreateTournament(e)}
              className="rounded-xl bg-[#F8F9FA] border border-black/[0.08] p-4 space-y-3"
            >
              <p className="text-xs font-bold text-[#111827]">
                Create New 32-Player Tournament Edition
              </p>
              <div className="space-y-2.5">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Tournament Title
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    enterKeyHint="next"
                    placeholder="e.g. SOMPLAY Autumn Cup"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    onKeyDown={(e) =>
                      handleSequentialFieldKeyDown(e, {
                        scopeEl: e.currentTarget.form,
                      })
                    }
                    className="w-full min-h-[40px] px-3 rounded-lg border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Tournament summary and rules..."
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Day 1 Start Date (optional)
                  </label>
                  <input
                    type="date"
                    enterKeyHint="done"
                    value={newStartDate}
                    onChange={(e) => setNewStartDate(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={busyAction !== null}
                  className="min-h-[40px] px-4 rounded-lg bg-[#1B4332] hover:bg-[#143326] text-white text-xs font-semibold"
                >
                  {busyAction === 'create_new'
                    ? 'Creating...'
                    : 'Create Edition'}
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingNew(false)}
                  className="min-h-[40px] px-4 rounded-lg border border-black/[0.1] bg-white text-xs font-semibold text-[#374151]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
