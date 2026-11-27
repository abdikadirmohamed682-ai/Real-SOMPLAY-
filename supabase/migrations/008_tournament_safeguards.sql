-- SOMPLAY Tournament Safeguards & Concurrency Hardening (Migration 008)
-- Safe & idempotent: preserves all existing tournament tables, data, RLS policies, and permissions.
-- Fixes:
--   1. True concurrency-safe max 8 matchups per day under PostgreSQL READ COMMITTED
--      (via parent lock + structural day_slot 1..8 + partial UNIQUE index)
--   2. Strict Final Day 9 constraint rejecting NULL as well as any day <> 9
--   3. Blocks any direct registration status modification or reactivation once the draw is completed;
--      requires walkover resolution in Matches for withdrawals and absences
--   4. Prevents saving Second Leg scores before both First Leg scores are present,
--      while allowing edits to both legs before confirming the match winner

-- 1. ADD STRUCTURAL DAY SLOT (1..8) TO GUARANTEE MAX 8 MATCHUPS PER DAY AT INDEX LEVEL
alter table public.tournament_matches
  add column if not exists day_slot integer;

-- Abort safely before modifying any rows if any scheduled_day is outside 1..9 or any tournament/day exceeds 8 matchups
do $$
declare
  invalid_day_rec record;
  conflict_rec record;
  final_rec record;
begin
  select
    id,
    tournament_id,
    round_number,
    match_number,
    scheduled_day
  into invalid_day_rec
  from public.tournament_matches
  where scheduled_day is not null
    and (scheduled_day < 1 or scheduled_day > 9)
  order by tournament_id asc, round_number asc, match_number asc
  limit 1;

  if found then
    raise exception 'Migration 008 aborted: match % (tournament %, Round %, Match %) has invalid scheduled_day % (allowed range is 1..9). Fix invalid schedules manually before running this migration.',
      invalid_day_rec.id,
      invalid_day_rec.tournament_id,
      invalid_day_rec.round_number,
      invalid_day_rec.match_number,
      invalid_day_rec.scheduled_day;
  end if;

  select
    tournament_id,
    scheduled_day,
    count(*) as match_count
  into conflict_rec
  from public.tournament_matches
  where scheduled_day is not null
  group by tournament_id, scheduled_day
  having count(*) > 8
  order by count(*) desc, scheduled_day asc
  limit 1;

  if found then
    raise exception 'Migration 008 aborted: tournament % has % matchups on Day % (maximum allowed is 8). Resolve conflicting schedules manually before running this migration.',
      conflict_rec.tournament_id,
      conflict_rec.match_count,
      conflict_rec.scheduled_day;
  end if;

  -- Aggregate check: ensure aligning all off-Day-9 Finals to Day 9 will not exceed 8 matchups on Day 9
  select
    f.tournament_id,
    count(*) as final_count,
    (
      select count(*)
      from public.tournament_matches d
      where d.tournament_id = f.tournament_id
        and d.scheduled_day = 9
    ) as existing_day9_count
  into final_rec
  from public.tournament_matches f
  where f.round_number = 5
    and f.scheduled_day is distinct from 9
  group by f.tournament_id
  having (
    select count(*)
    from public.tournament_matches d
    where d.tournament_id = f.tournament_id
      and d.scheduled_day = 9
  ) + count(*) > 8
  limit 1;

  if found then
    raise exception 'Migration 008 aborted: tournament % has % existing Day 9 matchups and % Finals requiring alignment. Maximum is 8.',
      final_rec.tournament_id,
      final_rec.existing_day9_count,
      final_rec.final_count;
  end if;
end
$$;

-- Align any existing Final row to Day 9 (only after confirming Day 9 capacity <= 8)
update public.tournament_matches
set scheduled_day = 9,
    day_slot = null
where round_number = 5
  and scheduled_day is distinct from 9;

-- Safely backfill day_slot (1..8) without touching existing valid slots,
-- preventing temporary unique-index collisions on re-run
do $$
declare
  rec record;
  chosen_slot integer;
