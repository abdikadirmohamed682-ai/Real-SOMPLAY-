-- SOMPLAY MIGRATION 010 - FINAL CONSOLIDATED VERSION
-- Unified Admin, Employee, Persistent Orders, Work Sessions, Analytics,
-- Website Editor & Security Hardening
-- Prerequisite: execute migrations 001 through 009 first.
-- Safe & idempotent: preserves all existing data and 001-009 objects, extends
-- profiles and store_products non-destructively, creates store_orders,
-- store_order_tokens, store_order_events, staff_work_sessions, site_visits, and
-- store_settings, enforces strict role-based RLS and column-level privileges,
-- isolates order access tokens from WAL/Realtime, and defines audited RPCs.

begin;

-- ============================================================================
-- 1. EXTEND PROFILES & RESTRICT COLUMN-LEVEL PRIVILEGES
-- ============================================================================
alter table public.profiles
  add column if not exists is_staff_active boolean not null default true;

do $$
declare
  v_had_staff_perms boolean;
  v_default_staff_perms jsonb := '{
    "can_verify_payment": true,
    "can_verify_code": true,
    "can_complete_order": true,
    "can_handle_refund": true,
    "can_view_unassigned_orders": true,
    "manage_product_images": true
  }'::jsonb;
  v_no_staff_perms jsonb := '{
    "can_verify_payment": false,
    "can_verify_code": false,
    "can_complete_order": false,
    "can_handle_refund": false,
    "can_view_unassigned_orders": false,
    "manage_product_images": false
  }'::jsonb;
begin
  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'staff_permissions'
  )
  into v_had_staff_perms;

  if not v_had_staff_perms then
    alter table public.profiles
      add column staff_permissions jsonb not null default '{
        "can_verify_payment": false,
        "can_verify_code": false,
        "can_complete_order": false,
        "can_handle_refund": false,
        "can_view_unassigned_orders": false,
        "manage_product_images": false
      }'::jsonb;

    -- Preserve expected staff capabilities for any pre-existing admin/employee rows
    -- created by migrations 005-009 when initializing the permission system
    update public.profiles
    set staff_permissions = v_default_staff_perms
    where role in ('admin', 'employee');
  else
    alter table public.profiles
      alter column staff_permissions set default '{
        "can_verify_payment": false,
        "can_verify_code": false,
        "can_complete_order": false,
        "can_handle_refund": false,
        "can_view_unassigned_orders": false,
        "manage_product_images": false
      }'::jsonb;

    -- Backfill manage_product_images only where the key is missing so existing
    -- administrator-customized permissions are never overwritten
    update public.profiles
    set staff_permissions = coalesce(staff_permissions, '{}'::jsonb)
      || jsonb_build_object('manage_product_images', true)
    where role in ('admin', 'employee')
      and (
        staff_permissions is null
        or jsonb_typeof(staff_permissions) <> 'object'
        or not (staff_permissions ? 'manage_product_images')
      );

    update public.profiles
    set staff_permissions = v_no_staff_perms
    where role = 'user'
      and (
        staff_permissions is null
        or jsonb_typeof(staff_permissions) <> 'object'
      );

    update public.profiles
    set staff_permissions = staff_permissions || jsonb_build_object('manage_product_images', false)
    where role = 'user'
      and not (staff_permissions ? 'manage_product_images');
  end if;
end
$$;

alter table public.profiles
  add column if not exists staff_notes text not null default '';

-- Hide role, staff flags, HR notes, and last_seen_at from direct cross-user table reads;
-- signed-in users fetch their full own profile cleanly via public.get_my_profile().
revoke all on table public.profiles from public, anon, authenticated;
grant select (
  id,
  username,
  full_name,
  bio,
  avatar_url,
  created_at,
  updated_at
) on table public.profiles to anon, authenticated;
grant insert (
  id,
  username,
  full_name,
  bio,
  avatar_url
) on table public.profiles to authenticated;
grant update (
  username,
  full_name,
  bio,
  avatar_url,
  last_seen_at
) on table public.profiles to authenticated;

-- ============================================================================
-- 2. AUTHORIZATION, ACTIVE-STAFF, PERMISSION & PROFILE PROTECTION HELPERS
-- ============================================================================
create or replace function public.is_store_admin()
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
        and role = 'admin'
        and is_staff_active = true
    );
$$;

revoke all on function public.is_store_admin() from public, anon, authenticated;
grant execute on function public.is_store_admin() to authenticated;

create or replace function public.is_store_staff()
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
        and is_staff_active = true
    );
$$;

revoke all on function public.is_store_staff() from public, anon, authenticated;
grant execute on function public.is_store_staff() to anon, authenticated;

-- Enforce is_staff_active = true across Player Training and Tournament modules too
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
        and is_staff_active = true
    );
$$;

revoke all on function public.is_training_staff() from public, anon, authenticated;
grant execute on function public.is_training_staff() to authenticated;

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
        and is_staff_active = true
    );
$$;

revoke all on function public.is_tournament_staff() from public, anon, authenticated;
grant execute on function public.is_tournament_staff() to authenticated;

-- Fail-closed JSONB permission flag reader (missing/non-boolean defaults to false)
create or replace function public.has_staff_permission(
  p_perms jsonb,
  p_key text
)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(
    p_perms is not null
    and jsonb_typeof(p_perms) = 'object'
    and (p_perms -> p_key) = 'true'::jsonb,
    false
  );
$$;

revoke all on function public.has_staff_permission(jsonb, text) from public, anon, authenticated;
grant execute on function public.has_staff_permission(jsonb, text) to authenticated;

-- Internal helper checking whether caller is active admin or active employee permitted to view unassigned orders
create or replace function public.can_staff_view_unassigned_orders()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.is_staff_active = true
        and (
          p.role = 'admin'
          or (
            p.role = 'employee'
            and public.has_staff_permission(p.staff_permissions, 'can_view_unassigned_orders')
          )
        )
    );
$$;

revoke all on function public.can_staff_view_unassigned_orders() from public, anon, authenticated;
grant execute on function public.can_staff_view_unassigned_orders() to authenticated;

-- Internal helper checking whether caller is active admin or active employee permitted to manage product images
create or replace function public.can_manage_store_product_images()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.is_staff_active = true
        and (
          p.role = 'admin'
          or (
            p.role = 'employee'
            and public.has_staff_permission(p.staff_permissions, 'manage_product_images')
          )
        )
    );
$$;

revoke all on function public.can_manage_store_product_images() from public, anon, authenticated;
grant execute on function public.can_manage_store_product_images() to authenticated;

-- Strict schema sanitizer enforcing exact 6 boolean keys in staff_permissions
create or replace function public.sanitize_staff_permissions(
  p_input jsonb,
  p_fallback jsonb default null
)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_keys text[] := array[
    'can_verify_payment',
    'can_verify_code',
    'can_complete_order',
    'can_handle_refund',
    'can_view_unassigned_orders',
    'manage_product_images'
  ];
  v_key text;
  v_val boolean;
  v_result jsonb := '{}'::jsonb;
begin
  if p_input is not null and jsonb_typeof(p_input) <> 'object' then
    raise exception 'Staff permissions must be a JSON object';
  end if;

  foreach v_key in array v_keys loop
    if p_input is not null and (p_input ? v_key) then
      if jsonb_typeof(p_input -> v_key) <> 'boolean' then
        raise exception 'Staff permission % must be a boolean', v_key;
      end if;
      v_val := ((p_input -> v_key) = 'true'::jsonb);
    else
      v_val := public.has_staff_permission(p_fallback, v_key);
    end if;
    v_result := v_result || jsonb_build_object(v_key, v_val);
  end loop;

  return v_result;
end;
$$;

revoke all on function public.sanitize_staff_permissions(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sanitize_staff_permissions(jsonb, jsonb) to authenticated;

-- Protect profile role/staff columns from self-escalation and unauthorized admin changes
create or replace function public.enforce_profile_role_protection()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_default_perms jsonb := '{
    "can_verify_payment": true,
    "can_verify_code": true,
    "can_complete_order": true,
    "can_handle_refund": true,
    "can_view_unassigned_orders": true,
    "manage_product_images": true
  }'::jsonb;
  v_no_perms jsonb := '{
    "can_verify_payment": false,
    "can_verify_code": false,
    "can_complete_order": false,
    "can_handle_refund": false,
    "can_view_unassigned_orders": false,
    "manage_product_images": false
  }'::jsonb;
begin
  -- Privileged SQL Editor / service-role / Auth signup trigger calls have auth.uid() = null
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      if not public.is_store_admin() then
        new.role := 'user';
        new.is_staff_active := true;
        new.staff_permissions := v_no_perms;
        new.staff_notes := '';
      elsif new.role = 'admin' then
        raise exception 'Admin role can only be assigned directly by the database owner';
      elsif new.role = 'user' then
        new.staff_permissions := v_no_perms;
        new.staff_notes := '';
      else
        new.staff_permissions := public.sanitize_staff_permissions(new.staff_permissions, v_default_perms);
      end if;
    elsif tg_op = 'UPDATE' then
      if new.role is distinct from old.role
         or new.is_staff_active is distinct from old.is_staff_active
         or new.staff_permissions is distinct from old.staff_permissions
         or new.staff_notes is distinct from old.staff_notes then
        if not public.is_store_admin() then
          raise exception 'Only authorized administrators can modify staff roles or permissions';
        end if;
        if old.role = 'admin' and (new.role is distinct from 'admin' or new.is_staff_active is distinct from true) then
          raise exception 'Cannot downgrade or deactivate the administrator role via API';
        end if;
        if new.role = 'admin' and old.role is distinct from 'admin' then
          raise exception 'Admin role can only be assigned directly by the database owner';
        end if;
        if new.role = 'user' then
          new.staff_permissions := v_no_perms;
        else
          new.staff_permissions := public.sanitize_staff_permissions(new.staff_permissions, old.staff_permissions);
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_profile_role_protection() from public, anon, authenticated;

