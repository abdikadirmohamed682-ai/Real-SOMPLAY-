-- ============================================================================
-- SOMPLAY MIGRATION 011: Order, Payment Verification (PRQ), FIFO Shipping (SHP),
-- Refund Security, Code Verification Rounds (5+5+2), Support Tickets & Audit Logs
-- ============================================================================
-- Prerequisite: Migrations 001 through 010 already applied.
-- Strictly additive & idempotent: preserves 001-010 tables, community, profiles,
-- chat, training, tournaments, store_products, and legacy store_orders intact.
--
-- CANONICAL DEADLOCK-FREE LOCK ORDER ACROSS ALL RPCs IN THIS MIGRATION:
--   0. Advisory xact locks: create_prq_idem:<key> -> create_prq:<product>:<phone>
--   1. public.profiles
--   2. public.payment_verification_requests (PRQ)
--   3. public.daily_order_counters
--   4. public.shipping_orders (SHP)
--   5. public.shipping_code_rounds -> public.shipping_code_attempts
--   6. public.refund_requests (RFD)
--   7. public.support_tickets (SUP)
--   (Pure read/auth helpers never acquire row locks.)
-- ============================================================================

begin;

-- ============================================================================
-- 1. EXTEND PROFILES FOR EMPLOYEE HEARTBEAT & GRANULAR RBAC PERMISSIONS
-- ============================================================================
alter table public.profiles
  add column if not exists staff_last_heartbeat_at timestamptz;

-- Ensure direct table grants remain identical to 010 (staff_last_heartbeat_at hidden from direct reads/writes)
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

-- Granular capability helper with fail-closed behavior & safe legacy fallback
-- NOTE: can_confirm_refund and can_correct_verified_sender NEVER fall back to legacy keys.
create or replace function public.staff_has_capability(
  p_perms jsonb,
  p_cap text
)
returns boolean
language sql
immutable
set search_path = public
as $$
  select case p_cap
    when 'payment' then public.has_staff_permission(p_perms, 'can_verify_payment')
    when 'shipping' then
      public.has_staff_permission(p_perms, 'can_handle_shipping')
      or public.has_staff_permission(p_perms, 'can_complete_order')
    when 'email' then public.has_staff_permission(p_perms, 'can_verify_email')
    when 'code' then public.has_staff_permission(p_perms, 'can_verify_code')
    when 'unassigned' then public.has_staff_permission(p_perms, 'can_view_unassigned_orders')
    when 'refund_review' then
      public.has_staff_permission(p_perms, 'can_review_refund')
      or public.has_staff_permission(p_perms, 'can_handle_refund')
    when 'refund_confirm' then public.has_staff_permission(p_perms, 'can_confirm_refund')
    when 'correct_verified_sender' then public.has_staff_permission(p_perms, 'can_correct_verified_sender')
    when 'support' then public.has_staff_permission(p_perms, 'can_handle_support')
    when 'products' then public.has_staff_permission(p_perms, 'can_manage_products')
    when 'product_images' then
      public.has_staff_permission(p_perms, 'manage_product_images')
      or public.has_staff_permission(p_perms, 'can_manage_products')
    when 'audit_logs' then public.has_staff_permission(p_perms, 'can_view_audit_logs')
    else public.has_staff_permission(p_perms, p_cap)
  end;
$$;

revoke all on function public.staff_has_capability(jsonb, text) from public, anon, authenticated;
grant execute on function public.staff_has_capability(jsonb, text) to authenticated;

-- Update product image storage helper so either legacy manage_product_images or can_manage_products works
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
            and public.staff_has_capability(p.staff_permissions, 'product_images')
          )
        )
    );
$$;

revoke all on function public.can_manage_store_product_images() from public, anon, authenticated;
grant execute on function public.can_manage_store_product_images() to authenticated;

-- Expanded backward-compatible staff_permissions sanitizer (preserves all 6 legacy keys + 8 Phase 4 keys)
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
    'manage_product_images',
    'can_handle_shipping',
    'can_verify_email',
    'can_review_refund',
    'can_confirm_refund',
    'can_correct_verified_sender',
    'can_handle_support',
    'can_manage_products',
    'can_view_audit_logs'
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
      if not v_val and v_key = 'can_handle_shipping' then
        v_val := public.has_staff_permission(p_fallback, 'can_complete_order');
      elsif not v_val and v_key = 'can_review_refund' then
        v_val := public.has_staff_permission(p_fallback, 'can_handle_refund');
      end if;
    end if;
    v_result := v_result || jsonb_build_object(v_key, v_val);
  end loop;

  return v_result;
end;
$$;

revoke all on function public.sanitize_staff_permissions(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sanitize_staff_permissions(jsonb, jsonb) to authenticated;

-- Non-destructive backfill of missing Phase 4 keys on existing profiles
do $$
begin
  update public.profiles
  set staff_permissions = jsonb_build_object(
    'can_verify_payment', true,
    'can_verify_code', true,
    'can_complete_order', true,
    'can_handle_refund', true,
    'can_view_unassigned_orders', true,
    'manage_product_images', true,
    'can_handle_shipping', true,
    'can_verify_email', true,
    'can_review_refund', true,
    'can_confirm_refund', true,
    'can_correct_verified_sender', true,
    'can_handle_support', true,
    'can_manage_products', true,
    'can_view_audit_logs', true
  )
  where role = 'admin';

  update public.profiles
  set staff_permissions = public.sanitize_staff_permissions(staff_permissions, staff_permissions)
  where role = 'employee';

  update public.profiles
  set staff_permissions = public.sanitize_staff_permissions('{}'::jsonb, null)
  where role = 'user'
    and (
      staff_permissions is null
      or jsonb_typeof(staff_permissions) <> 'object'
      or not (staff_permissions ? 'can_confirm_refund')
    );
end
$$;

alter table public.profiles
  alter column staff_permissions set default '{
    "can_verify_payment": false,
    "can_verify_code": false,
    "can_complete_order": false,
    "can_handle_refund": false,
    "can_view_unassigned_orders": false,
    "manage_product_images": false,
    "can_handle_shipping": false,
    "can_verify_email": false,
    "can_review_refund": false,
    "can_confirm_refund": false,
    "can_correct_verified_sender": false,
    "can_handle_support": false,
    "can_manage_products": false,
    "can_view_audit_logs": false
  }'::jsonb;

create or replace function public.enforce_profile_role_protection()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_default_emp_perms jsonb := '{
    "can_verify_payment": false,
    "can_verify_code": true,
    "can_complete_order": true,
    "can_handle_refund": false,
    "can_view_unassigned_orders": true,
    "manage_product_images": false,
    "can_handle_shipping": true,
    "can_verify_email": true,
    "can_review_refund": false,
    "can_confirm_refund": false,
    "can_correct_verified_sender": false,
    "can_handle_support": false,
    "can_manage_products": false,
    "can_view_audit_logs": false
  }'::jsonb;
  v_no_perms jsonb := public.sanitize_staff_permissions('{}'::jsonb, null);
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      if not public.is_store_admin() then
        new.role := 'user';
        new.is_staff_active := true;
        new.staff_permissions := v_no_perms;
        new.staff_notes := '';
        new.staff_last_heartbeat_at := null;
      elsif new.role = 'admin' then
        raise exception 'Admin role can only be assigned directly by the database owner';
      elsif new.role = 'user' then
        new.staff_permissions := v_no_perms;
        new.staff_notes := '';
      else
        new.staff_permissions := public.sanitize_staff_permissions(new.staff_permissions, v_default_emp_perms);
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

create or replace function public.get_my_profile()
returns public.profiles
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_profile public.profiles;
  v_admin_perms jsonb := '{
    "can_verify_payment": true,
    "can_verify_code": true,
    "can_complete_order": true,
    "can_handle_refund": true,
    "can_view_unassigned_orders": true,
    "manage_product_images": true,
    "can_handle_shipping": true,
    "can_verify_email": true,
    "can_review_refund": true,
    "can_confirm_refund": true,
    "can_correct_verified_sender": true,
    "can_handle_support": true,
    "can_manage_products": true,
    "can_view_audit_logs": true
  }'::jsonb;
  v_no_perms jsonb := public.sanitize_staff_permissions('{}'::jsonb, null);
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
    v_profile.staff_permissions := v_admin_perms;
  elsif v_profile.role = 'employee' then
    v_profile.staff_permissions := public.sanitize_staff_permissions(v_profile.staff_permissions, v_profile.staff_permissions);
  else
    v_profile.staff_permissions := v_no_perms;
  end if;

  return v_profile;
end;
$$;

revoke all on function public.get_my_profile() from public, anon, authenticated;
grant execute on function public.get_my_profile() to authenticated;

-- Update store_products write RLS so employees with explicit can_manage_products can also manage catalog if granted
drop policy if exists "Admin can insert store products" on public.store_products;
drop policy if exists "Admin can update store products" on public.store_products;
drop policy if exists "Admin can delete store products" on public.store_products;
drop policy if exists "Product managers can insert store products" on public.store_products;
drop policy if exists "Product managers can update store products" on public.store_products;
drop policy if exists "Product managers can delete store products" on public.store_products;

create policy "Product managers can insert store products"
  on public.store_products for insert
  to authenticated
  with check (
    public.is_store_admin()
    or (
      public.is_store_staff()
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.is_staff_active = true
          and public.staff_has_capability(p.staff_permissions, 'products')
      )
    )
  );

create policy "Product managers can update store products"
  on public.store_products for update
  to authenticated
  using (
    public.is_store_admin()
    or (
      public.is_store_staff()
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.is_staff_active = true
          and public.staff_has_capability(p.staff_permissions, 'products')
      )
    )
  )
  with check (
    public.is_store_admin()
    or (
      public.is_store_staff()
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.is_staff_active = true
          and public.staff_has_capability(p.staff_permissions, 'products')
      )
    )
  );

create policy "Product managers can delete store products"
  on public.store_products for delete
  to authenticated
  using (public.is_store_admin());

-- ============================================================================
-- 2. CORE NEW TABLES (PRQ, SHP, DAILY COUNTERS, CODE ROUNDS, QUEUE TRANSITIONS,
--    REFUNDS, SUPPORT TICKETS, HASHED ACCESS TOKENS, UNIFIED AUDIT LOGS)
-- ============================================================================

-- 2A. Atomic Daily Counter in Africa/Mogadishu (UTC+3)
create table if not exists public.daily_order_counters (
  counter_date date primary key,
  last_number integer not null default 0 check (last_number >= 0),
  updated_at timestamptz not null default now()
);

alter table public.daily_order_counters enable row level security;
revoke all on table public.daily_order_counters from public, anon, authenticated;

-- 2B. Payment Verification Requests (PRQ-...)
create table if not exists public.payment_verification_requests (
  id text primary key,
  legacy_store_order_id text unique,
  customer_user_id uuid references public.profiles (id) on delete set null,
  product_id uuid references public.store_products (id) on delete restrict,
  product_name text not null,
  product_type text not null check (product_type in ('discount', 'coins', 'player', 'packs')),
  product_image_url text not null default '',
  platform text not null default 'android' check (platform in ('android', 'ios')),
  expected_price numeric(10, 2) not null check (expected_price >= 0),
  wallet_id text not null check (wallet_id in ('golis_sahal', 'hormuud_evc', 'zaad_dollar')),
  wallet_name text not null,
  receiving_number text not null,
  -- Untrusted customer claim (NEVER treated as verified payment evidence):
  sender_phone_raw text not null,
  sender_phone_normalized text not null,
  transfer_reference text,
  customer_note text not null default '',
  -- Independently verified original sender number entered by authorized employee/admin:
  verified_sender_phone_raw text,
  verified_sender_phone_normalized text,
  verified_sender_source text not null default 'unverified' check (
    verified_sender_source in ('unverified', 'employee_verified', 'admin_corrected', 'legacy_unverified')
  ),
  verified_sender_locked_at timestamptz,
  status text not null default 'pending_verification' check (
    status in ('pending_verification', 'resubmitted', 'approved', 'rejected', 'cancelled_by_customer')
  ),
  rejection_reason text not null default '',
  verified_by uuid references public.profiles (id) on delete set null,
  verified_at timestamptz,
  idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prq_approved_requires_verified_sender check (
    status <> 'approved'
    or verified_sender_source = 'legacy_unverified'
    or (
      verified_sender_phone_raw is not null
      and char_length(trim(verified_sender_phone_raw)) >= 7
      and verified_sender_phone_normalized is not null
      and char_length(verified_sender_phone_normalized) >= 7
      and verified_sender_locked_at is not null
    )
  ),
  constraint prq_legacy_unverified_has_null_verified_phone check (
    verified_sender_source <> 'legacy_unverified'
    or (
      verified_sender_phone_raw is null
      and verified_sender_phone_normalized is null
      and verified_sender_locked_at is null
    )
  )
);

create index if not exists idx_prq_status_created on public.payment_verification_requests (status, created_at asc);
create index if not exists idx_prq_customer on public.payment_verification_requests (customer_user_id, created_at desc) where customer_user_id is not null;
create index if not exists idx_prq_sender_norm on public.payment_verification_requests (sender_phone_normalized, created_at desc);
create unique index if not exists idx_prq_idempotency on public.payment_verification_requests (idempotency_key) where idempotency_key is not null;

drop trigger if exists trg_prq_updated_at on public.payment_verification_requests;
create trigger trg_prq_updated_at
  before update on public.payment_verification_requests
  for each row execute function public.set_updated_at();

create or replace function public.protect_verified_sender_phone()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.verified_sender_locked_at is not null then
    if (
      new.verified_sender_phone_raw is distinct from old.verified_sender_phone_raw
      or new.verified_sender_phone_normalized is distinct from old.verified_sender_phone_normalized
      or new.verified_sender_locked_at is distinct from old.verified_sender_locked_at
    ) and coalesce(current_setting('somplay.allow_verified_sender_correction', true), '') <> 'on' then
      raise exception 'Verified original sender phone number is immutable after verification; use authorized correction flow';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.protect_verified_sender_phone() from public, anon, authenticated;

drop trigger if exists trg_prq_protect_verified_sender on public.payment_verification_requests;
create trigger trg_prq_protect_verified_sender
  before update on public.payment_verification_requests
  for each row execute function public.protect_verified_sender_phone();

alter table public.payment_verification_requests enable row level security;
revoke all on table public.payment_verification_requests from public, anon, authenticated;

-- 2C. Shipping Orders (SHP-...) — Exact-once per approved PRQ
create table if not exists public.shipping_orders (
  id text primary key,
  payment_request_id text not null unique references public.payment_verification_requests (id) on delete restrict,
  legacy_store_order_id text unique,
  customer_user_id uuid references public.profiles (id) on delete set null,
  daily_order_date date not null,
  daily_order_number integer not null check (daily_order_number >= 1),
  queue_bucket text not null default 'active' check (
    queue_bucket in ('active', 'frozen', 'incomplete', 'support', 'closed')
  ),
  queue_entered_at timestamptz not null default now(),
  queue_pass_count integer not null default 0 check (queue_pass_count >= 0),
  queue_pass_status text not null default 'none' check (
    queue_pass_status in ('none', 'passed_once', 'new_number_requested', 'passed_again', 'resolved')
  ),
  status text not null default 'queued_for_shipping' check (
    status in (
      'queued_for_shipping',
      'awaiting_account_email',
      'verifying_account_email',
      'email_not_verified',
      'awaiting_verification_code',
      'verifying_code',
      'code_not_verified',
      'topup_in_progress',
      'completed',
      'frozen_by_staff',
      'incomplete_order',
      'escalated_to_support',
      'refund_pending',
      'refunded'
    )
  ),
  customer_email text,
  player_id text,
  email_verification_status text not null default 'not_submitted' check (
    email_verification_status in ('not_submitted', 'pending_employee_check', 'verified_successfully', 'not_verified')
  ),
  email_verified_by uuid references public.profiles (id) on delete set null,
  email_verified_at timestamptz,
  active_code_round integer not null default 0 check (active_code_round between 0 and 3),
  total_code_attempts_used integer not null default 0 check (total_code_attempts_used between 0 and 12),
  assigned_employee_id uuid references public.profiles (id) on delete set null,
  handled_by uuid references public.profiles (id) on delete set null,
  employee_lock_expires_at timestamptz,
  customer_last_seen_at timestamptz,
  correction_phase text not null default 'none' check (
    correction_phase in ('none', 'initial_hidden_20s', 'window_1_60s', 'window_2_60s', 'final_window_30s', 'expired_awaiting_staff')
  ),
  correction_phase_started_at timestamptz,
  correction_phase_expires_at timestamptz,
  timer_expired_flag boolean not null default false,
  staff_internal_note text not null default '',
  customer_status_note text not null default '',
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shp_unique_daily_number unique (daily_order_date, daily_order_number)
);

create index if not exists idx_shp_active_fifo on public.shipping_orders (queue_entered_at asc, created_at asc, id asc) where queue_bucket = 'active';
create index if not exists idx_shp_bucket_status on public.shipping_orders (queue_bucket, status, created_at asc);
create index if not exists idx_shp_assigned on public.shipping_orders (assigned_employee_id, updated_at desc);
create index if not exists idx_shp_customer on public.shipping_orders (customer_user_id, created_at desc) where customer_user_id is not null;

