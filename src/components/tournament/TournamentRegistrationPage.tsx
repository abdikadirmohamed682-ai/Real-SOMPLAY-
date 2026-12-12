import { useState } from 'react';
import { Check, Lock, UserCheck, UserPlus, Users } from 'lucide-react';
import { Avatar } from '../Avatar';
import { handleSequentialFieldKeyDown } from '../../lib/mobileFormNavigation';
import {
  getPlayerDisplayName,
  getRoundLabel,
  registerForTournament,
  staffMarkPlayerStatus,
} from '../../services/tournament';
import type {
  Tournament,
  TournamentMatch,
  TournamentRegistration,
  TournamentRegistrationStatus,
} from '../../types/database';

interface TournamentRegistrationPageProps {
  tournament: Tournament;
  registrations: TournamentRegistration[];
  matches: TournamentMatch[];
  currentUserId: string | null;
  isStaff: boolean;
  onOpenProfile: (userId: string) => void;
  onOpenMatch: (matchId: string) => void;
  onRequireAuth: (
    reason: string,
    onSuccess?: (userId: string) => void | Promise<void>
  ) => void;
  onRefresh: () => Promise<void>;
}

const STATUS_LABELS: Record<TournamentRegistrationStatus, string> = {
  active: 'Active',
  withdrawn: 'Withdrawn',
  absent: 'Absent',
};