begin
  -- Clear day_slot for unscheduled matches if needed
  update public.tournament_matches
  set day_slot = null
  where scheduled_day is null
    and day_slot is not null;

  -- Only assign slots for scheduled rows missing a valid 1..8 day_slot
  for rec in
    select id, tournament_id, scheduled_day
    from public.tournament_matches
    where scheduled_day is not null
      and (day_slot is null or day_slot < 1 or day_slot > 8)
    order by tournament_id asc, scheduled_day asc, round_number asc, match_number asc, created_at asc, id asc
  loop
    select min(slots.slot)
    into chosen_slot
    from generate_series(1, 8) as slots(slot)
    where not exists (
      select 1
      from public.tournament_matches m
      where m.tournament_id = rec.tournament_id
        and m.scheduled_day = rec.scheduled_day
        and m.id <> rec.id
        and m.day_slot = slots.slot
    );

    if chosen_slot is null then
      raise exception 'Migration 008 aborted: tournament % exceeds 8 matchups on Day % during day_slot assignment.',
        rec.tournament_id,
        rec.scheduled_day;
    end if;

    update public.tournament_matches
    set day_slot = chosen_slot
    where id = rec.id;
  end loop;
end
$$;

-- Enforce Final on Day 9 (explicitly rejecting NULL as well as any day <> 9)
alter table public.tournament_matches
  drop constraint if exists tournament_final_day_9;

alter table public.tournament_matches
  add constraint tournament_final_day_9
  check (round_number <> 5 or (scheduled_day is not null and scheduled_day = 9));

-- Enforce day_slot presence and 1..8 bounds
alter table public.tournament_matches
  drop constraint if exists tournament_matches_day_slot_valid;

alter table public.tournament_matches
  add constraint tournament_matches_day_slot_valid
  check (
    (scheduled_day is null and day_slot is null)
    or (
      scheduled_day is not null
      and scheduled_day between 1 and 9
      and day_slot is not null
      and day_slot between 1 and 8
    )
  );

-- Abort clearly before creating unique index if any duplicate (tournament_id, scheduled_day, day_slot) exists
do $$
declare
  dup_rec record;
begin
  select
    tournament_id,
    scheduled_day,
    string_agg(day_slot::text, ', ' order by day_slot asc) as duplicate_slots
  into dup_rec
  from (
    select tournament_id, scheduled_day, day_slot
    from public.tournament_matches
    where scheduled_day is not null
      and day_slot between 1 and 8
    group by tournament_id, scheduled_day, day_slot
    having count(*) > 1
  ) dup
  group by tournament_id, scheduled_day
  order by tournament_id asc, scheduled_day asc
  limit 1;

  if found then
    raise exception 'Migration 008 aborted: tournament % has duplicate day_slot values (%) on Day %. Resolve duplicate slots manually before creating idx_tournament_matches_unique_day_slot.',
      dup_rec.tournament_id,
      dup_rec.duplicate_slots,
      dup_rec.scheduled_day;
  end if;
end
$$;

-- Storage/B-tree unique index makes >8 matchups per (tournament_id, scheduled_day) impossible
-- under any concurrent transactions or PostgreSQL isolation level
create unique index if not exists idx_tournament_matches_unique_day_slot
  on public.tournament_matches (tournament_id, scheduled_day, day_slot)
  where scheduled_day is not null;

-- Enforce leg score pair integrity and require First Leg before Second Leg at table level
alter table public.tournament_matches
  drop constraint if exists tournament_matches_leg_order;

alter table public.tournament_matches
  add constraint tournament_matches_leg_order
  check (
    ((leg1_player1_score is null) = (leg1_player2_score is null))
    and ((leg2_player1_score is null) = (leg2_player2_score is null))
    and (
      leg2_player1_score is null
      or (leg1_player1_score is not null and leg1_player2_score is not null)
    )
  );

