-- SOMPLAY Player Training Schema, Role Authorization, Storage & RLS Migration
-- Safe to execute on top of migrations 001-004 (or the consolidated schema).

-- 1. ROLE SUPPORT ON PROFILES (protects against self-escalation via API)
alter table public.profiles
  add column if not exists role text not null default 'user';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_role_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_role_check
      check (role in ('user', 'employee', 'admin'));
  end if;
end
$$;

create or replace function public.enforce_profile_role_protection()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Allow privileged SQL Editor / service-role administration (where auth.uid() is null),
  -- but prevent authenticated API users from assigning or escalating their own role.
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.role := 'user';
    elsif tg_op = 'UPDATE' and new.role is distinct from old.role then
      raise exception 'Only database administrators can modify account roles';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_protect_role on public.profiles;
create trigger trg_profiles_protect_role
  before insert or update on public.profiles
  for each row execute function public.enforce_profile_role_protection();

-- Helper function checking whether caller is an authorized admin or employee
create or replace function public.is_training_staff()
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

revoke all on function public.is_training_staff() from public, anon, authenticated;
grant execute on function public.is_training_staff() to authenticated;

-- 2. PLAYER TRAINING TABLES
create table if not exists public.training_players (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  image_url text not null,
  sort_order integer not null default 0,
  is_demo boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint training_player_name_valid check (char_length(trim(name)) between 1 and 80)
);

alter table public.training_players
  add column if not exists is_demo boolean not null default false;

create index if not exists idx_training_players_order
  on public.training_players (sort_order asc, created_at desc);

drop trigger if exists trg_training_players_updated_at on public.training_players;
create trigger trg_training_players_updated_at
  before update on public.training_players
  for each row execute function public.set_updated_at();

create table if not exists public.training_player_attributes (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references public.training_players (id) on delete cascade,
  icon_key text not null check (
    icon_key in (
      'shooting',
      'passing',
      'dribbling',
      'dexterity',
      'lower_body',
      'aerial',
      'defending',
      'gk1',
      'gk2',
      'gk3'
    )
  ),
  value integer not null check (value between 0 and 99),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_training_player_attrs_player
  on public.training_player_attributes (player_id, position asc, created_at asc);

drop trigger if exists trg_training_player_attributes_updated_at on public.training_player_attributes;
create trigger trg_training_player_attributes_updated_at
  before update on public.training_player_attributes
  for each row execute function public.set_updated_at();

-- 3. STORAGE BUCKET & POLICIES FOR PLAYER TRAINING IMAGES
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'player-images',
  'player-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set
  name = excluded.name,
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public read access for player-images" on storage.objects;
create policy "Public read access for player-images"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'player-images');

drop policy if exists "Training staff can upload player images" on storage.objects;
create policy "Training staff can upload player images"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'player-images'
    and public.is_training_staff()
  );

drop policy if exists "Training staff can update player images" on storage.objects;
create policy "Training staff can update player images"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'player-images'
    and public.is_training_staff()
  )
  with check (
    bucket_id = 'player-images'
    and public.is_training_staff()
  );

drop policy if exists "Training staff can delete player images" on storage.objects;
create policy "Training staff can delete player images"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'player-images'
    and public.is_training_staff()
  );

-- 4. RLS & EXPLICIT GRANTS FOR PLAYER TRAINING TABLES
alter table public.training_players enable row level security;
alter table public.training_player_attributes enable row level security;

revoke all on table public.training_players from public, anon, authenticated;
grant select on table public.training_players to anon;
grant select, insert, update, delete on table public.training_players to authenticated;

drop policy if exists "Public can view training players" on public.training_players;
create policy "Public can view training players"
  on public.training_players for select
  to anon, authenticated
  using (true);

drop policy if exists "Training staff can create training players" on public.training_players;
create policy "Training staff can create training players"
  on public.training_players for insert
  to authenticated
  with check (public.is_training_staff());

drop policy if exists "Training staff can update training players" on public.training_players;
create policy "Training staff can update training players"
  on public.training_players for update
  to authenticated
  using (public.is_training_staff())
  with check (public.is_training_staff());

drop policy if exists "Training staff can delete training players" on public.training_players;
create policy "Training staff can delete training players"
  on public.training_players for delete
  to authenticated
  using (public.is_training_staff());

revoke all on table public.training_player_attributes from public, anon, authenticated;
grant select on table public.training_player_attributes to anon;
grant select, insert, update, delete on table public.training_player_attributes to authenticated;

drop policy if exists "Public can view training player attributes" on public.training_player_attributes;
create policy "Public can view training player attributes"
  on public.training_player_attributes for select
  to anon, authenticated
  using (true);

drop policy if exists "Training staff can create training player attributes" on public.training_player_attributes;
create policy "Training staff can create training player attributes"
  on public.training_player_attributes for insert
  to authenticated
  with check (public.is_training_staff());

drop policy if exists "Training staff can update training player attributes" on public.training_player_attributes;
create policy "Training staff can update training player attributes"
  on public.training_player_attributes for update
  to authenticated
  using (public.is_training_staff())
  with check (public.is_training_staff());

drop policy if exists "Training staff can delete training player attributes" on public.training_player_attributes;
create policy "Training staff can delete training player attributes"
  on public.training_player_attributes for delete
  to authenticated
  using (public.is_training_staff());

-- 5. REALTIME PUBLICATION (idempotent)
do $$
declare
  tbl text;
  training_realtime_tables text[] := array[
    'training_players',
    'training_player_attributes'
  ];
begin
  foreach tbl in array training_realtime_tables loop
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