drop trigger if exists trg_shp_updated_at on public.shipping_orders;
create trigger trg_shp_updated_at
  before update on public.shipping_orders
  for each row execute function public.set_updated_at();

create or replace function public.protect_shipping_order_identity()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.id is distinct from old.id
     or new.payment_request_id is distinct from old.payment_request_id
     or new.daily_order_date is distinct from old.daily_order_date
     or new.daily_order_number is distinct from old.daily_order_number then
    raise exception 'Permanent SHP ID, payment link, and daily order number cannot be modified';
  end if;
  return new;
end;
$$;

revoke all on function public.protect_shipping_order_identity() from public, anon, authenticated;

drop trigger if exists trg_shp_protect_identity on public.shipping_orders;
create trigger trg_shp_protect_identity
  before update on public.shipping_orders
  for each row execute function public.protect_shipping_order_identity();

alter table public.shipping_orders enable row level security;
revoke all on table public.shipping_orders from public, anon, authenticated;

-- 2D. Verification Code Rounds (5 + 5 + 2 = 12) & Attempts
create table if not exists public.shipping_code_rounds (
  id uuid primary key default gen_random_uuid(),
  shipping_order_id text not null references public.shipping_orders (id) on delete cascade,
  round_number integer not null check (round_number in (1, 2, 3)),
  max_attempts integer not null check (
    (round_number in (1, 2) and max_attempts = 5)
    or (round_number = 3 and max_attempts = 2)
  ),
  attempts_used integer not null default 0 check (attempts_used >= 0 and attempts_used <= max_attempts),
  status text not null default 'open' check (status in ('open', 'exhausted', 'verified_success', 'closed_by_staff')),
  opened_by uuid references public.profiles (id) on delete set null,
  closed_by uuid references public.profiles (id) on delete set null,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (shipping_order_id, round_number)
);

create index if not exists idx_code_rounds_order on public.shipping_code_rounds (shipping_order_id, round_number asc);
alter table public.shipping_code_rounds enable row level security;
revoke all on table public.shipping_code_rounds from public, anon, authenticated;

create table if not exists public.shipping_code_attempts (
  id uuid primary key default gen_random_uuid(),
  shipping_order_id text not null references public.shipping_orders (id) on delete cascade,
  round_id uuid not null references public.shipping_code_rounds (id) on delete cascade,
  attempt_number_in_round integer not null check (attempt_number_in_round between 1 and 5),
  global_attempt_number integer not null check (global_attempt_number between 1 and 12),
  submitted_code text not null check (char_length(submitted_code) between 1 and 64),
  verification_result text not null default 'pending_employee_review' check (
    verification_result in ('pending_employee_review', 'verified_successfully', 'not_verified', 'rejected_expired')
  ),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '',
  submitted_at timestamptz not null default now(),
  unique (round_id, attempt_number_in_round),
  unique (shipping_order_id, global_attempt_number)
);

create index if not exists idx_code_attempts_order on public.shipping_code_attempts (shipping_order_id, global_attempt_number desc);
alter table public.shipping_code_attempts enable row level security;
revoke all on table public.shipping_code_attempts from public, anon, authenticated;