drop trigger if exists trg_profiles_protect_role on public.profiles;
create trigger trg_profiles_protect_role
  before insert or update on public.profiles
  for each row execute function public.enforce_profile_role_protection();

-- Own-profile RPC (keeps sensitive columns isolated from cross-user queries and hides HR notes from non-admins)
create or replace function public.get_my_profile()
returns public.profiles
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_profile public.profiles;
  v_default_perms jsonb := '{
    "can_verify_payment": true,
    "can_verify_code": true,
    "can_complete_order": true,
    "can_handle_refund": true,
    "can_view_unassigned_orders": true,
    "manage_product_images": true
  }'::jsonb;
  v_no_perms jsonb := '{
    "can_verify_payment": false,
    "can_verify_code": false,
    "can_complete_order": false,
    "can_handle_refund": false,
    "can_view_unassigned_orders": false,
    "manage_product_images": false
  }'::jsonb;
begin
  if auth.uid() is null then
    return null;
  end if;

  select * into v_profile
  from public.profiles
  where id = auth.uid()
  limit 1;

  if not found then
    return null;
  end if;

  if v_profile.role <> 'admin' then
    v_profile.staff_notes := '';
  end if;

  if v_profile.role = 'admin' then
    v_profile.staff_permissions := v_default_perms;
  elsif v_profile.role = 'employee' then
    v_profile.staff_permissions := public.sanitize_staff_permissions(
      v_profile.staff_permissions,
      v_default_perms
    );
  else
    v_profile.staff_permissions := v_no_perms;
  end if;

  return v_profile;
end;
$$;

revoke all on function public.get_my_profile() from public, anon, authenticated;
grant execute on function public.get_my_profile() to authenticated;

-- ============================================================================
-- 3. EXTEND STORE_PRODUCTS, LOCK CATALOG WRITES TO ADMIN, AND SCOPE STORAGE
--    PRODUCT-IMAGE WRITES TO ADMINS OR ACTIVE STAFF WITH manage_product_images
-- ============================================================================
alter table public.store_products
  add column if not exists description text not null default '';

do $$
declare
  v_invalid_types text;
begin
  select string_agg(
    distinct coalesce(quote_literal(product_type), 'NULL'),
    ', ' order by coalesce(quote_literal(product_type), 'NULL')
  )
  into v_invalid_types
  from public.store_products
  where product_type is null
     or product_type not in ('discount', 'coins', 'player', 'packs');

  if v_invalid_types is not null then
    raise exception 'Migration 010 aborted: public.store_products contains existing rows with unsupported product_type values (%). Inspect and update those rows manually before adding store_products_product_type_valid.', v_invalid_types;
  end if;
end
$$;

alter table public.store_products drop constraint if exists store_products_product_type_check;
alter table public.store_products drop constraint if exists store_products_product_type_valid;
alter table public.store_products
  add constraint store_products_product_type_valid
  check (product_type in ('discount', 'coins', 'player', 'packs'));

-- Drop ONLY exact known legacy policies on store_products (keep catalog writes admin-only)
drop policy if exists "Public can view active store products" on public.store_products;
drop policy if exists "Staff can insert store products" on public.store_products;
drop policy if exists "Staff can update store products" on public.store_products;
drop policy if exists "Staff can delete store products" on public.store_products;
drop policy if exists "Admin can insert store products" on public.store_products;
drop policy if exists "Admin can update store products" on public.store_products;
drop policy if exists "Admin can delete store products" on public.store_products;

alter table public.store_products enable row level security;
revoke all on table public.store_products from public, anon, authenticated;
grant select on table public.store_products to anon, authenticated;
grant insert, update, delete on table public.store_products to authenticated;

create policy "Public can view active store products"
  on public.store_products for select
  to anon, authenticated
  using (is_active = true or public.is_store_staff());

create policy "Admin can insert store products"
  on public.store_products for insert
  to authenticated
  with check (public.is_store_admin());

create policy "Admin can update store products"
  on public.store_products for update
  to authenticated
  using (public.is_store_admin())
  with check (public.is_store_admin());

create policy "Admin can delete store products"
  on public.store_products for delete
  to authenticated
  using (public.is_store_admin());

-- Drop ONLY exact known policies for store-product-images on storage.objects
-- (never drops or modifies avatars, post-images, or player-images policies)
drop policy if exists "Public can view store product images" on storage.objects;
drop policy if exists "Staff can upload store product images" on storage.objects;
drop policy if exists "Staff can update store product images" on storage.objects;
drop policy if exists "Staff can delete store product images" on storage.objects;
drop policy if exists "Admin can upload store product images" on storage.objects;
drop policy if exists "Admin can update store product images" on storage.objects;
drop policy if exists "Admin can delete store product images" on storage.objects;
drop policy if exists "Authorized staff can upload store product images" on storage.objects;
drop policy if exists "Authorized staff can update store product images" on storage.objects;
drop policy if exists "Authorized staff can delete store product images" on storage.objects;
drop policy if exists "Restrict store-product-images insert to admin" on storage.objects;
drop policy if exists "Restrict store-product-images update to admin" on storage.objects;
drop policy if exists "Restrict store-product-images delete to admin" on storage.objects;
drop policy if exists "Restrict store-product-images insert to authorized staff" on storage.objects;
drop policy if exists "Restrict store-product-images update to authorized staff" on storage.objects;
drop policy if exists "Restrict store-product-images delete to authorized staff" on storage.objects;
drop policy if exists "Restrict store-product-images anon insert" on storage.objects;
drop policy if exists "Restrict store-product-images anon update" on storage.objects;
drop policy if exists "Restrict store-product-images anon delete" on storage.objects;

-- Preserve public read access for store-product-images
create policy "Public can view store product images"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'store-product-images');

-- Permissive write policies: Admin OR active employee with manage_product_images = true
create policy "Authorized staff can upload store product images"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'store-product-images'
    and public.can_manage_store_product_images()
  );

create policy "Authorized staff can update store product images"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'store-product-images'
    and public.can_manage_store_product_images()
  )
  with check (
    bucket_id = 'store-product-images'
    and public.can_manage_store_product_images()
  );

create policy "Authorized staff can delete store product images"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'store-product-images'
    and public.can_manage_store_product_images()
  );

-- RESTRICTIVE write enforcement on store-product-images:
-- Guarantees at the RLS engine level that NO permissive policy can allow anon,
-- customers, deactivated employees, or employees without manage_product_images
-- to insert/update/delete in store-product-images, while leaving SELECT and
-- all other buckets (avatars, post-images, player-images) completely unaffected.
create policy "Restrict store-product-images insert to authorized staff"
  on storage.objects
  as restrictive
  for insert
  to authenticated
  with check (
    bucket_id is distinct from 'store-product-images'
    or public.can_manage_store_product_images()
  );

create policy "Restrict store-product-images update to authorized staff"
  on storage.objects
  as restrictive
  for update
  to authenticated
  using (
    bucket_id is distinct from 'store-product-images'
    or public.can_manage_store_product_images()
  )
  with check (
    bucket_id is distinct from 'store-product-images'
    or public.can_manage_store_product_images()
  );

create policy "Restrict store-product-images delete to authorized staff"
  on storage.objects
  as restrictive
  for delete
  to authenticated
  using (
    bucket_id is distinct from 'store-product-images'
    or public.can_manage_store_product_images()
  );

create policy "Restrict store-product-images anon insert"
  on storage.objects
  as restrictive
  for insert
  to anon
  with check (bucket_id is distinct from 'store-product-images');

create policy "Restrict store-product-images anon update"
  on storage.objects
  as restrictive
  for update
  to anon
  using (bucket_id is distinct from 'store-product-images')
  with check (bucket_id is distinct from 'store-product-images');

create policy "Restrict store-product-images anon delete"
  on storage.objects
  as restrictive
  for delete
  to anon
  using (bucket_id is distinct from 'store-product-images');

