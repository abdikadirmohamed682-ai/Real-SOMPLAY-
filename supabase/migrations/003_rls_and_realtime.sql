-- SOMPLAY Row Level Security (RLS) & Realtime Publication

-- Enable RLS across all tables
alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_comments enable row level security;
alter table public.saved_posts enable row level security;
alter table public.follows enable row level security;
alter table public.friendships enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;

-- Drop conversation policies first so legacy 2-arg helper can be safely replaced
drop policy if exists "Participants can view conversations" on public.conversations;
drop policy if exists "Participants can view conversation members" on public.conversation_participants;
drop policy if exists "Participants can view messages" on public.messages;
drop policy if exists "Participants can send messages" on public.messages;

-- Drop legacy 2-argument helper that accepted an arbitrary uid
drop function if exists public.is_conversation_participant(uuid, uuid);

-- Helper function deriving caller strictly from auth.uid() to avoid probing arbitrary users
create or replace function public.is_conversation_participant(conv_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.conversation_participants
      where conversation_id = conv_id
        and user_id = auth.uid()
    );
$$;

revoke all on function public.is_conversation_participant(uuid) from public, anon;
grant execute on function public.is_conversation_participant(uuid) to authenticated;

-- PROFILES
drop policy if exists "Authenticated users can view profiles" on public.profiles;
create policy "Authenticated users can view profiles"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "Users can insert own profile" on public.profiles;
create policy "Users can insert own profile"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- POSTS
drop policy if exists "Authenticated users can read posts" on public.posts;
create policy "Authenticated users can read posts"
  on public.posts for select
  to authenticated
  using (true);

drop policy if exists "Users can create own posts" on public.posts;
create policy "Users can create own posts"
  on public.posts for insert
  to authenticated
  with check (auth.uid() = author_id);

drop policy if exists "Users can update own posts" on public.posts;
create policy "Users can update own posts"
  on public.posts for update
  to authenticated
  using (auth.uid() = author_id)
  with check (auth.uid() = author_id);

drop policy if exists "Users can delete own posts" on public.posts;
create policy "Users can delete own posts"
  on public.posts for delete
  to authenticated
  using (auth.uid() = author_id);

-- POLLS & OPTIONS
drop policy if exists "Authenticated users can read polls" on public.polls;
create policy "Authenticated users can read polls"
  on public.polls for select
  to authenticated
  using (true);

drop policy if exists "Post authors can create polls" on public.polls;
create policy "Post authors can create polls"
  on public.polls for insert
  to authenticated
  with check (
    exists (
      select 1 from public.posts
      where id = post_id and author_id = auth.uid()
    )
  );

drop policy if exists "Authenticated users can read poll options" on public.poll_options;
create policy "Authenticated users can read poll options"
  on public.poll_options for select
  to authenticated
  using (true);

drop policy if exists "Poll authors can create poll options" on public.poll_options;
create policy "Poll authors can create poll options"
  on public.poll_options for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.polls p
      join public.posts po on po.id = p.post_id
      where p.id = poll_id and po.author_id = auth.uid()
    )
  );

-- POLL VOTES (strictly private to the voter; public totals use get_poll_results RPC)
drop policy if exists "Authenticated users can read poll votes" on public.poll_votes;
drop policy if exists "Users can read own poll votes" on public.poll_votes;
create policy "Users can read own poll votes"
  on public.poll_votes for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can cast own poll vote" on public.poll_votes;
create policy "Users can cast own poll vote"
  on public.poll_votes for insert
  to authenticated
  with check (auth.uid() = user_id);

-- POST LIKES
drop policy if exists "Authenticated users can read likes" on public.post_likes;
create policy "Authenticated users can read likes"
  on public.post_likes for select
  to authenticated
  using (true);

drop policy if exists "Users can like posts" on public.post_likes;
create policy "Users can like posts"
  on public.post_likes for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can unlike own likes" on public.post_likes;
create policy "Users can unlike own likes"
  on public.post_likes for delete
  to authenticated
  using (auth.uid() = user_id);