-- 2E. Shipping Queue Transitions (Passed numbers, Frozen/Incomplete moves & resumes)
create table if not exists public.shipping_queue_transitions (
  id uuid primary key default gen_random_uuid(),
  shipping_order_id text not null references public.shipping_orders (id) on delete cascade,
  transition_type text not null check (
    transition_type in (
      'initial_enqueue',
      'marked_passed',
      'customer_requested_new_queue_number',
      'employee_requeued_to_end',
      'moved_to_frozen',
      'moved_to_incomplete',
      'escalated_to_support',
      'resumed_from_frozen',
      'resumed_from_incomplete',
      'resumed_from_support',
      'closed'
    )
  ),
  from_bucket text,
  to_bucket text not null,
  previous_queue_entered_at timestamptz,
  new_queue_entered_at timestamptz,
  requested_by_customer boolean not null default false,
  processed_by uuid references public.profiles (id) on delete set null,
  reason text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_queue_transitions_order on public.shipping_queue_transitions (shipping_order_id, created_at desc);
alter table public.shipping_queue_transitions enable row level security;
revoke all on table public.shipping_queue_transitions from public, anon, authenticated;

-- 2F. Refund Requests (RFD-...) — Destination strictly requires independently verified sender
create table if not exists public.refund_requests (
  id text primary key,
  payment_request_id text not null references public.payment_verification_requests (id) on delete restrict,
  shipping_order_id text references public.shipping_orders (id) on delete restrict,
  requested_by_user_id uuid references public.profiles (id) on delete set null,
  -- Copied strictly from PRQ.verified_sender_phone_* (NULL only for unverified legacy 010 archive)
  verified_original_sender_raw text,
  verified_original_sender_norm text,
  -- Customer's claimed sender phone (NO destination/receiver phone exists)
  claimed_sender_phone_raw text not null,
  claimed_sender_phone_norm text not null,
  phone_match_status text not null check (phone_match_status in ('matched', 'mismatch', 'unverified_original_sender')),
  refund_amount numeric(10, 2) not null check (refund_amount >= 0),
  source_trigger text not null check (
    source_trigger in ('customer_after_payment', 'customer_after_second_queue_pass', 'employee_escalation', 'support_escalation', 'legacy_010_backfill')
  ),
  customer_reason text not null default '',
  status text not null default 'pending_review' check (
    status in ('pending_review', 'escalated_mismatch_review', 'approved_for_manual_payout', 'rejected', 'refund_confirmed_completed', 'refund_failed')
  ),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '',
  confirmed_by uuid references public.profiles (id) on delete set null,
  confirmed_at timestamptz,
  payout_reference text not null default '',
  confirmation_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Enforces DB-level guarantee that no payout approval/confirmation happens without an independently verified destination
  -- (preserving only already-completed historical legacy_010_backfill archive records):
  constraint rfd_manual_payout_requires_verified_sender check (
    status not in ('approved_for_manual_payout', 'refund_confirmed_completed')
    or (source_trigger = 'legacy_010_backfill' and status = 'refund_confirmed_completed')
    or (
      verified_original_sender_raw is not null
      and verified_original_sender_norm is not null
      and char_length(verified_original_sender_norm) >= 7
    )
  )
);

create unique index if not exists idx_rfd_one_active_per_prq
  on public.refund_requests (payment_request_id)
  where status in ('pending_review', 'escalated_mismatch_review', 'approved_for_manual_payout', 'refund_confirmed_completed');
create index if not exists idx_rfd_status on public.refund_requests (status, created_at asc);

drop trigger if exists trg_rfd_updated_at on public.refund_requests;
create trigger trg_rfd_updated_at
  before update on public.refund_requests
  for each row execute function public.set_updated_at();

create or replace function public.protect_refund_verified_destination()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (
    new.verified_original_sender_raw is distinct from old.verified_original_sender_raw
    or new.verified_original_sender_norm is distinct from old.verified_original_sender_norm
    or new.payment_request_id is distinct from old.payment_request_id
  ) and coalesce(current_setting('somplay.allow_verified_sender_correction', true), '') <> 'on' then
    raise exception 'Verified refund destination number is immutable and cannot be redirected';
  end if;
  return new;
end;
$$;

revoke all on function public.protect_refund_verified_destination() from public, anon, authenticated;

drop trigger if exists trg_rfd_protect_destination on public.refund_requests;
create trigger trg_rfd_protect_destination
  before update on public.refund_requests
  for each row execute function public.protect_refund_verified_destination();

alter table public.refund_requests enable row level security;
revoke all on table public.refund_requests from public, anon, authenticated;

-- 2G. Customer Support Tickets (SUP-...) & Messages — Multiple tickets per order supported
create table if not exists public.support_tickets (
  id text primary key,
  customer_user_id uuid references public.profiles (id) on delete set null,
  -- Non-unique relational links supporting multiple support tickets per PRQ/SHP/refund:
  payment_request_id text references public.payment_verification_requests (id) on delete set null,
  shipping_order_id text references public.shipping_orders (id) on delete set null,
  refund_request_id text references public.refund_requests (id) on delete set null,
  source_context text not null check (
    source_context in ('checkout_payment', 'shipping_queue_passed', 'email_verification', 'code_verification', 'refund_dispute', 'general_store')
  ),
  subject text not null check (char_length(trim(subject)) between 1 and 160),
  status text not null default 'queued' check (
    status in ('queued', 'assigned', 'waiting_on_customer', 'waiting_on_internal_team', 'resolved', 'closed')
  ),
  priority text not null default 'normal' check (priority in ('normal', 'high', 'urgent')),
  assigned_support_id uuid references public.profiles (id) on delete set null,
  queue_entered_at timestamptz not null default now(),
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sup_queue on public.support_tickets (status, priority, queue_entered_at asc);
create index if not exists idx_sup_prq on public.support_tickets (payment_request_id, created_at desc) where payment_request_id is not null;
create index if not exists idx_sup_shp on public.support_tickets (shipping_order_id, created_at desc) where shipping_order_id is not null;
create index if not exists idx_sup_customer on public.support_tickets (customer_user_id, created_at desc) where customer_user_id is not null;

drop trigger if exists trg_sup_updated_at on public.support_tickets;
create trigger trg_sup_updated_at
  before update on public.support_tickets
  for each row execute function public.set_updated_at();

alter table public.support_tickets enable row level security;
revoke all on table public.support_tickets from public, anon, authenticated;

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id text not null references public.support_tickets (id) on delete cascade,
  sender_type text not null check (sender_type in ('customer', 'support_staff', 'admin', 'system')),
  sender_user_id uuid references public.profiles (id) on delete set null,
  sender_display_name text not null default 'Customer',
  is_internal_note boolean not null default false,
  body text not null check (char_length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index if not exists idx_sup_msg_ticket on public.support_messages (ticket_id, created_at asc);
alter table public.support_messages enable row level security;
revoke all on table public.support_messages from public, anon, authenticated;

-- Standalone guest token table ONLY for non-order general_store tickets
create table if not exists public.support_ticket_tokens (
  ticket_id text primary key references public.support_tickets (id) on delete cascade,
  access_token_hash bytea not null unique,
  created_at timestamptz not null default now()
);

alter table public.support_ticket_tokens enable row level security;
revoke all on table public.support_ticket_tokens from public, anon, authenticated;

-- 2H. Hashed Order Access Tokens (No single-ticket bottleneck)
create table if not exists public.order_access_tokens (
  id uuid primary key default gen_random_uuid(),
  access_token_hash bytea not null unique,
  payment_request_id text not null unique references public.payment_verification_requests (id) on delete cascade,
  shipping_order_id text unique references public.shipping_orders (id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.order_access_tokens enable row level security;
revoke all on table public.order_access_tokens from public, anon, authenticated;

-- 2I. Unified Append-Only System Audit Logs
create table if not exists public.system_audit_logs (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (
    entity_type in (
      'payment_request',
      'shipping_order',
      'email_verification',
      'code_attempt',
      'refund_request',
      'support_ticket',
      'store_product',
      'employee_profile',
      'store_settings'
    )
  ),
  entity_id text not null,
  actor_id uuid references public.profiles (id) on delete set null,
  actor_role text not null,
  actor_name text not null,
  action text not null,
  previous_status text,
  new_status text,
  reason_note text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_entity on public.system_audit_logs (entity_type, entity_id, created_at desc);
create index if not exists idx_audit_actor on public.system_audit_logs (actor_id, created_at desc);
create index if not exists idx_audit_created on public.system_audit_logs (created_at desc);

create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'system_audit_logs is append-only and cannot be modified or deleted';
end;
$$;

revoke all on function public.prevent_audit_log_mutation() from public, anon, authenticated;

drop trigger if exists trg_system_audit_logs_immutable on public.system_audit_logs;
create trigger trg_system_audit_logs_immutable
  before update or delete on public.system_audit_logs
  for each row execute function public.prevent_audit_log_mutation();

alter table public.system_audit_logs enable row level security;
revoke all on table public.system_audit_logs from public, anon, authenticated;

-- 2J. Zero-PII Staff Realtime Wake-up Signals
create table if not exists public.order_sync_signals (
  id uuid primary key default gen_random_uuid(),
  domain text not null check (domain in ('payment', 'shipping', 'refund', 'support')),
  entity_id text not null,
  event_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_sync_signals_created on public.order_sync_signals (created_at desc);
alter table public.order_sync_signals enable row level security;
revoke all on table public.order_sync_signals from public, anon, authenticated;
grant select on table public.order_sync_signals to authenticated;

drop policy if exists "Active staff can view sync signals" on public.order_sync_signals;
create policy "Active staff can view sync signals"
  on public.order_sync_signals for select
  to authenticated
  using (public.is_store_staff());

-- ============================================================================
-- 3. INTERNAL UTILITY & AUTHORIZATION FUNCTIONS
-- ============================================================================
create or replace function public.generate_somplay_code_id(p_prefix text)
returns text
language sql
volatile
set search_path = public
as $$
  select p_prefix || '-' || lpad((100000 + (abs(hashtext(gen_random_uuid()::text)::bigint) % 900000))::int::text, 6, '0');
$$;

revoke all on function public.generate_somplay_code_id(text) from public, anon, authenticated;

create or replace function public.normalize_somplay_phone(p_raw text)
returns text
language sql
immutable
set search_path = public
as $$
  select regexp_replace(trim(coalesce(p_raw, '')), '\D', '', 'g');
$$;

revoke all on function public.normalize_somplay_phone(text) from public, anon, authenticated;

create or replace function public.write_system_audit(
  p_entity_type text,
  p_entity_id text,
  p_actor_id uuid,
  p_actor_role text,
  p_actor_name text,
  p_action text,
  p_prev_status text,
  p_next_status text,
  p_note text default '',
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.system_audit_logs (
    entity_type, entity_id, actor_id, actor_role, actor_name,
    action, previous_status, new_status, reason_note, metadata
  )
  values (
    p_entity_type,
    p_entity_id,
    p_actor_id,
    coalesce(nullif(trim(p_actor_role), ''), 'system'),
    coalesce(nullif(trim(p_actor_name), ''), 'System'),
    p_action,
    p_prev_status,
    p_next_status,
    left(trim(coalesce(p_note, '')), 1000),
    coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.write_system_audit(text, text, uuid, text, text, text, text, text, text, jsonb) from public, anon, authenticated;

create or replace function public.emit_order_sync_signal(
  p_domain text,
  p_entity_id text,
  p_event_name text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.order_sync_signals (domain, entity_id, event_name)
  values (p_domain, p_entity_id, p_event_name);
end;
$$;

revoke all on function public.emit_order_sync_signal(text, text, text) from public, anon, authenticated;

-- Pure read-only authorization check (acquires ZERO row locks to avoid lock-order conflicts)
create or replace function public.resolve_authorized_prq_id(
  p_order_ref text,
  p_access_token uuid
)
returns text
language plpgsql
security definer
stable
set search_path = public, extensions
as $$
declare
  v_clean_ref text := trim(coalesce(p_order_ref, ''));
  v_prq_id text;
  v_owner_id uuid;
  v_token_hash bytea;
begin
  if v_clean_ref = '' then
    return null;
  end if;

  select prq.id, prq.customer_user_id
  into v_prq_id, v_owner_id
  from public.payment_verification_requests prq
  left join public.shipping_orders shp on shp.payment_request_id = prq.id
  where prq.id = v_clean_ref
     or prq.legacy_store_order_id = v_clean_ref
     or shp.id = v_clean_ref
  limit 1;

  if v_prq_id is null then
    return null;
  end if;

  if auth.uid() is not null and v_owner_id = auth.uid() then
    return v_prq_id;
  end if;

  if p_access_token is not null then
    v_token_hash := pg_catalog.sha256(convert_to(p_access_token::text, 'UTF8'));
    if exists (
      select 1
      from public.order_access_tokens t
      where t.payment_request_id = v_prq_id
        and t.access_token_hash = v_token_hash
    ) then
      return v_prq_id;
    end if;
  end if;

  return null;
end;
$$;

revoke all on function public.resolve_authorized_prq_id(text, uuid) from public, anon, authenticated;

-- ============================================================================
-- 4. UPDATE ADMIN EMPLOYEE RPCS FOR GRANULAR PERMISSIONS & HEARTBEAT PRESENCE
-- ============================================================================
drop function if exists public.admin_list_employees();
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
  staff_last_heartbeat_at timestamptz,
  is_online boolean,
  created_at timestamptz
)
language plpgsql
security definer
stable
set search_path = public, auth
as $$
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
    public.sanitize_staff_permissions(p.staff_permissions, p.staff_permissions) as staff_permissions,
    p.staff_notes,
    p.last_seen_at,
    p.staff_last_heartbeat_at,
    (p.is_staff_active and p.staff_last_heartbeat_at is not null and p.staff_last_heartbeat_at >= now() - interval '45 seconds') as is_online,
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
  v_default_emp_perms jsonb := '{
    "can_verify_payment": false,
    "can_verify_code": true,
    "can_complete_order": true,
    "can_handle_refund": false,
    "can_view_unassigned_orders": true,
    "manage_product_images": false,
    "can_handle_shipping": true,
    "can_verify_email": true,
    "can_review_refund": false,
    "can_confirm_refund": false,
    "can_correct_verified_sender": false,
    "can_handle_support": false,
    "can_manage_products": false,
    "can_view_audit_logs": false
  }'::jsonb;
  v_sanitized_perms jsonb;
  v_admin public.profiles;
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access required';
  end if;

  select * into v_admin from public.profiles where id = auth.uid();

  v_clean_email := lower(trim(coalesce(p_email, '')));
  if v_clean_email = '' or char_length(v_clean_email) > 254 or v_clean_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'Please enter a valid employee email address';
  end if;

  select id into v_user_id from auth.users where lower(email) = v_clean_email limit 1;
  if v_user_id is null then
    raise exception 'No user account found with email %. Ask the user to sign up first.', v_clean_email;
  end if;

  select role, staff_permissions into v_existing_role, v_existing_perms
  from public.profiles where id = v_user_id for update;

  if v_existing_role = 'admin' then
    raise exception 'Cannot alter the administrator role via employee management';
  end if;

  v_sanitized_perms := public.sanitize_staff_permissions(
    p_permissions,
    case
      when v_existing_role = 'employee' and v_existing_perms is not null
        then public.sanitize_staff_permissions(v_existing_perms, v_default_emp_perms)
      else v_default_emp_perms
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
    v_user_id, v_clean_username, coalesce(nullif(v_clean_name, ''), v_clean_username),
    'employee', true, v_sanitized_perms
  )
  on conflict (id) do update
  set role = 'employee',
      is_staff_active = true,
      full_name = case when v_clean_name <> '' then v_clean_name else public.profiles.full_name end,
      staff_permissions = v_sanitized_perms;

  perform public.write_system_audit(
    'employee_profile', v_user_id::text, auth.uid(), 'admin',
    coalesce(nullif(v_admin.full_name, ''), v_admin.username),
    'grant_employee_role', v_existing_role, 'employee',
    'Granted/updated staff role', jsonb_build_object('permissions', v_sanitized_perms)
  );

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
  v_admin public.profiles;
  v_next_active boolean;
  v_sanitized_perms jsonb;
  v_clean_notes text;
  v_no_perms jsonb := public.sanitize_staff_permissions('{}'::jsonb, null);
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access required';
  end if;
  if p_employee_id is null or p_employee_id = auth.uid() then
    raise exception 'Valid non-self employee ID is required';
  end if;

  select * into v_admin from public.profiles where id = auth.uid();
  -- Lock order: profiles -> shipping_orders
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
    else public.sanitize_staff_permissions(p_permissions, v_target.staff_permissions)
  end;
  v_clean_notes := case when p_staff_notes is not null then left(p_staff_notes, 1000) else v_target.staff_notes end;

  update public.profiles
  set role = case when coalesce(p_revoke_role, false) then 'user' else 'employee' end,
      is_staff_active = v_next_active,
      staff_permissions = v_sanitized_perms,
      staff_notes = v_clean_notes,
      staff_last_heartbeat_at = case when not v_next_active then null else staff_last_heartbeat_at end
  where id = p_employee_id;

  if not v_next_active then
    update public.staff_work_sessions
    set clock_out = now(),
        notes = case when trim(notes) = '' then 'Automatically closed on staff deactivation' else left(notes || ' (auto-closed on deactivation)', 500) end
    where staff_id = p_employee_id and clock_out is null;

    update public.shipping_orders
    set assigned_employee_id = null,
        employee_lock_expires_at = null
    where assigned_employee_id = p_employee_id
      and queue_bucket <> 'closed';
  end if;

  perform public.write_system_audit(
    'employee_profile', p_employee_id::text, auth.uid(), 'admin',
    coalesce(nullif(v_admin.full_name, ''), v_admin.username),
    case when coalesce(p_revoke_role, false) then 'revoke_employee_role' else 'update_employee_permissions' end,
    v_target.role, case when coalesce(p_revoke_role, false) then 'user' else 'employee' end,
    case when v_next_active then 'Updated active permissions' else 'Deactivated staff & closed session' end,
    jsonb_build_object('is_active', v_next_active, 'permissions', v_sanitized_perms)
  );
end;
$$;

revoke all on function public.admin_update_employee(uuid, boolean, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_update_employee(uuid, boolean, jsonb, text, boolean) to authenticated;

-- ============================================================================
-- 5. CUSTOMER & GUEST RPCs (PRQ CHECKOUT, SHP PROGRESS, CODES, REFUNDS, SUPPORT)
-- ============================================================================

-- 5A. Create Payment Verification Request (PRQ-...) — NO SHP row created here
create or replace function public.create_payment_request(
  p_product_id uuid,
  p_wallet_id text,
  p_sender_phone text,
  p_transfer_reference text default null,
  p_customer_note text default '',
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_settings public.store_settings;
  v_product public.store_products;
  v_wallet_entry jsonb;
  v_wallet_name text;
  v_receiving_number text;
  v_clean_phone text;
  v_phone_digits text;
  v_clean_idem text;
  v_clean_ref text;
  v_clean_note text;
  v_prq public.payment_verification_requests;
  v_raw_token uuid;
  v_prq_id text;
  v_actor_name text;
begin
  v_clean_phone := trim(coalesce(p_sender_phone, ''));
  v_phone_digits := public.normalize_somplay_phone(v_clean_phone);
  if char_length(v_phone_digits) < 7 or char_length(v_phone_digits) > 15 or char_length(v_clean_phone) > 30 then
    raise exception 'Please enter a valid sender phone number';
  end if;

  if p_wallet_id not in ('golis_sahal', 'hormuud_evc', 'zaad_dollar') then
    raise exception 'Invalid wallet selection';
  end if;

  v_clean_ref := nullif(left(trim(coalesce(p_transfer_reference, '')), 120), '');
  v_clean_note := left(trim(coalesce(p_customer_note, '')), 300);
  v_clean_idem := nullif(trim(coalesce(p_idempotency_key, '')), '');
  if v_clean_idem is not null and (char_length(v_clean_idem) < 16 or char_length(v_clean_idem) > 128 or v_clean_idem ~ '\s') then
    raise exception 'Invalid order submission reference';
  end if;

  select * into v_settings from public.store_settings where id = 'default' limit 1;
  if not found then
    raise exception 'Store configuration is not initialized';
  end if;

  if not coalesce((v_settings.store_settings -> 'allow_guest_orders') = 'true'::jsonb, true)
     and auth.uid() is null then
    raise exception 'Please sign in to place an order';
  end if;

  select * into v_product from public.store_products where id = p_product_id and is_active = true;
  if not found then
    raise exception 'Selected product is unavailable';
  end if;

  if v_product.platform = 'ios' and not coalesce((v_settings.store_settings -> 'ios_enabled') = 'true'::jsonb, false) then
    raise exception 'iOS orders are not available yet';
  end if;

  if v_settings.payment_settings is null or jsonb_typeof(v_settings.payment_settings -> 'wallets') <> 'array' then
    raise exception 'Payment wallet configuration is not initialized';
  end if;

  select elem into v_wallet_entry
  from jsonb_array_elements(v_settings.payment_settings -> 'wallets') as elem
  where elem ->> 'id' = p_wallet_id
  limit 1;

  if v_wallet_entry is null or (v_wallet_entry -> 'enabled') is distinct from 'true'::jsonb then
    raise exception 'Selected payment wallet is currently unavailable';
  end if;

  v_wallet_name := nullif(trim(coalesce(v_wallet_entry ->> 'name', '')), '');
  v_receiving_number := nullif(trim(coalesce(v_wallet_entry ->> 'receiving_number', '')), '');
  if v_wallet_name is null or v_receiving_number is null then
    raise exception 'Selected payment wallet is improperly configured';
  end if;

  if v_clean_idem is not null then
    perform pg_advisory_xact_lock(hashtext('create_prq_idem:' || v_clean_idem));
  end if;
  perform pg_advisory_xact_lock(hashtext('create_prq:' || v_product.id::text || ':' || v_phone_digits));

  if v_clean_idem is not null then
    select * into v_prq from public.payment_verification_requests where idempotency_key = v_clean_idem limit 1;
    if found then
      if v_prq.customer_user_id is distinct from auth.uid()
         or v_prq.product_id is distinct from v_product.id
         or v_prq.wallet_id is distinct from p_wallet_id
         or v_prq.sender_phone_normalized is distinct from v_phone_digits
         or v_prq.created_at < now() - interval '15 minutes' then
        raise exception 'Invalid or expired payment submission reference';
      end if;
      return jsonb_build_object(
        'payment_request_id', v_prq.id,
        'status', v_prq.status,
        'access_token', null,
        'replayed', true
      );
    end if;
  end if;

  if exists (
    select 1 from public.payment_verification_requests p
    where p.product_id = v_product.id
      and p.sender_phone_normalized = v_phone_digits
      and p.status in ('pending_verification', 'resubmitted')
      and p.created_at >= now() - interval '20 seconds'
  ) then
    raise exception 'A payment request for this phone number was just submitted. Please wait a moment.';
  end if;

  v_prq_id := public.generate_somplay_code_id('PRQ');
  while exists (select 1 from public.payment_verification_requests where id = v_prq_id) loop
    v_prq_id := public.generate_somplay_code_id('PRQ');
  end loop;

  insert into public.payment_verification_requests (
    id, customer_user_id, product_id, product_name, product_type, product_image_url,
    platform, expected_price, wallet_id, wallet_name, receiving_number,
    sender_phone_raw, sender_phone_normalized, transfer_reference, customer_note,
    status, idempotency_key
  )
  values (
    v_prq_id, auth.uid(), v_product.id, v_product.name, v_product.product_type, v_product.image_url,
    v_product.platform, v_product.current_price, p_wallet_id, v_wallet_name, v_receiving_number,
    v_clean_phone, v_phone_digits, v_clean_ref, v_clean_note,
    'pending_verification', v_clean_idem
  )
  returning * into v_prq;

  v_raw_token := gen_random_uuid();
  insert into public.order_access_tokens (access_token_hash, payment_request_id)
  values (pg_catalog.sha256(convert_to(v_raw_token::text, 'UTF8')), v_prq.id);

  v_actor_name := coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer');
  perform public.write_system_audit(
    'payment_request', v_prq.id, auth.uid(), 'customer', v_actor_name,
    'prq_created', null, 'pending_verification',
    'Submitted claimed sender number for ' || v_prq.wallet_name,
    jsonb_build_object('product_id', v_product.id, 'wallet_id', v_prq.wallet_id)
  );
  perform public.emit_order_sync_signal('payment', v_prq.id, 'prq_created');

  return jsonb_build_object(
    'payment_request_id', v_prq.id,
    'status', v_prq.status,
    'access_token', v_raw_token,
    'replayed', false
  );
end;
$$;

revoke all on function public.create_payment_request(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_payment_request(uuid, text, text, text, text, text) to anon, authenticated;

-- 5B. Pure Read-Only Customer Bundle Fetch (Zero locks; returns PRQ + SHP + Dynamic Queue Position + Rounds + Refunds + ALL Support Tickets)
create or replace function public.get_customer_order_bundle(
  p_order_ref text,
  p_access_token uuid
)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, extensions
as $$
declare
  v_prq_id text;
  v_prq public.payment_verification_requests;
  v_shp public.shipping_orders;
  v_queue_pos bigint;
  v_active_total bigint;
  v_rounds jsonb := '[]'::jsonb;
  v_refunds jsonb := '[]'::jsonb;
  v_tickets jsonb := '[]'::jsonb;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_order_ref, p_access_token);
  if v_prq_id is null then
    return null;
  end if;

  select * into v_prq from public.payment_verification_requests where id = v_prq_id;
  select * into v_shp from public.shipping_orders where payment_request_id = v_prq_id;

  if v_shp.id is not null then
    if v_shp.queue_bucket = 'active' then
      select q.pos, q.total_cnt
      into v_queue_pos, v_active_total
      from (
        select
          s.id,
          row_number() over (order by s.queue_entered_at asc, s.created_at asc, s.id asc) as pos,
          count(*) over () as total_cnt
        from public.shipping_orders s
        where s.queue_bucket = 'active'
      ) q
      where q.id = v_shp.id;
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
      'round_number', r.round_number,
      'max_attempts', r.max_attempts,
      'attempts_used', r.attempts_used,
      'remaining_attempts', (r.max_attempts - r.attempts_used),
      'status', r.status,
      'has_pending_attempt', exists (
        select 1 from public.shipping_code_attempts a
        where a.round_id = r.id and a.verification_result = 'pending_employee_review'
      ),
      'opened_at', r.opened_at,
      'closed_at', r.closed_at
    ) order by r.round_number asc), '[]'::jsonb)
    into v_rounds
    from public.shipping_code_rounds r
    where r.shipping_order_id = v_shp.id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', rf.id,
    'status', rf.status,
    'phone_match_status', rf.phone_match_status,
    'refund_amount', rf.refund_amount,
    'claimed_sender_phone_raw', rf.claimed_sender_phone_raw,
    'source_trigger', rf.source_trigger,
    'payout_reference', case when rf.status = 'refund_confirmed_completed' then rf.payout_reference else '' end,
    'created_at', rf.created_at,
    'confirmed_at', rf.confirmed_at
  ) order by rf.created_at desc), '[]'::jsonb)
  into v_refunds
  from public.refund_requests rf
  where rf.payment_request_id = v_prq_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', st.id,
    'source_context', st.source_context,
    'subject', st.subject,
    'status', st.status,
    'priority', st.priority,
    'shipping_order_id', st.shipping_order_id,
    'refund_request_id', st.refund_request_id,
    'created_at', st.created_at,
    'updated_at', st.updated_at,
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'sender_type', m.sender_type,
        'sender_display_name', m.sender_display_name,
        'body', m.body,
        'created_at', m.created_at
      ) order by m.created_at asc)
      from public.support_messages m
      where m.ticket_id = st.id
        and m.is_internal_note = false
    ), '[]'::jsonb)
  ) order by st.created_at desc), '[]'::jsonb)
  into v_tickets
  from public.support_tickets st
  where st.payment_request_id = v_prq_id
     or (v_shp.id is not null and st.shipping_order_id = v_shp.id);

  return jsonb_build_object(
    'payment_request', jsonb_build_object(
      'id', v_prq.id,
      'legacy_store_order_id', v_prq.legacy_store_order_id,
      'product_id', v_prq.product_id,
      'product_name', v_prq.product_name,
      'product_type', v_prq.product_type,
      'product_image_url', v_prq.product_image_url,
      'platform', v_prq.platform,
      'expected_price', v_prq.expected_price,
      'wallet_id', v_prq.wallet_id,
      'wallet_name', v_prq.wallet_name,
      'receiving_number', v_prq.receiving_number,
      'sender_phone_raw', v_prq.sender_phone_raw,
      'transfer_reference', v_prq.transfer_reference,
      'status', v_prq.status,
      'rejection_reason', v_prq.rejection_reason,
      'verified_at', v_prq.verified_at,
      'created_at', v_prq.created_at
    ),
    'shipping_order', case when v_shp.id is null then null else jsonb_build_object(
      'id', v_shp.id,
      'daily_order_date', v_shp.daily_order_date,
      'daily_order_number', v_shp.daily_order_number,
      'queue_bucket', v_shp.queue_bucket,
      'queue_position', v_queue_pos,
      'active_queue_total', v_active_total,
      'queue_pass_count', v_shp.queue_pass_count,
      'queue_pass_status', v_shp.queue_pass_status,
      'status', v_shp.status,
      'customer_email', v_shp.customer_email,
      'player_id', v_shp.player_id,
      'email_verification_status', v_shp.email_verification_status,
      'active_code_round', v_shp.active_code_round,
      'total_code_attempts_used', v_shp.total_code_attempts_used,
      'correction_phase', v_shp.correction_phase,
      'correction_phase_started_at', v_shp.correction_phase_started_at,
      'correction_phase_expires_at', v_shp.correction_phase_expires_at,
      'timer_expired_flag', v_shp.timer_expired_flag,
      'customer_status_note', v_shp.customer_status_note,
      'completed_at', v_shp.completed_at,
      'created_at', v_shp.created_at,
      'updated_at', v_shp.updated_at,
      'code_rounds', v_rounds
    ) end,
    'refund_requests', v_refunds,
    'support_tickets', v_tickets
  );
end;
$$;

revoke all on function public.get_customer_order_bundle(text, uuid) from public, anon, authenticated;
grant execute on function public.get_customer_order_bundle(text, uuid) to anon, authenticated;

-- Dedicated lightweight customer presence heartbeat (keeps bundle reads lock-free)
create or replace function public.customer_ping_order_presence(
  p_order_ref text,
  p_access_token uuid
)
returns timestamptz
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prq_id text;
  v_now timestamptz := now();
begin
  v_prq_id := public.resolve_authorized_prq_id(p_order_ref, p_access_token);
  if v_prq_id is null then
    raise exception 'Order not found or invalid access token';
  end if;

  update public.shipping_orders
  set customer_last_seen_at = v_now
  where payment_request_id = v_prq_id;

  return v_now;
end;
$$;

revoke all on function public.customer_ping_order_presence(text, uuid) from public, anon, authenticated;
grant execute on function public.customer_ping_order_presence(text, uuid) to anon, authenticated;

