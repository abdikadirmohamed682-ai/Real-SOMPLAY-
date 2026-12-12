import { useEffect, useMemo, useState } from 'react';
import { Calendar, Check, Clock, ShieldCheck, Trophy } from 'lucide-react';
import { handleSequentialFieldKeyDown } from '../../lib/mobileFormNavigation';
import {
  formatMatchDate,
  formatMatchTime,
  getPlayerDisplayName,
  getRoundLabel,
  staffConfirmMatchWinner,
  staffUpdateMatchSchedule,
  staffUpdateMatchScores,
} from '../../services/tournament';
import type {
  Tournament,
  TournamentMatch,
  TournamentResolutionType,
} from '../../types/database';

interface TournamentMatchesPageProps {
  tournament: Tournament;
  matches: TournamentMatch[];
  isStaff: boolean;
  focusedMatchId: string | null;
  onClearFocusedMatch: () => void;
  onOpenProfile: (userId: string) => void;
  onRefresh: () => Promise<void>;
}

function toScoreOrNull(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  if (Number.isNaN(parsed) || parsed < 0) return null;
  return Math.floor(parsed);
}

function getResolutionSummary(match: TournamentMatch): string | null {
  if (!match.winner_id || !match.winner) return null;
  const winnerName = getPlayerDisplayName(match.winner);
  switch (match.resolution_type) {
    case 'aggregate':
      return `Winner: ${winnerName} (Aggregate)`;
    case 'staff_tiebreak':
      return `Winner: ${winnerName} · Staff Decision: ${match.resolution_reason || 'Recorded'}`;
    case 'walkover_withdrawal':
      return `Winner: ${winnerName} · Walkover (Withdrawal: ${match.resolution_reason || 'Recorded'})`;
    case 'walkover_absence':
      return `Winner: ${winnerName} · Walkover (Absence: ${match.resolution_reason || 'Recorded'})`;
    default:
      return `Winner: ${winnerName}`;
  }
}

