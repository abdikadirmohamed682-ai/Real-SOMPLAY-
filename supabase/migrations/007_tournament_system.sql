-- SOMPLAY 32-Player Knockout Tournament System
-- Prerequisite: execute migrations 001-005 first (requires public.profiles, public.profiles.role, public.set_updated_at).
-- Safe & idempotent: creates tournament tables, indexes, triggers, RLS policies,
-- secure atomic RPC functions, and Realtime publication entries.

-- 1. STAFF AUTHORIZATION HELPER
create or replace function public.is_tournament_staff()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.profiles
      where id = auth.uid()
        and role in ('admin', 'employee')
    );
$$;

revoke all on function public.is_tournament_staff() from public, anon, authenticated;
grant execute on function public.is_tournament_staff() to authenticated;

-- 2. TOURNAMENTS TABLE
create table if not exists public.tournaments (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  max_players integer not null default 32 check (max_players = 32),
  status text not null default 'registration_open'
    check (status in ('draft', 'registration_open', 'registration_closed', 'in_progress', 'completed')),
  registration_open boolean not null default true,
  draw_completed boolean not null default false,
  draw_completed_at timestamptz,
  draw_completed_by uuid references public.profiles (id) on delete set null,
  champion_user_id uuid references public.profiles (id) on delete set null,
  start_date date,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tournament_title_valid check (char_length(trim(title)) between 2 and 100)
);

create index if not exists idx_tournaments_created
  on public.tournaments (created_at desc);

drop trigger if exists trg_tournaments_updated_at on public.tournaments;
create trigger trg_tournaments_updated_at
  before update on public.tournaments
  for each row execute function public.set_updated_at();

-- 3. TOURNAMENT REGISTRATIONS TABLE (max 32 active players)
create table if not exists public.tournament_registrations (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'active'
    check (status in ('active', 'withdrawn', 'absent')),
  withdrawal_reason text,
  seed_slot integer check (seed_slot between 1 and 32),
  registered_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tournament_id, user_id),
  unique (tournament_id, seed_slot)
);

create index if not exists idx_tournament_regs_tournament_status
  on public.tournament_registrations (tournament_id, status, registered_at asc);

create index if not exists idx_tournament_regs_user
  on public.tournament_registrations (user_id);

drop trigger if exists trg_tournament_regs_updated_at on public.tournament_registrations;
create trigger trg_tournament_regs_updated_at
  before update on public.tournament_registrations
  for each row execute function public.set_updated_at();

-- 4. TOURNAMENT MATCHES TABLE (31 knockout matchups across Days 1-9)
create table if not exists public.tournament_matches (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  round_number integer not null check (round_number between 1 and 5),
  match_number integer not null check (match_number between 1 and 16),
  bracket_side text not null check (bracket_side in ('left', 'right', 'center')),
  next_match_id uuid references public.tournament_matches (id) on delete set null,
  next_match_slot integer check (next_match_slot in (1, 2)),
  player1_id uuid references public.profiles (id) on delete set null,
  player2_id uuid references public.profiles (id) on delete set null,
  scheduled_day integer check (scheduled_day between 1 and 9),
  match_date date,
  leg1_time time,
  leg2_time time,
  leg1_player1_score integer check (leg1_player1_score >= 0),
  leg1_player2_score integer check (leg1_player2_score >= 0),
  leg2_player1_score integer check (leg2_player1_score >= 0),
  leg2_player2_score integer check (leg2_player2_score >= 0),
  winner_id uuid references public.profiles (id) on delete set null,
  resolution_type text not null default 'pending'
    check (resolution_type in ('pending', 'aggregate', 'staff_tiebreak', 'walkover_withdrawal', 'walkover_absence')),
  resolution_reason text,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'leg1_completed', 'completed', 'walkover')),
  confirmed_by uuid references public.profiles (id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tournament_id, round_number, match_number)
);

create index if not exists idx_tournament_matches_round
  on public.tournament_matches (tournament_id, round_number, match_number);