-- 5C. Customer Retry Payment Claim (only while PRQ is pending, rejected, or resubmitted)
create or replace function public.customer_resubmit_payment_claim(
  p_payment_request_id text,
  p_access_token uuid,
  p_wallet_id text,
  p_sender_phone text,
  p_transfer_reference text default null,
  p_customer_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prq_id text;
  v_prq public.payment_verification_requests;
  v_settings public.store_settings;
  v_wallet_entry jsonb;
  v_wallet_name text;
  v_receiving_number text;
  v_clean_phone text;
  v_phone_digits text;
  v_prev_status text;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_payment_request_id, p_access_token);
  if v_prq_id is null then
    raise exception 'Order not found or invalid access token';
  end if;

  select * into v_prq from public.payment_verification_requests where id = v_prq_id for update;
  if v_prq.status not in ('pending_verification', 'rejected', 'resubmitted') then
    raise exception 'Payment details cannot be modified after approval or cancellation';
  end if;

  v_clean_phone := trim(coalesce(p_sender_phone, ''));
  v_phone_digits := public.normalize_somplay_phone(v_clean_phone);
  if char_length(v_phone_digits) < 7 or char_length(v_phone_digits) > 15 or char_length(v_clean_phone) > 30 then
    raise exception 'Please enter a valid sender phone number';
  end if;

  select * into v_settings from public.store_settings where id = 'default' limit 1;
  select elem into v_wallet_entry
  from jsonb_array_elements(v_settings.payment_settings -> 'wallets') as elem
  where elem ->> 'id' = p_wallet_id
  limit 1;

  if v_wallet_entry is null or (v_wallet_entry -> 'enabled') is distinct from 'true'::jsonb then
    raise exception 'Selected payment wallet is unavailable';
  end if;

  v_wallet_name := nullif(trim(coalesce(v_wallet_entry ->> 'name', '')), '');
  v_receiving_number := nullif(trim(coalesce(v_wallet_entry ->> 'receiving_number', '')), '');
  v_prev_status := v_prq.status;

  update public.payment_verification_requests
  set wallet_id = p_wallet_id,
      wallet_name = v_wallet_name,
      receiving_number = v_receiving_number,
      sender_phone_raw = v_clean_phone,
      sender_phone_normalized = v_phone_digits,
      transfer_reference = nullif(left(trim(coalesce(p_transfer_reference, '')), 120), ''),
      customer_note = left(trim(coalesce(p_customer_note, '')), 300),
      status = 'resubmitted',
      rejection_reason = ''
  where id = v_prq.id;

  perform public.write_system_audit(
    'payment_request', v_prq.id, auth.uid(), 'customer',
    coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer'),
    'prq_resubmitted', v_prev_status, 'resubmitted',
    'Customer resubmitted sender claim', '{}'::jsonb
  );
  perform public.emit_order_sync_signal('payment', v_prq.id, 'prq_resubmitted');

  return public.get_customer_order_bundle(v_prq.id, p_access_token);
end;
$$;

