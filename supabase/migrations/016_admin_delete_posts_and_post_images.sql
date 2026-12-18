-- ============================================================================
-- SOMPLAY MIGRATION 016: Admin Delete Posts & Post Images (Additive / Safe)
-- ============================================================================
-- Non-destructive & additive:
--   - Preserves "Users can delete own posts" on public.posts unchanged.
--   - Preserves "Users can delete own post images" on storage.objects unchanged.
--   - Grants DELETE permission ONLY to active admins via public.is_store_admin()
--     (role = 'admin' AND is_staff_active = true).
--   - Employees, regular users, inactive admins, and anon gain NO extra permissions.
--   - Scoped strictly to public.posts and storage bucket 'post-images'.
--   - Related records (polls, poll_options, poll_votes, post_likes, post_comments,
--     saved_posts, notifications) cascade automatically via existing FKs.
--   - Frontend removePostImageByUrl() deletes both __full and __thumb files.
-- ============================================================================

begin;

-- 1. Allow active admins to delete any post row
drop policy if exists "Admins can delete any post" on public.posts;
create policy "Admins can delete any post"
  on public.posts
  for delete
  to authenticated
  using (public.is_store_admin());

-- 2. Allow active admins to delete any post image (including __full / __thumb) in post-images
drop policy if exists "Admins can delete any post images" on storage.objects;
create policy "Admins can delete any post images"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'post-images'
    and public.is_store_admin()
  );

commit;