create index if not exists idx_tournament_matches_day
  on public.tournament_matches (tournament_id, scheduled_day);

drop trigger if exists trg_tournament_matches_updated_at on public.tournament_matches;
create trigger trg_tournament_matches_updated_at
  before update on public.tournament_matches
  for each row execute function public.set_updated_at();

-- Enforce max 8 matchups per scheduled_day (and Final on Day 9) at database level
create or replace function public.enforce_tournament_match_schedule()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  day_count integer;
begin
  if new.scheduled_day is not null then
    select count(*)
    into day_count
    from public.tournament_matches
    where tournament_id = new.tournament_id
      and scheduled_day = new.scheduled_day
      and id <> new.id;

    if day_count >= 8 then
      raise exception 'Day % already has the maximum of 8 matchups.', new.scheduled_day;
    end if;
  end if;

  if new.leg1_time is not null and new.leg2_time is not null and new.leg2_time < new.leg1_time then
    raise exception 'Second leg time must be on or after the first leg time on the same day.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_tournament_matches_schedule_limit on public.tournament_matches;
create trigger trg_tournament_matches_schedule_limit
  before insert or update on public.tournament_matches
  for each row execute function public.enforce_tournament_match_schedule();

-- 5. ROW LEVEL SECURITY & READ-ONLY DIRECT ACCESS (WRITES VIA ATOMIC RPCs)
alter table public.tournaments enable row level security;
alter table public.tournament_registrations enable row level security;
alter table public.tournament_matches enable row level security;

revoke all on table public.tournaments from public, anon, authenticated;
grant select on table public.tournaments to anon, authenticated;

drop policy if exists "Public can view tournaments" on public.tournaments;
create policy "Public can view tournaments"
  on public.tournaments for select
  to anon, authenticated
  using (true);

revoke all on table public.tournament_registrations from public, anon, authenticated;
grant select on table public.tournament_registrations to anon, authenticated;

drop policy if exists "Public can view tournament registrations" on public.tournament_registrations;
create policy "Public can view tournament registrations"
  on public.tournament_registrations for select
  to anon, authenticated
  using (true);

revoke all on table public.tournament_matches from public, anon, authenticated;
grant select on table public.tournament_matches to anon, authenticated;

drop policy if exists "Public can view tournament matches" on public.tournament_matches;
create policy "Public can view tournament matches"
  on public.tournament_matches for select
  to anon, authenticated
  using (true);

-- 6. ATOMIC SERVER-SIDE TOURNAMENT RPCs