revoke all on function public.customer_resubmit_payment_claim(text, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.customer_resubmit_payment_claim(text, uuid, text, text, text, text) to anon, authenticated;

-- 5D. Customer Submit Account Email & Player ID (ONLY after PRQ approved -> SHP created)
create or replace function public.customer_submit_shipping_account(
  p_shipping_order_id text,
  p_access_token uuid,
  p_customer_email text,
  p_player_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prq_id text;
  v_shp public.shipping_orders;
  v_clean_email text := trim(coalesce(p_customer_email, ''));
  v_clean_player text := nullif(trim(coalesce(p_player_id, '')), '');
  v_prev_status text;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_shipping_order_id, p_access_token);
  if v_prq_id is null then
    raise exception 'Shipping order not found or invalid access token';
  end if;

  select * into v_shp from public.shipping_orders where payment_request_id = v_prq_id for update;
  if not found then
    raise exception 'Shipping order has not been created yet; payment must be approved first';
  end if;

  if v_shp.queue_bucket <> 'active' or v_shp.status not in ('queued_for_shipping', 'awaiting_account_email', 'email_not_verified') then
    raise exception 'Account email submission is not allowed in the current shipping stage';
  end if;

  if v_shp.correction_phase_expires_at is not null and now() > v_shp.correction_phase_expires_at then
    raise exception 'Correction window has expired. Please request employee assistance.';
  end if;

  if char_length(v_clean_email) > 254 or v_clean_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'Please enter a valid email address';
  end if;

  if v_clean_player is not null and char_length(v_clean_player) > 120 then
    raise exception 'Player ID is too long';
  end if;

  v_prev_status := v_shp.status;

  update public.shipping_orders
  set customer_email = v_clean_email,
      player_id = coalesce(v_clean_player, player_id),
      email_verification_status = 'pending_employee_check',
      status = 'verifying_account_email',
      customer_last_seen_at = now()
  where id = v_shp.id;

  perform public.write_system_audit(
    'email_verification', v_shp.id, auth.uid(), 'customer',
    coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer'),
    'customer_submitted_email', v_prev_status, 'verifying_account_email',
    'Submitted email for manual employee verification', '{}'::jsonb
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'email_submitted');

  return public.get_customer_order_bundle(v_shp.id, p_access_token);
end;
$$;

revoke all on function public.customer_submit_shipping_account(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.customer_submit_shipping_account(text, uuid, text, text) to anon, authenticated;

-- 5E. Customer Submit Verification Code (5 + 5 + 2 Round Model, Zero Auto-Validation)
create or replace function public.customer_submit_verification_code(
  p_shipping_order_id text,
  p_access_token uuid,
  p_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prq_id text;
  v_shp public.shipping_orders;
  v_round public.shipping_code_rounds;
  v_clean_code text := trim(coalesce(p_code, ''));
  v_next_in_round integer;
  v_next_global integer;
  v_prev_status text;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_shipping_order_id, p_access_token);
  if v_prq_id is null then
    raise exception 'Shipping order not found or invalid access token';
  end if;

  -- Lock order: shipping_orders -> shipping_code_rounds
  select * into v_shp from public.shipping_orders where payment_request_id = v_prq_id for update;
  if not found then
    raise exception 'Shipping order not found';
  end if;

  if v_shp.queue_bucket <> 'active' or v_shp.status not in ('awaiting_verification_code', 'code_not_verified') then
    raise exception 'Verification code submission is not allowed in the current shipping stage';
  end if;

  if v_shp.email_verification_status <> 'verified_successfully' then
    raise exception 'Email must be verified by an employee before submitting verification codes';
  end if;

  if v_shp.correction_phase_expires_at is not null and now() > v_shp.correction_phase_expires_at then
    raise exception 'Current code entry window has expired. Await employee action.';
  end if;

  if char_length(v_clean_code) < 1 or char_length(v_clean_code) > 64 then
    raise exception 'Please enter a valid verification code';
  end if;

  select * into v_round
  from public.shipping_code_rounds
  where shipping_order_id = v_shp.id
    and round_number = v_shp.active_code_round
  for update;

  if not found or v_round.status <> 'open' then
    raise exception 'No active code round is currently open; an employee must allow the next round';
  end if;

  if v_round.attempts_used >= v_round.max_attempts or v_shp.total_code_attempts_used >= 12 then
    raise exception 'Maximum attempts for the active code round have been reached';
  end if;

  if exists (
    select 1 from public.shipping_code_attempts
    where shipping_order_id = v_shp.id
      and verification_result = 'pending_employee_review'
  ) then
    raise exception 'Previous code attempt is still awaiting employee verification';
  end if;

  v_next_in_round := v_round.attempts_used + 1;
  v_next_global := v_shp.total_code_attempts_used + 1;
  v_prev_status := v_shp.status;

  insert into public.shipping_code_attempts (
    shipping_order_id, round_id, attempt_number_in_round, global_attempt_number,
    submitted_code, verification_result
  )
  values (
    v_shp.id, v_round.id, v_next_in_round, v_next_global,
    v_clean_code, 'pending_employee_review'
  );

  update public.shipping_code_rounds
  set attempts_used = v_next_in_round
  where id = v_round.id;

  update public.shipping_orders
  set total_code_attempts_used = v_next_global,
      status = 'verifying_code',
      customer_last_seen_at = now()
  where id = v_shp.id;

  perform public.write_system_audit(
    'code_attempt', v_shp.id, auth.uid(), 'customer',
    coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer'),
    'customer_submitted_code', v_prev_status, 'verifying_code',
    'Submitted verification code attempt',
    jsonb_build_object('round', v_round.round_number, 'attempt_in_round', v_next_in_round, 'global_attempt', v_next_global)
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'code_submitted');

  return public.get_customer_order_bundle(v_shp.id, p_access_token);
end;
$$;

revoke all on function public.customer_submit_verification_code(text, uuid, text) from public, anon, authenticated;
grant execute on function public.customer_submit_verification_code(text, uuid, text) to anon, authenticated;

-- 5F. Customer Request New Queue Number after Queue Pass (Does NOT auto-move queue; waits for employee)
create or replace function public.customer_request_new_queue_number(
  p_shipping_order_id text,
  p_access_token uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prq_id text;
  v_shp public.shipping_orders;
  v_prev_pass text;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_shipping_order_id, p_access_token);
  if v_prq_id is null then
    raise exception 'Shipping order not found or invalid access token';
  end if;

  select * into v_shp from public.shipping_orders where payment_request_id = v_prq_id for update;
  if not found then
    raise exception 'Shipping order not found';
  end if;

  if v_shp.queue_pass_status not in ('passed_once', 'passed_again') then
    raise exception 'A new queue number can only be requested when your queue turn has passed';
  end if;

  v_prev_pass := v_shp.queue_pass_status;

  update public.shipping_orders
  set queue_pass_status = 'new_number_requested',
      customer_last_seen_at = now()
  where id = v_shp.id;

  insert into public.shipping_queue_transitions (
    shipping_order_id, transition_type, from_bucket, to_bucket,
    previous_queue_entered_at, new_queue_entered_at, requested_by_customer, reason
  )
  values (
    v_shp.id, 'customer_requested_new_queue_number', v_shp.queue_bucket, v_shp.queue_bucket,
    v_shp.queue_entered_at, v_shp.queue_entered_at, true, 'Customer returned after queue pass and requested new queue number'
  );

  perform public.write_system_audit(
    'shipping_order', v_shp.id, auth.uid(), 'customer',
    coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer'),
    'customer_requested_new_queue_number', v_prev_pass, 'new_number_requested',
    'Awaiting authorized employee to re-queue at end of Active Queue', '{}'::jsonb
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'new_queue_requested');

  return public.get_customer_order_bundle(v_shp.id, p_access_token);
end;
$$;

revoke all on function public.customer_request_new_queue_number(text, uuid) from public, anon, authenticated;
grant execute on function public.customer_request_new_queue_number(text, uuid) to anon, authenticated;

-- 5G. Customer Request Refund (Claimed sender phone ONLY; stops normal flow on mismatch or unverified legacy PRQ)
create or replace function public.customer_request_refund(
  p_order_ref text,
  p_access_token uuid,
  p_claimed_sender_phone text,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prq_id text;
  v_prq public.payment_verification_requests;
  v_shp public.shipping_orders;
  v_clean_claim text := trim(coalesce(p_claimed_sender_phone, ''));
  v_claim_digits text;
  v_match_status text;
  v_rfd_status text;
  v_trigger text;
  v_rfd_id text;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_order_ref, p_access_token);
  if v_prq_id is null then
    raise exception 'Order not found or invalid access token';
  end if;

  -- Lock order: payment_verification_requests -> shipping_orders -> refund_requests
  select * into v_prq from public.payment_verification_requests where id = v_prq_id for update;
  if v_prq.status <> 'approved' then
    raise exception 'Refund can only be requested for an approved payment';
  end if;

  select * into v_shp from public.shipping_orders where payment_request_id = v_prq.id for update;
  if found and v_shp.status in ('completed', 'refunded') then
    raise exception 'Refund is not permitted on completed or already refunded orders';
  end if;

  if exists (
    select 1 from public.refund_requests
    where payment_request_id = v_prq.id
      and status in ('pending_review', 'escalated_mismatch_review', 'approved_for_manual_payout', 'refund_confirmed_completed')
  ) then
    raise exception 'An active or completed refund request already exists for this payment';
  end if;

  v_claim_digits := public.normalize_somplay_phone(v_clean_claim);
  if char_length(v_claim_digits) < 7 or char_length(v_claim_digits) > 15 or char_length(v_clean_claim) > 30 then
    raise exception 'Please enter the phone number you originally sent payment from';
  end if;

  if v_prq.verified_sender_phone_normalized is null or v_prq.verified_sender_locked_at is null then
    -- Legacy 010 record whose original sender has not been independently verified yet:
    v_match_status := 'unverified_original_sender';
    v_rfd_status := 'escalated_mismatch_review';
  elsif v_claim_digits = v_prq.verified_sender_phone_normalized then
    v_match_status := 'matched';
    v_rfd_status := 'pending_review';
  else
    -- Claimed number does not match verified original sender -> halt & escalate
    v_match_status := 'mismatch';
    v_rfd_status := 'escalated_mismatch_review';
  end if;

  v_trigger := case
    when v_shp.id is not null and v_shp.queue_pass_count >= 2 then 'customer_after_second_queue_pass'
    else 'customer_after_payment'
  end;

  v_rfd_id := public.generate_somplay_code_id('RFD');
  while exists (select 1 from public.refund_requests where id = v_rfd_id) loop
    v_rfd_id := public.generate_somplay_code_id('RFD');
  end loop;

  insert into public.refund_requests (
    id, payment_request_id, shipping_order_id, requested_by_user_id,
    verified_original_sender_raw, verified_original_sender_norm,
    claimed_sender_phone_raw, claimed_sender_phone_norm,
    phone_match_status, refund_amount, source_trigger, customer_reason, status
  )
  values (
    v_rfd_id, v_prq.id, v_shp.id, auth.uid(),
    v_prq.verified_sender_phone_raw, v_prq.verified_sender_phone_normalized,
    v_clean_claim, v_claim_digits,
    v_match_status, v_prq.expected_price, v_trigger, left(trim(coalesce(p_reason, '')), 500), v_rfd_status
  );

  if v_shp.id is not null then
    update public.shipping_orders
    set status = 'refund_pending',
        queue_bucket = 'closed',
        assigned_employee_id = null,
        employee_lock_expires_at = null
    where id = v_shp.id;
  end if;

  perform public.write_system_audit(
    'refund_request', v_rfd_id, auth.uid(), 'customer',
    coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer'),
    'refund_requested', null, v_rfd_status,
    case v_match_status
      when 'matched' then 'Claimed sender matched verified original sender'
      when 'unverified_original_sender' then 'Original sender not independently verified yet; halted for payment verification'
      else 'Claimed sender phone did NOT match verified original sender; halted & escalated'
    end,
    jsonb_build_object('payment_request_id', v_prq.id, 'shipping_order_id', v_shp.id, 'phone_match_status', v_match_status)
  );
  perform public.emit_order_sync_signal('refund', v_rfd_id, 'refund_requested');

  return public.get_customer_order_bundle(v_prq.id, p_access_token);
end;
$$;

revoke all on function public.customer_request_refund(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.customer_request_refund(text, uuid, text, text) to anon, authenticated;

-- 5H. Customer Create & Reply Support Tickets (Multiple Tickets Per Order Supported)
create or replace function public.customer_create_support_ticket(
  p_order_ref text,
  p_access_token uuid,
  p_subject text,
  p_message text,
  p_source_context text default 'general_store',
  p_refund_request_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prq_id text;
  v_shp_id text;
  v_rfd_id text;
  v_sup_id text;
  v_raw_sup_token uuid;
  v_clean_subj text := left(trim(coalesce(p_subject, '')), 160);
  v_clean_msg text := left(trim(coalesce(p_message, '')), 4000);
  v_actor_name text := coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer');
begin
  if char_length(v_clean_subj) = 0 or char_length(v_clean_msg) = 0 then
    raise exception 'Subject and message are required';
  end if;

  if p_source_context not in ('checkout_payment', 'shipping_queue_passed', 'email_verification', 'code_verification', 'refund_dispute', 'general_store') then
    raise exception 'Invalid support context';
  end if;

  if nullif(trim(coalesce(p_order_ref, '')), '') is not null then
    v_prq_id := public.resolve_authorized_prq_id(p_order_ref, p_access_token);
    if v_prq_id is null then
      raise exception 'Order not found or invalid access token';
    end if;
    select id into v_shp_id from public.shipping_orders where payment_request_id = v_prq_id;
    if p_refund_request_id is not null then
      select id into v_rfd_id from public.refund_requests where id = p_refund_request_id and payment_request_id = v_prq_id;
    end if;
  elsif auth.uid() is null and p_source_context <> 'general_store' then
    raise exception 'Order reference and token are required for order support';
  end if;

  v_sup_id := public.generate_somplay_code_id('SUP');
  while exists (select 1 from public.support_tickets where id = v_sup_id) loop
    v_sup_id := public.generate_somplay_code_id('SUP');
  end loop;

  insert into public.support_tickets (
    id, customer_user_id, payment_request_id, shipping_order_id, refund_request_id,
    source_context, subject, status
  )
  values (
    v_sup_id, auth.uid(), v_prq_id, v_shp_id, v_rfd_id,
    p_source_context, v_clean_subj, 'queued'
  );

  insert into public.support_messages (
    ticket_id, sender_type, sender_user_id, sender_display_name, is_internal_note, body
  )
  values (
    v_sup_id, 'customer', auth.uid(), v_actor_name, false, v_clean_msg
  );

  if v_prq_id is null and auth.uid() is null then
    v_raw_sup_token := gen_random_uuid();
    insert into public.support_ticket_tokens (ticket_id, access_token_hash)
    values (v_sup_id, pg_catalog.sha256(convert_to(v_raw_sup_token::text, 'UTF8')));
  end if;

  perform public.write_system_audit(
    'support_ticket', v_sup_id, auth.uid(), 'customer', v_actor_name,
    'support_ticket_created', null, 'queued', v_clean_subj,
    jsonb_build_object('payment_request_id', v_prq_id, 'shipping_order_id', v_shp_id, 'source_context', p_source_context)
  );
  perform public.emit_order_sync_signal('support', v_sup_id, 'ticket_created');

  return jsonb_build_object(
    'ticket_id', v_sup_id,
    'payment_request_id', v_prq_id,
    'standalone_access_token', v_raw_sup_token
  );
end;
$$;

revoke all on function public.customer_create_support_ticket(text, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.customer_create_support_ticket(text, uuid, text, text, text, text) to anon, authenticated;

create or replace function public.customer_reply_support_ticket(
  p_ticket_id text,
  p_access_token uuid,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ticket public.support_tickets;
  v_clean_msg text := left(trim(coalesce(p_message, '')), 4000);
  v_authorized boolean := false;
  v_actor_name text := coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer');
begin
  if char_length(v_clean_msg) = 0 then
    raise exception 'Message cannot be empty';
  end if;

  select * into v_ticket from public.support_tickets where id = p_ticket_id for update;
  if not found then
    raise exception 'Support ticket not found';
  end if;

  if auth.uid() is not null and v_ticket.customer_user_id = auth.uid() then
    v_authorized := true;
  elsif v_ticket.payment_request_id is not null
    and public.resolve_authorized_prq_id(v_ticket.payment_request_id, p_access_token) = v_ticket.payment_request_id then
    v_authorized := true;
  elsif p_access_token is not null and exists (
    select 1 from public.support_ticket_tokens stt
    where stt.ticket_id = v_ticket.id
      and stt.access_token_hash = pg_catalog.sha256(convert_to(p_access_token::text, 'UTF8'))
  ) then
    v_authorized := true;
  end if;

  if not v_authorized then
    raise exception 'Unauthorized support ticket access';
  end if;

  if v_ticket.status = 'closed' then
    raise exception 'Closed tickets cannot receive replies; please open a new support ticket';
  end if;

  insert into public.support_messages (
    ticket_id, sender_type, sender_user_id, sender_display_name, is_internal_note, body
  )
  values (
    v_ticket.id, 'customer', auth.uid(), v_actor_name, false, v_clean_msg
  );

  update public.support_tickets
  set status = case when status in ('waiting_on_customer', 'resolved') then 'assigned' else status end
  where id = v_ticket.id;

  perform public.write_system_audit(
    'support_ticket', v_ticket.id, auth.uid(), 'customer', v_actor_name,
    'customer_replied', v_ticket.status, v_ticket.status, '', '{}'::jsonb
  );
  perform public.emit_order_sync_signal('support', v_ticket.id, 'customer_replied');

  return jsonb_build_object('ticket_id', v_ticket.id, 'status', 'sent');
end;
$$;

revoke all on function public.customer_reply_support_ticket(text, uuid, text) from public, anon, authenticated;
grant execute on function public.customer_reply_support_ticket(text, uuid, text) to anon, authenticated;

-- ============================================================================
-- 6. EMPLOYEE & ADMIN OPERATIONAL RPCs
-- ============================================================================

-- 6A. Employee Heartbeat Presence (15s ping / 45s offline threshold)
create or replace function public.staff_ping_presence()
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
begin
  if not public.is_store_staff() then
    raise exception 'Authorized active staff access required';
  end if;

  update public.profiles
  set staff_last_heartbeat_at = v_now
  where id = auth.uid();

  return v_now;
end;
$$;

revoke all on function public.staff_ping_presence() from public, anon, authenticated;
grant execute on function public.staff_ping_presence() to authenticated;

-- 6B. Approve / Reject Payment Request (Canonical Lock Order: PRQ -> daily_order_counters -> SHP)
create or replace function public.staff_process_payment_request(
  p_payment_request_id text,
  p_action text, -- 'approve' | 'reject'
  p_verified_sender_phone text default null,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_prq public.payment_verification_requests;
  v_existing_shp public.shipping_orders;
  v_is_admin boolean;
  v_clean_verified text;
  v_norm_verified text;
  v_eat_date date;
  v_daily_num integer;
  v_shp_id text;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_prev_status text;
  v_actor_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'payment') then
    raise exception 'You do not have permission to verify payments';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  -- Canonical Lock Order Step 2: Lock PRQ first
  select * into v_prq from public.payment_verification_requests
  where id = p_payment_request_id for update;
  if not found then raise exception 'Payment request not found'; end if;

  v_prev_status := v_prq.status;

  if p_action = 'approve' then
    -- Idempotent check: duplicate approval returns existing SHP without duplicating
    if v_prq.status = 'approved' then
      select * into v_existing_shp from public.shipping_orders where payment_request_id = v_prq.id;
      return jsonb_build_object(
        'payment_request_id', v_prq.id,
        'shipping_order_id', v_existing_shp.id,
        'daily_order_date', v_existing_shp.daily_order_date,
        'daily_order_number', v_existing_shp.daily_order_number,
        'idempotent_replay', true
      );
    end if;

    if v_prq.status not in ('pending_verification', 'resubmitted') then
      raise exception 'Only pending or resubmitted payment requests can be approved';
    end if;

    -- Independently verified sender phone REQUIRED from employee/admin
    v_clean_verified := trim(coalesce(p_verified_sender_phone, ''));
    v_norm_verified := public.normalize_somplay_phone(v_clean_verified);
    if char_length(v_norm_verified) < 7 or char_length(v_norm_verified) > 15 or char_length(v_clean_verified) > 30 then
      raise exception 'You must enter the verified original sender phone number from actual payment receipt';
    end if;

    update public.payment_verification_requests
    set verified_sender_phone_raw = v_clean_verified,
        verified_sender_phone_normalized = v_norm_verified,
        verified_sender_source = 'employee_verified',
        verified_sender_locked_at = now(),
        status = 'approved',
        verified_by = v_staff.id,
        verified_at = now(),
        rejection_reason = ''
    where id = v_prq.id;

    -- Canonical Lock Order Step 3: daily_order_counters -> Step 4: shipping_orders
    v_eat_date := (now() at time zone 'Africa/Mogadishu')::date;
    insert into public.daily_order_counters (counter_date, last_number)
    values (v_eat_date, 1)
    on conflict (counter_date) do update
      set last_number = public.daily_order_counters.last_number + 1,
          updated_at = now()
    returning last_number into v_daily_num;

    v_shp_id := public.generate_somplay_code_id('SHP');
    while exists (select 1 from public.shipping_orders where id = v_shp_id) loop
      v_shp_id := public.generate_somplay_code_id('SHP');
    end loop;

    insert into public.shipping_orders (
      id, payment_request_id, legacy_store_order_id, customer_user_id,
      daily_order_date, daily_order_number, queue_bucket, queue_entered_at, status
    )
    values (
      v_shp_id, v_prq.id, v_prq.legacy_store_order_id, v_prq.customer_user_id,
      v_eat_date, v_daily_num, 'active', now(), 'awaiting_account_email'
    )
    on conflict (payment_request_id) do nothing;

    select * into v_existing_shp from public.shipping_orders where payment_request_id = v_prq.id;

    update public.order_access_tokens
    set shipping_order_id = v_existing_shp.id
    where payment_request_id = v_prq.id
      and shipping_order_id is null;

    insert into public.shipping_queue_transitions (
      shipping_order_id, transition_type, from_bucket, to_bucket,
      previous_queue_entered_at, new_queue_entered_at, processed_by, reason
    )
    values (
      v_existing_shp.id, 'initial_enqueue', null, 'active',
      null, v_existing_shp.queue_entered_at, v_staff.id, 'Entered Active Queue after payment approval'
    );

    perform public.write_system_audit(
      'payment_request', v_prq.id, v_staff.id, v_staff.role, v_actor_name,
      'prq_approved', v_prev_status, 'approved', v_clean_note,
      jsonb_build_object(
        'shipping_order_id', v_existing_shp.id,
        'daily_order_date', v_existing_shp.daily_order_date,
        'daily_order_number', v_existing_shp.daily_order_number,
        'claim_matched_verified', (v_prq.sender_phone_normalized = v_norm_verified)
      )
    );
    perform public.write_system_audit(
      'shipping_order', v_existing_shp.id, v_staff.id, v_staff.role, v_actor_name,
      'shp_created', null, 'awaiting_account_email', 'Created on approved payment',
      jsonb_build_object('payment_request_id', v_prq.id, 'daily_number', v_existing_shp.daily_order_number)
    );
    perform public.emit_order_sync_signal('payment', v_prq.id, 'prq_approved');
    perform public.emit_order_sync_signal('shipping', v_existing_shp.id, 'shp_created');

    return jsonb_build_object(
      'payment_request_id', v_prq.id,
      'shipping_order_id', v_existing_shp.id,
      'daily_order_date', v_existing_shp.daily_order_date,
      'daily_order_number', v_existing_shp.daily_order_number,
      'idempotent_replay', false
    );

  elsif p_action = 'reject' then
    if v_prq.status not in ('pending_verification', 'resubmitted') then
      raise exception 'Only pending or resubmitted payment requests can be rejected';
    end if;
    if v_clean_note = '' then
      raise exception 'A rejection reason is required';
    end if;

    update public.payment_verification_requests
    set status = 'rejected',
        rejection_reason = v_clean_note,
        verified_by = v_staff.id,
        verified_at = now()
    where id = v_prq.id;

    perform public.write_system_audit(
      'payment_request', v_prq.id, v_staff.id, v_staff.role, v_actor_name,
      'prq_rejected', v_prev_status, 'rejected', v_clean_note, '{}'::jsonb
    );
    perform public.emit_order_sync_signal('payment', v_prq.id, 'prq_rejected');

    return jsonb_build_object('payment_request_id', v_prq.id, 'status', 'rejected');
  else
    raise exception 'Unsupported payment verification action';
  end if;
end;
$$;

revoke all on function public.staff_process_payment_request(text, text, text, text) from public, anon, authenticated;
grant execute on function public.staff_process_payment_request(text, text, text, text) to authenticated;

-- 6B-bis. Independently verify sender phone for legacy 010 orders (where sender was only a customer claim)
create or replace function public.staff_verify_legacy_prq_sender_phone(
  p_payment_request_id text,
  p_verified_sender_phone text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_prq public.payment_verification_requests;
  v_clean_verified text := trim(coalesce(p_verified_sender_phone, ''));
  v_norm_verified text;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  if v_staff.role <> 'admin' and not public.staff_has_capability(v_staff.staff_permissions, 'payment') then
    raise exception 'Payment verification permission required to verify legacy sender number';
  end if;

  v_norm_verified := public.normalize_somplay_phone(v_clean_verified);
  if char_length(v_norm_verified) < 7 or char_length(v_norm_verified) > 15 or char_length(v_clean_verified) > 30 then
    raise exception 'Enter a valid verified original sender phone number';
  end if;

  -- Canonical Lock Order: payment_verification_requests -> refund_requests
  select * into v_prq from public.payment_verification_requests where id = p_payment_request_id for update;
  if not found then raise exception 'Payment request not found'; end if;

  if v_prq.verified_sender_source <> 'legacy_unverified' or v_prq.verified_sender_locked_at is not null then
    raise exception 'Sender phone is already verified and locked; use authorized correction flow if a correction is needed';
  end if;

  perform 1 from public.refund_requests where payment_request_id = v_prq.id order by id for update;

  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  update public.payment_verification_requests
  set verified_sender_phone_raw = v_clean_verified,
      verified_sender_phone_normalized = v_norm_verified,
      verified_sender_source = 'employee_verified',
      verified_sender_locked_at = now(),
      verified_by = coalesce(verified_by, v_staff.id),
      verified_at = coalesce(verified_at, now())
  where id = v_prq.id;

  perform set_config('somplay.allow_verified_sender_correction', 'on', true);
  update public.refund_requests
  set verified_original_sender_raw = v_clean_verified,
      verified_original_sender_norm = v_norm_verified,
      phone_match_status = case when claimed_sender_phone_norm = v_norm_verified then 'matched' else 'mismatch' end,
      status = case
        when status in ('pending_review', 'escalated_mismatch_review') then
          case when claimed_sender_phone_norm = v_norm_verified then 'pending_review' else 'escalated_mismatch_review' end
        else status
      end
  where payment_request_id = v_prq.id
    and status <> 'refund_confirmed_completed';
  perform set_config('somplay.allow_verified_sender_correction', 'off', true);

  perform public.write_system_audit(
    'payment_request', v_prq.id, v_staff.id, v_staff.role, v_actor_name,
    'legacy_sender_independently_verified', 'legacy_unverified', 'employee_verified', v_clean_note,
    jsonb_build_object('claim_matched_verified', (v_prq.sender_phone_normalized = v_norm_verified))
  );
  perform public.emit_order_sync_signal('payment', v_prq.id, 'legacy_sender_verified');

  return jsonb_build_object('payment_request_id', v_prq.id, 'verified_sender_phone_raw', v_clean_verified);
end;
$$;

revoke all on function public.staff_verify_legacy_prq_sender_phone(text, text, text) from public, anon, authenticated;
grant execute on function public.staff_verify_legacy_prq_sender_phone(text, text, text) to authenticated;

-- 6C. Separately Authorized & Audited Verified Sender Phone Correction RPC
create or replace function public.admin_correct_verified_sender_phone(
  p_payment_request_id text,
  p_new_verified_sender_phone text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_prq public.payment_verification_requests;
  v_clean_phone text := trim(coalesce(p_new_verified_sender_phone, ''));
  v_norm_phone text;
  v_clean_reason text := left(trim(coalesce(p_reason, '')), 500);
  v_old_norm text;
  v_actor_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized staff access required'; end if;

  if v_staff.role <> 'admin' and not public.staff_has_capability(v_staff.staff_permissions, 'correct_verified_sender') then
    raise exception 'You are not authorized to correct verified original sender phone numbers';
  end if;
  if char_length(v_clean_reason) < 5 then
    raise exception 'A detailed audit reason (at least 5 characters) is required';
  end if;

  v_norm_phone := public.normalize_somplay_phone(v_clean_phone);
  if char_length(v_norm_phone) < 7 or char_length(v_norm_phone) > 15 or char_length(v_clean_phone) > 30 then
    raise exception 'Enter a valid verified sender phone number';
  end if;

  -- Canonical Lock Order: payment_verification_requests -> refund_requests
  select * into v_prq from public.payment_verification_requests where id = p_payment_request_id for update;
  if not found or v_prq.verified_sender_locked_at is null then
    raise exception 'Verified payment record not found';
  end if;

  perform 1 from public.refund_requests where payment_request_id = v_prq.id order by id for update;

  if exists (
    select 1 from public.refund_requests
    where payment_request_id = v_prq.id and status = 'refund_confirmed_completed'
  ) then
    raise exception 'Cannot modify verified sender phone after a refund has already been paid out';
  end if;

  v_old_norm := v_prq.verified_sender_phone_normalized;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  perform set_config('somplay.allow_verified_sender_correction', 'on', true);

  update public.payment_verification_requests
  set verified_sender_phone_raw = v_clean_phone,
      verified_sender_phone_normalized = v_norm_phone,
      verified_sender_source = 'admin_corrected',
      verified_sender_locked_at = now()
  where id = v_prq.id;

  update public.refund_requests
  set verified_original_sender_raw = v_clean_phone,
      verified_original_sender_norm = v_norm_phone,
      phone_match_status = case when claimed_sender_phone_norm = v_norm_phone then 'matched' else 'mismatch' end,
      status = case
        when status in ('pending_review', 'escalated_mismatch_review') then
          case when claimed_sender_phone_norm = v_norm_phone then 'pending_review' else 'escalated_mismatch_review' end
        else status
      end
  where payment_request_id = v_prq.id
    and status <> 'refund_confirmed_completed';

  perform set_config('somplay.allow_verified_sender_correction', 'off', true);

  perform public.write_system_audit(
    'payment_request', v_prq.id, v_staff.id, v_staff.role, v_actor_name,
    'verified_sender_phone_corrected', v_old_norm, v_norm_phone, v_clean_reason,
    jsonb_build_object('payment_request_id', v_prq.id)
  );
  perform public.emit_order_sync_signal('payment', v_prq.id, 'verified_sender_corrected');

  return jsonb_build_object('payment_request_id', v_prq.id, 'verified_sender_phone_raw', v_clean_phone);
end;
$$;

revoke all on function public.admin_correct_verified_sender_phone(text, text, text) from public, anon, authenticated;
grant execute on function public.admin_correct_verified_sender_phone(text, text, text) to authenticated;

-- 6D. Shipping Claim & Exit (Presence-aware 45s release)
create or replace function public.staff_claim_or_exit_shipping_order(
  p_shipping_order_id text,
  p_action text -- 'claim' | 'exit'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp public.shipping_orders;
  v_prev_holder uuid;
  v_holder_online boolean := false;
  v_actor_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  if v_staff.role <> 'admin' and not public.staff_has_capability(v_staff.staff_permissions, 'shipping') then
    raise exception 'Shipping permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  if not found then raise exception 'Shipping order not found'; end if;

  v_prev_holder := v_shp.assigned_employee_id;

  if p_action = 'claim' then
    if v_shp.queue_bucket = 'closed' then
      raise exception 'Closed shipping orders cannot be claimed';
    end if;
    if v_prev_holder is not null and v_prev_holder <> v_staff.id then
      select (is_staff_active and staff_last_heartbeat_at is not null and staff_last_heartbeat_at >= now() - interval '45 seconds')
      into v_holder_online
      from public.profiles where id = v_prev_holder;

      if coalesce(v_holder_online, false)
         and (v_shp.employee_lock_expires_at is null or v_shp.employee_lock_expires_at > now())
         and v_staff.role <> 'admin' then
        raise exception 'This shipping order is actively held by an online employee';
      end if;
    end if;

    update public.shipping_orders
    set assigned_employee_id = v_staff.id,
        employee_lock_expires_at = now() + interval '15 minutes'
    where id = v_shp.id;

    perform public.write_system_audit(
      'shipping_order', v_shp.id, v_staff.id, v_staff.role, v_actor_name,
      'shipping_order_claimed', v_shp.status, v_shp.status,
      case when v_prev_holder is not null and v_prev_holder <> v_staff.id then 'Reclaimed after previous handler went offline/expired' else 'Claimed order' end,
      jsonb_build_object('previous_holder', v_prev_holder)
    );
    perform public.emit_order_sync_signal('shipping', v_shp.id, 'order_claimed');
    return jsonb_build_object('shipping_order_id', v_shp.id, 'assigned_employee_id', v_staff.id);

  elsif p_action = 'exit' then
    if v_prev_holder is distinct from v_staff.id and v_staff.role <> 'admin' then
      raise exception 'You do not hold the active lock on this shipping order';
    end if;

    update public.shipping_orders
    set assigned_employee_id = null,
        employee_lock_expires_at = null
    where id = v_shp.id;

    perform public.write_system_audit(
      'shipping_order', v_shp.id, v_staff.id, v_staff.role, v_actor_name,
      'shipping_order_exited', v_shp.status, v_shp.status, 'Employee exited waiting/expired order without altering business status', '{}'::jsonb
    );
    perform public.emit_order_sync_signal('shipping', v_shp.id, 'order_exited');
    return jsonb_build_object('shipping_order_id', v_shp.id, 'assigned_employee_id', null);
  else
    raise exception 'Unsupported action';
  end if;
end;
$$;

revoke all on function public.staff_claim_or_exit_shipping_order(text, text) from public, anon, authenticated;
grant execute on function public.staff_claim_or_exit_shipping_order(text, text) to authenticated;

-- 6E. Employee Email Verification ('verified_successfully' | 'not_verified') + Explicit Round 1 Creation
create or replace function public.staff_verify_customer_email(
  p_shipping_order_id text,
  p_decision text, -- 'verified_successfully' | 'not_verified'
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp public.shipping_orders;
  v_is_admin boolean;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_prev_status text;
  v_next_status text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'email') then
    raise exception 'Email verification permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  if not found then raise exception 'Shipping order not found'; end if;

  if not v_is_admin and v_shp.assigned_employee_id is not null and v_shp.assigned_employee_id <> v_staff.id then
    raise exception 'Order is locked by another employee';
  end if;
  if v_shp.queue_bucket <> 'active' or v_shp.status <> 'verifying_account_email' then
    raise exception 'Order is not waiting for email verification';
  end if;

  v_prev_status := v_shp.status;

  if p_decision = 'verified_successfully' then
    v_next_status := 'awaiting_verification_code';

    insert into public.shipping_code_rounds (shipping_order_id, round_number, max_attempts, status, opened_by)
    values (v_shp.id, 1, 5, 'open', v_staff.id)
    on conflict (shipping_order_id, round_number) do nothing;

    update public.shipping_orders
    set email_verification_status = 'verified_successfully',
        email_verified_by = v_staff.id,
        email_verified_at = now(),
        status = v_next_status,
        active_code_round = greatest(active_code_round, 1),
        correction_phase = 'none',
        correction_phase_started_at = null,
        correction_phase_expires_at = null,
        timer_expired_flag = false,
        assigned_employee_id = coalesce(assigned_employee_id, v_staff.id),
        handled_by = v_staff.id,
        customer_status_note = case when v_clean_note <> '' then v_clean_note else customer_status_note end
    where id = v_shp.id;

  elsif p_decision = 'not_verified' then
    v_next_status := 'email_not_verified';
    update public.shipping_orders
    set email_verification_status = 'not_verified',
        email_verified_by = v_staff.id,
        email_verified_at = now(),
        status = v_next_status,
        correction_phase = 'initial_hidden_20s',
        correction_phase_started_at = now(),
        correction_phase_expires_at = now() + interval '20 seconds',
        timer_expired_flag = false,
        assigned_employee_id = coalesce(assigned_employee_id, v_staff.id),
        handled_by = v_staff.id,
        customer_status_note = case when v_clean_note <> '' then v_clean_note else 'Email could not be verified. Please re-check and submit.' end
    where id = v_shp.id;
  else
    raise exception 'Decision must be verified_successfully or not_verified';
  end if;

  perform public.write_system_audit(
    'email_verification', v_shp.id, v_staff.id, v_staff.role, v_actor_name,
    'email_' || p_decision, v_prev_status, v_next_status, v_clean_note, '{}'::jsonb
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'email_' || p_decision);

  return jsonb_build_object('shipping_order_id', v_shp.id, 'status', v_next_status);
end;
$$;

revoke all on function public.staff_verify_customer_email(text, text, text) from public, anon, authenticated;
grant execute on function public.staff_verify_customer_email(text, text, text) to authenticated;

-- 6F. Employee Verification Code Review & Round Progression (5 + 5 + 2)
create or replace function public.staff_verify_code_attempt(
  p_shipping_order_id text,
  p_decision text, -- 'verified_successfully' | 'not_verified'
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp public.shipping_orders;
  v_round public.shipping_code_rounds;
  v_attempt public.shipping_code_attempts;
  v_is_admin boolean;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_next_status text;
  v_next_round_status text;
  v_round_exhausted boolean;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'code') then
    raise exception 'Code verification permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  -- Canonical Lock Order: shipping_orders -> shipping_code_rounds -> shipping_code_attempts
  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  if not found then raise exception 'Shipping order not found'; end if;

  if not v_is_admin and v_shp.assigned_employee_id is not null and v_shp.assigned_employee_id <> v_staff.id then
    raise exception 'Order is locked by another employee';
  end if;
  if v_shp.queue_bucket <> 'active' or v_shp.status <> 'verifying_code' then
    raise exception 'Order is not waiting for code verification';
  end if;

  select * into v_round from public.shipping_code_rounds
  where shipping_order_id = v_shp.id and round_number = v_shp.active_code_round for update;

  select * into v_attempt from public.shipping_code_attempts
  where round_id = v_round.id and verification_result = 'pending_employee_review'
  order by global_attempt_number desc limit 1 for update;

  if not found then raise exception 'No pending verification code attempt found'; end if;

  if p_decision = 'verified_successfully' then
    v_next_status := 'topup_in_progress';
    v_next_round_status := 'verified_success';

    update public.shipping_code_attempts
    set verification_result = 'verified_successfully',
        reviewed_by = v_staff.id,
        reviewed_at = now(),
        review_note = v_clean_note
    where id = v_attempt.id;

    update public.shipping_code_rounds
    set status = v_next_round_status, closed_by = v_staff.id, closed_at = now()
    where id = v_round.id;

    update public.shipping_orders
    set status = v_next_status,
        correction_phase = 'none',
        correction_phase_started_at = null,
        correction_phase_expires_at = null,
        timer_expired_flag = false,
        assigned_employee_id = coalesce(assigned_employee_id, v_staff.id),
        handled_by = v_staff.id
    where id = v_shp.id;

  elsif p_decision = 'not_verified' then
    v_next_status := 'code_not_verified';
    v_round_exhausted := (v_round.attempts_used >= v_round.max_attempts);
    v_next_round_status := case when v_round_exhausted then 'exhausted' else v_round.status end;

    update public.shipping_code_attempts
    set verification_result = 'not_verified',
        reviewed_by = v_staff.id,
        reviewed_at = now(),
        review_note = v_clean_note
    where id = v_attempt.id;

    if v_round_exhausted then
      update public.shipping_code_rounds
      set status = 'exhausted', closed_by = v_staff.id, closed_at = now()
      where id = v_round.id;
    end if;

    update public.shipping_orders
    set status = v_next_status,
        correction_phase = 'initial_hidden_20s',
        correction_phase_started_at = now(),
        correction_phase_expires_at = now() + interval '20 seconds',
        timer_expired_flag = false,
        assigned_employee_id = coalesce(assigned_employee_id, v_staff.id),
        handled_by = v_staff.id,
        customer_status_note = case when v_clean_note <> '' then v_clean_note else customer_status_note end
    where id = v_shp.id;
  else
    raise exception 'Decision must be verified_successfully or not_verified';
  end if;

  perform public.write_system_audit(
    'code_attempt', v_shp.id, v_staff.id, v_staff.role, v_actor_name,
    'code_' || p_decision, 'verifying_code', v_next_status, v_clean_note,
    jsonb_build_object('round', v_round.round_number, 'global_attempt', v_attempt.global_attempt_number, 'round_status', v_next_round_status)
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'code_' || p_decision);

  return jsonb_build_object('shipping_order_id', v_shp.id, 'status', v_next_status, 'round_status', v_next_round_status);
end;
$$;

revoke all on function public.staff_verify_code_attempt(text, text, text) from public, anon, authenticated;
grant execute on function public.staff_verify_code_attempt(text, text, text) to authenticated;

create or replace function public.staff_open_next_code_round(
  p_shipping_order_id text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp public.shipping_orders;
  v_curr_round public.shipping_code_rounds;
  v_next_round integer;
  v_max_attempts integer;
  v_actor_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  if v_staff.role <> 'admin' and not public.staff_has_capability(v_staff.staff_permissions, 'code') then
    raise exception 'Code verification permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  -- Canonical Lock Order: shipping_orders -> shipping_code_rounds
  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  if not found then raise exception 'Shipping order not found'; end if;

  if v_shp.queue_bucket <> 'active' or v_shp.email_verification_status <> 'verified_successfully' then
    raise exception 'Order is not eligible for a code round';
  end if;

  v_next_round := v_shp.active_code_round + 1;
  if v_next_round > 3 then
    raise exception 'Maximum of 3 code rounds (5 + 5 + 2 = 12 attempts) already reached';
  end if;

  if v_shp.active_code_round >= 1 then
    select * into v_curr_round from public.shipping_code_rounds
    where shipping_order_id = v_shp.id and round_number = v_shp.active_code_round for update;

    if v_curr_round.status <> 'exhausted' then
      raise exception 'Previous code round must be completed/exhausted before opening the next round';
    end if;
  end if;

  v_max_attempts := case when v_next_round in (1, 2) then 5 else 2 end;

  insert into public.shipping_code_rounds (shipping_order_id, round_number, max_attempts, status, opened_by)
  values (v_shp.id, v_next_round, v_max_attempts, 'open', v_staff.id);

  update public.shipping_orders
  set active_code_round = v_next_round,
      status = 'awaiting_verification_code',
      timer_expired_flag = false
  where id = v_shp.id;

  perform public.write_system_audit(
    'code_attempt', v_shp.id, v_staff.id, v_staff.role, v_actor_name,
    'code_round_opened', v_shp.status, 'awaiting_verification_code', left(trim(coalesce(p_note, '')), 500),
    jsonb_build_object('round_number', v_next_round, 'max_attempts', v_max_attempts)
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'code_round_opened');

  return jsonb_build_object('shipping_order_id', v_shp.id, 'active_code_round', v_next_round, 'max_attempts', v_max_attempts);
end;
$$;

revoke all on function public.staff_open_next_code_round(text, text) from public, anon, authenticated;
grant execute on function public.staff_open_next_code_round(text, text) to authenticated;

-- 6G. Correction Window Timers (20s hidden + 60s + 60s + 30s) & Non-Autonomous Expiry Flagging
create or replace function public.staff_set_correction_window(
  p_shipping_order_id text,
  p_phase text -- 'initial_hidden_20s' | 'window_1_60s' | 'window_2_60s' | 'final_window_30s'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp public.shipping_orders;
  v_duration interval;
  v_now timestamptz := now();
  v_actor_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  if v_staff.role <> 'admin' and not public.staff_has_capability(v_staff.staff_permissions, 'shipping') then
    raise exception 'Shipping permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  v_duration := case p_phase
    when 'initial_hidden_20s' then interval '20 seconds'
    when 'window_1_60s' then interval '60 seconds'
    when 'window_2_60s' then interval '60 seconds'
    when 'final_window_30s' then interval '30 seconds'
    else null
  end;
  if v_duration is null then raise exception 'Invalid correction phase'; end if;

  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  if not found then raise exception 'Shipping order not found'; end if;

  update public.shipping_orders
  set correction_phase = p_phase,
      correction_phase_started_at = v_now,
      correction_phase_expires_at = v_now + v_duration,
      timer_expired_flag = false
  where id = v_shp.id;

  perform public.write_system_audit(
    'shipping_order', v_shp.id, v_staff.id, v_staff.role, v_actor_name,
    'correction_window_started', v_shp.status, v_shp.status, p_phase,
    jsonb_build_object('phase', p_phase, 'expires_at', v_now + v_duration)
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'correction_window_started');

  return jsonb_build_object('shipping_order_id', v_shp.id, 'correction_phase', p_phase, 'expires_at', v_now + v_duration);
end;
$$;

revoke all on function public.staff_set_correction_window(text, text) from public, anon, authenticated;
grant execute on function public.staff_set_correction_window(text, text) to authenticated;

-- Marks ONLY expired display/attention flag when now() > expires_at; NEVER alters business status
create or replace function public.flag_expired_correction_timer(p_shipping_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shp public.shipping_orders;
begin
  if not public.is_store_staff() then
    raise exception 'Authorized active staff access required';
  end if;

  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  if not found then raise exception 'Shipping order not found'; end if;

  if v_shp.correction_phase_expires_at is not null
     and now() > v_shp.correction_phase_expires_at
     and v_shp.timer_expired_flag = false then
    update public.shipping_orders
    set timer_expired_flag = true,
        correction_phase = 'expired_awaiting_staff'
    where id = v_shp.id;

    perform public.write_system_audit(
      'shipping_order', v_shp.id, auth.uid(), 'system', 'Timer Watch',
      'correction_timer_expired_flagged', v_shp.status, v_shp.status,
      'Correction window expired; business status unchanged awaiting explicit employee decision', '{}'::jsonb
    );
  end if;

  return jsonb_build_object('shipping_order_id', v_shp.id, 'timer_expired_flag', true, 'status', v_shp.status);
end;
$$;

revoke all on function public.flag_expired_correction_timer(text) from public, anon, authenticated;
grant execute on function public.flag_expired_correction_timer(text) to authenticated;

-- 6H. Queue Management: Pass, Employee Requeue, Move to Frozen/Incomplete/Support, and Resume to End of Active FIFO
create or replace function public.staff_manage_shipping_queue(
  p_shipping_order_id text,
  p_action text, -- 'mark_passed' | 'requeue_passed_to_end' | 'move_to_frozen' | 'move_to_incomplete' | 'escalate_to_support' | 'resume_to_active'
  p_resume_to_status text default null,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp public.shipping_orders;
  v_is_admin boolean;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_prev_bucket text;
  v_prev_status text;
  v_prev_entered timestamptz;
  v_next_bucket text;
  v_next_status text;
  v_next_entered timestamptz;
  v_transition_type text;
  v_next_pass_count integer;
  v_next_pass_status text;
  v_clear_lock boolean := false;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'shipping') then
    raise exception 'Shipping queue permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  if not found then raise exception 'Shipping order not found'; end if;

  if v_shp.status in ('completed', 'refunded') then
    raise exception 'Finished orders cannot change queues';
  end if;

  v_prev_bucket := v_shp.queue_bucket;
  v_prev_status := v_shp.status;
  v_prev_entered := v_shp.queue_entered_at;
  v_next_bucket := v_prev_bucket;
  v_next_status := v_prev_status;
  v_next_entered := v_prev_entered;
  v_next_pass_count := v_shp.queue_pass_count;
  v_next_pass_status := v_shp.queue_pass_status;

  if p_action = 'mark_passed' then
    if v_prev_bucket <> 'active' then
      raise exception 'Only Active Queue orders can be marked as passed';
    end if;
    v_next_pass_count := v_shp.queue_pass_count + 1;
    v_next_pass_status := case when v_next_pass_count = 1 then 'passed_once' else 'passed_again' end;
    v_transition_type := 'marked_passed';
    v_clear_lock := true;

  elsif p_action = 'requeue_passed_to_end' then
    if v_shp.queue_pass_status not in ('passed_once', 'new_number_requested', 'passed_again') then
      raise exception 'Order is not in a passed-queue state';
    end if;
    v_next_bucket := 'active';
    v_next_entered := now();
    v_next_pass_status := 'resolved';
    v_transition_type := 'employee_requeued_to_end';

  elsif p_action = 'move_to_frozen' then
    v_next_bucket := 'frozen';
    v_next_status := 'frozen_by_staff';
    v_transition_type := 'moved_to_frozen';
    v_clear_lock := true;

  elsif p_action = 'move_to_incomplete' then
    v_next_bucket := 'incomplete';
    v_next_status := 'incomplete_order';
    v_transition_type := 'moved_to_incomplete';
    v_clear_lock := true;

  elsif p_action = 'escalate_to_support' then
    v_next_bucket := 'support';
    v_next_status := 'escalated_to_support';
    v_transition_type := 'escalated_to_support';
    v_clear_lock := true;

  elsif p_action = 'resume_to_active' then
    -- Resuming from Frozen or Incomplete preserves SHP ID & daily_order_number,
    -- returns order to END of Active FIFO Queue (queue_entered_at = now()), and logs audit.
    if v_prev_bucket not in ('frozen', 'incomplete', 'support') then
      raise exception 'Only orders in Frozen, Incomplete, or Support queues can be resumed to Active Queue';
    end if;

    v_next_bucket := 'active';
    v_next_entered := now();
    v_next_status := coalesce(
      nullif(trim(coalesce(p_resume_to_status, '')), ''),
      case
        when v_shp.email_verification_status <> 'verified_successfully' then 'awaiting_account_email'
        when v_shp.active_code_round >= 1 then 'awaiting_verification_code'
        else 'queued_for_shipping'
      end
    );
    if v_next_status not in ('queued_for_shipping', 'awaiting_account_email', 'awaiting_verification_code', 'topup_in_progress') then
      raise exception 'Invalid resume target shipping status';
    end if;
    v_transition_type := case v_prev_bucket
      when 'frozen' then 'resumed_from_frozen'
      when 'incomplete' then 'resumed_from_incomplete'
      else 'resumed_from_support'
    end;
    v_clear_lock := true;
  else
    raise exception 'Unsupported shipping queue action';
  end if;

  update public.shipping_orders
  set queue_bucket = v_next_bucket,
      queue_entered_at = v_next_entered,
      queue_pass_count = v_next_pass_count,
      queue_pass_status = v_next_pass_status,
      status = v_next_status,
      assigned_employee_id = case when v_clear_lock then null else assigned_employee_id end,
      employee_lock_expires_at = case when v_clear_lock then null else employee_lock_expires_at end,
      staff_internal_note = case when v_clean_note <> '' then v_clean_note else staff_internal_note end,
      handled_by = v_staff.id
  where id = v_shp.id;

  insert into public.shipping_queue_transitions (
    shipping_order_id, transition_type, from_bucket, to_bucket,
    previous_queue_entered_at, new_queue_entered_at, processed_by, reason
  )
  values (
    v_shp.id, v_transition_type, v_prev_bucket, v_next_bucket,
    v_prev_entered, v_next_entered, v_staff.id, v_clean_note
  );

  perform public.write_system_audit(
    'shipping_order', v_shp.id, v_staff.id, v_staff.role, v_actor_name,
    v_transition_type, v_prev_status, v_next_status, v_clean_note,
    jsonb_build_object(
      'from_bucket', v_prev_bucket, 'to_bucket', v_next_bucket,
      'daily_order_date', v_shp.daily_order_date, 'daily_order_number', v_shp.daily_order_number
    )
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, v_transition_type);

  return jsonb_build_object(
    'shipping_order_id', v_shp.id,
    'daily_order_date', v_shp.daily_order_date,
    'daily_order_number', v_shp.daily_order_number,
    'queue_bucket', v_next_bucket,
    'status', v_next_status,
    'queue_entered_at', v_next_entered
  );
end;
$$;

revoke all on function public.staff_manage_shipping_queue(text, text, text, text) from public, anon, authenticated;
grant execute on function public.staff_manage_shipping_queue(text, text, text, text) to authenticated;

-- 6I. Explicit Employee Top-Up Completion
create or replace function public.staff_complete_shipping_order(
  p_shipping_order_id text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp public.shipping_orders;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  if v_staff.role <> 'admin' and not public.staff_has_capability(v_staff.staff_permissions, 'shipping') then
    raise exception 'Shipping completion permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  if not found then raise exception 'Shipping order not found'; end if;

  if v_shp.queue_bucket <> 'active' or v_shp.status <> 'topup_in_progress' then
    raise exception 'Order can only be completed after code verification while in topup_in_progress';
  end if;

  update public.shipping_orders
  set status = 'completed',
      queue_bucket = 'closed',
      completed_at = now(),
      handled_by = v_staff.id,
      assigned_employee_id = coalesce(assigned_employee_id, v_staff.id),
      staff_internal_note = case when v_clean_note <> '' then v_clean_note else staff_internal_note end
  where id = v_shp.id;

  insert into public.shipping_queue_transitions (
    shipping_order_id, transition_type, from_bucket, to_bucket,
    previous_queue_entered_at, new_queue_entered_at, processed_by, reason
  )
  values (v_shp.id, 'closed', v_shp.queue_bucket, 'closed', v_shp.queue_entered_at, v_shp.queue_entered_at, v_staff.id, 'Completed top-up');

  perform public.write_system_audit(
    'shipping_order', v_shp.id, v_staff.id, v_staff.role, v_actor_name,
    'shp_completed', 'topup_in_progress', 'completed', v_clean_note, '{}'::jsonb
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'shp_completed');

  return jsonb_build_object('shipping_order_id', v_shp.id, 'status', 'completed');
end;
$$;

revoke all on function public.staff_complete_shipping_order(text, text) from public, anon, authenticated;
grant execute on function public.staff_complete_shipping_order(text, text) to authenticated;

-- 6J. Two-Permission Refund Review vs. Financial Confirmation (Canonical Lock Order: SHP -> RFD)
create or replace function public.staff_review_refund(
  p_refund_id text,
  p_action text, -- 'approve_for_manual_payout' | 'admin_override_mismatch_approve' | 'reject'
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_rfd public.refund_requests;
  v_is_admin boolean;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_prev_status text;
  v_next_status text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'refund_review') then
    raise exception 'Refund review permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  select * into v_rfd from public.refund_requests where id = p_refund_id for update;
  if not found then raise exception 'Refund request not found'; end if;
  if v_rfd.status not in ('pending_review', 'escalated_mismatch_review') then
    raise exception 'Refund request is no longer awaiting review';
  end if;

  v_prev_status := v_rfd.status;

  if p_action in ('approve_for_manual_payout', 'admin_override_mismatch_approve') then
    if v_rfd.verified_original_sender_raw is null or v_rfd.verified_original_sender_norm is null then
      raise exception 'Original sender number is not independently verified yet; verify actual payment sender before refund approval';
    end if;

    if p_action = 'approve_for_manual_payout' then
      if v_rfd.phone_match_status <> 'matched' or v_rfd.status = 'escalated_mismatch_review' then
        raise exception 'Phone mismatch stopped normal refund processing; requires Admin mismatch override or verified-sender correction';
      end if;
    else
      if not v_is_admin then
        raise exception 'Only Administrator may override a sender phone mismatch escalation';
      end if;
      if char_length(v_clean_note) < 5 then
        raise exception 'Administrator override requires a detailed review reason';
      end if;
    end if;
    v_next_status := 'approved_for_manual_payout';

  elsif p_action = 'reject' then
    if v_clean_note = '' then raise exception 'Rejection reason is required'; end if;
    v_next_status := 'rejected';
  else
    raise exception 'Unsupported refund review action';
  end if;

  update public.refund_requests
  set status = v_next_status,
      reviewed_by = v_staff.id,
      reviewed_at = now(),
      review_note = v_clean_note
  where id = v_rfd.id;

  perform public.write_system_audit(
    'refund_request', v_rfd.id, v_staff.id, v_staff.role, v_actor_name,
    p_action, v_prev_status, v_next_status, v_clean_note,
    jsonb_build_object('phone_match_status', v_rfd.phone_match_status, 'verified_destination', v_rfd.verified_original_sender_raw)
  );
  perform public.emit_order_sync_signal('refund', v_rfd.id, p_action);

  return jsonb_build_object(
    'refund_id', v_rfd.id,
    'status', v_next_status,
    'payout_destination_only', v_rfd.verified_original_sender_raw
  );
end;
$$;

revoke all on function public.staff_review_refund(text, text, text) from public, anon, authenticated;
grant execute on function public.staff_review_refund(text, text, text) to authenticated;

create or replace function public.staff_confirm_refund_payout(
  p_refund_id text,
  p_action text, -- 'confirm_completed' | 'mark_failed'
  p_payout_reference text default '',
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp_id text;
  v_rfd public.refund_requests;
  v_is_admin boolean;
  v_clean_ref text := left(trim(coalesce(p_payout_reference, '')), 120);
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_next_status text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'refund_confirm') then
    raise exception 'Separate refund confirmation permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  -- Read shipping_order_id first without locking, then enforce Canonical Lock Order: shipping_orders -> refund_requests
  select shipping_order_id into v_shp_id from public.refund_requests where id = p_refund_id;
  if not found then raise exception 'Refund request not found'; end if;

  if v_shp_id is not null then
    perform 1 from public.shipping_orders where id = v_shp_id for update;
  end if;

  select * into v_rfd from public.refund_requests where id = p_refund_id for update;
  if not found then raise exception 'Refund request not found'; end if;

  if v_rfd.status <> 'approved_for_manual_payout' then
    raise exception 'Refund must pass review before payout confirmation';
  end if;
  if v_rfd.verified_original_sender_raw is null or v_rfd.verified_original_sender_norm is null then
    raise exception 'Cannot confirm payout without an independently verified original sender phone number';
  end if;

  if not v_is_admin and v_rfd.reviewed_by = v_staff.id then
    raise exception 'Dual-control rule: the employee who reviewed a refund cannot confirm its manual payout';
  end if;

  if p_action = 'confirm_completed' then
    if v_clean_ref = '' then
      raise exception 'Manual wallet transfer reference is required to confirm refund payout';
    end if;
    v_next_status := 'refund_confirmed_completed';
  elsif p_action = 'mark_failed' then
    v_next_status := 'refund_failed';
  else
    raise exception 'Unsupported refund confirmation action';
  end if;

  update public.refund_requests
  set status = v_next_status,
      confirmed_by = v_staff.id,
      confirmed_at = now(),
      payout_reference = v_clean_ref,
      confirmation_note = v_clean_note
  where id = v_rfd.id;

  if v_rfd.shipping_order_id is not null and v_next_status = 'refund_confirmed_completed' then
    update public.shipping_orders
    set status = 'refunded', queue_bucket = 'closed'
    where id = v_rfd.shipping_order_id;
  end if;

  perform public.write_system_audit(
    'refund_request', v_rfd.id, v_staff.id, v_staff.role, v_actor_name,
    p_action, 'approved_for_manual_payout', v_next_status, v_clean_note,
    jsonb_build_object('payout_reference', v_clean_ref, 'verified_destination', v_rfd.verified_original_sender_raw)
  );
  perform public.emit_order_sync_signal('refund', v_rfd.id, p_action);

  return jsonb_build_object(
    'refund_id', v_rfd.id,
    'status', v_next_status,
    'paid_to_verified_original_sender', v_rfd.verified_original_sender_raw
  );
end;
$$;

revoke all on function public.staff_confirm_refund_payout(text, text, text, text) from public, anon, authenticated;
grant execute on function public.staff_confirm_refund_payout(text, text, text, text) to authenticated;

-- 6K. Support Employee Workspace RPC
create or replace function public.staff_process_support_ticket(
  p_ticket_id text,
  p_action text, -- 'claim' | 'reply_customer' | 'internal_note' | 'set_status' | 'resolve' | 'close'
  p_message text default null,
  p_status text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_ticket public.support_tickets;
  v_is_admin boolean;
  v_clean_msg text := left(trim(coalesce(p_message, '')), 4000);
  v_actor_name text;
  v_prev_status text;
  v_next_status text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'support') then
    raise exception 'Customer support permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  select * into v_ticket from public.support_tickets where id = p_ticket_id for update;
  if not found then raise exception 'Support ticket not found'; end if;

  v_prev_status := v_ticket.status;
  v_next_status := v_prev_status;

  if p_action = 'claim' then
    v_next_status := case when v_prev_status = 'queued' then 'assigned' else v_prev_status end;
    update public.support_tickets
    set assigned_support_id = v_staff.id, status = v_next_status
    where id = v_ticket.id;

  elsif p_action in ('reply_customer', 'internal_note') then
    if v_clean_msg = '' then raise exception 'Message body is required'; end if;
    insert into public.support_messages (
      ticket_id, sender_type, sender_user_id, sender_display_name, is_internal_note, body
    )
    values (
      v_ticket.id,
      case when v_is_admin then 'admin' else 'support_staff' end,
      v_staff.id,
      v_actor_name,
      (p_action = 'internal_note'),
      v_clean_msg
    );
    if p_action = 'reply_customer' and v_prev_status in ('queued', 'assigned') then
      v_next_status := 'waiting_on_customer';
      update public.support_tickets
      set status = v_next_status, assigned_support_id = coalesce(assigned_support_id, v_staff.id)
      where id = v_ticket.id;
    end if;

  elsif p_action = 'set_status' then
    if p_status not in ('assigned', 'waiting_on_customer', 'waiting_on_internal_team', 'resolved', 'closed') then
      raise exception 'Invalid support status';
    end if;
    v_next_status := p_status;
    update public.support_tickets
    set status = v_next_status,
        resolved_by = case when v_next_status in ('resolved', 'closed') then v_staff.id else resolved_by end,
        resolved_at = case when v_next_status in ('resolved', 'closed') then now() else resolved_at end
    where id = v_ticket.id;

  elsif p_action in ('resolve', 'close') then
    v_next_status := case when p_action = 'resolve' then 'resolved' else 'closed' end;
    update public.support_tickets
    set status = v_next_status, resolved_by = v_staff.id, resolved_at = now()
    where id = v_ticket.id;
  else
    raise exception 'Unsupported support ticket action';
  end if;

  perform public.write_system_audit(
    'support_ticket', v_ticket.id, v_staff.id, v_staff.role, v_actor_name,
    p_action, v_prev_status, v_next_status, left(v_clean_msg, 200), '{}'::jsonb
  );
  perform public.emit_order_sync_signal('support', v_ticket.id, p_action);

  return jsonb_build_object('ticket_id', v_ticket.id, 'status', v_next_status);
end;
$$;

revoke all on function public.staff_process_support_ticket(text, text, text, text) from public, anon, authenticated;
grant execute on function public.staff_process_support_ticket(text, text, text, text) to authenticated;

-- 6L. Permission-Scoped Staff Listing, Detail & Audit Queries
create or replace function public.staff_list_payment_requests(
  p_status text default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_is_admin boolean;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'payment') then
    raise exception 'Payment verification permission required';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'legacy_store_order_id', p.legacy_store_order_id,
    'product_name', p.product_name,
    'product_type', p.product_type,
    'platform', p.platform,
    'expected_price', p.expected_price,
    'wallet_id', p.wallet_id,
    'wallet_name', p.wallet_name,
    'receiving_number', p.receiving_number,
    'sender_phone_raw', p.sender_phone_raw,
    'verified_sender_phone_raw', p.verified_sender_phone_raw,
    'verified_sender_source', p.verified_sender_source,
    'transfer_reference', p.transfer_reference,
    'customer_note', p.customer_note,
    'status', p.status,
    'rejection_reason', p.rejection_reason,
    'verified_at', p.verified_at,
    'created_at', p.created_at
  ) order by p.created_at asc), '[]'::jsonb)
  into v_rows
  from (
    select *
    from public.payment_verification_requests
    where (p_status is null or status = p_status)
    order by created_at asc
    limit greatest(1, least(coalesce(p_limit, 100), 300))
  ) p;

  return v_rows;
end;
$$;

revoke all on function public.staff_list_payment_requests(text, integer) from public, anon, authenticated;
grant execute on function public.staff_list_payment_requests(text, integer) to authenticated;

create or replace function public.staff_list_shipping_queue(
  p_bucket text default 'active',
  p_limit integer default 150
)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_is_admin boolean;
  v_can_ship boolean;
  v_can_email boolean;
  v_can_code boolean;
  v_can_unassigned boolean;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  v_can_ship := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'shipping');
  v_can_email := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'email');
  v_can_code := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'code');
  v_can_unassigned := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'unassigned');

  if not (v_can_ship or v_can_email or v_can_code) then
    raise exception 'Shipping, email, or code verification permission required';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'payment_request_id', q.payment_request_id,
    'daily_order_date', q.daily_order_date,
    'daily_order_number', q.daily_order_number,
    'queue_bucket', q.queue_bucket,
    'queue_position', q.queue_position,
    'queue_pass_count', q.queue_pass_count,
    'queue_pass_status', q.queue_pass_status,
    'status', q.status,
    'product_name', q.product_name,
    'platform', q.platform,
    'expected_price', q.expected_price,
    'email_verification_status', q.email_verification_status,
    'active_code_round', q.active_code_round,
    'total_code_attempts_used', q.total_code_attempts_used,
    'assigned_employee_id', q.assigned_employee_id,
    'correction_phase', q.correction_phase,
    'correction_phase_expires_at', q.correction_phase_expires_at,
    'timer_expired_flag', q.timer_expired_flag,
    'queue_entered_at', q.queue_entered_at,
    'created_at', q.created_at
  ) order by q.queue_entered_at asc, q.created_at asc), '[]'::jsonb)
  into v_rows
  from (
    select
      s.*,
      prq.product_name,
      prq.platform,
      prq.expected_price,
      case when s.queue_bucket = 'active'
        then row_number() over (partition by s.queue_bucket order by s.queue_entered_at asc, s.created_at asc, s.id asc)
        else null
      end as queue_position
    from public.shipping_orders s
    join public.payment_verification_requests prq on prq.id = s.payment_request_id
    where (p_bucket is null or s.queue_bucket = p_bucket)
      and (
        v_is_admin
        or s.assigned_employee_id = v_staff.id
        or (s.assigned_employee_id is null and v_can_unassigned)
      )
    order by s.queue_entered_at asc, s.created_at asc
    limit greatest(1, least(coalesce(p_limit, 150), 300))
  ) q;

  return v_rows;
end;
$$;

revoke all on function public.staff_list_shipping_queue(text, integer) from public, anon, authenticated;
grant execute on function public.staff_list_shipping_queue(text, integer) to authenticated;

create or replace function public.staff_get_shipping_order_detail(p_shipping_order_id text)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp public.shipping_orders;
  v_prq public.payment_verification_requests;
  v_is_admin boolean;
  v_can_code boolean;
  v_can_email boolean;
  v_can_ship boolean;
  v_can_pay boolean;
  v_can_unassigned boolean;
  v_attempts jsonb := '[]'::jsonb;
  v_queue_pos bigint;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  v_can_unassigned := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'unassigned');
  v_can_code := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'code');
  v_can_email := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'email');
  v_can_ship := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'shipping');
  v_can_pay := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'payment');

  select * into v_shp from public.shipping_orders where id = p_shipping_order_id;
  if not found then return null; end if;

  if not v_is_admin then
    if v_shp.assigned_employee_id is not null and v_shp.assigned_employee_id <> v_staff.id and not v_can_unassigned then
      raise exception 'You do not have permission to view this assigned order';
    end if;
    if v_shp.assigned_employee_id is null and not v_can_unassigned then
      raise exception 'You do not have permission to view unassigned orders';
    end if;
  end if;

  select * into v_prq from public.payment_verification_requests where id = v_shp.payment_request_id;

  if v_shp.queue_bucket = 'active' then
    select q.pos into v_queue_pos
    from (
      select s.id, row_number() over (order by s.queue_entered_at asc, s.created_at asc, s.id asc) as pos
      from public.shipping_orders s where s.queue_bucket = 'active'
    ) q
    where q.id = v_shp.id;
  end if;

  if v_can_code then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id,
      'global_attempt_number', a.global_attempt_number,
      'attempt_number_in_round', a.attempt_number_in_round,
      'submitted_code', a.submitted_code,
      'verification_result', a.verification_result,
      'reviewed_at', a.reviewed_at,
      'submitted_at', a.submitted_at
    ) order by a.global_attempt_number desc), '[]'::jsonb)
    into v_attempts
    from public.shipping_code_attempts a
    where a.shipping_order_id = v_shp.id;
  end if;

  return jsonb_build_object(
    'shipping_order', jsonb_build_object(
      'id', v_shp.id,
      'payment_request_id', v_shp.payment_request_id,
      'daily_order_date', v_shp.daily_order_date,
      'daily_order_number', v_shp.daily_order_number,
      'queue_bucket', v_shp.queue_bucket,
      'queue_position', v_queue_pos,
      'status', v_shp.status,
      'customer_email', case when (v_can_email or v_can_code or v_can_ship) then v_shp.customer_email else null end,
      'player_id', case when (v_can_email or v_can_code or v_can_ship) then v_shp.player_id else null end,
      'email_verification_status', v_shp.email_verification_status,
      'active_code_round', v_shp.active_code_round,
      'total_code_attempts_used', v_shp.total_code_attempts_used,
      'assigned_employee_id', v_shp.assigned_employee_id,
      'correction_phase', v_shp.correction_phase,
      'correction_phase_expires_at', v_shp.correction_phase_expires_at,
      'timer_expired_flag', v_shp.timer_expired_flag,
      'staff_internal_note', v_shp.staff_internal_note
    ),
    'payment_summary', jsonb_build_object(
      'product_name', v_prq.product_name,
      'expected_price', v_prq.expected_price,
      'wallet_name', v_prq.wallet_name,
      'verified_sender_phone_raw', case when v_can_pay then v_prq.verified_sender_phone_raw else null end,
      'verified_sender_source', v_prq.verified_sender_source
    ),
    'code_attempts', v_attempts
  );
