-- SOMPLAY Initial Relational Schema Migration
-- Covers: profiles, posts, polls, poll_options, poll_votes, post_likes,
--         post_comments, saved_posts, follows, friendships, conversations,
--         conversation_participants, messages, notifications, RPCs, and triggers.

create extension if not exists "pgcrypto";

-- 1. PROFILES
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  full_name text not null default '',
  bio text not null default '',
  avatar_url text,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint username_length check (char_length(username) between 3 and 30),
  constraint username_format check (username ~ '^[A-Za-z0-9_]+$')
);

create index if not exists idx_profiles_username on public.profiles (lower(username));

-- 2. POSTS
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  content text,
  image_url text,
  category text not null default 'eFootball',
  post_type text not null check (post_type in ('text', 'image', 'poll')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint post_has_payload check (
    (content is not null and char_length(trim(content)) > 0)
    or image_url is not null
    or post_type = 'poll'
  )
);

create index if not exists idx_posts_author_created on public.posts (author_id, created_at desc);
create index if not exists idx_posts_created on public.posts (created_at desc);

-- 3. POLLS
create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null unique references public.posts (id) on delete cascade,
  question text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls (id) on delete cascade,
  label text not null,
  position integer not null default 0,
  unique (poll_id, id)
);

create index if not exists idx_poll_options_poll on public.poll_options (poll_id, position);

create table if not exists public.poll_votes (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls (id) on delete cascade,
  option_id uuid not null references public.poll_options (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (poll_id, user_id),
  foreign key (poll_id, option_id) references public.poll_options (poll_id, id) on delete cascade
);

create index if not exists idx_poll_votes_poll on public.poll_votes (poll_id);

-- 4. LIKES, COMMENTS, SAVED POSTS
create table if not exists public.post_likes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (post_id, user_id)
);

create index if not exists idx_post_likes_post on public.post_likes (post_id);
create index if not exists idx_post_likes_user on public.post_likes (user_id);

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now(),
  constraint comment_not_empty check (char_length(trim(content)) > 0)
);

create index if not exists idx_post_comments_post on public.post_comments (post_id, created_at asc);

create table if not exists public.saved_posts (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (post_id, user_id)
);

create index if not exists idx_saved_posts_user on public.saved_posts (user_id, created_at desc);

-- 5. FOLLOWS & FRIENDSHIPS
create table if not exists public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint cannot_follow_self check (follower_id <> following_id)
);

create index if not exists idx_follows_following on public.follows (following_id);

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  status text not null check (status in ('pending', 'accepted', 'declined')) default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (requester_id, addressee_id),
  constraint cannot_friend_self check (requester_id <> addressee_id)
);

create index if not exists idx_friendships_addressee on public.friendships (addressee_id, status);
create index if not exists idx_friendships_requester on public.friendships (requester_id, status);
create unique index if not exists idx_friendships_unique_pair
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));

-- 6. CONVERSATIONS & MESSAGES
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conversation_participants (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create index if not exists idx_conv_participants_user on public.conversation_participants (user_id);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now(),
  constraint message_not_empty check (char_length(trim(content)) > 0)
);

create index if not exists idx_messages_conversation on public.messages (conversation_id, created_at asc);

-- 7. NOTIFICATIONS
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  type text not null check (type in ('like', 'comment', 'follow', 'friend_request', 'friend_accept', 'message')),
  post_id uuid references public.posts (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete cascade,
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  constraint no_self_notification check (recipient_id <> actor_id)
);

create index if not exists idx_notifications_recipient on public.notifications (recipient_id, is_read, created_at desc);

-- 8. HELPER FUNCTIONS & TRIGGERS

-- Updated-at trigger function
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_posts_updated_at on public.posts;
create trigger trg_posts_updated_at
  before update on public.posts
  for each row execute function public.set_updated_at();

drop trigger if exists trg_friendships_updated_at on public.friendships;
create trigger trg_friendships_updated_at
  before update on public.friendships
  for each row execute function public.set_updated_at();

-- Prevent tampering with friendship participants or resolved status on direct UPDATE
create or replace function public.enforce_friendship_update_immutability()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.requester_id is distinct from old.requester_id
     or new.addressee_id is distinct from old.addressee_id then
    raise exception 'Cannot modify friendship requester or addressee';
  end if;

  if old.status <> 'pending' then
    raise exception 'Only pending friend requests can be updated';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_friendships_immutable_participants on public.friendships;
create trigger trg_friendships_immutable_participants
  before update on public.friendships
  for each row execute function public.enforce_friendship_update_immutability();

-- Auto-create profile when a new auth user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  raw_username text;
  clean_username text;