export function TournamentRegistrationPage({
  tournament,
  registrations,
  matches,
  currentUserId,
  isStaff,
  onOpenProfile,
  onOpenMatch,
  onRequireAuth,
  onRefresh,
}: TournamentRegistrationPageProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Staff inline status editor
  const [editingRegId, setEditingRegId] = useState<string | null>(null);
  const [editStatus, setEditStatus] =
    useState<TournamentRegistrationStatus>('withdrawn');
  const [editReason, setEditReason] = useState('');
  const [savingStaffStatus, setSavingStaffStatus] = useState(false);

  const activeRegistrations = registrations.filter(
    (r) => r.status === 'active'
  );
  const inactiveRegistrations = registrations.filter(
    (r) => r.status !== 'active'
  );
  const activeCount = activeRegistrations.length;
  const remainingSpots = Math.max(0, tournament.max_players - activeCount);

  const userRegistration = currentUserId
    ? registrations.find((r) => r.user_id === currentUserId) ?? null
    : null;

  const canRegister =
    Boolean(currentUserId) &&
    !userRegistration &&
    tournament.registration_open &&
    tournament.status === 'registration_open' &&
    !tournament.draw_completed &&
    activeCount < tournament.max_players;

  const handleRegister = async () => {
    if (!currentUserId) {
      onRequireAuth('register for this tournament', async () => {
        await registerForTournament(tournament.id);
        await onRefresh();
      });
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccessMessage(null);
    try {
      await registerForTournament(tournament.id);
      await onRefresh();
      setSuccessMessage('You are now registered for the tournament.');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to complete tournament registration.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenStaffEdit = (reg: TournamentRegistration) => {
    setEditingRegId(reg.id);
    setEditStatus(reg.status);
    setEditReason(reg.withdrawal_reason ?? '');
    setError(null);
  };

  const handleSaveStaffStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRegId) return;
    setSavingStaffStatus(true);
    setError(null);
    try {
      await staffMarkPlayerStatus({
        registrationId: editingRegId,
        status: editStatus,
        reason: editStatus === 'active' ? null : editReason,
      });
      setEditingRegId(null);
      setEditReason('');
      await onRefresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to update player status.'
      );
    } finally {
      setSavingStaffStatus(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Registration Action Banner */}
      <div className="bg-white rounded-2xl border border-[#1B4332]/15 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#2D6A4F]">
              Player Registration
            </p>
            <h2 className="mt-1 font-display text-lg font-bold text-[#111827]">
              32-Player Entry List
            </h2>
            <p className="mt-1 text-xs text-[#4B5563]">
              {activeCount} of {tournament.max_players} active places filled ·{' '}
              <span className="font-semibold text-[#1B4332]">
                {remainingSpots} {remainingSpots === 1 ? 'spot' : 'spots'}{' '}
                remaining
              </span>
              {inactiveRegistrations.length > 0 &&
                ` · ${inactiveRegistrations.length} withdrawn/absent`}
            </p>
          </div>

          <div className="text-right tabular-nums">
            <span className="font-display text-2xl font-bold text-[#1B4332]">
              {activeCount}
            </span>
            <span className="text-sm font-medium text-[#6B7280]"> / 32</span>
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#B91C1C]">
            {error}
          </div>
        )}

        {successMessage && (
          <div className="rounded-xl bg-[#F4F7F5] border border-[#1B4332]/20 px-3.5 py-2.5 text-xs text-[#1B4332] font-medium flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Action Control by Auth & Registration State */}
        {!currentUserId ? (
          <div className="rounded-xl bg-[#F4F7F5] border border-[#1B4332]/12 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#111827]">
                Account Required to Register
              </p>
              <p className="text-xs text-[#4B5563] mt-0.5">
                Guests can browse registered players. Sign in with your SOMPLAY
                account to claim a place.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleRegister()}
              className="min-h-[42px] px-4 rounded-xl bg-[#1B4332] hover:bg-[#143326] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              <span>Log In to Register</span>
            </button>
          </div>
        ) : userRegistration ? (
          <div className="rounded-xl bg-[#F4F7F5] border border-[#1B4332]/20 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <UserCheck className="w-5 h-5 text-[#1B4332] shrink-0" />
              <div>
                <p className="text-sm font-semibold text-[#111827]">
                  You are registered · {STATUS_LABELS[userRegistration.status]}
                  {userRegistration.seed_slot
                    ? ` · Draw Slot #${userRegistration.seed_slot}`
                    : ''}
                </p>
                {userRegistration.withdrawal_reason && (
                  <p className="text-xs text-[#4B5563] mt-0.5">
                    Note: {userRegistration.withdrawal_reason}
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : canRegister ? (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-[#4B5563]">
              Registration is verified once per account and closes automatically
              at 32 active players.
            </p>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleRegister()}
              className="min-h-[44px] px-5 rounded-xl bg-[#1B4332] hover:bg-[#143326] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              <span>
                {submitting ? 'Registering...' : 'Register for Tournament'}
              </span>
            </button>
          </div>
        ) : (
          <div className="rounded-xl bg-[#F8F9FA] border border-black/[0.08] p-3.5 flex items-center gap-2.5 text-xs text-[#4B5563]">
            <Lock className="w-4 h-4 text-[#6B7280] shrink-0" />
            <span>
              {tournament.draw_completed
                ? 'Registration is permanently closed because the 32-player draw has been completed.'
                : activeCount >= tournament.max_players
                  ? 'All 32 tournament places are filled.'
                  : 'Tournament registration is currently closed by staff.'}
            </span>
          </div>
        )}
      </div>

      {/* Real Registered Players Table / List */}
      <div className="bg-white rounded-2xl border border-black/[0.06] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-black/[0.06] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#1B4332]" />
            <h3 className="font-display text-sm font-bold text-[#111827]">
              Registered Players
            </h3>
          </div>
          <span className="text-xs font-medium text-[#6B7280] tabular-nums">
            {registrations.length} total
          </span>
        </div>

        {registrations.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <p className="font-display text-sm font-semibold text-[#111827]">
              No Registered Players Yet
            </p>
            <p className="text-xs text-[#6B7280] max-w-sm mx-auto">
              Player entries will appear here in real time as authenticated
              SOMPLAY players register.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-black/[0.06]">
            {registrations.map((reg, index) => {
              const isInactive = reg.status !== 'active';
              const isEditingThis = editingRegId === reg.id;
              const unresolvedMatch = matches.find(
                (m) =>
                  !m.winner_id &&
                  (m.player1_id === reg.user_id || m.player2_id === reg.user_id)
              );

              return (
                <li key={reg.id} className="px-3.5 sm:px-5 py-3.5 space-y-2.5">
                  <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3">
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                      <span className="w-6 text-xs font-semibold text-[#6B7280] tabular-nums shrink-0">
                        {index + 1}.
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenProfile(reg.user_id)}
                        className="shrink-0"
                        aria-label={`View ${reg.player.username} profile`}
                      >
                        <Avatar
                          src={reg.player.avatar_url}
                          name={reg.player.username}
                          size="sm"
                        />
                      </button>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenProfile(reg.user_id)}
                          className={`font-display text-sm font-bold text-left truncate block hover:underline ${
                            isInactive
                              ? 'text-[#6B7280] line-through'
                              : 'text-[#111827]'
                          }`}
                        >
                          {getPlayerDisplayName(reg.player)}
                        </button>
                        <p className="text-xs text-[#6B7280] truncate">
                          @{reg.player.username}
                          {reg.seed_slot ? ` · Draw #${reg.seed_slot}` : ''}
                          {isInactive ? ` · ${STATUS_LABELS[reg.status]}` : ''}
                        </p>
                        {reg.withdrawal_reason && (
                          <p className="text-[11px] text-[#B91C1C] mt-0.5">
                            Reason: {reg.withdrawal_reason}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-semibold ${
                          isInactive ? 'text-[#B91C1C]' : 'text-[#1B4332]'
                        }`}
                      >
                        {STATUS_LABELS[reg.status]}
                      </span>

                      {isStaff && (
                        <button
                          type="button"
                          onClick={() =>
                            isEditingThis
                              ? setEditingRegId(null)
                              : handleOpenStaffEdit(reg)
                          }
                          className="min-h-[34px] px-2.5 rounded-lg border border-black/[0.1] text-xs font-semibold text-[#374151] hover:bg-[#F3F4F6]"
                        >
                          {isEditingThis ? 'Close' : 'Manage'}
                        </button>
                      )}
                    </div>
                  </div>

                  {isStaff && isEditingThis && (
                    unresolvedMatch ? (
                      <div className="ml-0 sm:ml-9 rounded-xl bg-[#F4F7F5] border border-[#1B4332]/20 p-3 space-y-2.5">
                        <p className="text-xs font-semibold text-[#111827]">
                          Active Matchup ({getRoundLabel(unresolvedMatch.round_number)} · Match {unresolvedMatch.match_number})
                        </p>
                        <p className="text-xs text-[#4B5563] leading-relaxed">
                          Withdrawals and absences for players in active matchups must be resolved through the Walkover process in Matches so the reason is recorded and the opponent advances automatically.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenMatch(unresolvedMatch.id)}
                            className="min-h-[36px] px-3.5 rounded-lg bg-[#1B4332] hover:bg-[#143326] text-white text-xs font-semibold"
                          >
                            Resolve Walkover in Matches
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRegId(null)}
                            className="min-h-[36px] px-3 rounded-lg bg-white border border-black/[0.1] text-xs font-semibold text-[#374151]"
                          >
                            Close
                          </button>
                        </div>
                      </div>
                    ) : tournament.draw_completed ? (
                      <div className="ml-0 sm:ml-9 rounded-xl bg-[#F8F9FA] border border-black/[0.08] p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
                        <p className="text-xs text-[#4B5563]">
                          Registration statuses are locked after the draw. Active matchups are resolved via Walkover in Matches.
                        </p>
                        <button
                          type="button"
                          onClick={() => setEditingRegId(null)}
                          className="min-h-[32px] px-3 rounded-lg bg-white border border-black/[0.1] text-xs font-semibold text-[#374151] shrink-0"
                        >
                          Close
                        </button>
                      </div>
                    ) : (
                      <form
                        onSubmit={(e) => void handleSaveStaffStatus(e)}
                        className="ml-0 sm:ml-9 rounded-xl bg-[#F4F7F5] border border-[#1B4332]/15 p-3 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {(
                            ['active', 'withdrawn', 'absent'] as Array<
                              TournamentRegistrationStatus
                            >
                          ).map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setEditStatus(opt)}
                              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold border transition-colors ${
                                editStatus === opt
                                  ? 'bg-[#1B4332] border-[#1B4332] text-white'
                                  : 'bg-white border-black/[0.1] text-[#374151]'
                              }`}
                            >
                              {STATUS_LABELS[opt]}
                            </button>
                          ))}
                        </div>

                        {editStatus !== 'active' && (
                          <div>
                            <label className="block text-[11px] font-medium text-[#374151] mb-1">
                              Reason (required for withdrawal or absence)
                            </label>
                            <input
                              type="text"
                              required
                              enterKeyHint="done"
                              placeholder="Record reason..."
                              value={editReason}
                              onChange={(e) => setEditReason(e.target.value)}
                              onKeyDown={(e) =>
                                handleSequentialFieldKeyDown(e, {
                                  scopeEl: e.currentTarget.form,
                                })
                              }
                              className="w-full min-h-[38px] px-3 rounded-lg border border-black/[0.12] bg-white text-base sm:text-xs text-[#111827] focus:outline-none focus:border-[#1B4332]"
                            />
                          </div>
                        )}

                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            disabled={savingStaffStatus}
                            className="min-h-[36px] px-3.5 rounded-lg bg-[#1B4332] hover:bg-[#143326] text-white text-xs font-semibold"
                          >
                            {savingStaffStatus ? 'Saving...' : 'Update Status'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRegId(null)}
                            className="min-h-[36px] px-3 rounded-lg bg-white border border-black/[0.1] text-xs font-semibold text-[#374151]"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