-- 2. HARDENED SCHEDULE TRIGGER: FINAL ON DAY 9 + ATOMIC DAY SLOT (1..8) + SAME-DAY LEG ORDER
create or replace function public.enforce_tournament_match_schedule()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  chosen_slot integer;
begin
  if new.round_number = 5 and (new.scheduled_day is null or new.scheduled_day <> 9) then
    raise exception 'The Final must remain scheduled on Day 9.';
  end if;

  if new.scheduled_day is null then
    new.day_slot := null;
  else
    if new.scheduled_day < 1 or new.scheduled_day > 9 then
      raise exception 'Scheduled day must be between Day 1 and Day 9.';
    end if;

    -- Keep existing slot when remaining on the same day
    if tg_op = 'UPDATE'
       and new.scheduled_day is not distinct from old.scheduled_day
       and old.day_slot between 1 and 8 then
      new.day_slot := old.day_slot;
    else
      -- Lock parent tournament row to serialize slot allocation before reading free slots
      perform 1
      from public.tournaments
      where id = new.tournament_id
      for update;

      select min(slots.slot)
      into chosen_slot
      from generate_series(1, 8) as slots(slot)
      where not exists (
        select 1
        from public.tournament_matches m
        where m.tournament_id = new.tournament_id
          and m.scheduled_day = new.scheduled_day
          and m.id is distinct from new.id
          and m.day_slot = slots.slot
      );

      if chosen_slot is null then
        raise exception 'Day % already has the maximum of 8 matchups.', new.scheduled_day;
      end if;

      new.day_slot := chosen_slot;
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

-- 3. HARDENED SCHEDULE RPC: LOCKS BEFORE STATEMENT SNAPSHOT + LOCKS FINAL TO DAY 9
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
declare
  v_tournament_id uuid;
  m_rec public.tournament_matches%rowtype;
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can schedule matches.';
  end if;

  if p_scheduled_day is null or p_scheduled_day < 1 or p_scheduled_day > 9 then
    raise exception 'Scheduled day must be between Day 1 and Day 9.';
  end if;

  select tournament_id
  into v_tournament_id
  from public.tournament_matches
  where id = p_match_id;

  if not found then
    raise exception 'Match not found.';
  end if;

  -- Acquire transaction advisory lock AND parent row lock BEFORE UPDATE runs,
  -- so concurrent calls take their READ COMMITTED snapshot after prior commits complete.
  perform pg_advisory_xact_lock(
    hashtext('tournament_schedule:' || v_tournament_id::text)
  );

  perform 1
  from public.tournaments
  where id = v_tournament_id
  for update;

  select *
  into m_rec
  from public.tournament_matches
  where id = p_match_id
  for update;

  if m_rec.round_number = 5 and p_scheduled_day <> 9 then
    raise exception 'The Final must remain scheduled on Day 9 and cannot be moved to another day.';
  end if;

  if p_leg1_time is not null and p_leg2_time is not null and p_leg2_time < p_leg1_time then
    raise exception 'Second leg time must be on or after the first leg time on the same day.';
  end if;

  update public.tournament_matches
  set scheduled_day = p_scheduled_day,
      match_date = p_match_date,
      leg1_time = p_leg1_time,
      leg2_time = p_leg2_time
  where id = p_match_id;
end;
$$;

revoke all on function public.staff_update_match_schedule(uuid, integer, date, time, time) from public, anon;
grant execute on function public.staff_update_match_schedule(uuid, integer, date, time, time) to authenticated;