export function TournamentMatchesPage({
  tournament,
  matches,
  isStaff,
  focusedMatchId,
  onClearFocusedMatch,
  onOpenProfile,
  onRefresh,
}: TournamentMatchesPageProps) {
  const [selectedDay, setSelectedDay] = useState<number | 'all'>('all');
  const [selectedRound, setSelectedRound] = useState<number | 'all'>('all');
  const [managingMatchId, setManagingMatchId] = useState<string | null>(
    focusedMatchId
  );

  // Schedule form state
  const [schedDay, setSchedDay] = useState<number>(1);
  const [schedDate, setSchedDate] = useState<string>('');
  const [schedLeg1Time, setSchedLeg1Time] = useState<string>('');
  const [schedLeg2Time, setSchedLeg2Time] = useState<string>('');

  // Score form state
  const [leg1P1, setLeg1P1] = useState<string>('');
  const [leg1P2, setLeg1P2] = useState<string>('');
  const [leg2P1, setLeg2P1] = useState<string>('');
  const [leg2P2, setLeg2P2] = useState<string>('');

  // Winner / Tiebreak / Walkover state
  const [tieWinnerId, setTieWinnerId] = useState<string>('');
  const [tieReason, setTieReason] = useState<string>('');
  const [showWalkover, setShowWalkover] = useState(false);
  const [walkoverWinnerId, setWalkoverWinnerId] = useState<string>('');
  const [walkoverType, setWalkoverType] = useState<
    'walkover_withdrawal' | 'walkover_absence'
  >('walkover_withdrawal');
  const [walkoverReason, setWalkoverReason] = useState<string>('');

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const openManageMatch = (match: TournamentMatch) => {
    setManagingMatchId(match.id);
    setSchedDay(match.round_number === 5 ? 9 : (match.scheduled_day ?? 1));
    setSchedDate(match.match_date ?? '');
    setSchedLeg1Time(match.leg1_time ? match.leg1_time.slice(0, 5) : '14:00');
    setSchedLeg2Time(match.leg2_time ? match.leg2_time.slice(0, 5) : '16:00');
    setLeg1P1(
      match.leg1_player1_score !== null ? String(match.leg1_player1_score) : ''
    );
    setLeg1P2(
      match.leg1_player2_score !== null ? String(match.leg1_player2_score) : ''
    );
    setLeg2P1(
      match.leg2_player1_score !== null ? String(match.leg2_player1_score) : ''
    );
    setLeg2P2(
      match.leg2_player2_score !== null ? String(match.leg2_player2_score) : ''
    );
    setTieWinnerId(match.player1_id ?? '');
    setTieReason('');
    setShowWalkover(false);
    setWalkoverWinnerId(match.player1_id ?? '');
    setWalkoverType('walkover_withdrawal');
    setWalkoverReason('');
    setError(null);
    setSuccess(null);
  };

  useEffect(() => {
    if (!focusedMatchId) return;
    const target = matches.find((m) => m.id === focusedMatchId);
    if (!target) return;
    setSelectedDay('all');
    setSelectedRound('all');
    if (isStaff) {
      openManageMatch(target);
    }
  }, [focusedMatchId, matches, isStaff]);

  const matchesPerDay = useMemo(() => {
    const counts = new Map<number, number>();
    for (let d = 1; d <= 9; d += 1) counts.set(d, 0);
    for (const m of matches) {
      if (m.scheduled_day) {
        counts.set(m.scheduled_day, (counts.get(m.scheduled_day) ?? 0) + 1);
      }
    }
    return counts;
  }, [matches]);

  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      if (selectedDay !== 'all' && m.scheduled_day !== selectedDay) {
        return false;
      }
      if (selectedRound !== 'all' && m.round_number !== selectedRound) {
        return false;
      }
      return true;
    });
  }, [matches, selectedDay, selectedRound]);

  if (!tournament.draw_completed || matches.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-[#1B4332]/15 p-8 text-center space-y-2">
        <div className="w-11 h-11 rounded-xl bg-[#F4F7F5] text-[#1B4332] flex items-center justify-center mx-auto">
          <Calendar className="w-5 h-5" />
        </div>
        <h2 className="font-display text-base font-bold text-[#111827]">
          No Matches Scheduled Yet
        </h2>
        <p className="text-xs text-[#6B7280] max-w-md mx-auto leading-relaxed">
          Matchdays 1–8 and the Day 9 Final are generated when all 32 active
          players are registered and staff execute the tournament draw.
        </p>
      </div>
    );
  }

  const handleSaveSchedule = async (matchId: string) => {
    setBusy('schedule');
    setError(null);
    setSuccess(null);
    try {
      await staffUpdateMatchSchedule({
        matchId,
        scheduledDay: schedDay,
        matchDate: schedDate || null,
        leg1Time: schedLeg1Time || null,
        leg2Time: schedLeg2Time || null,
      });
      await onRefresh();
      setSuccess('Match schedule updated.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save match schedule.'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleSaveScores = async (matchId: string) => {
    setBusy('scores');
    setError(null);
    setSuccess(null);
    try {
      await staffUpdateMatchScores({
        matchId,
        leg1Player1: toScoreOrNull(leg1P1),
        leg1Player2: toScoreOrNull(leg1P2),
        leg2Player1: toScoreOrNull(leg2P1),
        leg2Player2: toScoreOrNull(leg2P2),
      });
      await onRefresh();
      setSuccess('Leg scores saved.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save match scores.'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmWinner = async (params: {
    matchId: string;
    winnerId: string;
    resolutionType: Exclude<TournamentResolutionType, 'pending'>;
    reason?: string;
  }) => {
    setBusy('confirm');
    setError(null);
    setSuccess(null);
    try {
      await staffConfirmMatchWinner(params);
      await onRefresh();
      setManagingMatchId(null);
      setSuccess('Winner confirmed and advanced to next round.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to confirm match winner.'
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Schedule Day & Round Filters */}
      <div className="bg-white rounded-2xl border border-black/[0.06] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-bold text-[#111827]">
            Match Schedule (Days 1–9)
          </h2>
          {focusedMatchId && (
            <button
              type="button"
              onClick={onClearFocusedMatch}
              className="text-xs font-semibold text-[#1B4332] hover:underline"
            >
              Clear Focus
            </button>
          )}
        </div>

        {/* Day Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          <button
            type="button"
            onClick={() => setSelectedDay('all')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
              selectedDay === 'all'
                ? 'bg-[#1B4332] border-[#1B4332] text-white'
                : 'bg-white border-black/[0.1] text-[#374151] hover:bg-[#F4F7F5]'
            }`}
          >
            All Days ({matches.length})
          </button>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((dayNum) => {
            const count = matchesPerDay.get(dayNum) ?? 0;
            return (
              <button
                key={dayNum}
                type="button"
                onClick={() => setSelectedDay(dayNum)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors tabular-nums ${
                  selectedDay === dayNum
                    ? 'bg-[#1B4332] border-[#1B4332] text-white'
                    : 'bg-white border-black/[0.1] text-[#374151] hover:bg-[#F4F7F5]'
                }`}
              >
                {dayNum === 9 ? 'Day 9 Final' : `Day ${dayNum}`} ({count})
              </button>
            );
          })}
        </div>

        {/* Round Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {[
            { id: 'all' as const, label: 'All Rounds' },
            { id: 1, label: 'Round of 32' },
            { id: 2, label: 'Round of 16' },
            { id: 3, label: 'Quarter-Finals' },
            { id: 4, label: 'Semi-Finals' },
            { id: 5, label: 'Final' },
          ].map((r) => (
            <button
              key={String(r.id)}
              type="button"
              onClick={() => setSelectedRound(r.id)}
              className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                selectedRound === r.id
                  ? 'bg-[#F4F7F5] text-[#1B4332] border border-[#1B4332]/25'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* Matches List */}
      {filteredMatches.length === 0 ? (
        <div className="bg-white rounded-2xl border border-black/[0.06] p-8 text-center text-xs text-[#6B7280]">
          No matchups match the selected day and round filter.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredMatches.map((match) => {
            const isManaging = managingMatchId === match.id;
            const isFocused = focusedMatchId === match.id;
            const hasPlayers = Boolean(match.player1_id && match.player2_id);
            const hasBothLegScores =
              match.leg1_player1_score !== null &&
              match.leg1_player2_score !== null &&
              match.leg2_player1_score !== null &&
              match.leg2_player2_score !== null;
            const aggP1 = hasBothLegScores
              ? (match.leg1_player1_score ?? 0) +
                (match.leg2_player1_score ?? 0)
              : null;
            const aggP2 = hasBothLegScores
              ? (match.leg1_player2_score ?? 0) +
                (match.leg2_player2_score ?? 0)
              : null;
            const isTied = aggP1 !== null && aggP2 !== null && aggP1 === aggP2;
            const aggLeaderId =
              aggP1 !== null && aggP2 !== null && aggP1 !== aggP2
                ? aggP1 > aggP2
                  ? match.player1_id
                  : match.player2_id
                : null;
            const aggLeaderName =
              aggLeaderId === match.player1_id
                ? getPlayerDisplayName(match.player1)
                : aggLeaderId === match.player2_id
                  ? getPlayerDisplayName(match.player2)
                  : null;

            const resolutionText = getResolutionSummary(match);

            return (
              <div
                key={match.id}
                className={`bg-white rounded-2xl border p-4 space-y-3 transition-colors ${
                  isFocused
                    ? 'border-[#1B4332] ring-2 ring-[#1B4332]/15'
                    : 'border-black/[0.07]'
                }`}
              >
                {/* Top Match Metadata Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-semibold text-[#1B4332] flex items-center gap-1.5">
                    {match.round_number === 5 && (
                      <Trophy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {getRoundLabel(match.round_number)} · Match{' '}
                      {match.match_number}
                    </span>
                    {match.bracket_side !== 'center' && (
                      <span className="text-[#6B7280] font-normal">
                        · {match.bracket_side === 'left' ? 'Left' : 'Right'} Side
                      </span>
                    )}
                  </div>

                  <div className="text-[#6B7280] flex items-center gap-2">
                    <span>
                      {match.scheduled_day
                        ? `Day ${match.scheduled_day}`
                        : 'Day TBD'}
                      {match.match_date
                        ? ` · ${formatMatchDate(match.match_date)}`
                        : ''}
                    </span>
                    {isStaff && (
                      <button
                        type="button"
                        onClick={() =>
                          isManaging
                            ? setManagingMatchId(null)
                            : openManageMatch(match)
                        }
                        className="min-h-[30px] px-2.5 rounded-lg border border-[#1B4332]/25 text-[11px] font-semibold text-[#1B4332] hover:bg-[#F4F7F5]"
                      >
                        {isManaging ? 'Close' : 'Manage'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Players & Aggregate Grid */}
                <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.06] overflow-hidden">
                  <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-[#6B7280] border-b border-black/[0.06]">
                    <span>Player</span>
                    <span className="w-9 sm:w-12 text-center">Leg 1</span>
                    <span className="w-9 sm:w-12 text-center">Leg 2</span>
                    <span className="w-9 sm:w-12 text-center text-[#1B4332]">Agg</span>
                  </div>

                  {[
                    {
                      id: match.player1_id,
                      profile: match.player1,
                      l1: match.leg1_player1_score,
                      l2: match.leg2_player1_score,
                      agg: aggP1,
                    },
                    {
                      id: match.player2_id,
                      profile: match.player2,
                      l1: match.leg1_player2_score,
                      l2: match.leg2_player2_score,
                      agg: aggP2,
                    },
                  ].map((row, idx) => {
                    const isWinner =
                      Boolean(match.winner_id) && match.winner_id === row.id;
                    const isLoser = Boolean(match.winner_id) && !isWinner;
                    return (
                      <div
                        key={idx}
                        className={`grid grid-cols-[1fr_auto_auto_auto] items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-2.5 text-sm ${
                          idx === 0 ? 'border-b border-black/[0.05]' : ''
                        } ${isWinner ? 'bg-[#F4F7F5]' : ''}`}
                      >
                        {row.id && row.profile ? (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(row.id!)}
                            className={`text-left truncate min-w-0 hover:underline ${
                              isWinner
                                ? 'font-bold text-[#1B4332]'
                                : isLoser
                                  ? 'text-[#9CA3AF]'
                                  : 'font-semibold text-[#111827]'
                            }`}
                          >
                            {getPlayerDisplayName(row.profile)}
                          </button>
                        ) : (
                          <span className="text-[#9CA3AF]">TBD</span>
                        )}

                        <span className="w-9 sm:w-12 text-center tabular-nums text-[#374151]">
                          {row.l1 !== null ? row.l1 : '–'}
                        </span>
                        <span className="w-9 sm:w-12 text-center tabular-nums text-[#374151]">
                          {row.l2 !== null ? row.l2 : '–'}
                        </span>
                        <span
                          className={`w-9 sm:w-12 text-center tabular-nums font-bold ${
                            isWinner ? 'text-[#1B4332]' : 'text-[#111827]'
                          }`}
                        >
                          {row.agg !== null ? row.agg : '–'}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Same-day Leg Times & Resolution */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4B5563]">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>
                      First Leg: {formatMatchTime(match.leg1_time)} · Second
                      Leg: {formatMatchTime(match.leg2_time)}
                    </span>
                  </span>
                  {resolutionText && (
                    <span className="font-semibold text-[#1B4332] inline-flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{resolutionText}</span>
                    </span>
                  )}
                </div>

                {/* Staff Inline Match Management Panel */}
                {isStaff && isManaging && (
                  <div className="rounded-xl bg-[#F4F7F5] border border-[#1B4332]/20 p-4 space-y-4">
                    {error && (
                      <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-[#B91C1C]">
                        {error}
                      </div>
                    )}
                    {success && (
                      <div className="rounded-lg bg-white border border-[#1B4332]/20 px-3 py-2 text-xs text-[#1B4332] font-medium flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5" />
                        <span>{success}</span>
                      </div>
                    )}

                    {/* 1. Schedule Editor */}
                    <div className="space-y-2" data-form-scope="match-schedule">
                      <p className="text-xs font-bold text-[#111827]">
                        Matchday & Same-Day Leg Schedule
                      </p>
                      <div className="grid grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-[#374151] mb-1">
                            {match.round_number === 5
                              ? 'Matchday (Locked to Day 9)'
                              : 'Matchday (1–9)'}
                          </label>
                          <select
                            value={match.round_number === 5 ? 9 : schedDay}
                            disabled={match.round_number === 5}
                            onChange={(e) => setSchedDay(Number(e.target.value))}
                            className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/[0.12] bg-white disabled:bg-[#F3F4F6] disabled:text-[#4B5563] text-base sm:text-xs text-[#111827]"
                          >
                            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                              <option key={d} value={d}>
                                {d === 9 ? 'Day 9 (Final)' : `Day ${d}`} (
                                {matchesPerDay.get(d) ?? 0}/8)
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#374151] mb-1">
                            Date
                          </label>
                          <input
                            type="date"
                            enterKeyHint="next"
                            value={schedDate}
                            onChange={(e) => setSchedDate(e.target.value)}
                            onKeyDown={(e) =>
                              handleSequentialFieldKeyDown(e, {
                                scopeEl: e.currentTarget.closest('[data-form-scope]') as HTMLElement | null,
                              })
                            }
                            className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/[0.12] bg-white text-base sm:text-xs text-[#111827]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#374151] mb-1">
                            First Leg Time
                          </label>
                          <input
                            type="time"
                            enterKeyHint="next"
                            value={schedLeg1Time}
                            onChange={(e) => setSchedLeg1Time(e.target.value)}
                            onKeyDown={(e) =>
                              handleSequentialFieldKeyDown(e, {
                                scopeEl: e.currentTarget.closest('[data-form-scope]') as HTMLElement | null,
                              })
                            }
                            className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/[0.12] bg-white text-base sm:text-xs text-[#111827]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#374151] mb-1">
                            Second Leg Time
                          </label>
                          <input
                            type="time"
                            enterKeyHint="done"
                            value={schedLeg2Time}
                            onChange={(e) => setSchedLeg2Time(e.target.value)}
                            onKeyDown={(e) =>
                              handleSequentialFieldKeyDown(e, {
                                scopeEl: e.currentTarget.closest('[data-form-scope]') as HTMLElement | null,
                                onSubmitLast: () => {
                                  if (busy === null) {
                                    void handleSaveSchedule(match.id);
                                  }
                                },
                              })
                            }
                            className="w-full min-h-[38px] px-2.5 rounded-lg border border-black/[0.12] bg-white text-base sm:text-xs text-[#111827]"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void handleSaveSchedule(match.id)}
                        className="min-h-[36px] px-3.5 rounded-lg bg-white border border-[#1B4332]/25 hover:bg-[#E8F1EC] text-xs font-semibold text-[#1B4332]"
                      >
                        {busy === 'schedule' ? 'Saving...' : 'Save Schedule'}
                      </button>
                    </div>

                    {/* 2. Scores & Winner Confirmation */}
                    {hasPlayers && !match.winner_id && (
                      <>
                        <div className="pt-3 border-t border-black/[0.08] space-y-2.5" data-form-scope="match-scores">
                          <p className="text-xs font-bold text-[#111827]">
                            First Leg & Second Leg Scores
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="rounded-lg bg-white border border-black/[0.08] p-2.5 space-y-1.5">
                              <p className="text-[11px] font-semibold text-[#374151]">
                                First Leg
                              </p>
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[10px] text-[#6B7280] truncate">
                                    {getPlayerDisplayName(match.player1)}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    inputMode="numeric"
                                    enterKeyHint="next"
                                    value={leg1P1}
                                    onChange={(e) => setLeg1P1(e.target.value)}
                                    onKeyDown={(e) =>
                                      handleSequentialFieldKeyDown(e, {
                                        scopeEl: e.currentTarget.closest('[data-form-scope]') as HTMLElement | null,
                                      })
                                    }
                                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-black/[0.12] text-base sm:text-sm tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] text-[#6B7280] truncate">
                                    {getPlayerDisplayName(match.player2)}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    inputMode="numeric"
                                    enterKeyHint={
                                      match.leg1_player1_score === null ||
                                      match.leg1_player2_score === null
                                        ? 'done'
                                        : 'next'
                                    }
                                    value={leg1P2}
                                    onChange={(e) => setLeg1P2(e.target.value)}
                                    onKeyDown={(e) =>
                                      handleSequentialFieldKeyDown(e, {
                                        scopeEl: e.currentTarget.closest('[data-form-scope]') as HTMLElement | null,
                                        onSubmitLast: () => {
                                          if (busy === null) {
                                            void handleSaveScores(match.id);
                                          }
                                        },
                                      })
                                    }
                                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-black/[0.12] text-base sm:text-sm tabular-nums"
                                  />
                                </div>
                              </div>
                            </div>

                            <div className="rounded-lg bg-white border border-black/[0.08] p-2.5 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[11px] font-semibold text-[#374151]">
                                  Second Leg
                                </p>
                                {(match.leg1_player1_score === null ||
                                  match.leg1_player2_score === null) && (
                                  <span className="text-[10px] text-[#6B7280]">
                                    Save First Leg first
                                  </span>
                                )}
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[10px] text-[#6B7280] truncate">
                                    {getPlayerDisplayName(match.player1)}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    inputMode="numeric"
                                    enterKeyHint="next"
                                    disabled={
                                      match.leg1_player1_score === null ||
                                      match.leg1_player2_score === null
                                    }
                                    value={leg2P1}
                                    onChange={(e) => setLeg2P1(e.target.value)}
                                    onKeyDown={(e) =>
                                      handleSequentialFieldKeyDown(e, {
                                        scopeEl: e.currentTarget.closest('[data-form-scope]') as HTMLElement | null,
                                      })
                                    }
                                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-black/[0.12] disabled:bg-[#F3F4F6] disabled:text-[#9CA3AF] text-base sm:text-sm tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] text-[#6B7280] truncate">
                                    {getPlayerDisplayName(match.player2)}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    inputMode="numeric"
                                    enterKeyHint="done"
                                    disabled={
                                      match.leg1_player1_score === null ||
                                      match.leg1_player2_score === null
                                    }
                                    value={leg2P2}
                                    onChange={(e) => setLeg2P2(e.target.value)}
                                    onKeyDown={(e) =>
                                      handleSequentialFieldKeyDown(e, {
                                        scopeEl: e.currentTarget.closest('[data-form-scope]') as HTMLElement | null,
                                        onSubmitLast: () => {
                                          if (busy === null) {
                                            void handleSaveScores(match.id);
                                          }
                                        },
                                      })
                                    }
                                    className="w-full min-h-[36px] px-2.5 rounded-lg border border-black/[0.12] disabled:bg-[#F3F4F6] disabled:text-[#9CA3AF] text-base sm:text-sm tabular-nums"
                                  />
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => void handleSaveScores(match.id)}
                              className="min-h-[38px] px-4 rounded-lg bg-[#1B4332] hover:bg-[#143326] text-white text-xs font-semibold"
                            >
                              {busy === 'scores'
                                ? 'Saving Scores...'
                                : 'Save Scores'}
                            </button>

                            {aggLeaderId && aggLeaderName && (
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() =>
                                  void handleConfirmWinner({
                                    matchId: match.id,
                                    winnerId: aggLeaderId,
                                    resolutionType: 'aggregate',
                                  })
                                }
                                className="min-h-[38px] px-4 rounded-lg bg-[#2D6A4F] hover:bg-[#1B4332] text-white text-xs font-semibold"
                              >
                                Confirm Winner: {aggLeaderName} ({aggP1}–{aggP2}
                                )
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Tied Aggregate Staff Decision */}
                        {isTied && (
                          <div className="pt-3 border-t border-black/[0.08] space-y-2.5">
                            <p className="text-xs font-bold text-[#111827]">
                              Aggregate Tied ({aggP1}–{aggP2}) — Record Staff
                              Decision
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {[
                                {
                                  id: match.player1_id!,
                                  name: getPlayerDisplayName(match.player1),
                                },
                                {
                                  id: match.player2_id!,
                                  name: getPlayerDisplayName(match.player2),
                                },
                              ].map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => setTieWinnerId(opt.id)}
                                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border ${
                                    tieWinnerId === opt.id
                                      ? 'bg-[#1B4332] border-[#1B4332] text-white'
                                      : 'bg-white border-black/[0.1] text-[#374151]'
                                  }`}
                                >
                                  Advance {opt.name}
                                </button>
                              ))}
                            </div>
                            <input
                              type="text"
                              enterKeyHint="done"
                              placeholder="Record decision reason..."
                              value={tieReason}
                              onChange={(e) => setTieReason(e.target.value)}
                              onKeyDown={(e) =>
                                handleSequentialFieldKeyDown(e, {
                                  onSubmitLast: () => {
                                    if (busy === null && tieWinnerId) {
                                      void handleConfirmWinner({
                                        matchId: match.id,
                                        winnerId: tieWinnerId,
                                        resolutionType: 'staff_tiebreak',
                                        reason: tieReason,
                                      });
                                    }
                                  },
                                })
                              }
                              className="w-full min-h-[38px] px-3 rounded-lg border border-black/[0.12] bg-white text-base sm:text-xs text-[#111827]"
                            />
                            <button
                              type="button"
                              disabled={busy !== null || !tieWinnerId}
                              onClick={() =>
                                void handleConfirmWinner({
                                  matchId: match.id,
                                  winnerId: tieWinnerId,
                                  resolutionType: 'staff_tiebreak',
                                  reason: tieReason,
                                })
                              }
                              className="min-h-[38px] px-4 rounded-lg bg-[#1B4332] hover:bg-[#143326] text-white text-xs font-semibold"
                            >
                              Confirm Tied-Aggregate Winner
                            </button>
                          </div>
                        )}

                        {/* Walkover (Withdrawal / Absence) */}
                        <div className="pt-3 border-t border-black/[0.08] space-y-2">
                          <button
                            type="button"
                            onClick={() => setShowWalkover((prev) => !prev)}
                            className="text-xs font-semibold text-[#B91C1C] hover:underline"
                          >
                            {showWalkover
                              ? 'Hide Withdrawal / Absence Walkover'
                              : 'Confirm Walkover (Player Withdrawal / Absence)'}
                          </button>

                          {showWalkover && (
                            <div className="rounded-lg bg-white border border-black/[0.08] p-3 space-y-2.5">
                              <div className="flex flex-wrap gap-2">
                                {[
                                  {
                                    id: match.player1_id!,
                                    name: getPlayerDisplayName(match.player1),
                                  },
                                  {
                                    id: match.player2_id!,
                                    name: getPlayerDisplayName(match.player2),
                                  },
                                ].map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setWalkoverWinnerId(opt.id)}
                                    className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border ${
                                      walkoverWinnerId === opt.id
                                        ? 'bg-[#1B4332] border-[#1B4332] text-white'
                                        : 'bg-white border-black/[0.1] text-[#374151]'
                                    }`}
                                  >
                                    Advance {opt.name}
                                  </button>
                                ))}
                              </div>

                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setWalkoverType('walkover_withdrawal')
                                  }
                                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border ${
                                    walkoverType === 'walkover_withdrawal'
                                      ? 'bg-[#111827] border-[#111827] text-white'
                                      : 'bg-white border-black/[0.1] text-[#374151]'
                                  }`}
                                >
                                  Opponent Withdrawn
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setWalkoverType('walkover_absence')
                                  }
                                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border ${
                                    walkoverType === 'walkover_absence'
                                      ? 'bg-[#111827] border-[#111827] text-white'
                                      : 'bg-white border-black/[0.1] text-[#374151]'
                                  }`}
                                >
                                  Opponent Absent
                                </button>
                              </div>

                              <input
                                type="text"
                                enterKeyHint="done"
                                placeholder="Record withdrawal or absence reason..."
                                value={walkoverReason}
                                onChange={(e) =>
                                  setWalkoverReason(e.target.value)
                                }
                                onKeyDown={(e) =>
                                  handleSequentialFieldKeyDown(e, {
                                    onSubmitLast: () => {
                                      if (busy === null && walkoverWinnerId) {
                                        void handleConfirmWinner({
                                          matchId: match.id,
                                          winnerId: walkoverWinnerId,
                                          resolutionType: walkoverType,
                                          reason: walkoverReason,
                                        });
                                      }
                                    },
                                  })
                                }
                                className="w-full min-h-[38px] px-3 rounded-lg border border-black/[0.12] bg-white text-base sm:text-xs text-[#111827]"
                              />

                              <button
                                type="button"
                                disabled={busy !== null || !walkoverWinnerId}
                                onClick={() =>
                                  void handleConfirmWinner({
                                    matchId: match.id,
                                    winnerId: walkoverWinnerId,
                                    resolutionType: walkoverType,
                                    reason: walkoverReason,
                                  })
                                }
                                className="min-h-[36px] px-4 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold"
                              >
                                Confirm Walkover Winner
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {!hasPlayers && !match.winner_id && (
                      <p className="text-xs text-[#6B7280] pt-2 border-t border-black/[0.08]">
                        Both players must qualify into this matchup before scores
                        or a winner can be recorded.
                      </p>
                    )}

                    {match.winner_id && (
                      <p className="text-xs font-semibold text-[#1B4332] pt-2 border-t border-black/[0.08]">
                        Match result is confirmed and locked.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