-- ============================================================================
-- 4. PERSISTENT STORE ORDERS & ISOLATED TOKEN TABLE
-- ============================================================================
create table if not exists public.store_orders (
  id text primary key,
  access_token uuid default null,
  customer_user_id uuid references public.profiles (id) on delete set null,
  product_id uuid references public.store_products (id) on delete set null,
  product_name text not null,
  product_type text not null,
  product_image_url text not null default '',
  platform text not null default 'android',
  expected_price numeric(10, 2) not null check (expected_price >= 0),
  wallet_id text not null check (wallet_id in ('golis_sahal', 'hormuud_evc', 'zaad_dollar')),
  wallet_name text not null,
  receiving_number text not null,
  sender_phone text not null,
  refund_phone text,
  customer_email text,
  player_id text,
  submitted_code text,
  status text not null default 'verifying_payment' check (
    status in (
      'verifying_payment',
      'payment_not_verified',
      'payment_confirmed',
      'refund_requested',
      'refund_completed',
      'refund_not_completed',
      'awaiting_code',
      'verifying_code',
      'code_not_verified',
      'processing',
      'completed'
    )
  ),
  assigned_to uuid references public.profiles (id) on delete set null,
  handled_by uuid references public.profiles (id) on delete set null,
  staff_note text not null default '',
  idempotency_key text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Non-destructive compatibility updates in case an earlier draft table existed
alter table public.store_orders
  add column if not exists access_token uuid default null;
alter table public.store_orders
  add column if not exists customer_user_id uuid references public.profiles (id) on delete set null;
alter table public.store_orders
  add column if not exists product_id uuid references public.store_products (id) on delete set null;
alter table public.store_orders
  add column if not exists product_name text not null default '';
alter table public.store_orders
  add column if not exists product_type text not null default 'coins';
alter table public.store_orders
  add column if not exists product_image_url text not null default '';
alter table public.store_orders
  add column if not exists platform text not null default 'android';
alter table public.store_orders
  add column if not exists expected_price numeric(10, 2) not null default 0;
alter table public.store_orders
  add column if not exists wallet_id text not null default 'golis_sahal';
alter table public.store_orders
  add column if not exists wallet_name text not null default 'Golis Sahal';
alter table public.store_orders
  add column if not exists receiving_number text not null default '';
alter table public.store_orders
  add column if not exists sender_phone text not null default '';
alter table public.store_orders
  add column if not exists refund_phone text;
alter table public.store_orders
  add column if not exists customer_email text;
alter table public.store_orders
  add column if not exists player_id text;
alter table public.store_orders
  add column if not exists submitted_code text;
alter table public.store_orders
  add column if not exists status text not null default 'verifying_payment';
alter table public.store_orders
  add column if not exists assigned_to uuid references public.profiles (id) on delete set null;
alter table public.store_orders
  add column if not exists handled_by uuid references public.profiles (id) on delete set null;
alter table public.store_orders
  add column if not exists staff_note text not null default '';
alter table public.store_orders
  add column if not exists idempotency_key text;
alter table public.store_orders
  add column if not exists completed_at timestamptz;
alter table public.store_orders
  add column if not exists created_at timestamptz not null default now();
alter table public.store_orders
  add column if not exists updated_at timestamptz not null default now();

alter table public.store_orders
  alter column access_token drop not null,
  alter column access_token set default null;

do $$
declare
  v_bad_price_count bigint;
  v_invalid_wallets text;
  v_invalid_statuses text;
  v_invalid_product_types text;
  v_invalid_platforms text;
begin
  -- Pre-validate existing rows before tightening/updating constraints (never delete or auto-mutate data)
  select count(*)
  into v_bad_price_count
  from public.store_orders
  where expected_price is null or expected_price < 0;

  if v_bad_price_count > 0 then
    raise exception 'Migration 010 aborted: public.store_orders contains % row(s) with NULL or negative expected_price. Inspect those rows manually before applying store_orders_expected_price_check.', v_bad_price_count;
  end if;

  select string_agg(
    distinct coalesce(quote_literal(wallet_id), 'NULL'),
    ', ' order by coalesce(quote_literal(wallet_id), 'NULL')
  )
  into v_invalid_wallets
  from public.store_orders
  where wallet_id is null
     or wallet_id not in ('golis_sahal', 'hormuud_evc', 'zaad_dollar');

  if v_invalid_wallets is not null then
    raise exception 'Migration 010 aborted: public.store_orders contains unsupported wallet_id values (%). Inspect and migrate those rows manually before applying store_orders_wallet_id_check.', v_invalid_wallets;
  end if;

  select string_agg(
    distinct coalesce(quote_literal(status), 'NULL'),
    ', ' order by coalesce(quote_literal(status), 'NULL')
  )
  into v_invalid_statuses
  from public.store_orders
  where status is null
     or status not in (
       'verifying_payment',
       'payment_not_verified',
       'payment_confirmed',
       'refund_requested',
       'refund_completed',
       'refund_not_completed',
       'awaiting_code',
       'verifying_code',
       'code_not_verified',
       'processing',
       'completed'
     );

  if v_invalid_statuses is not null then
    raise exception 'Migration 010 aborted: public.store_orders contains unsupported status values (%). Inspect and migrate those rows manually before applying store_orders_status_check.', v_invalid_statuses;
  end if;

  select string_agg(
    distinct coalesce(quote_literal(product_type), 'NULL'),
    ', ' order by coalesce(quote_literal(product_type), 'NULL')
  )
  into v_invalid_product_types
  from public.store_orders
  where product_type is null
     or product_type not in ('discount', 'coins', 'player', 'packs');

  if v_invalid_product_types is not null then
    raise exception 'Migration 010 aborted: public.store_orders contains unsupported product_type values (%). Inspect and migrate those rows manually before applying store_orders_product_type_check.', v_invalid_product_types;
  end if;

  select string_agg(
    distinct coalesce(quote_literal(platform), 'NULL'),
    ', ' order by coalesce(quote_literal(platform), 'NULL')
  )
  into v_invalid_platforms
  from public.store_orders
  where platform is null
     or platform not in ('android', 'ios');

  if v_invalid_platforms is not null then
    raise exception 'Migration 010 aborted: public.store_orders contains unsupported platform values (%). Inspect and migrate those rows manually before applying store_orders_platform_check.', v_invalid_platforms;
  end if;

  -- Replace only the exact known single-column CHECK constraints after data pre-validation
  alter table public.store_orders drop constraint if exists store_orders_expected_price_check;
  alter table public.store_orders drop constraint if exists store_orders_wallet_id_check;
  alter table public.store_orders drop constraint if exists store_orders_product_type_check;
  alter table public.store_orders drop constraint if exists store_orders_platform_check;
  alter table public.store_orders drop constraint if exists store_orders_status_check;

  alter table public.store_orders
    add constraint store_orders_expected_price_check
    check (expected_price >= 0);

  alter table public.store_orders
    add constraint store_orders_wallet_id_check
    check (wallet_id in ('golis_sahal', 'hormuud_evc', 'zaad_dollar'));

  alter table public.store_orders
    add constraint store_orders_product_type_check
    check (product_type in ('discount', 'coins', 'player', 'packs'));

  alter table public.store_orders
    add constraint store_orders_platform_check
    check (platform in ('android', 'ios'));

  alter table public.store_orders
    add constraint store_orders_status_check
    check (
      status in (
        'verifying_payment',
        'payment_not_verified',
        'payment_confirmed',
        'refund_requested',
        'refund_completed',
        'refund_not_completed',
        'awaiting_code',
        'verifying_code',
        'code_not_verified',
        'processing',
        'completed'
      )
    );
end
$$;

create index if not exists idx_store_orders_created on public.store_orders (created_at desc);
create index if not exists idx_store_orders_status on public.store_orders (status, created_at desc);
create index if not exists idx_store_orders_assigned on public.store_orders (assigned_to, status);
create index if not exists idx_store_orders_customer on public.store_orders (customer_user_id);
create index if not exists idx_store_orders_recent_phone on public.store_orders (product_id, status, created_at desc);
create unique index if not exists idx_store_orders_idempotency
  on public.store_orders (idempotency_key)
  where idempotency_key is not null;

drop trigger if exists trg_store_orders_updated_at on public.store_orders;
create trigger trg_store_orders_updated_at
  before update on public.store_orders
  for each row execute function public.set_updated_at();

alter table public.store_orders enable row level security;

-- Revoke all direct table access on store_orders so customer/staff reads go strictly
-- through SECURITY DEFINER RPCs with permission-based column masking & token isolation
revoke all on table public.store_orders from public, anon, authenticated;

drop policy if exists "Staff can view store orders" on public.store_orders;
create policy "Staff can view store orders"
  on public.store_orders for select
  to authenticated
  using (
    public.is_store_admin()
    or (
      public.is_store_staff()
      and (
        assigned_to = auth.uid()
        or (
          assigned_to is null
          and public.can_staff_view_unassigned_orders()
        )
      )
    )
  );

-- Isolated token table (RLS enabled with ZERO policies, never exposed to PostgREST or Realtime WAL)
create table if not exists public.store_order_tokens (
  order_id text primary key references public.store_orders (id) on delete cascade,
  access_token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);

alter table public.store_order_tokens enable row level security;
revoke all on table public.store_order_tokens from public, anon, authenticated;

-- Migrate any legacy non-null tokens safely into store_order_tokens and clear them from store_orders/WAL
insert into public.store_order_tokens (order_id, access_token)
select id, access_token
from public.store_orders
where access_token is not null
on conflict (order_id) do nothing;

update public.store_orders
set access_token = null
where access_token is not null;

-- ============================================================================
-- 5. ORDER AUDIT EVENTS (TRACEABLE EMPLOYEE, ADMIN & CUSTOMER ACTIONS)
-- ============================================================================
create table if not exists public.store_order_events (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.store_orders (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  actor_role text not null default 'customer' check (actor_role in ('customer', 'employee', 'admin', 'system')),
  actor_name text not null default 'Customer',
  action text not null,
  from_status text,
  to_status text,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_store_order_events_order on public.store_order_events (order_id, created_at desc);
create index if not exists idx_store_order_events_actor on public.store_order_events (actor_id, created_at desc);

alter table public.store_order_events enable row level security;

revoke all on table public.store_order_events from public, anon, authenticated;
grant select on table public.store_order_events to authenticated;

-- Internal SECURITY DEFINER helper so staff order-event RLS checks assigned_to and
-- staff_permissions without exposing direct SELECT access on store_orders or profiles.staff_permissions.
create or replace function public.can_staff_view_store_order(p_order_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null
    and p_order_id is not null
    and exists (
      select 1
      from public.profiles p
      join public.store_orders o on o.id = p_order_id
      where p.id = auth.uid()
        and p.is_staff_active = true
        and (
          p.role = 'admin'
          or (
            p.role = 'employee'
            and (
              o.assigned_to = p.id
              or (
                o.assigned_to is null
                and public.has_staff_permission(p.staff_permissions, 'can_view_unassigned_orders')
              )
            )
          )
        )
    );
$$;

revoke all on function public.can_staff_view_store_order(text) from public, anon, authenticated;
grant execute on function public.can_staff_view_store_order(text) to authenticated;

drop policy if exists "Staff can view order events" on public.store_order_events;
create policy "Staff can view order events"
  on public.store_order_events for select
  to authenticated
  using (
    public.is_store_admin()
    or public.can_staff_view_store_order(order_id)
  );

-- ============================================================================
-- 6. EXPLICIT EMPLOYEE WORKING HOURS (CLOCK-IN / CLOCK-OUT)
-- ============================================================================
create table if not exists public.staff_work_sessions (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles (id) on delete cascade,
  clock_in timestamptz not null default now(),
  clock_out timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now(),
  constraint work_session_valid_times check (clock_out is null or clock_out >= clock_in)
);

create unique index if not exists idx_staff_open_work_session
  on public.staff_work_sessions (staff_id)
  where clock_out is null;

create index if not exists idx_staff_work_sessions_staff
  on public.staff_work_sessions (staff_id, clock_in desc);

alter table public.staff_work_sessions enable row level security;

revoke all on table public.staff_work_sessions from public, anon, authenticated;
grant select on table public.staff_work_sessions to authenticated;

drop policy if exists "Staff can view work sessions" on public.staff_work_sessions;
create policy "Staff can view work sessions"
  on public.staff_work_sessions for select
  to authenticated
  using (
    public.is_store_admin()
    or (public.is_store_staff() and staff_id = auth.uid())
  );

-- ============================================================================
-- 7. PRIVACY-CONSCIOUS DAILY VISITOR ANALYTICS
-- ============================================================================
create table if not exists public.site_visits (
  id uuid primary key default gen_random_uuid(),
  visitor_key text not null,
  visit_date date not null default (now() at time zone 'utc')::date,
  created_at timestamptz not null default now(),
  unique (visitor_key, visit_date)
);

create index if not exists idx_site_visits_date on public.site_visits (visit_date desc);

alter table public.site_visits enable row level security;

revoke all on table public.site_visits from public, anon, authenticated;
grant select on table public.site_visits to authenticated;

drop policy if exists "Admin can view site visits" on public.site_visits;
create policy "Admin can view site visits"
  on public.site_visits for select
  to authenticated
  using (public.is_store_admin());

-- ============================================================================
-- 8. WEBSITE EDITOR & STORE SETTINGS (SINGLETON 'default' ROW)
-- ============================================================================
create table if not exists public.store_settings (
  id text primary key default 'default' check (id = 'default'),
  store_settings jsonb not null default '{
    "store_name": "SOMPLAY Store",
    "support_note": "Fast manual fulfillment after verification",
    "default_platform": "android",
    "ios_coming_soon_label": "Coming Soon",
    "ios_enabled": false,
    "allow_guest_orders": true
  }'::jsonb,
  payment_settings jsonb not null default '{
    "wallets": [
      { "id": "golis_sahal", "name": "Golis Sahal", "receiving_number": "", "enabled": false },
      { "id": "hormuud_evc", "name": "Hormuud EVC Plus", "receiving_number": "", "enabled": false },
      { "id": "zaad_dollar", "name": "ZAAD Dollar", "receiving_number": "", "enabled": false }
    ],
    "qr_account_name": "",
    "qr_account_number": "",
    "qr_enabled": false
  }'::jsonb,
  website_content jsonb not null default '{
    "store_tab_label": "Coins & Player",
    "discount_heading": "Discount",
    "coins_heading": "Coins",
    "player_heading": "Player",
    "discount_empty_text": "No discount offers available right now.",
    "coins_empty_text": "No coin packages available right now.",
    "player_empty_text": "No player items available right now.",
    "banner_title": "",
    "banner_subtitle": "",
    "banner_image_url": "",
    "pay_button_label": "Pay",
    "paid_button_label": "I Have Paid",
    "sender_phone_label": "Enter Sender Phone Number",
    "sender_phone_submit_label": "Submit",
    "email_field_label": "Email",
    "player_id_field_label": "Player ID",
    "code_field_label": "Enter verification code",
    "verify_button_label": "Verify",
    "refund_button_label": "Refund"
  }'::jsonb,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'store_settings_single_default_row'
      and conrelid = 'public.store_settings'::regclass
  ) then
    alter table public.store_settings
      add constraint store_settings_single_default_row
      check (id = 'default');
  end if;
end
$$;

insert into public.store_settings (id)
values ('default')
on conflict (id) do nothing;

drop trigger if exists trg_store_settings_updated_at on public.store_settings;
create trigger trg_store_settings_updated_at
  before update on public.store_settings
  for each row execute function public.set_updated_at();

alter table public.store_settings enable row level security;

-- Revoke ALL direct table reads & writes on store_settings from anon/authenticated so
-- private payment numbers, QR account info, and admin updated_by are NEVER exposed
-- via PostgREST direct SELECT or Realtime WAL; callers use role-scoped RPCs instead.
revoke all on table public.store_settings from public, anon, authenticated;

drop policy if exists "Public can view store settings" on public.store_settings;
drop policy if exists "Admin can view store settings" on public.store_settings;
create policy "Admin can view store settings"
  on public.store_settings for select
  to authenticated
  using (public.is_store_admin());

drop policy if exists "Admin can insert store settings" on public.store_settings;
create policy "Admin can insert store settings"
  on public.store_settings for insert
  to authenticated
  with check (public.is_store_admin());

drop policy if exists "Admin can update store settings" on public.store_settings;
create policy "Admin can update store settings"
  on public.store_settings for update
  to authenticated
  using (public.is_store_admin())
  with check (public.is_store_admin());

-- ============================================================================
-- 9. SECURITY-HARDENED CUSTOMER, STAFF & ADMIN RPC FUNCTIONS
-- ============================================================================

-- 9A. Record anonymous daily unique visit
create or replace function public.record_site_visit(p_visitor_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_visitor_key is null or char_length(trim(p_visitor_key)) < 8 then
    return;
  end if;

  insert into public.site_visits (visitor_key, visit_date)
  values (left(trim(p_visitor_key), 120), (now() at time zone 'utc')::date)
  on conflict (visitor_key, visit_date) do nothing;
end;
$$;

revoke all on function public.record_site_visit(text) from public, anon, authenticated;
grant execute on function public.record_site_visit(text) to anon, authenticated;

-- 9B. Create store order (authoritative price, store settings, wallet checks, advisory lock & idempotency)
drop function if exists public.create_store_order(uuid, text, text, text, text);
create or replace function public.create_store_order(
  p_product_id uuid,
  p_wallet_id text,
  p_wallet_name text,
  p_receiving_number text,
  p_sender_phone text,
  p_idempotency_key text default null
)
returns public.store_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.store_settings;
  v_product public.store_products;
  v_order public.store_orders;
  v_token uuid;
  v_order_id text;
  v_clean_phone text;
  v_phone_digits text;
  v_clean_idem text;
  v_wallet_entry jsonb;
  v_wallet_name text;
  v_receiving_number text;
  v_actor_name text;
begin
  v_clean_phone := trim(coalesce(p_sender_phone, ''));
  v_phone_digits := regexp_replace(v_clean_phone, '\D', '', 'g');
  if char_length(v_phone_digits) < 7 or char_length(v_phone_digits) > 15 or char_length(v_clean_phone) > 30 then
    raise exception 'Please enter a valid sender phone number';
  end if;

  if p_wallet_id not in ('golis_sahal', 'hormuud_evc', 'zaad_dollar') then
    raise exception 'Invalid wallet selection';
  end if;

  v_clean_idem := nullif(trim(coalesce(p_idempotency_key, '')), '');
  if v_clean_idem is not null and (char_length(v_clean_idem) < 16 or char_length(v_clean_idem) > 128) then
    raise exception 'Invalid order submission reference';
  end if;

  select * into v_settings
  from public.store_settings
  where id = 'default'
  limit 1;

  if not found then
    raise exception 'Store configuration is not initialized';
  end if;

  if not coalesce((v_settings.store_settings -> 'allow_guest_orders') = 'true'::jsonb, true)
     and auth.uid() is null then
    raise exception 'Please sign in to place an order';
  end if;

  select * into v_product
  from public.store_products
  where id = p_product_id and is_active = true;

  if not found then
    raise exception 'Selected product is unavailable';
  end if;

  if v_product.platform = 'ios'
     and not coalesce((v_settings.store_settings -> 'ios_enabled') = 'true'::jsonb, false) then
    raise exception 'iOS orders are not available yet';
  end if;

  -- Strictly resolve authoritative wallet metadata from store_settings (no hardcoded fallbacks)
  if v_settings.payment_settings is null
     or jsonb_typeof(v_settings.payment_settings -> 'wallets') <> 'array' then
    raise exception 'Payment wallet configuration is not initialized';
  end if;

  select elem into v_wallet_entry
  from jsonb_array_elements(v_settings.payment_settings -> 'wallets') as elem
  where elem ->> 'id' = p_wallet_id
  limit 1;

  if v_wallet_entry is null then
    raise exception 'Selected payment wallet is not configured';
  end if;

  if (v_wallet_entry -> 'enabled') is distinct from 'true'::jsonb then
    raise exception 'Selected payment wallet is currently disabled';
  end if;

  v_wallet_name := nullif(trim(coalesce(v_wallet_entry ->> 'name', '')), '');
  v_receiving_number := nullif(trim(coalesce(v_wallet_entry ->> 'receiving_number', '')), '');

  if v_wallet_name is null or v_receiving_number is null then
    raise exception 'Selected payment wallet is improperly configured';
  end if;

  -- Serialize concurrent idempotency-key retries and rapid double-clicks in fixed lock order
  if v_clean_idem is not null then
    if v_clean_idem ~ '\s' then
      raise exception 'Invalid order submission reference';
    end if;

    perform pg_advisory_xact_lock(
      hashtext('create_order_idem:' || v_clean_idem)
    );
  end if;

  perform pg_advisory_xact_lock(
    hashtext('create_order:' || v_product.id::text || ':' || v_phone_digits)
  );

  -- Strict idempotency replay: requires matching caller identity, product, wallet,
  -- normalized sender phone, and active retry window with uniform non-enumerating errors
  if v_clean_idem is not null then
    select * into v_order
    from public.store_orders
    where idempotency_key = v_clean_idem
    limit 1;

    if found then
      if v_order.customer_user_id is distinct from auth.uid()
         or v_order.product_id is distinct from v_product.id
         or v_order.wallet_id is distinct from p_wallet_id
         or regexp_replace(v_order.sender_phone, '\D', '', 'g') is distinct from v_phone_digits
         or v_order.created_at < now() - interval '15 minutes' then
        raise exception 'Invalid or expired order submission reference. Please start a new payment submission.';
      end if;

      select access_token into v_token
      from public.store_order_tokens
      where order_id = v_order.id;

      v_order.access_token := v_token;
      v_order.idempotency_key := null;
      v_order.assigned_to := null;
      v_order.handled_by := null;
      v_order.staff_note := '';
      v_order.submitted_code := null;
      return v_order;
    end if;
  end if;

  -- Cooldown guard against rapid accidental double-clicks without leaking tokens
  if exists (
    select 1
    from public.store_orders o
    where o.product_id = v_product.id
      and regexp_replace(o.sender_phone, '\D', '', 'g') = v_phone_digits
      and o.status = 'verifying_payment'
      and o.created_at >= now() - interval '20 seconds'
  ) then
    raise exception 'A pending order for this phone number was just submitted. Please wait a moment before trying again.';
  end if;

  v_order_id := 'ORD-' || lpad((100000 + (abs(hashtext(gen_random_uuid()::text)::bigint) % 900000))::int::text, 6, '0');
  while exists (select 1 from public.store_orders where id = v_order_id) loop
    v_order_id := 'ORD-' || lpad((100000 + (abs(hashtext(gen_random_uuid()::text)::bigint) % 900000))::int::text, 6, '0');
  end loop;

  insert into public.store_orders (
    id,
    access_token,
    customer_user_id,
    product_id,
    product_name,
    product_type,
    product_image_url,
    platform,
    expected_price,
    wallet_id,
    wallet_name,
    receiving_number,
    sender_phone,
    idempotency_key,
    status
  )
  values (
    v_order_id,
    null,
    auth.uid(),
    v_product.id,
    v_product.name,
    v_product.product_type,
    v_product.image_url,
    v_product.platform,
    v_product.current_price,
    p_wallet_id,
    v_wallet_name,
    v_receiving_number,
    v_clean_phone,
    v_clean_idem,
    'verifying_payment'
  )
  returning * into v_order;

  insert into public.store_order_tokens (order_id)
  values (v_order.id)
  returning access_token into v_token;

  v_actor_name := coalesce(
    (select username from public.profiles where id = auth.uid()),
    'Guest Customer'
  );

  insert into public.store_order_events (
    order_id, actor_id, actor_role, actor_name, action, from_status, to_status, note
  )
  values (
    v_order.id,
    auth.uid(),
    'customer',
    v_actor_name,
    'order_created',
    null,
    'verifying_payment',
    'Submitted payment confirmation for ' || v_order.wallet_name
  );

  -- Return the newly generated secret token ONLY once in the creation response
  -- and scrub internal-only fields
  v_order.access_token := v_token;
  v_order.idempotency_key := null;
  v_order.assigned_to := null;
  v_order.handled_by := null;
  v_order.staff_note := '';
  v_order.submitted_code := null;
  return v_order;
end;
$$;

revoke all on function public.create_store_order(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_store_order(uuid, text, text, text, text, text) to anon, authenticated;

-- 9C. Fetch a single customer order using its isolated secret access token or owner session
create or replace function public.get_customer_store_order(
  p_order_id text,
  p_access_token uuid
)
returns public.store_orders
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_order public.store_orders;
begin
  select o.* into v_order
  from public.store_orders o
  where o.id = p_order_id
    and (
      (
        p_access_token is not null
        and exists (
          select 1
          from public.store_order_tokens t
          where t.order_id = o.id
            and t.access_token = p_access_token
        )
      )
      or (auth.uid() is not null and o.customer_user_id = auth.uid())
    )
  limit 1;

  if not found then
    return null;
  end if;

  -- Strictly scrub internal staff fields, tokens, idempotency keys, and submitted verification code
  v_order.access_token := null;
  v_order.idempotency_key := null;
  v_order.assigned_to := null;
  v_order.handled_by := null;
  v_order.staff_note := '';
  v_order.submitted_code := null;
  return v_order;
end;
$$;

revoke all on function public.get_customer_store_order(text, uuid) from public, anon, authenticated;
grant execute on function public.get_customer_store_order(text, uuid) to anon, authenticated;

-- 9D. Customer-side stage updates (strictly prevents staff-only transitions & scrubs internal/code fields)
create or replace function public.customer_update_store_order(
  p_order_id text,
  p_access_token uuid,
  p_action text,
  p_wallet_id text default null,
  p_wallet_name text default null,
  p_receiving_number text default null,
  p_sender_phone text default null,
  p_refund_phone text default null,
  p_customer_email text default null,
  p_player_id text default null,
  p_submitted_code text default null
)
returns public.store_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.store_orders;
  v_settings public.store_settings;
  v_wallet_entry jsonb;
  v_wallet_id text;
  v_wallet_name text;
  v_receiving_number text;
  v_prev_status text;
  v_next_status text;
  v_clean text;
  v_digits text;
begin
  select o.* into v_order
  from public.store_orders o
  where o.id = p_order_id
    and (
      (
        p_access_token is not null
        and exists (
          select 1
          from public.store_order_tokens t
          where t.order_id = o.id
            and t.access_token = p_access_token
        )
      )
      or (auth.uid() is not null and o.customer_user_id = auth.uid())
    )
  for update;

  if not found then
    raise exception 'Order not found or invalid access token';
  end if;

  v_prev_status := v_order.status;

  if p_action = 'retry_payment' then
    if v_order.status not in ('verifying_payment', 'payment_not_verified') then
      raise exception 'Payment retry is not allowed in the current order stage';
    end if;

    v_clean := trim(coalesce(p_sender_phone, ''));
    v_digits := regexp_replace(v_clean, '\D', '', 'g');
    if char_length(v_digits) < 7 or char_length(v_digits) > 15 or char_length(v_clean) > 30 then
      raise exception 'Please enter a valid phone number';
    end if;

    v_wallet_id := coalesce(nullif(trim(p_wallet_id), ''), v_order.wallet_id);
    if v_wallet_id not in ('golis_sahal', 'hormuud_evc', 'zaad_dollar') then
      raise exception 'Invalid wallet selection';
    end if;

    select * into v_settings
    from public.store_settings
    where id = 'default'
    limit 1;

    if not found then
      raise exception 'Store configuration is not initialized';
    end if;

    if v_settings.payment_settings is null
       or jsonb_typeof(v_settings.payment_settings -> 'wallets') <> 'array' then
      raise exception 'Payment wallet configuration is not initialized';
    end if;

    select elem into v_wallet_entry
    from jsonb_array_elements(v_settings.payment_settings -> 'wallets') as elem
    where elem ->> 'id' = v_wallet_id
    limit 1;

    if v_wallet_entry is null then
      raise exception 'Selected payment wallet is not configured';
    end if;

    if (v_wallet_entry -> 'enabled') is distinct from 'true'::jsonb then
      raise exception 'Selected payment wallet is currently disabled';
    end if;

    v_wallet_name := nullif(trim(coalesce(v_wallet_entry ->> 'name', '')), '');
    v_receiving_number := nullif(trim(coalesce(v_wallet_entry ->> 'receiving_number', '')), '');

    if v_wallet_name is null or v_receiving_number is null then
      raise exception 'Selected payment wallet is improperly configured';
    end if;

    v_next_status := 'verifying_payment';

    update public.store_orders
    set wallet_id = v_wallet_id,
        wallet_name = v_wallet_name,
        receiving_number = v_receiving_number,
        sender_phone = v_clean,
        status = v_next_status
    where id = v_order.id
    returning * into v_order;

  elsif p_action = 'request_refund' then
    if v_order.status not in ('payment_confirmed', 'refund_not_completed') then
      raise exception 'Refund request is not allowed in the current order stage';
    end if;
    v_clean := trim(coalesce(p_refund_phone, ''));
    v_digits := regexp_replace(v_clean, '\D', '', 'g');
    if char_length(v_digits) < 7 or char_length(v_digits) > 15 or char_length(v_clean) > 30 then
      raise exception 'Please enter a valid refund phone number';
    end if;
    v_next_status := 'refund_requested';

    update public.store_orders
    set refund_phone = v_clean,
        status = v_next_status
    where id = v_order.id
    returning * into v_order;

  elsif p_action = 'submit_account_details' then
    if v_order.status <> 'payment_confirmed' then
      raise exception 'Account details can only be submitted after payment confirmation';
    end if;
    if char_length(trim(coalesce(p_customer_email, ''))) > 254
       or trim(coalesce(p_customer_email, '')) !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
      raise exception 'Please enter a valid email address';
    end if;
    if char_length(trim(coalesce(p_player_id, ''))) = 0
       or char_length(trim(coalesce(p_player_id, ''))) > 120 then
      raise exception 'Please enter a valid Player ID';
    end if;
    v_next_status := 'awaiting_code';

    update public.store_orders
    set customer_email = trim(p_customer_email),
        player_id = trim(p_player_id),
        status = v_next_status
    where id = v_order.id
    returning * into v_order;

  elsif p_action = 'submit_verification_code' then
    if v_order.status not in ('awaiting_code', 'code_not_verified') then
      raise exception 'Verification code submission is not allowed in the current order stage';
    end if;
    if char_length(trim(coalesce(p_submitted_code, ''))) = 0
       or char_length(trim(coalesce(p_submitted_code, ''))) > 120 then
      raise exception 'Please enter a valid verification code';
    end if;
    v_next_status := 'verifying_code';

    update public.store_orders
    set submitted_code = trim(p_submitted_code),
        status = v_next_status
    where id = v_order.id
    returning * into v_order;

  else
    raise exception 'Unsupported customer action';
  end if;

  insert into public.store_order_events (
    order_id, actor_id, actor_role, actor_name, action, from_status, to_status, note
  )
  values (
    v_order.id,
    auth.uid(),
    'customer',
    coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer'),
    p_action,
    v_prev_status,
    v_next_status,
    ''
  );

  -- Strictly scrub internal staff fields, tokens, idempotency keys, and submitted verification code
  v_order.access_token := null;
  v_order.idempotency_key := null;
  v_order.assigned_to := null;
  v_order.handled_by := null;
  v_order.staff_note := '';
  v_order.submitted_code := null;
  return v_order;
end;
$$;

revoke all on function public.customer_update_store_order(text, uuid, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.customer_update_store_order(text, uuid, text, text, text, text, text, text, text, text, text) to anon, authenticated;

-- 9E. Permission-scoped staff order listing RPC (masks sensitive customer fields by staff permission)
create or replace function public.staff_list_store_orders()
returns table (
  id text,
  customer_user_id uuid,
  product_id uuid,
  product_name text,
  product_type text,
  product_image_url text,
  platform text,
  expected_price numeric(10, 2),
  wallet_id text,
  wallet_name text,
  receiving_number text,
  sender_phone text,
  refund_phone text,
  customer_email text,
  player_id text,
  submitted_code text,
  status text,
  assigned_to uuid,
  handled_by uuid,
  staff_note text,
  completed_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_is_admin boolean;
  v_can_unassigned boolean;
  v_can_payment boolean;
  v_can_refund boolean;
  v_can_code boolean;
  v_can_complete boolean;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into v_staff
  from public.profiles
  where id = auth.uid()
    and role in ('admin', 'employee')
    and is_staff_active = true;

  if not found then
    raise exception 'Authorized active staff access required';
  end if;

  v_is_admin := (v_staff.role = 'admin');
  v_can_unassigned := v_is_admin or public.has_staff_permission(v_staff.staff_permissions, 'can_view_unassigned_orders');
  v_can_payment := v_is_admin or public.has_staff_permission(v_staff.staff_permissions, 'can_verify_payment');
  v_can_refund := v_is_admin or public.has_staff_permission(v_staff.staff_permissions, 'can_handle_refund');
  v_can_code := v_is_admin or public.has_staff_permission(v_staff.staff_permissions, 'can_verify_code');
  v_can_complete := v_is_admin or public.has_staff_permission(v_staff.staff_permissions, 'can_complete_order');

  return query
  select
    o.id,
    o.customer_user_id,
    o.product_id,
    o.product_name,
    o.product_type,
    o.product_image_url,
    o.platform,
    o.expected_price,
    o.wallet_id,
    o.wallet_name,
    o.receiving_number,
    case when v_can_payment then o.sender_phone else null::text end as sender_phone,
    case when v_can_refund then o.refund_phone else null::text end as refund_phone,
    case when (v_can_code or v_can_complete) then o.customer_email else null::text end as customer_email,
    case when (v_can_code or v_can_complete) then o.player_id else null::text end as player_id,
    case when v_can_code then o.submitted_code else null::text end as submitted_code,
    o.status,
    o.assigned_to,
    o.handled_by,
    o.staff_note,
    o.completed_at,
    o.created_at,
    o.updated_at
  from public.store_orders o
  where v_is_admin
     or o.assigned_to = v_staff.id
     or (o.assigned_to is null and v_can_unassigned)
  order by o.created_at desc;
end;
$$;

revoke all on function public.staff_list_store_orders() from public, anon, authenticated;
grant execute on function public.staff_list_store_orders() to authenticated;

-- 9F. Staff stage progression RPC (audited, strictly permission-checked & field-masked)
create or replace function public.staff_process_store_order(
  p_order_id text,
  p_action text,
  p_note text default ''
)
returns public.store_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_order public.store_orders;
  v_prev_status text;
  v_next_status text;
  v_is_admin boolean;
  v_clean_note text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into v_staff
  from public.profiles
  where id = auth.uid()
    and role in ('admin', 'employee')
    and is_staff_active = true;

  if not found then
    raise exception 'Authorized active staff access required';
  end if;

  v_is_admin := (v_staff.role = 'admin');
  v_clean_note := left(trim(coalesce(p_note, '')), 500);

  select * into v_order
  from public.store_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if not v_is_admin then
    if v_order.assigned_to is not null and v_order.assigned_to <> v_staff.id then
      raise exception 'This order is assigned to another employee';
    end if;
    if v_order.assigned_to is null
       and not public.has_staff_permission(v_staff.staff_permissions, 'can_view_unassigned_orders') then
      raise exception 'You do not have permission to view or process unassigned orders';
    end if;
  end if;

  v_prev_status := v_order.status;

  if p_action in ('confirm_payment', 'reject_payment') then
    if not v_is_admin and not public.has_staff_permission(v_staff.staff_permissions, 'can_verify_payment') then
      raise exception 'You do not have permission to verify payments';
    end if;
    if v_order.status <> 'verifying_payment' then
      raise exception 'Order is not waiting for payment verification';
    end if;
    v_next_status := case when p_action = 'confirm_payment' then 'payment_confirmed' else 'payment_not_verified' end;

  elsif p_action in ('confirm_refund', 'reject_refund') then
    if not v_is_admin and not public.has_staff_permission(v_staff.staff_permissions, 'can_handle_refund') then
      raise exception 'You do not have permission to handle refunds';
    end if;
    if v_order.status <> 'refund_requested' then
      raise exception 'Order is not waiting for refund processing';
    end if;
    v_next_status := case when p_action = 'confirm_refund' then 'refund_completed' else 'refund_not_completed' end;

  elsif p_action in ('verify_code', 'reject_code') then
    if not v_is_admin and not public.has_staff_permission(v_staff.staff_permissions, 'can_verify_code') then
      raise exception 'You do not have permission to verify customer codes';
    end if;
    if v_order.status <> 'verifying_code' then
      raise exception 'Order is not waiting for code verification';
    end if;
    v_next_status := case when p_action = 'verify_code' then 'processing' else 'code_not_verified' end;

  elsif p_action = 'complete_order' then
    if not v_is_admin and not public.has_staff_permission(v_staff.staff_permissions, 'can_complete_order') then
      raise exception 'You do not have permission to mark orders completed';
    end if;
    if v_order.status <> 'processing' then
      raise exception 'Order is not in the processing stage';
    end if;
    v_next_status := 'completed';

  elsif p_action = 'claim_order' then
    if v_order.status in ('completed', 'refund_completed') then
      raise exception 'Finished orders cannot be claimed';
    end if;
    if v_order.assigned_to is not null and v_order.assigned_to <> v_staff.id then
      raise exception 'Order is already assigned';
    end if;
    if v_order.assigned_to = v_staff.id then
      raise exception 'Order is already assigned to you';
    end if;
    v_next_status := v_order.status;

  else
    raise exception 'Unsupported staff action';
  end if;

  update public.store_orders
  set status = v_next_status,
      handled_by = case when p_action = 'claim_order' then handled_by else v_staff.id end,
      assigned_to = coalesce(assigned_to, v_staff.id),
      staff_note = case when v_clean_note <> '' then v_clean_note else staff_note end,
      completed_at = case when v_next_status = 'completed' then now() else completed_at end
  where id = v_order.id
  returning * into v_order;

  insert into public.store_order_events (
    order_id, actor_id, actor_role, actor_name, action, from_status, to_status, note
  )
  values (
    v_order.id,
    v_staff.id,
    v_staff.role,
    coalesce(nullif(v_staff.full_name, ''), v_staff.username),
    p_action,
    v_prev_status,
    v_next_status,
    v_clean_note
  );

  v_order.access_token := null;
  v_order.idempotency_key := null;
  if not v_is_admin then
    if not public.has_staff_permission(v_staff.staff_permissions, 'can_verify_payment') then
      v_order.sender_phone := '';
    end if;
    if not public.has_staff_permission(v_staff.staff_permissions, 'can_handle_refund') then
      v_order.refund_phone := null;
    end if;
    if not public.has_staff_permission(v_staff.staff_permissions, 'can_verify_code') then
      v_order.submitted_code := null;
    end if;
    if not public.has_staff_permission(v_staff.staff_permissions, 'can_verify_code')
       and not public.has_staff_permission(v_staff.staff_permissions, 'can_complete_order') then
      v_order.customer_email := null;
      v_order.player_id := null;
    end if;
  end if;

  return v_order;
end;
$$;

revoke all on function public.staff_process_store_order(text, text, text) from public, anon, authenticated;
grant execute on function public.staff_process_store_order(text, text, text) to authenticated;

-- 9G. Explicit Employee Working Hours (Clock In / Clock Out)
create or replace function public.staff_clock_in()
returns public.staff_work_sessions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.staff_work_sessions;
  v_created public.staff_work_sessions;
begin
  if not public.is_store_staff() then
    raise exception 'Authorized active staff access required';
  end if;

  perform pg_advisory_xact_lock(hashtext('staff_clock:' || auth.uid()::text));

  select * into v_existing
  from public.staff_work_sessions
  where staff_id = auth.uid() and clock_out is null
  limit 1;

  if found then
    return v_existing;
  end if;

  insert into public.staff_work_sessions (staff_id, clock_in)
  values (auth.uid(), now())
  returning * into v_created;

  return v_created;
end;
$$;

revoke all on function public.staff_clock_in() from public, anon, authenticated;
grant execute on function public.staff_clock_in() to authenticated;

create or replace function public.staff_clock_out(p_notes text default '')
returns public.staff_work_sessions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.staff_work_sessions;
begin
  if not public.is_store_staff() then
    raise exception 'Authorized active staff access required';
  end if;

  perform pg_advisory_xact_lock(hashtext('staff_clock:' || auth.uid()::text));

  update public.staff_work_sessions
  set clock_out = now(),
      notes = left(trim(coalesce(p_notes, '')), 500)
  where staff_id = auth.uid() and clock_out is null
  returning * into v_session;

  if not found then
    raise exception 'No active shift found to clock out';
  end if;

  return v_session;
end;
$$;

revoke all on function public.staff_clock_out(text) from public, anon, authenticated;
grant execute on function public.staff_clock_out(text) to authenticated;

-- 9H. Admin-Only Employee Management & Assignment RPCs
create or replace function public.admin_list_employees()
returns table (
  id uuid,
  email text,
  username text,
  full_name text,
  avatar_url text,
  role text,
  is_staff_active boolean,
  staff_permissions jsonb,
  staff_notes text,
  last_seen_at timestamptz,
  created_at timestamptz
)
language plpgsql
security definer
stable
set search_path = public, auth
as $$
declare
  v_default_perms jsonb := '{
    "can_verify_payment": true,
    "can_verify_code": true,
    "can_complete_order": true,
    "can_handle_refund": true,
    "can_view_unassigned_orders": true,
    "manage_product_images": true
  }'::jsonb;
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access required';
  end if;

  return query
  select
    p.id,
    u.email::text,
    p.username,
    p.full_name,
    p.avatar_url,
    p.role,
    p.is_staff_active,
    public.sanitize_staff_permissions(p.staff_permissions, v_default_perms) as staff_permissions,
    p.staff_notes,
    p.last_seen_at,
    p.created_at
  from public.profiles p
  left join auth.users u on u.id = p.id
  where p.role in ('admin', 'employee')
  order by case when p.role = 'admin' then 0 else 1 end, p.created_at asc;
end;
$$;

revoke all on function public.admin_list_employees() from public, anon, authenticated;
grant execute on function public.admin_list_employees() to authenticated;

create or replace function public.admin_grant_employee_role(
  p_email text,
  p_full_name text default '',
  p_permissions jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_clean_email text;
  v_user_id uuid;
  v_existing_role text;
  v_existing_perms jsonb;
  v_clean_username text;
  v_clean_name text;
  v_id_hex text;
  v_default_perms jsonb := '{
    "can_verify_payment": true,
    "can_verify_code": true,
    "can_complete_order": true,
    "can_handle_refund": true,
    "can_view_unassigned_orders": true,
    "manage_product_images": true
  }'::jsonb;
  v_sanitized_perms jsonb;
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access required';
  end if;

  v_clean_email := lower(trim(coalesce(p_email, '')));
  if v_clean_email = ''
     or char_length(v_clean_email) > 254
     or v_clean_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'Please enter a valid employee email address';
  end if;

  select id into v_user_id
  from auth.users
  where lower(email) = v_clean_email
  limit 1;

  if v_user_id is null then
    raise exception 'No user account found with email %. Ask the user to sign up or create their account first.', v_clean_email;
  end if;

  select role, staff_permissions into v_existing_role, v_existing_perms
  from public.profiles
  where id = v_user_id
  for update;

  if v_existing_role = 'admin' then
    raise exception 'Cannot alter the administrator role via employee management';
  end if;

  v_sanitized_perms := public.sanitize_staff_permissions(
    p_permissions,
    case
      when v_existing_role = 'employee' and v_existing_perms is not null
        then public.sanitize_staff_permissions(v_existing_perms, v_default_perms)
      else v_default_perms
    end
  );
  v_clean_name := left(trim(coalesce(p_full_name, '')), 100);
  v_id_hex := replace(v_user_id::text, '-', '');

  v_clean_username := regexp_replace(split_part(v_clean_email, '@', 1), '[^a-z0-9_]', '_', 'g');
  if char_length(v_clean_username) < 3 then
    v_clean_username := 'staff_' || left(v_id_hex, 6);
  else
    v_clean_username := left(v_clean_username, 22);
  end if;
  if exists (select 1 from public.profiles where lower(username) = lower(v_clean_username) and id <> v_user_id) then
    v_clean_username := left(v_clean_username, 18) || '_' || left(v_id_hex, 8);
  end if;

  insert into public.profiles (id, username, full_name, role, is_staff_active, staff_permissions)
  values (
    v_user_id,
    v_clean_username,
    coalesce(nullif(v_clean_name, ''), v_clean_username),
    'employee',
    true,
    v_sanitized_perms
  )
  on conflict (id) do update
  set role = 'employee',
      is_staff_active = true,
      full_name = case when v_clean_name <> '' then v_clean_name else public.profiles.full_name end,
      staff_permissions = v_sanitized_perms;

  return v_user_id;
end;
$$;

revoke all on function public.admin_grant_employee_role(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.admin_grant_employee_role(text, text, jsonb) to authenticated;

create or replace function public.admin_update_employee(
  p_employee_id uuid,
  p_is_active boolean,
  p_permissions jsonb default null,
  p_staff_notes text default null,
  p_revoke_role boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.profiles;
  v_next_active boolean;
  v_sanitized_perms jsonb;
  v_clean_notes text;
  v_default_perms jsonb := '{
    "can_verify_payment": true,
    "can_verify_code": true,
    "can_complete_order": true,
    "can_handle_refund": true,
    "can_view_unassigned_orders": true,
    "manage_product_images": true
  }'::jsonb;
  v_no_perms jsonb := '{
    "can_verify_payment": false,
    "can_verify_code": false,
    "can_complete_order": false,
    "can_handle_refund": false,
    "can_view_unassigned_orders": false,
    "manage_product_images": false
  }'::jsonb;
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access required';
  end if;

  if p_employee_id is null then
    raise exception 'Employee ID is required';
  end if;

  if p_employee_id = auth.uid() then
    raise exception 'Cannot modify the administrator account via employee management';
  end if;

  select * into v_target from public.profiles where id = p_employee_id for update;
  if not found then
    raise exception 'Employee profile not found';
  end if;

  if v_target.role = 'admin' then
    raise exception 'Cannot modify or revoke the administrator account';
  end if;

  if v_target.role <> 'employee' then
    raise exception 'Target account does not currently hold an employee role';
  end if;

  v_next_active := case when coalesce(p_revoke_role, false) then false else coalesce(p_is_active, v_target.is_staff_active) end;
  v_sanitized_perms := case
    when coalesce(p_revoke_role, false) then v_no_perms
    else public.sanitize_staff_permissions(
      p_permissions,
      public.sanitize_staff_permissions(v_target.staff_permissions, v_default_perms)
    )
  end;
  v_clean_notes := case when p_staff_notes is not null then left(p_staff_notes, 1000) else v_target.staff_notes end;

  update public.profiles
  set role = case when coalesce(p_revoke_role, false) then 'user' else 'employee' end,
      is_staff_active = v_next_active,
      staff_permissions = v_sanitized_perms,
      staff_notes = v_clean_notes
  where id = p_employee_id;

  -- Close any open work shift immediately upon deactivation or role revocation
  if not v_next_active then
    update public.staff_work_sessions
    set clock_out = now(),
        notes = case
          when trim(notes) = '' then 'Automatically closed on staff deactivation'
          else left(notes || ' (auto-closed on deactivation)', 500)
        end
    where staff_id = p_employee_id
      and clock_out is null;
  end if;
end;
$$;

revoke all on function public.admin_update_employee(uuid, boolean, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_update_employee(uuid, boolean, jsonb, text, boolean) to authenticated;

create or replace function public.admin_assign_store_order(
  p_order_id text,
  p_employee_id uuid
)
returns public.store_orders
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin public.profiles;
  v_order public.store_orders;
  v_assignee_name text;
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access required';
  end if;

  if nullif(trim(coalesce(p_order_id, '')), '') is null then
    raise exception 'Order ID is required';
  end if;

  select * into v_admin from public.profiles where id = auth.uid();

  select * into v_order
  from public.store_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if p_employee_id is not null then
    select coalesce(nullif(full_name, ''), username) into v_assignee_name
    from public.profiles
    where id = p_employee_id
      and role in ('admin', 'employee')
      and is_staff_active = true;

    if v_assignee_name is null then
      raise exception 'Target staff account is not active';
    end if;
  end if;

  update public.store_orders
  set assigned_to = p_employee_id
  where id = p_order_id
  returning * into v_order;

  insert into public.store_order_events (
    order_id, actor_id, actor_role, actor_name, action, from_status, to_status, note
  )
  values (
    v_order.id,
    v_admin.id,
    'admin',
    coalesce(nullif(v_admin.full_name, ''), v_admin.username),
    'assign_order',
    v_order.status,
    v_order.status,
    case when p_employee_id is null then 'Unassigned' else 'Assigned to ' || v_assignee_name end
  );

  v_order.access_token := null;
  v_order.idempotency_key := null;
  return v_order;
end;
$$;

revoke all on function public.admin_assign_store_order(text, uuid) from public, anon, authenticated;
grant execute on function public.admin_assign_store_order(text, uuid) to authenticated;

-- 9I. Role-Scoped Store Settings & Checkout Payment RPCs (Public/Checkout/Admin Isolation)
create or replace function public.get_public_store_settings()
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_row public.store_settings;
  v_wallets jsonb := '[]'::jsonb;
begin
  select * into v_row
  from public.store_settings
  where id = 'default'
  limit 1;

  if not found then
    return null;
  end if;

  if v_row.payment_settings is not null
     and jsonb_typeof(v_row.payment_settings -> 'wallets') = 'array' then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', elem ->> 'id',
          'name', coalesce(elem ->> 'name', ''),
          'enabled', coalesce((elem -> 'enabled') = 'true'::jsonb, false)
        )
      ),
      '[]'::jsonb
    )
    into v_wallets
    from jsonb_array_elements(v_row.payment_settings -> 'wallets') as elem;
  end if;

  -- Strictly exclude wallet receiving_number, qr_account_name, qr_account_number, and updated_by
  return jsonb_build_object(
    'id', v_row.id,
    'store_settings', v_row.store_settings,
    'website_content', v_row.website_content,
    'payment_options', jsonb_build_object(
      'qr_enabled', coalesce((v_row.payment_settings -> 'qr_enabled') = 'true'::jsonb, false),
      'wallets', v_wallets
    ),
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.get_public_store_settings() from public, anon, authenticated;
grant execute on function public.get_public_store_settings() to anon, authenticated;

create or replace function public.get_checkout_payment_settings(p_product_id uuid)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_row public.store_settings;
  v_product public.store_products;
  v_wallets jsonb := '[]'::jsonb;
  v_qr_enabled boolean := false;
begin
  if p_product_id is null then
    raise exception 'Product selection is required';
  end if;

  select * into v_row
  from public.store_settings
  where id = 'default'
  limit 1;

  if not found then
    raise exception 'Store configuration is not initialized';
  end if;

  if not coalesce((v_row.store_settings -> 'allow_guest_orders') = 'true'::jsonb, true)
     and auth.uid() is null then
    raise exception 'Please sign in to place an order';
  end if;

  select * into v_product
  from public.store_products
  where id = p_product_id and is_active = true
  limit 1;

  if not found then
    raise exception 'Selected product is unavailable';
  end if;

  if v_product.platform = 'ios'
     and not coalesce((v_row.store_settings -> 'ios_enabled') = 'true'::jsonb, false) then
    raise exception 'iOS orders are not available yet';
  end if;

  if v_row.payment_settings is not null
     and jsonb_typeof(v_row.payment_settings -> 'wallets') = 'array' then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', elem ->> 'id',
          'name', trim(elem ->> 'name'),
          'receiving_number', trim(elem ->> 'receiving_number'),
          'enabled', true
        )
      ) filter (
        where elem ->> 'id' in ('golis_sahal', 'hormuud_evc', 'zaad_dollar')
          and (elem -> 'enabled') = 'true'::jsonb
          and nullif(trim(coalesce(elem ->> 'name', '')), '') is not null
          and nullif(trim(coalesce(elem ->> 'receiving_number', '')), '') is not null
      ),
      '[]'::jsonb
    )
    into v_wallets
    from jsonb_array_elements(v_row.payment_settings -> 'wallets') as elem;
  end if;

  v_qr_enabled := coalesce((v_row.payment_settings -> 'qr_enabled') = 'true'::jsonb, false);

  return jsonb_build_object(
    'wallets', v_wallets,
    'qr_enabled', v_qr_enabled,
    'qr_account_name', case when v_qr_enabled then coalesce(v_row.payment_settings ->> 'qr_account_name', '') else '' end,
    'qr_account_number', case when v_qr_enabled then coalesce(v_row.payment_settings ->> 'qr_account_number', '') else '' end
  );