-- 4. HARDENED PLAYER STATUS RPC: BLOCKS ANY DIRECT STATUS CHANGE OR REACTIVATION AFTER DRAW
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
  t_rec public.tournaments%rowtype;
  unresolved_match public.tournament_matches%rowtype;
  clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
  active_count integer;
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
  where id = p_registration_id;

  if not found then
    raise exception 'Registration record not found.';
  end if;

  perform pg_advisory_xact_lock(
    hashtext('tournament_reg:' || reg_rec.tournament_id::text)
  );

  select *
  into reg_rec
  from public.tournament_registrations
  where id = p_registration_id
  for update;

  select *
  into t_rec
  from public.tournaments
  where id = reg_rec.tournament_id
  for update;

  if p_status in ('withdrawn', 'absent') then
    select *
    into unresolved_match
    from public.tournament_matches
    where tournament_id = reg_rec.tournament_id
      and winner_id is null
      and (player1_id = reg_rec.user_id or player2_id = reg_rec.user_id)
    order by round_number asc, match_number asc
    limit 1
    for update;

    if found then
      raise exception 'Player has an unresolved matchup (Round %, Match %). Resolve withdrawals or absences via the Walkover process in Matches so the opponent advances automatically.', unresolved_match.round_number, unresolved_match.match_number;
    end if;
  end if;

  -- Strictly disallow any direct registration status changes or reactivations once the draw has occurred
  if t_rec.draw_completed
     or t_rec.status in ('in_progress', 'completed')
     or exists (
       select 1
       from public.tournament_matches
       where tournament_id = reg_rec.tournament_id
     ) then
    raise exception 'Registration status cannot be modified or reactivated after the tournament draw. Resolve withdrawals and absences through the Walkover process in Matches.';
  end if;

  -- Pre-draw reactivation check: do not exceed 32 active players
  if p_status = 'active' and reg_rec.status <> 'active' then
    select count(*)
    into active_count
    from public.tournament_registrations
    where tournament_id = reg_rec.tournament_id
      and status = 'active';

    if active_count >= t_rec.max_players then
      raise exception 'Cannot reactivate player because all 32 tournament places are already filled.';
    end if;
  end if;

  update public.tournament_registrations
  set status = p_status,
      withdrawal_reason = case when p_status = 'active' then null else clean_reason end
  where id = p_registration_id;
end;
$$;

revoke all on function public.staff_mark_player_status(uuid, text, text) from public, anon;
grant execute on function public.staff_mark_player_status(uuid, text, text) to authenticated;

-- 5. HARDENED SCORE ENTRY RPC: REQUIRE FIRST LEG BEFORE SECOND LEG, ALLOW EDITS BEFORE WINNER CONFIRMATION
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

  if m_rec.winner_id is not null
     or m_rec.status in ('completed', 'walkover')
     or m_rec.resolution_type <> 'pending' then
    raise exception 'Match winner is already confirmed and cannot be overwritten.';
  end if;

  if (p_leg1_p1 is null) <> (p_leg1_p2 is null) then
    raise exception 'Enter both scores for First Leg.';
  end if;

  if (p_leg2_p1 is null) <> (p_leg2_p2 is null) then
    raise exception 'Enter both scores for Second Leg.';
  end if;

  if (p_leg2_p1 is not null or p_leg2_p2 is not null)
     and (m_rec.leg1_player1_score is null or m_rec.leg1_player2_score is null) then
    raise exception 'Save both First Leg scores first before entering Second Leg scores.';
  end if;

  if (p_leg2_p1 is not null or p_leg2_p2 is not null)
     and (p_leg1_p1 is null or p_leg1_p2 is null) then
    raise exception 'Both First Leg scores must be saved before keeping or entering Second Leg scores.';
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

-- 6. HARDENED WINNER CONFIRMATION RPC: SERIALIZED LOCKING, ACTIVE WINNER CHECK, NEXT-SLOT INTEGRITY & WALKOVER ADVANCE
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
  v_tournament_id uuid;
  m_rec public.tournament_matches%rowtype;
  next_rec public.tournament_matches%rowtype;
  t_rec public.tournaments%rowtype;
  winner_reg_status text;
  loser_reg public.tournament_registrations%rowtype;
  target_loser_status text;
  agg_p1 integer;
  agg_p2 integer;
  loser_id uuid;
  clean_reason text := nullif(trim(coalesce(p_reason, '')), '');
  new_status text;