end;
$$;

revoke all on function public.staff_get_shipping_order_detail(text) from public, anon, authenticated;
grant execute on function public.staff_get_shipping_order_detail(text) to authenticated;

create or replace function public.staff_list_refund_requests(
  p_status text default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_is_admin boolean;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin
     and not public.staff_has_capability(v_staff.staff_permissions, 'refund_review')
     and not public.staff_has_capability(v_staff.staff_permissions, 'refund_confirm') then
    raise exception 'Refund review or confirmation permission required';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'payment_request_id', r.payment_request_id,
    'shipping_order_id', r.shipping_order_id,
    'verified_original_sender_raw', r.verified_original_sender_raw,
    'claimed_sender_phone_raw', r.claimed_sender_phone_raw,
    'phone_match_status', r.phone_match_status,
    'refund_amount', r.refund_amount,
    'source_trigger', r.source_trigger,
    'customer_reason', r.customer_reason,
    'status', r.status,
    'reviewed_by', r.reviewed_by,
    'reviewed_at', r.reviewed_at,
    'confirmed_by', r.confirmed_by,
    'confirmed_at', r.confirmed_at,
    'payout_reference', r.payout_reference,
    'created_at', r.created_at
  ) order by r.created_at asc), '[]'::jsonb)
  into v_rows
  from (
    select *
    from public.refund_requests
    where (p_status is null or status = p_status)
    order by created_at asc
    limit greatest(1, least(coalesce(p_limit, 100), 300))
  ) r;

  return v_rows;
