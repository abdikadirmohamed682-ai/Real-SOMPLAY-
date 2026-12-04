import {
  createRealtimeChannelName,
  requireSupabase,
  supabase,
} from '../lib/supabase';
import type {
  Profile,
  Tournament,
  TournamentMatch,
  TournamentRegistration,
  TournamentRegistrationStatus,
  TournamentResolutionType,
  TournamentSnapshot,
} from '../types/database';
import { PUBLIC_PROFILE_COLUMNS } from './profiles';

/**
 * Temporary Coming Soon lock for the Tournament section.
 * Set to `false` to re-enable the full Tournament UI and Supabase RPC actions.
 */
export const TOURNAMENT_COMING_SOON = true;

function assertTournamentEnabled(): void {
  if (TOURNAMENT_COMING_SOON) {
    throw new Error('Tournaments are coming soon and currently unavailable.');
  }
}

const FALLBACK_PROFILE = (userId: string): Profile => ({
  id: userId,
  username: 'player',
  full_name: 'Player',
  bio: '',
  avatar_url: null,
  created_at: '',
  updated_at: '',
});

export function toReadableTournamentError(
  err: unknown,
  fallback: string
): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  if (err && typeof err === 'object') {
    const maybeErr = err as {
      code?: unknown;
      message?: unknown;
      hint?: unknown;
    };
    const msg =
      typeof maybeErr.message === 'string' ? maybeErr.message.trim() : '';
    const code =
      typeof maybeErr.code === 'string' ? maybeErr.code.trim() : '';
    const hint =
      typeof maybeErr.hint === 'string' ? maybeErr.hint.trim() : '';

    if (
      code === 'PGRST205' ||
      code === '42P01' ||
      msg.includes('tournament_registrations') ||
      msg.includes('tournament_matches') ||
      msg.includes('public.tournaments')
    ) {
      return `Tournament database tables are not initialized (${code || 'schema'}). Run supabase/migrations/007_tournament_system.sql in Supabase SQL Editor.`;
    }
    if (msg) {
      return code ? `${msg} (${code}${hint ? ` — ${hint}` : ''})` : msg;
    }
  }
  return fallback;
}

function throwTournamentError(err: unknown, fallback: string): never {
  throw new Error(toReadableTournamentError(err, fallback));
}

async function fetchProfilesMap(
  userIds: Array<string | null | undefined>
): Promise<Map<string, Profile>> {
  const uniqueIds = Array.from(
    new Set(userIds.filter((id): id is string => Boolean(id)))
  );
  const map = new Map<string, Profile>();
  if (uniqueIds.length === 0) return map;

  const client = requireSupabase();
  const { data, error } = await client
    .from('profiles')
    .select(PUBLIC_PROFILE_COLUMNS)
    .in('id', uniqueIds);

  if (error) {
    throwTournamentError(error, 'Unable to load player profiles.');
  }

  for (const row of (data ?? []) as Profile[]) {
    map.set(row.id, row);
  }
  return map;
}

export function getRoundLabel(roundNumber: number): string {
  switch (roundNumber) {
    case 1:
      return 'Round of 32';
    case 2:
      return 'Round of 16';
    case 3:
      return 'Quarter-Finals';
    case 4:
      return 'Semi-Finals';
    case 5:
      return 'Final';
    default:
      return `Round ${roundNumber}`;
  }
}

export function formatMatchTime(timeStr: string | null): string {
  if (!timeStr) return 'TBD';
  const parts = timeStr.split(':');
  if (parts.length < 2) return timeStr;
  const hourNum = Number(parts[0]);
  const minute = parts[1];
  if (Number.isNaN(hourNum)) return timeStr;
  const suffix = hourNum >= 12 ? 'PM' : 'AM';
  const hour12 = hourNum % 12 === 0 ? 12 : hourNum % 12;
  return `${hour12}:${minute} ${suffix}`;
}