-- A. Authenticated Player Registration (atomic lock prevents > 32 & duplicates)
create or replace function public.register_for_tournament(p_tournament_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_id uuid := auth.uid();
  t_rec public.tournaments%rowtype;
  active_count integer;
  new_reg_id uuid;
begin
  if caller_id is null then
    raise exception 'You must sign in to register for the tournament.';
  end if;

  if not exists (select 1 from public.profiles where id = caller_id) then
    raise exception 'Your player profile is not ready yet. Please try again.';
  end if;

  perform pg_advisory_xact_lock(hashtext('tournament_reg:' || p_tournament_id::text));

  select *
  into t_rec
  from public.tournaments
  where id = p_tournament_id
  for update;

  if not found then
    raise exception 'Tournament not found.';
  end if;

  if t_rec.draw_completed or t_rec.status in ('in_progress', 'completed') then
    raise exception 'Registration is closed because the tournament draw has already started.';
  end if;

  if not t_rec.registration_open or t_rec.status <> 'registration_open' then
    raise exception 'Tournament registration is currently closed.';
  end if;

  if exists (
    select 1
    from public.tournament_registrations
    where tournament_id = p_tournament_id
      and user_id = caller_id
  ) then
    raise exception 'You are already registered for this tournament.';
  end if;

  select count(*)
  into active_count
  from public.tournament_registrations
  where tournament_id = p_tournament_id
    and status = 'active';

  if active_count >= t_rec.max_players then
    update public.tournaments
    set registration_open = false,
        status = 'registration_closed'
    where id = p_tournament_id;
    raise exception 'All 32 tournament places are filled.';
  end if;

  insert into public.tournament_registrations (tournament_id, user_id, status)
  values (p_tournament_id, caller_id, 'active')
  returning id into new_reg_id;

  if active_count + 1 >= t_rec.max_players then
    update public.tournaments
    set registration_open = false,
        status = 'registration_closed'
    where id = p_tournament_id;
  end if;

  return new_reg_id;
end;
$$;

revoke all on function public.register_for_tournament(uuid) from public, anon;
grant execute on function public.register_for_tournament(uuid) to authenticated;

-- B. Staff: Create New Tournament Edition
create or replace function public.staff_create_tournament(
  p_title text,
  p_description text default '',
  p_start_date date default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
  clean_title text := trim(coalesce(p_title, ''));
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can create tournaments.';
  end if;

  if char_length(clean_title) < 2 or char_length(clean_title) > 100 then
    raise exception 'Tournament title must be between 2 and 100 characters.';
  end if;

  insert into public.tournaments (
    title,
    description,
    max_players,
    status,
    registration_open,
    start_date,
    created_by
  )
  values (
    clean_title,
    trim(coalesce(p_description, '')),
    32,
    'registration_open',
    true,
    p_start_date,
    auth.uid()
  )
  returning id into new_id;

  return new_id;
end;
$$;

revoke all on function public.staff_create_tournament(text, text, date) from public, anon;
grant execute on function public.staff_create_tournament(text, text, date) to authenticated;

-- C. Staff: Update Tournament Details
create or replace function public.staff_update_tournament_info(
  p_tournament_id uuid,
  p_title text,
  p_description text default '',
  p_start_date date default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_title text := trim(coalesce(p_title, ''));
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can update tournament details.';
  end if;

  if char_length(clean_title) < 2 or char_length(clean_title) > 100 then
    raise exception 'Tournament title must be between 2 and 100 characters.';
  end if;

  update public.tournaments
  set title = clean_title,
      description = trim(coalesce(p_description, '')),
      start_date = p_start_date
  where id = p_tournament_id;

  if not found then
    raise exception 'Tournament not found.';
  end if;
end;
$$;

revoke all on function public.staff_update_tournament_info(uuid, text, text, date) from public, anon;
grant execute on function public.staff_update_tournament_info(uuid, text, text, date) to authenticated;

-- D. Staff: Open or Close Registration
create or replace function public.staff_set_registration_status(
  p_tournament_id uuid,
  p_open boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t_rec public.tournaments%rowtype;
  active_count integer;
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can manage registration.';
  end if;

  perform pg_advisory_xact_lock(hashtext('tournament_reg:' || p_tournament_id::text));

  select *
  into t_rec
  from public.tournaments
  where id = p_tournament_id
  for update;

  if not found then
    raise exception 'Tournament not found.';
  end if;

  if t_rec.draw_completed then
    raise exception 'Registration cannot be modified after the tournament draw has been completed.';
  end if;

  select count(*)
  into active_count
  from public.tournament_registrations
  where tournament_id = p_tournament_id
    and status = 'active';

  if p_open and active_count >= t_rec.max_players then
    raise exception 'Cannot reopen registration because all 32 places are already filled.';
  end if;

  update public.tournaments
  set registration_open = p_open,
      status = case when p_open then 'registration_open' else 'registration_closed' end
  where id = p_tournament_id;
end;
$$;

revoke all on function public.staff_set_registration_status(uuid, boolean) from public, anon;
grant execute on function public.staff_set_registration_status(uuid, boolean) to authenticated;

-- E. Staff: Mark Registered Player Status (active, withdrawn, absent)
create or replace function public.staff_mark_player_status(
  p_registration_id uuid,
  p_status text,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  reg_rec public.tournament_registrations%rowtype;
  clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can update player status.';
  end if;

  if p_status not in ('active', 'withdrawn', 'absent') then
    raise exception 'Invalid registration status.';
  end if;

  if p_status in ('withdrawn', 'absent') and clean_reason is null then
    raise exception 'Please provide a reason when marking a player as withdrawn or absent.';
  end if;

  select *
  into reg_rec
  from public.tournament_registrations
  where id = p_registration_id
  for update;

  if not found then
    raise exception 'Registration record not found.';
  end if;

  update public.tournament_registrations
  set status = p_status,
      withdrawal_reason = case when p_status = 'active' then null else clean_reason end
  where id = p_registration_id;
end;
$$;

revoke all on function public.staff_mark_player_status(uuid, text, text) from public, anon;
grant execute on function public.staff_mark_player_status(uuid, text, text) to authenticated;

-- F. Staff: Run Random 32-Player Knockout Draw (one-time, fixed, 31 matchups across Days 1-9)
create or replace function public.staff_run_tournament_draw(p_tournament_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t_rec public.tournaments%rowtype;
  shuffled_users uuid[];
  base_date date;
  final_id uuid;
  sf_ids uuid[];
  qf_ids uuid[];
  r16_ids uuid[];
  m_id uuid;
  i integer;
  sched_day integer;
  next_id uuid;
  next_slot integer;
  side text;
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can start the draw.';
  end if;

  perform pg_advisory_xact_lock(hashtext('tournament_draw:' || p_tournament_id::text));

  select *
  into t_rec
  from public.tournaments
  where id = p_tournament_id
  for update;

  if not found then
    raise exception 'Tournament not found.';
  end if;

  if t_rec.draw_completed or exists (
    select 1 from public.tournament_matches where tournament_id = p_tournament_id
  ) then
    raise exception 'The tournament draw has already been completed and cannot be re-run.';
  end if;

  select array_agg(user_id order by random())
  into shuffled_users
  from public.tournament_registrations
  where tournament_id = p_tournament_id
    and status = 'active';

  if coalesce(array_length(shuffled_users, 1), 0) <> 32 then
    raise exception 'Exactly 32 active registered players are required before starting the draw (currently %).', coalesce(array_length(shuffled_users, 1), 0);
  end if;

  base_date := t_rec.start_date;

  -- Persist deterministic seed_slot 1..32 matching the drawn order
  for i in 1..32 loop
    update public.tournament_registrations
    set seed_slot = i
    where tournament_id = p_tournament_id
      and user_id = shuffled_users[i];
  end loop;

  -- Round 5: Final (1 match on Day 9)
  insert into public.tournament_matches (
    tournament_id, round_number, match_number, bracket_side,
    scheduled_day, match_date, leg1_time, leg2_time
  )
  values (
    p_tournament_id, 5, 1, 'center',
    9, case when base_date is not null then base_date + 8 else null end,
    time '17:00', time '19:00'
  )
  returning id into final_id;

  -- Round 4: Semi-Finals (2 matches: Left on Day 7, Right on Day 8)
  sf_ids := array[]::uuid[];
  for i in 1..2 loop
    side := case when i = 1 then 'left' else 'right' end;
    sched_day := case when i = 1 then 7 else 8 end;
    insert into public.tournament_matches (
      tournament_id, round_number, match_number, bracket_side,
      next_match_id, next_match_slot,
      scheduled_day, match_date, leg1_time, leg2_time
    )
    values (
      p_tournament_id, 4, i, side,
      final_id, i,
      sched_day, case when base_date is not null then base_date + (sched_day - 1) else null end,
      time '17:00', time '19:00'
    )
    returning id into m_id;
    sf_ids := array_append(sf_ids, m_id);
  end loop;

  -- Round 3: Quarter-Finals (4 matches: Left on Day 5, Right on Day 6)
  qf_ids := array[]::uuid[];
  for i in 1..4 loop
    side := case when i <= 2 then 'left' else 'right' end;
    sched_day := case when i <= 2 then 5 else 6 end;
    next_id := sf_ids[((i - 1) / 2) + 1];
    next_slot := case when mod(i, 2) = 1 then 1 else 2 end;
    insert into public.tournament_matches (
      tournament_id, round_number, match_number, bracket_side,
      next_match_id, next_match_slot,
      scheduled_day, match_date, leg1_time, leg2_time
    )
    values (
      p_tournament_id, 3, i, side,
      next_id, next_slot,
      sched_day, case when base_date is not null then base_date + (sched_day - 1) else null end,
      time '16:00', time '18:00'
    )
    returning id into m_id;
    qf_ids := array_append(qf_ids, m_id);
  end loop;

  -- Round 2: Round of 16 (8 matches: Left on Day 3, Right on Day 4)
  r16_ids := array[]::uuid[];
  for i in 1..8 loop
    side := case when i <= 4 then 'left' else 'right' end;
    sched_day := case when i <= 4 then 3 else 4 end;
    next_id := qf_ids[((i - 1) / 2) + 1];
    next_slot := case when mod(i, 2) = 1 then 1 else 2 end;
    insert into public.tournament_matches (
      tournament_id, round_number, match_number, bracket_side,
      next_match_id, next_match_slot,
      scheduled_day, match_date, leg1_time, leg2_time
    )
    values (
      p_tournament_id, 2, i, side,
      next_id, next_slot,
      sched_day, case when base_date is not null then base_date + (sched_day - 1) else null end,
      time '15:00', time '17:00'
    )
    returning id into m_id;
    r16_ids := array_append(r16_ids, m_id);
  end loop;

  -- Round 1: Round of 32 (16 matches: Left 1-8 on Day 1, Right 9-16 on Day 2)
  for i in 1..16 loop
    side := case when i <= 8 then 'left' else 'right' end;
    sched_day := case when i <= 8 then 1 else 2 end;
    next_id := r16_ids[((i - 1) / 2) + 1];
    next_slot := case when mod(i, 2) = 1 then 1 else 2 end;
    insert into public.tournament_matches (
      tournament_id, round_number, match_number, bracket_side,
      next_match_id, next_match_slot,
      player1_id, player2_id,
      scheduled_day, match_date, leg1_time, leg2_time
    )
    values (
      p_tournament_id, 1, i, side,
      next_id, next_slot,
      shuffled_users[(i * 2) - 1], shuffled_users[i * 2],
      sched_day, case when base_date is not null then base_date + (sched_day - 1) else null end,
      time '14:00', time '16:00'
    );
  end loop;

  update public.tournaments
  set draw_completed = true,
      draw_completed_at = now(),
      draw_completed_by = auth.uid(),
      registration_open = false,
      status = 'in_progress'
  where id = p_tournament_id;
end;
$$;

revoke all on function public.staff_run_tournament_draw(uuid) from public, anon;
grant execute on function public.staff_run_tournament_draw(uuid) to authenticated;

-- G. Staff: Update Match Schedule (Day 1-9, max 8 matches/day, Date, Leg 1 & Leg 2 Times)
create or replace function public.staff_update_match_schedule(
  p_match_id uuid,
  p_scheduled_day integer,
  p_match_date date default null,
  p_leg1_time time default null,
  p_leg2_time time default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can schedule matches.';
  end if;

  if p_scheduled_day is null or p_scheduled_day < 1 or p_scheduled_day > 9 then
    raise exception 'Scheduled day must be between Day 1 and Day 9.';
  end if;

  update public.tournament_matches
  set scheduled_day = p_scheduled_day,
      match_date = p_match_date,
      leg1_time = p_leg1_time,
      leg2_time = p_leg2_time
  where id = p_match_id;

  if not found then
    raise exception 'Match not found.';
  end if;
end;
$$;

revoke all on function public.staff_update_match_schedule(uuid, integer, date, time, time) from public, anon;
grant execute on function public.staff_update_match_schedule(uuid, integer, date, time, time) to authenticated;

-- H. Staff: Enter / Update First-Leg and Second-Leg Scores
create or replace function public.staff_update_match_scores(
  p_match_id uuid,
  p_leg1_p1 integer,
  p_leg1_p2 integer,
  p_leg2_p1 integer default null,
  p_leg2_p2 integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m_rec public.tournament_matches%rowtype;
  next_status text;
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can enter match scores.';
  end if;

  select *
  into m_rec
  from public.tournament_matches
  where id = p_match_id
  for update;

  if not found then
    raise exception 'Match not found.';
  end if;

  if m_rec.player1_id is null or m_rec.player2_id is null then
    raise exception 'Both players must be assigned to this matchup before entering scores.';
  end if;

  if m_rec.winner_id is not null then
    raise exception 'Match winner is already confirmed and cannot be overwritten.';
  end if;

  if (p_leg1_p1 is null) <> (p_leg1_p2 is null) then
    raise exception 'Enter both scores for First Leg.';
  end if;

  if (p_leg2_p1 is null) <> (p_leg2_p2 is null) then
    raise exception 'Enter both scores for Second Leg.';
  end if;

  if coalesce(p_leg1_p1, 0) < 0 or coalesce(p_leg1_p2, 0) < 0
     or coalesce(p_leg2_p1, 0) < 0 or coalesce(p_leg2_p2, 0) < 0 then
    raise exception 'Scores cannot be negative.';
  end if;

  if p_leg1_p1 is not null and p_leg2_p1 is null then
    next_status := 'leg1_completed';
  else
    next_status := 'scheduled';
  end if;

  update public.tournament_matches
  set leg1_player1_score = p_leg1_p1,
      leg1_player2_score = p_leg1_p2,
      leg2_player1_score = p_leg2_p1,
      leg2_player2_score = p_leg2_p2,
      status = next_status
  where id = p_match_id;
end;
$$;

revoke all on function public.staff_update_match_scores(uuid, integer, integer, integer, integer) from public, anon;
grant execute on function public.staff_update_match_scores(uuid, integer, integer, integer, integer) to authenticated;

-- I. Staff: Confirm Winner & Automatically Advance to Next Round (supports aggregate, staff_tiebreak, walkover)
create or replace function public.staff_confirm_match_winner(
  p_match_id uuid,
  p_winner_id uuid,
  p_resolution_type text,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m_rec public.tournament_matches%rowtype;
  agg_p1 integer;
  agg_p2 integer;
  loser_id uuid;
  clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
  new_status text;
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can confirm match winners.';
  end if;

  select *
  into m_rec
  from public.tournament_matches
  where id = p_match_id
  for update;

  if not found then
    raise exception 'Match not found.';
  end if;

  if m_rec.player1_id is null or m_rec.player2_id is null then
    raise exception 'Both players must be assigned before confirming a winner.';
  end if;

  if m_rec.winner_id is not null then
    raise exception 'A winner has already been confirmed for this matchup.';
  end if;

  if p_winner_id is null or (p_winner_id <> m_rec.player1_id and p_winner_id <> m_rec.player2_id) then
    raise exception 'Selected winner must be one of the two players in this matchup.';
  end if;

  loser_id := case when p_winner_id = m_rec.player1_id then m_rec.player2_id else m_rec.player1_id end;

  if p_resolution_type = 'aggregate' then
    if m_rec.leg1_player1_score is null or m_rec.leg1_player2_score is null
       or m_rec.leg2_player1_score is null or m_rec.leg2_player2_score is null then
      raise exception 'Both First Leg and Second Leg scores must be saved before confirming an aggregate winner.';
    end if;

    agg_p1 := m_rec.leg1_player1_score + m_rec.leg2_player1_score;
    agg_p2 := m_rec.leg1_player2_score + m_rec.leg2_player2_score;

    if agg_p1 = agg_p2 then
      raise exception 'Aggregate scores are tied (% - %). Select Staff Decision for tied aggregate.', agg_p1, agg_p2;
    end if;

    if (agg_p1 > agg_p2 and p_winner_id <> m_rec.player1_id)
       or (agg_p2 > agg_p1 and p_winner_id <> m_rec.player2_id) then
      raise exception 'Selected winner does not match the higher aggregate score (% - %).', agg_p1, agg_p2;
    end if;

    new_status := 'completed';

  elsif p_resolution_type = 'staff_tiebreak' then
    if m_rec.leg1_player1_score is null or m_rec.leg1_player2_score is null
       or m_rec.leg2_player1_score is null or m_rec.leg2_player2_score is null then
      raise exception 'Both First Leg and Second Leg scores must be saved before confirming a tied-aggregate staff decision.';
    end if;

    agg_p1 := m_rec.leg1_player1_score + m_rec.leg2_player1_score;
    agg_p2 := m_rec.leg1_player2_score + m_rec.leg2_player2_score;

    if agg_p1 <> agg_p2 then
      raise exception 'Aggregate scores are not tied (% - %). Confirm the aggregate winner instead.', agg_p1, agg_p2;
    end if;

    if clean_reason is null then
      raise exception 'Please record a brief staff decision reason when confirming a tied aggregate.';
    end if;

    new_status := 'completed';

  elsif p_resolution_type in ('walkover_withdrawal', 'walkover_absence') then
    if clean_reason is null then
      raise exception 'Please record a reason for the player withdrawal or absence.';
    end if;

    update public.tournament_registrations
    set status = case when p_resolution_type = 'walkover_withdrawal' then 'withdrawn' else 'absent' end,
        withdrawal_reason = clean_reason
    where tournament_id = m_rec.tournament_id
      and user_id = loser_id;

    new_status := 'walkover';

  else
    raise exception 'Invalid winner resolution type.';
  end if;

  update public.tournament_matches
  set winner_id = p_winner_id,
      resolution_type = p_resolution_type,
      resolution_reason = clean_reason,
      status = new_status,
      confirmed_by = auth.uid(),
      confirmed_at = now()
  where id = p_match_id;

  -- Advance confirmed winner to next round or crown champion after Final
  if m_rec.next_match_id is not null then
    if m_rec.next_match_slot = 1 then
      update public.tournament_matches
      set player1_id = p_winner_id
      where id = m_rec.next_match_id;
    else
      update public.tournament_matches
      set player2_id = p_winner_id
      where id = m_rec.next_match_id;
    end if;
  elsif m_rec.round_number = 5 then
    update public.tournaments
    set champion_user_id = p_winner_id,
        status = 'completed'
    where id = m_rec.tournament_id;
  end if;
end;
$$;

revoke all on function public.staff_confirm_match_winner(uuid, uuid, text, text) from public, anon;
grant execute on function public.staff_confirm_match_winner(uuid, uuid, text, text) to authenticated;

-- 7. INITIAL EMPTY TOURNAMENT CONFIGURATION ROW (no fake players or matches)
insert into public.tournaments (
  id,
  title,
  description,
  max_players,
  status,
  registration_open,
  draw_completed
)
select
  '22222222-2222-4222-8222-000000000001'::uuid,
  'SOMPLAY Championship',
  '32-player two-leg knockout tournament across 8 matchdays, concluding with the Final on Day 9.',
  32,
  'registration_open',
  true,
  false
where not exists (select 1 from public.tournaments)
on conflict (id) do nothing;

-- 8. REALTIME PUBLICATION (idempotent)
do $$
declare
  tbl text;
  tournament_realtime_tables text[] := array[
    'tournaments',
    'tournament_registrations',
    'tournament_matches'
  ];
begin
  foreach tbl in array tournament_realtime_tables loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end
$$;