end;
$$;

revoke all on function public.staff_list_refund_requests(text, integer) from public, anon, authenticated;
grant execute on function public.staff_list_refund_requests(text, integer) to authenticated;

create or replace function public.staff_list_support_tickets(
  p_status text default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_is_admin boolean;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'support') then
    raise exception 'Customer support permission required';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', st.id,
    'payment_request_id', st.payment_request_id,
    'shipping_order_id', st.shipping_order_id,
    'refund_request_id', st.refund_request_id,
    'source_context', st.source_context,
    'subject', st.subject,
    'status', st.status,
    'priority', st.priority,
    'assigned_support_id', st.assigned_support_id,
    'queue_entered_at', st.queue_entered_at,
    'created_at', st.created_at,
    'updated_at', st.updated_at
  ) order by st.queue_entered_at asc), '[]'::jsonb)
  into v_rows
  from (
    select *
    from public.support_tickets
    where (p_status is null or status = p_status)
    order by queue_entered_at asc
    limit greatest(1, least(coalesce(p_limit, 100), 300))
  ) st;

  return v_rows;
end;
$$;

revoke all on function public.staff_list_support_tickets(text, integer) from public, anon, authenticated;
grant execute on function public.staff_list_support_tickets(text, integer) to authenticated;

create or replace function public.staff_get_support_ticket_detail(p_ticket_id text)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_ticket public.support_tickets;
  v_msgs jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  if v_staff.role <> 'admin' and not public.staff_has_capability(v_staff.staff_permissions, 'support') then
    raise exception 'Customer support permission required';
  end if;

  select * into v_ticket from public.support_tickets where id = p_ticket_id;
  if not found then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'sender_type', m.sender_type,
    'sender_user_id', m.sender_user_id,
    'sender_display_name', m.sender_display_name,
    'is_internal_note', m.is_internal_note,
    'body', m.body,
    'created_at', m.created_at
  ) order by m.created_at asc), '[]'::jsonb)
  into v_msgs
  from public.support_messages m
  where m.ticket_id = v_ticket.id;

  return jsonb_build_object(
    'ticket', to_jsonb(v_ticket),
    'messages', v_msgs
  );