export function formatMatchDate(dateStr: string | null): string {
  if (!dateStr) return 'Date TBD';
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function getPlayerDisplayName(profile: Profile | null | undefined): string {
  if (!profile) return 'TBD';
  const full = profile.full_name?.trim();
  const username = profile.username?.trim();
  if (full && full.toLowerCase() !== username?.toLowerCase()) {
    return full;
  }
  return username || 'Player';
}

export async function getTournamentSnapshot(
  selectedTournamentId?: string | null
): Promise<TournamentSnapshot> {
  const client = requireSupabase();

  const { data: tournamentRows, error: tErr } = await client
    .from('tournaments')
    .select(
      'id, title, description, max_players, status, registration_open, draw_completed, draw_completed_at, draw_completed_by, champion_user_id, start_date, created_by, created_at, updated_at'
    )
    .order('created_at', { ascending: false });

  if (tErr) throwTournamentError(tErr, 'Unable to load tournaments.');

  const rawTournaments = (tournamentRows ?? []) as Tournament[];
  if (rawTournaments.length === 0) {
    return {
      tournaments: [],
      activeTournament: null,
      registrations: [],
      matches: [],
    };
  }

  const chosenTournament =
    (selectedTournamentId
      ? rawTournaments.find((t) => t.id === selectedTournamentId)
      : undefined) ?? rawTournaments[0];

  const [regsRes, matchesRes] = await Promise.all([
    client
      .from('tournament_registrations')
      .select(
        'id, tournament_id, user_id, status, withdrawal_reason, seed_slot, registered_at, updated_at'
      )
      .eq('tournament_id', chosenTournament.id)
      .order('registered_at', { ascending: true }),
    client
      .from('tournament_matches')
      .select(
        'id, tournament_id, round_number, match_number, bracket_side, next_match_id, next_match_slot, player1_id, player2_id, scheduled_day, match_date, leg1_time, leg2_time, leg1_player1_score, leg1_player2_score, leg2_player1_score, leg2_player2_score, winner_id, resolution_type, resolution_reason, status, confirmed_by, confirmed_at, created_at, updated_at'
      )
      .eq('tournament_id', chosenTournament.id)
      .order('round_number', { ascending: true })
      .order('match_number', { ascending: true }),
  ]);

  if (regsRes.error) {
    throwTournamentError(
      regsRes.error,
      'Unable to load tournament registrations.'
    );
  }
  if (matchesRes.error) {
    throwTournamentError(matchesRes.error, 'Unable to load tournament matches.');
  }

  const rawRegs = (regsRes.data ?? []) as Array<
    Omit<TournamentRegistration, 'player'>
  >;
  const rawMatches = (matchesRes.data ?? []) as Array<
    Omit<TournamentMatch, 'player1' | 'player2' | 'winner'>
  >;

  const referencedUserIds: Array<string | null | undefined> = [
    ...rawTournaments.map((t) => t.champion_user_id),
    ...rawRegs.map((r) => r.user_id),
    ...rawMatches.flatMap((m) => [m.player1_id, m.player2_id, m.winner_id]),
  ];

  const profileMap = await fetchProfilesMap(referencedUserIds);

  const tournaments: Tournament[] = rawTournaments.map((t) => ({
    ...t,
    champion_profile: t.champion_user_id
      ? profileMap.get(t.champion_user_id) ?? FALLBACK_PROFILE(t.champion_user_id)
      : null,
  }));

  const activeTournament =
    tournaments.find((t) => t.id === chosenTournament.id) ?? tournaments[0];

  const registrations: TournamentRegistration[] = rawRegs.map((reg) => ({
    ...reg,
    player: profileMap.get(reg.user_id) ?? FALLBACK_PROFILE(reg.user_id),
  }));

  const matches: TournamentMatch[] = rawMatches.map((m) => ({
    ...m,
    player1: m.player1_id
      ? profileMap.get(m.player1_id) ?? FALLBACK_PROFILE(m.player1_id)
      : null,
    player2: m.player2_id
      ? profileMap.get(m.player2_id) ?? FALLBACK_PROFILE(m.player2_id)
      : null,
    winner: m.winner_id
      ? profileMap.get(m.winner_id) ?? FALLBACK_PROFILE(m.winner_id)
      : null,
  }));

  return {
    tournaments,
    activeTournament,
    registrations,
    matches,
  };
}

export async function registerForTournament(
  tournamentId: string
): Promise<string> {
  assertTournamentEnabled();
  const client = requireSupabase();
  const { data, error } = await client.rpc('register_for_tournament', {
    p_tournament_id: tournamentId,
  });
  if (error) {
    throwTournamentError(error, 'Unable to complete tournament registration.');
  }
  return String(data ?? '');
}

export async function staffCreateTournament(params: {
  title: string;
  description: string;
  startDate: string | null;
}): Promise<string> {
  assertTournamentEnabled();
  const client = requireSupabase();
  const { data, error } = await client.rpc('staff_create_tournament', {
    p_title: params.title,
    p_description: params.description,
    p_start_date: params.startDate || null,
  });
  if (error) {
    throwTournamentError(error, 'Unable to create tournament.');
  }
  return String(data ?? '');
}

export async function staffUpdateTournamentInfo(params: {
  tournamentId: string;
  title: string;
  description: string;
  startDate: string | null;
}): Promise<void> {
  assertTournamentEnabled();
  const client = requireSupabase();
  const { error } = await client.rpc('staff_update_tournament_info', {
    p_tournament_id: params.tournamentId,
    p_title: params.title,
    p_description: params.description,
    p_start_date: params.startDate || null,
  });
  if (error) {
    throwTournamentError(error, 'Unable to update tournament details.');
  }
}

export async function staffSetRegistrationStatus(
  tournamentId: string,
  open: boolean
): Promise<void> {
  assertTournamentEnabled();
  const client = requireSupabase();
  const { error } = await client.rpc('staff_set_registration_status', {
    p_tournament_id: tournamentId,
    p_open: open,
  });
  if (error) {
    throwTournamentError(error, 'Unable to change registration status.');
  }
}

export async function staffMarkPlayerStatus(params: {
  registrationId: string;
  status: TournamentRegistrationStatus;
  reason?: string | null;
}): Promise<void> {
  assertTournamentEnabled();
  const client = requireSupabase();
  const { error } = await client.rpc('staff_mark_player_status', {
    p_registration_id: params.registrationId,
    p_status: params.status,
    p_reason: params.reason?.trim() || null,
  });
  if (error) {
    throwTournamentError(error, 'Unable to update player registration status.');
  }
}

export async function staffRunTournamentDraw(
  tournamentId: string
): Promise<void> {
  assertTournamentEnabled();
  const client = requireSupabase();
  const { error } = await client.rpc('staff_run_tournament_draw', {
    p_tournament_id: tournamentId,
  });
  if (error) {
    throwTournamentError(error, 'Unable to execute tournament draw.');
  }
}

export async function staffUpdateMatchSchedule(params: {
  matchId: string;
  scheduledDay: number;
  matchDate: string | null;
  leg1Time: string | null;
  leg2Time: string | null;
}): Promise<void> {
  assertTournamentEnabled();
  const client = requireSupabase();
  const { error } = await client.rpc('staff_update_match_schedule', {
    p_match_id: params.matchId,
    p_scheduled_day: params.scheduledDay,
    p_match_date: params.matchDate || null,
    p_leg1_time: params.leg1Time || null,
    p_leg2_time: params.leg2Time || null,
  });
  if (error) {
    throwTournamentError(error, 'Unable to update match schedule.');
  }
}

export async function staffUpdateMatchScores(params: {
  matchId: string;
  leg1Player1: number | null;
  leg1Player2: number | null;
  leg2Player1: number | null;
  leg2Player2: number | null;
}): Promise<void> {
  assertTournamentEnabled();
  const client = requireSupabase();
  const { error } = await client.rpc('staff_update_match_scores', {
    p_match_id: params.matchId,
    p_leg1_p1: params.leg1Player1,
    p_leg1_p2: params.leg1Player2,
    p_leg2_p1: params.leg2Player1,
    p_leg2_p2: params.leg2Player2,
  });
  if (error) {
    throwTournamentError(error, 'Unable to save match scores.');
  }
}

export async function staffConfirmMatchWinner(params: {
  matchId: string;
  winnerId: string;
  resolutionType: Exclude<TournamentResolutionType, 'pending'>;
  reason?: string | null;
}): Promise<void> {
  assertTournamentEnabled();
  const client = requireSupabase();
  const { error } = await client.rpc('staff_confirm_match_winner', {
    p_match_id: params.matchId,
    p_winner_id: params.winnerId,
    p_resolution_type: params.resolutionType,
    p_reason: params.reason?.trim() || null,
  });
  if (error) {
    throwTournamentError(error, 'Unable to confirm match winner.');
  }
}

export function subscribeToTournamentUpdates(
  tournamentId: string,
  onUpdate: () => void
): () => void {
  if (TOURNAMENT_COMING_SOON) return () => {};
  const client = supabase;
  if (!client) return () => {};

  let timer: number | null = null;
  const triggerDebounced = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      onUpdate();
    }, 300);
  };

  const channel = client
    .channel(createRealtimeChannelName(`public-tournament-${tournamentId}`))
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'tournaments' },
      triggerDebounced
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'tournament_registrations',
        filter: `tournament_id=eq.${tournamentId}`,
      },
      triggerDebounced
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'tournament_matches',
        filter: `tournament_id=eq.${tournamentId}`,
      },
      triggerDebounced
    )
    .subscribe();

  return () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    void client.removeChannel(channel);
  };
}