begin
  raw_username := coalesce(
    new.raw_user_meta_data ->> 'username',
    split_part(new.email, '@', 1)
  );
  clean_username := regexp_replace(raw_username, '[^A-Za-z0-9_]', '_', 'g');
  if char_length(clean_username) < 3 then
    clean_username := clean_username || '_player';
  end if;
  clean_username := left(clean_username, 24);

  -- Append short suffix if username already exists
  if exists (select 1 from public.profiles where lower(username) = lower(clean_username)) then
    clean_username := left(clean_username, 18) || '_' || substr(replace(new.id::text, '-', ''), 1, 5);
  end if;

  insert into public.profiles (id, username, full_name)
  values (
    new.id,
    clean_username,
    coalesce(new.raw_user_meta_data ->> 'full_name', clean_username)
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Touch conversation updated_at on new message
create or replace function public.handle_new_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.conversations
  set updated_at = new.created_at
  where id = new.conversation_id;

  -- Update sender's last_read_at
  update public.conversation_participants
  set last_read_at = new.created_at
  where conversation_id = new.conversation_id
    and user_id = new.sender_id;

  return new;
end;
$$;

drop trigger if exists trg_messages_after_insert on public.messages;
create trigger trg_messages_after_insert
  after insert on public.messages
  for each row execute function public.handle_new_message();

-- Notification triggers
create or replace function public.notify_on_like()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  post_owner uuid;
begin
  select author_id into post_owner from public.posts where id = new.post_id;
  if post_owner is not null and post_owner <> new.user_id then
    insert into public.notifications (recipient_id, actor_id, type, post_id)
    values (post_owner, new.user_id, 'like', new.post_id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_notify_like on public.post_likes;
create trigger trg_notify_like
  after insert on public.post_likes
  for each row execute function public.notify_on_like();

create or replace function public.notify_on_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  post_owner uuid;
begin
  select author_id into post_owner from public.posts where id = new.post_id;
  if post_owner is not null and post_owner <> new.author_id then
    insert into public.notifications (recipient_id, actor_id, type, post_id)
    values (post_owner, new.author_id, 'comment', new.post_id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_notify_comment on public.post_comments;
create trigger trg_notify_comment
  after insert on public.post_comments
  for each row execute function public.notify_on_comment();

create or replace function public.notify_on_follow()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (recipient_id, actor_id, type)
  values (new.following_id, new.follower_id, 'follow');
  return new;
end;
$$;

drop trigger if exists trg_notify_follow on public.follows;
create trigger trg_notify_follow
  after insert on public.follows
  for each row execute function public.notify_on_follow();

create or replace function public.notify_on_friendship()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    insert into public.notifications (recipient_id, actor_id, type)
    values (new.addressee_id, new.requester_id, 'friend_request');
  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'accepted' then
    insert into public.notifications (recipient_id, actor_id, type)
    values (new.requester_id, new.addressee_id, 'friend_accept');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_notify_friendship on public.friendships;
create trigger trg_notify_friendship
  after insert or update on public.friendships
  for each row execute function public.notify_on_friendship();

-- Atomic 1-on-1 conversation lookup or creation (prevents duplicate conversations)
create or replace function public.get_or_create_direct_conversation(target_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  existing_conv_id uuid;
  new_conv_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  if target_user_id is null or target_user_id = current_user_id then
    raise exception 'Invalid target user';
  end if;

  if not exists (select 1 from public.profiles where id = current_user_id) then
    raise exception 'Caller profile not found';
  end if;

  if not exists (select 1 from public.profiles where id = target_user_id) then
    raise exception 'Target user not found';
  end if;

  -- Lock transaction advisory key derived from sorted user IDs to prevent race duplicates
  perform pg_advisory_xact_lock(
    hashtext(least(current_user_id::text, target_user_id::text) || ':' || greatest(current_user_id::text, target_user_id::text))
  );

  select cp1.conversation_id into existing_conv_id
  from public.conversation_participants cp1
  join public.conversation_participants cp2
    on cp1.conversation_id = cp2.conversation_id
  where cp1.user_id = current_user_id
    and cp2.user_id = target_user_id
    and (
      select count(*) from public.conversation_participants cp_all
      where cp_all.conversation_id = cp1.conversation_id
    ) = 2
  limit 1;

  if existing_conv_id is not null then
    return existing_conv_id;
  end if;

  insert into public.conversations default values returning id into new_conv_id;

  insert into public.conversation_participants (conversation_id, user_id)
  values
    (new_conv_id, current_user_id),
    (new_conv_id, target_user_id);

  return new_conv_id;
end;
$$;

revoke all on function public.get_or_create_direct_conversation(uuid) from public, anon;
grant execute on function public.get_or_create_direct_conversation(uuid) to authenticated;

-- Aggregate-only poll vote counts without exposing individual voter user_id values
create or replace function public.get_poll_results(p_poll_ids uuid[])
returns table (
  poll_id uuid,
  option_id uuid,
  votes_count bigint,
  user_voted boolean
)
language sql
security definer
stable
set search_path = public
as $$
  select
    po.poll_id,
    po.id as option_id,
    count(pv.id)::bigint as votes_count,
    coalesce(bool_or(pv.user_id = auth.uid()), false) as user_voted
  from public.poll_options po
  left join public.poll_votes pv
    on pv.option_id = po.id
    and pv.poll_id = po.poll_id
  where po.poll_id = any(coalesce(p_poll_ids, '{}'::uuid[]))
  group by po.poll_id, po.id;
$$;

revoke all on function public.get_poll_results(uuid[]) from public;
grant execute on function public.get_poll_results(uuid[]) to anon, authenticated;