begin
  if not public.is_tournament_staff() then
    raise exception 'Only authorized administrators or employees can confirm match winners.';
  end if;

  select tournament_id
  into v_tournament_id
  from public.tournament_matches
  where id = p_match_id;

  if not found then
    raise exception 'Match not found.';
  end if;

  -- Serialize winner confirmation and next-round advancement per tournament
  perform pg_advisory_xact_lock(
    hashtext('tournament_confirm:' || v_tournament_id::text)
  );

  select *
  into m_rec
  from public.tournament_matches
  where id = p_match_id
  for update;

  if m_rec.player1_id is null or m_rec.player2_id is null then
    raise exception 'Both players must be assigned before confirming a winner.';
  end if;

  if m_rec.winner_id is not null
     or m_rec.status in ('completed', 'walkover')
     or m_rec.resolution_type <> 'pending' then
    raise exception 'A winner has already been confirmed for this matchup.';
  end if;

  if p_winner_id is null or (p_winner_id <> m_rec.player1_id and p_winner_id <> m_rec.player2_id) then
    raise exception 'Selected winner must be one of the two players in this matchup.';
  end if;

  loser_id := case when p_winner_id = m_rec.player1_id then m_rec.player2_id else m_rec.player1_id end;

  select status
  into winner_reg_status
  from public.tournament_registrations
  where tournament_id = m_rec.tournament_id
    and user_id = p_winner_id
  for update;

  if not found or winner_reg_status is distinct from 'active' then
    raise exception 'Cannot confirm a withdrawn, absent, or unregistered player as the match winner.';
  end if;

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

    clean_reason := null;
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

    target_loser_status := case
      when p_resolution_type = 'walkover_withdrawal' then 'withdrawn'
      else 'absent'
    end;

    select *
    into loser_reg
    from public.tournament_registrations
    where tournament_id = m_rec.tournament_id
      and user_id = loser_id
    for update;

    if not found then
      raise exception 'Cannot confirm walkover because the opposing player does not have a registration record in this tournament.';
    end if;

    if loser_reg.status not in ('active', target_loser_status) then
      raise exception 'Opposing player registration status (%) is incompatible with % resolution.',
        loser_reg.status,
        p_resolution_type;
    end if;

    update public.tournament_registrations
    set status = target_loser_status,
        withdrawal_reason = clean_reason
    where id = loser_reg.id;

    new_status := 'walkover';

  else
    raise exception 'Invalid winner resolution type.';
  end if;

  if m_rec.next_match_id is not null then
    if m_rec.next_match_slot is distinct from 1 and m_rec.next_match_slot is distinct from 2 then
      raise exception 'Invalid next_match_slot (%) for matchup %; expected 1 or 2.',
        m_rec.next_match_slot,
        m_rec.id;
    end if;

    select *
    into next_rec
    from public.tournament_matches
    where id = m_rec.next_match_id
    for update;

    if not found then
      raise exception 'Next round matchup not found.';
    end if;

    if next_rec.winner_id is not null or next_rec.status in ('completed', 'walkover') then
      raise exception 'The next round matchup has already been decided.';
    end if;

    if (m_rec.next_match_slot = 1 and next_rec.player1_id is not null)
       or (m_rec.next_match_slot = 2 and next_rec.player2_id is not null) then
      raise exception 'The next round slot is already occupied.';
    end if;
  elsif m_rec.round_number = 5 then
    select *
    into t_rec
    from public.tournaments
    where id = m_rec.tournament_id
    for update;

    if t_rec.champion_user_id is not null then
      raise exception 'Tournament champion has already been confirmed.';
    end if;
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
    elsif m_rec.next_match_slot = 2 then
      update public.tournament_matches
      set player2_id = p_winner_id
      where id = m_rec.next_match_id;
    else
      raise exception 'Invalid next_match_slot (%) for matchup %; expected 1 or 2.',
        m_rec.next_match_slot,
        m_rec.id;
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