-- POST COMMENTS
drop policy if exists "Authenticated users can read comments" on public.post_comments;
create policy "Authenticated users can read comments"
  on public.post_comments for select
  to authenticated
  using (true);

drop policy if exists "Users can create own comments" on public.post_comments;
create policy "Users can create own comments"
  on public.post_comments for insert
  to authenticated
  with check (auth.uid() = author_id);

drop policy if exists "Users can delete own comments" on public.post_comments;
create policy "Users can delete own comments"
  on public.post_comments for delete
  to authenticated
  using (auth.uid() = author_id);

-- SAVED POSTS
drop policy if exists "Users can read own saved posts" on public.saved_posts;
create policy "Users can read own saved posts"
  on public.saved_posts for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can save posts" on public.saved_posts;
create policy "Users can save posts"
  on public.saved_posts for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can unsave own posts" on public.saved_posts;
create policy "Users can unsave own posts"
  on public.saved_posts for delete
  to authenticated
  using (auth.uid() = user_id);

-- FOLLOWS
drop policy if exists "Authenticated users can read follows" on public.follows;
create policy "Authenticated users can read follows"
  on public.follows for select
  to authenticated
  using (true);

drop policy if exists "Users can follow others" on public.follows;
create policy "Users can follow others"
  on public.follows for insert
  to authenticated
  with check (auth.uid() = follower_id);

drop policy if exists "Users can unfollow others" on public.follows;
create policy "Users can unfollow others"
  on public.follows for delete
  to authenticated
  using (auth.uid() = follower_id);

-- FRIENDSHIPS
drop policy if exists "Users can view friendships involving them" on public.friendships;
create policy "Users can view friendships involving them"
  on public.friendships for select
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

drop policy if exists "Users can send friend requests" on public.friendships;
create policy "Users can send friend requests"
  on public.friendships for insert
  to authenticated
  with check (auth.uid() = requester_id and status = 'pending');

drop policy if exists "Addressee or requester can update friendship" on public.friendships;
drop policy if exists "Addressee can respond to pending friend request" on public.friendships;
create policy "Addressee can respond to pending friend request"
  on public.friendships for update
  to authenticated
  using (
    auth.uid() = addressee_id
    and status = 'pending'
  )
  with check (
    auth.uid() = addressee_id
    and status in ('accepted', 'declined')
  );

drop policy if exists "Users can delete own friendships" on public.friendships;
create policy "Users can delete own friendships"
  on public.friendships for delete
  to authenticated
  using (auth.uid() = requester_id or auth.uid() = addressee_id);

-- CONVERSATIONS & PARTICIPANTS & MESSAGES
create policy "Participants can view conversations"
  on public.conversations for select
  to authenticated
  using (public.is_conversation_participant(id));

create policy "Participants can view conversation members"
  on public.conversation_participants for select
  to authenticated
  using (public.is_conversation_participant(conversation_id));

drop policy if exists "Users can update own last_read_at" on public.conversation_participants;
create policy "Users can update own last_read_at"
  on public.conversation_participants for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Participants can view messages"
  on public.messages for select
  to authenticated
  using (public.is_conversation_participant(conversation_id));

create policy "Participants can send messages"
  on public.messages for insert
  to authenticated
  with check (
    auth.uid() = sender_id
    and public.is_conversation_participant(conversation_id)
  );

-- NOTIFICATIONS
drop policy if exists "Users can read own notifications" on public.notifications;
create policy "Users can read own notifications"
  on public.notifications for select
  to authenticated
  using (auth.uid() = recipient_id);

drop policy if exists "Users can update own notifications" on public.notifications;
create policy "Users can update own notifications"
  on public.notifications for update
  to authenticated
  using (auth.uid() = recipient_id)
  with check (auth.uid() = recipient_id);

-- REALTIME PUBLICATION (idempotent membership including public.posts)
do $$
declare
  tbl text;
  realtime_tables text[] := array[
    'posts',
    'messages',
    'conversations',
    'notifications',
    'post_likes',
    'post_comments',
    'poll_votes',
    'friendships'
  ];
begin
  foreach tbl in array realtime_tables loop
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