end;
$$;

revoke all on function public.staff_get_support_ticket_detail(text) from public, anon, authenticated;
grant execute on function public.staff_get_support_ticket_detail(text) to authenticated;

create or replace function public.admin_list_system_audit_logs(
  p_entity_type text default null,
  p_entity_id text default null,
  p_limit integer default 100
)
returns setof public.system_audit_logs
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_staff public.profiles;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  if v_staff.role <> 'admin' and not public.staff_has_capability(v_staff.staff_permissions, 'audit_logs') then
    raise exception 'Audit-log permission required';
  end if;

  return query
  select *
  from public.system_audit_logs
  where (p_entity_type is null or entity_type = p_entity_type)
    and (p_entity_id is null or entity_id = p_entity_id)
  order by created_at desc
  limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

revoke all on function public.admin_list_system_audit_logs(text, text, integer) from public, anon, authenticated;
grant execute on function public.admin_list_system_audit_logs(text, text, integer) to authenticated;

-- ============================================================================
-- 7. NON-DESTRUCTIVE IDEMPOTENT BACKFILL FROM LEGACY 010 STORE ORDERS
--    SECURITY RULE: Never copy legacy customer-submitted store_orders.sender_phone
--    into verified_sender_phone_* or verified_original_sender_*.
-- ============================================================================
do $$
declare
  v_row record;
  v_eat_date date;
  v_daily_num integer;
  v_prq_id text;
  v_shp_id text;
  v_rfd_id text;
  v_prq_status text;
  v_shp_status text;
  v_queue_bucket text;
  v_norm_sender text;
  v_norm_refund text;
begin
  for v_row in
    select * from public.store_orders order by created_at asc, id asc
  loop
    v_prq_id := 'PRQ-' || substr(v_row.id, 5);
    v_norm_sender := public.normalize_somplay_phone(v_row.sender_phone);

    v_prq_status := case
      when v_row.status = 'verifying_payment' then 'pending_verification'
      when v_row.status = 'payment_not_verified' then 'rejected'
      else 'approved'
    end;

    -- Always leave verified_sender_phone_* NULL for pre-011 orders; customer-entered
    -- sender_phone goes ONLY into sender_phone_raw / sender_phone_normalized.
    insert into public.payment_verification_requests (
      id, legacy_store_order_id, customer_user_id, product_id, product_name, product_type,
      product_image_url, platform, expected_price, wallet_id, wallet_name, receiving_number,
      sender_phone_raw, sender_phone_normalized,
      verified_sender_phone_raw, verified_sender_phone_normalized,
      verified_sender_source, verified_sender_locked_at,
      status, verified_by, verified_at, created_at, updated_at
    )
    values (
      v_prq_id, v_row.id, v_row.customer_user_id, v_row.product_id, v_row.product_name, v_row.product_type,
      v_row.product_image_url, v_row.platform, v_row.expected_price, v_row.wallet_id, v_row.wallet_name, v_row.receiving_number,
      v_row.sender_phone, v_norm_sender,
      null, null,
      case when v_prq_status = 'approved' then 'legacy_unverified' else 'unverified' end,
      null,
      v_prq_status, v_row.handled_by,
      case when v_prq_status <> 'pending_verification' then v_row.updated_at else null end,
      v_row.created_at, v_row.updated_at
    )
    on conflict (legacy_store_order_id) do nothing;

    if v_prq_status = 'approved' and not exists (
      select 1 from public.shipping_orders where payment_request_id = v_prq_id
    ) then
      v_eat_date := (v_row.created_at at time zone 'Africa/Mogadishu')::date;

      insert into public.daily_order_counters (counter_date, last_number)
      values (v_eat_date, 1)
      on conflict (counter_date) do update
        set last_number = public.daily_order_counters.last_number + 1,
            updated_at = now()
      returning last_number into v_daily_num;

      v_shp_id := 'SHP-' || substr(v_row.id, 5);
      v_queue_bucket := case
        when v_row.status in ('completed', 'refund_completed') then 'closed'
        else 'active'
      end;
      v_shp_status := case v_row.status
        when 'payment_confirmed' then 'awaiting_account_email'
        when 'awaiting_code' then 'awaiting_verification_code'
        when 'verifying_code' then 'verifying_code'
        when 'code_not_verified' then 'code_not_verified'
        when 'processing' then 'topup_in_progress'
        when 'completed' then 'completed'
        when 'refund_requested' then 'refund_pending'
        when 'refund_not_completed' then 'refund_pending'
        when 'refund_completed' then 'refunded'
        else 'queued_for_shipping'
      end;

      insert into public.shipping_orders (
        id, payment_request_id, legacy_store_order_id, customer_user_id,
        daily_order_date, daily_order_number, queue_bucket, queue_entered_at,
        status, customer_email, player_id,
        email_verification_status, assigned_employee_id, handled_by,
        staff_internal_note, completed_at, created_at, updated_at
      )
      values (
        v_shp_id, v_prq_id, v_row.id, v_row.customer_user_id,
        v_eat_date, v_daily_num, v_queue_bucket, v_row.created_at,
        v_shp_status, v_row.customer_email, v_row.player_id,
        case when v_row.customer_email is not null then 'verified_successfully' else 'not_submitted' end,
        v_row.assigned_to, v_row.handled_by,
        v_row.staff_note, v_row.completed_at, v_row.created_at, v_row.updated_at
      )
      on conflict (payment_request_id) do nothing;

      if v_row.status in ('refund_requested', 'refund_completed', 'refund_not_completed') then
        v_rfd_id := 'RFD-' || substr(v_row.id, 5);
        v_norm_refund := public.normalize_somplay_phone(coalesce(v_row.refund_phone, v_row.sender_phone));
        -- NEVER treat legacy customer sender_phone as verified_original_sender_*:
        -- Unfinished legacy refund_requested rows enter escalated_mismatch_review until an
        -- employee independently verifies the original sender phone via staff_verify_legacy_prq_sender_phone.
        insert into public.refund_requests (
          id, payment_request_id, shipping_order_id, requested_by_user_id,
          verified_original_sender_raw, verified_original_sender_norm,
          claimed_sender_phone_raw, claimed_sender_phone_norm,
          phone_match_status, refund_amount, source_trigger, status,
          reviewed_by, confirmed_by, confirmed_at, created_at, updated_at
        )
        values (
          v_rfd_id, v_prq_id, v_shp_id, v_row.customer_user_id,
          null, null,
          coalesce(v_row.refund_phone, v_row.sender_phone), v_norm_refund,
          'unverified_original_sender',
          v_row.expected_price, 'legacy_010_backfill',
          case v_row.status
            when 'refund_completed' then 'refund_confirmed_completed'
            when 'refund_not_completed' then 'refund_failed'
            else 'escalated_mismatch_review'
          end,
          v_row.handled_by,
          case when v_row.status = 'refund_completed' then v_row.handled_by else null end,
          case when v_row.status = 'refund_completed' then v_row.updated_at else null end,
          v_row.created_at, v_row.updated_at
        )
        on conflict (id) do nothing;
      end if;
    end if;
  end loop;

  -- Hash legacy store_order_tokens into order_access_tokens without touching store_order_tokens
  insert into public.order_access_tokens (access_token_hash, payment_request_id, shipping_order_id, created_at)
  select
    pg_catalog.sha256(convert_to(t.access_token::text, 'UTF8')),
    prq.id,
    shp.id,
    t.created_at
  from public.store_order_tokens t
  join public.payment_verification_requests prq on prq.legacy_store_order_id = t.order_id
  left join public.shipping_orders shp on shp.payment_request_id = prq.id
  on conflict (payment_request_id) do nothing;

  -- Preserve historical audit timeline into system_audit_logs once
  insert into public.system_audit_logs (
    id, entity_type, entity_id, actor_id, actor_role, actor_name,
    action, previous_status, new_status, reason_note, metadata, created_at
  )
  select
    e.id,
    'payment_request',
    'PRQ-' || substr(e.order_id, 5),
    e.actor_id,
    e.actor_role,
    e.actor_name,
    'legacy_' || e.action,
    e.from_status,
    e.to_status,
    e.note,
    jsonb_build_object('legacy_store_order_id', e.order_id),
    e.created_at
  from public.store_order_events e
  on conflict (id) do nothing;
end
$$;

-- ============================================================================
-- 8. REALTIME PUBLICATION (ZERO-PII SIGNALS ONLY; SENSITIVE TABLES EXCLUDED)
-- ============================================================================
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'order_sync_signals'
  ) then
    alter publication supabase_realtime add table public.order_sync_signals;
  end if;
end
$$;

commit;