end;
$$;

revoke all on function public.get_checkout_payment_settings(uuid) from public, anon, authenticated;
grant execute on function public.get_checkout_payment_settings(uuid) to anon, authenticated;

create or replace function public.admin_get_store_settings()
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_row public.store_settings;
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access required';
  end if;

  select * into v_row
  from public.store_settings
  where id = 'default'
  limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'store_settings', v_row.store_settings,
    'payment_settings', v_row.payment_settings,
    'website_content', v_row.website_content,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.admin_get_store_settings() from public, anon, authenticated;
grant execute on function public.admin_get_store_settings() to authenticated;

create or replace function public.admin_save_store_settings(
  p_store_settings jsonb,
  p_payment_settings jsonb,
  p_website_content jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.store_settings;
  v_wallet jsonb;
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access required';
  end if;

  if p_store_settings is null or jsonb_typeof(p_store_settings) <> 'object' then
    raise exception 'store_settings must be a JSON object';
  end if;

  if p_payment_settings is null or jsonb_typeof(p_payment_settings) <> 'object' then
    raise exception 'payment_settings must be a JSON object';
  end if;

  if not (p_payment_settings ? 'wallets') or jsonb_typeof(p_payment_settings -> 'wallets') <> 'array' then
    raise exception 'payment_settings.wallets must be an array';
  end if;

  for v_wallet in
    select elem from jsonb_array_elements(p_payment_settings -> 'wallets') as elem
  loop
    if jsonb_typeof(v_wallet) <> 'object'
       or coalesce(v_wallet ->> 'id', '') not in ('golis_sahal', 'hormuud_evc', 'zaad_dollar') then
      raise exception 'Each payment wallet must specify a valid id (golis_sahal, hormuud_evc, or zaad_dollar)';
    end if;

    if (v_wallet -> 'enabled') = 'true'::jsonb
       and (
         nullif(trim(coalesce(v_wallet ->> 'name', '')), '') is null
         or nullif(trim(coalesce(v_wallet ->> 'receiving_number', '')), '') is null
       ) then
      raise exception 'Enabled payment wallet % must include both name and receiving_number', v_wallet ->> 'id';
    end if;
  end loop;

  if p_website_content is null or jsonb_typeof(p_website_content) <> 'object' then
    raise exception 'website_content must be a JSON object';
  end if;

  insert into public.store_settings (
    id,
    store_settings,
    payment_settings,
    website_content,
    updated_by
  )
  values (
    'default',
    p_store_settings,
    p_payment_settings,
    p_website_content,
    auth.uid()
  )
  on conflict (id) do update
  set store_settings = excluded.store_settings,
      payment_settings = excluded.payment_settings,
      website_content = excluded.website_content,
      updated_by = auth.uid()
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'store_settings', v_row.store_settings,
    'payment_settings', v_row.payment_settings,
    'website_content', v_row.website_content,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.admin_save_store_settings(jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.admin_save_store_settings(jsonb, jsonb, jsonb) to authenticated;

-- ============================================================================
-- 10. ENABLE REALTIME FOR ORDER EVENTS & WORK SESSIONS
--     (EXCLUDE STORE_ORDERS, STORE_ORDER_TOKENS & STORE_SETTINGS SO CUSTOMER
--     PII, SECRETS & PRIVATE PAYMENT NUMBERS ARE NEVER BROADCAST OVER WAL)
-- ============================================================================
do $$
declare
  v_tbl text;
begin
  if not exists (
    select 1
    from pg_publication
    where pubname = 'supabase_realtime'
  ) then
    return;
  end if;

  foreach v_tbl in array array['store_orders', 'store_order_tokens', 'store_settings'] loop
    if exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = v_tbl
    ) then
      execute format('alter publication supabase_realtime drop table public.%I', v_tbl);
    end if;
  end loop;

  foreach v_tbl in array array['store_order_events', 'staff_work_sessions'] loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = v_tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_tbl);
    end if;
  end loop;
end
$$;

commit;
