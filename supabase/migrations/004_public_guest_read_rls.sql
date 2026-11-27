-- SOMPLAY Public Guest Browsing RLS Policies
-- Allows unauthenticated visitors (anon) to browse public profiles (excluding last_seen_at),
-- posts, polls, poll options, public likes/comments, and follow counts.
-- Keeps poll_votes, messages, conversations, conversation_participants, friendships,
-- saved_posts, and notifications restricted from anonymous access.

-- Drop redundant authenticated-only SELECT policies superseded by public read policies
drop policy if exists "Authenticated users can view profiles" on public.profiles;
drop policy if exists "Authenticated users can read posts" on public.posts;
drop policy if exists "Authenticated users can read polls" on public.polls;
drop policy if exists "Authenticated users can read poll options" on public.poll_options;
drop policy if exists "Authenticated users can read likes" on public.post_likes;
drop policy if exists "Authenticated users can read comments" on public.post_comments;
drop policy if exists "Authenticated users can read follows" on public.follows;

-- Publicly readable tables (no sensitive auth or private account data)
drop policy if exists "Public can view profiles" on public.profiles;
create policy "Public can view profiles"
  on public.profiles for select
  to anon, authenticated
  using (true);

-- Hide last_seen_at presence timestamp and write privileges from anonymous visitors
revoke all on public.profiles from anon;
grant select (id, username, full_name, bio, avatar_url, created_at, updated_at)
  on public.profiles to anon;

drop policy if exists "Public can read posts" on public.posts;
create policy "Public can read posts"
  on public.posts for select
  to anon, authenticated
  using (true);
revoke insert, update, delete on public.posts from anon;

drop policy if exists "Public can read polls" on public.polls;
create policy "Public can read polls"
  on public.polls for select
  to anon, authenticated
  using (true);
revoke insert, update, delete on public.polls from anon;

drop policy if exists "Public can read poll options" on public.poll_options;
create policy "Public can read poll options"
  on public.poll_options for select
  to anon, authenticated
  using (true);
revoke insert, update, delete on public.poll_options from anon;

drop policy if exists "Public can read likes" on public.post_likes;
create policy "Public can read likes"
  on public.post_likes for select
  to anon, authenticated
  using (true);
revoke insert, update, delete on public.post_likes from anon;

drop policy if exists "Public can read comments" on public.post_comments;
create policy "Public can read comments"
  on public.post_comments for select
  to anon, authenticated
  using (true);
revoke insert, update, delete on public.post_comments from anon;

drop policy if exists "Public can read follows" on public.follows;
create policy "Public can read follows"
  on public.follows for select
  to anon, authenticated
  using (true);
revoke insert, update, delete on public.follows from anon;

-- Remove public guest read access on poll_votes (aggregates use public.get_poll_results RPC)
drop policy if exists "Public can read poll votes" on public.poll_votes;

-- Explicitly revoke all anonymous access on private and voter-identity tables
revoke all on public.poll_votes from anon;
revoke all on public.messages from anon;
revoke all on public.conversations from anon;
revoke all on public.conversation_participants from anon;
revoke all on public.friendships from anon;
revoke all on public.saved_posts from anon;
revoke all on public.notifications from anon;
