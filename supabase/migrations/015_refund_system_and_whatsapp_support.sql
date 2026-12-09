-- ============================================================================
-- SOMPLAY MIGRATION 015: Strict Verified-Sender Refund System & WhatsApp URL
-- ============================================================================
-- Prerequisites: Migrations 001-013 already applied.
-- Rules & Guarantees:
--   - Preserves all existing store_settings, products, orders, payments, and
--     unexported Migration 012 functions without overwriting them.
--   - Customer NEVER submits or edits any phone number during a refund.
--   - Customer refund destination is ALWAYS extracted automatically from the
--     approved payment's payment_verification_requests.verified_sender_phone_*
--     (locked at payment verification).
--   - Refund eligibility enforced in PostgreSQL RPCs: strictly Case A
--     (email failure or latest code round failure) or Case B (missed queue
--     turn before verification succeeds), after payment approval only.
--   - At most one refund request per order (idempotent while pending).
--   - On refund creation, closes shipping_orders ('refund_pending', 'closed')
--     and open shipping_code_rounds, blocking any completion or requeue.
--   - Admin-only refund completion/rejection; completion requires verified
--     original sender phone and records Admin ID + timestamp.
--   - Atomic queue-number reassignment with unified advisory lock.
-- ============================================================================

begin;

-- ============================================================================
-- 1. STORE SETTINGS: WHATSAPP SUPPORT URL BACKFILL & VALIDATION TRIGGER
--    (Preserves live 012/013 get_public_store_settings / admin_*_store_settings)
-- ============================================================================
update public.store_settings
set store_settings = jsonb_set(
  coalesce(store_settings, '{}'::jsonb),
  '{whatsapp_support_url}',
  to_jsonb('https://wa.me/message/X4WU6UTJLK2ID1'::text),
  true
)
where id = 'default'
  and nullif(trim(coalesce(store_settings ->> 'whatsapp_support_url', '')), '') is null;

create or replace function public.validate_store_settings_whatsapp_url()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_store jsonb;
  v_url text;
begin
  v_store := case
    when new.store_settings is not null and jsonb_typeof(new.store_settings) = 'object'
      then new.store_settings
    else '{}'::jsonb
  end;

  v_url := trim(coalesce(v_store ->> 'whatsapp_support_url', ''));
  if v_url = '' then
    v_url := 'https://wa.me/message/X4WU6UTJLK2ID1';
  elsif char_length(v_url) > 500
     or v_url !~* '^https://(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|web\.whatsapp\.com)(/|\?|$)' then
    raise exception 'Customer Support WhatsApp Link must be a valid https:// WhatsApp URL (e.g. https://wa.me/message/...)';
  end if;

  new.store_settings := v_store || jsonb_build_object('whatsapp_support_url', v_url);
  return new;
end;
$$;

revoke all on function public.validate_store_settings_whatsapp_url() from public, anon, authenticated;

drop trigger if exists trg_store_settings_whatsapp_url on public.store_settings;
create trigger trg_store_settings_whatsapp_url
  before insert or update on public.store_settings
  for each row execute function public.validate_store_settings_whatsapp_url();

-- ============================================================================
-- 2. SHIPPING & REFUND SCHEMA CONSTRAINTS & INDEXES (IDEMPOTENT)
-- ============================================================================
do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.shipping_orders'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%queued_for_shipping%'
      and pg_get_constraintdef(oid) ilike '%refund_pending%'
  loop
    execute format('alter table public.shipping_orders drop constraint %I', r.conname);
  end loop;

  alter table public.shipping_orders
    add constraint shipping_orders_status_check check (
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
        'refunded',
        'refund_rejected'
      )
    );
end $$;

do $$
declare
  r record;
begin
  for r in
    select conname
    from pg_constraint
    where conrelid = 'public.refund_requests'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%customer_after_payment%'
  loop
    execute format('alter table public.refund_requests drop constraint %I', r.conname);
  end loop;

  alter table public.refund_requests
    add constraint refund_requests_source_trigger_check check (
      source_trigger in (
        'customer_after_payment',
        'customer_after_second_queue_pass',
        'customer_verification_failed',
        'customer_queue_passed',
        'employee_escalation',
        'support_escalation',
        'legacy_010_backfill'
      )
    );
end $$;

create index if not exists idx_rfd_prq_created
  on public.refund_requests (payment_request_id, created_at desc);

-- ============================================================================
-- 3. CUSTOMER BUNDLE & LIVE SYNC STATE
-- ============================================================================
create or replace function public.get_customer_order_bundle(
  p_order_ref text,
  p_access_token uuid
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
    update public.shipping_orders
    set customer_last_seen_at = now()
    where id = v_shp.id;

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

    -- Safe round counters ONLY (NEVER return submitted_code)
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
      'has_failed_attempt', exists (
        select 1 from public.shipping_code_attempts a
        where a.round_id = r.id and a.verification_result in ('not_verified', 'rejected_expired')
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
    'verified_original_sender_raw', coalesce(rf.verified_original_sender_raw, v_prq.verified_sender_phone_raw, ''),
    'refund_amount', rf.refund_amount,
    'source_trigger', rf.source_trigger,
    'review_note', coalesce(rf.review_note, ''),
    'confirmation_note', coalesce(rf.confirmation_note, ''),
    'payout_reference', case when rf.status = 'refund_confirmed_completed' then rf.payout_reference else '' end,
    'created_at', rf.created_at,
    'reviewed_at', rf.reviewed_at,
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

create or replace function public.get_customer_order_sync_state(
  p_order_ref text,
  p_access_token uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_prq_id text;
  v_prq public.payment_verification_requests;
  v_shp public.shipping_orders;
  v_queue_pos bigint;
  v_latest_refund_status text;
  v_latest_refund_updated timestamptz;
  v_latest_support_updated timestamptz;
  v_last_signal_at timestamptz;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_order_ref, p_access_token);
  if v_prq_id is null then
    return null;
  end if;

  select * into v_prq from public.payment_verification_requests where id = v_prq_id;
  select * into v_shp from public.shipping_orders where payment_request_id = v_prq_id;

  if v_shp.id is not null and v_shp.queue_bucket = 'active' then
    select q.pos into v_queue_pos
    from (
      select s.id, row_number() over (order by s.queue_entered_at asc, s.created_at asc, s.id asc) as pos
      from public.shipping_orders s
      where s.queue_bucket = 'active'
    ) q
    where q.id = v_shp.id;
  end if;

  select rf.status, rf.updated_at
  into v_latest_refund_status, v_latest_refund_updated
  from public.refund_requests rf
  where rf.payment_request_id = v_prq.id
  order by rf.updated_at desc
  limit 1;

  select max(st.updated_at) into v_latest_support_updated
  from public.support_tickets st
  where st.payment_request_id = v_prq.id
     or (v_shp.id is not null and st.shipping_order_id = v_shp.id);

  select max(sig.created_at) into v_last_signal_at
  from public.order_sync_signals sig
  where sig.customer_visible = true
    and (
      (sig.domain = 'payment' and sig.entity_id = v_prq.id)
      or (v_shp.id is not null and sig.domain = 'shipping' and sig.entity_id = v_shp.id)
      or (
        sig.domain = 'refund'
        and exists (
          select 1
          from public.refund_requests rf
          where rf.id = sig.entity_id
            and rf.payment_request_id = v_prq.id
        )
      )
    );

  return jsonb_build_object(
    'payment_request_id', v_prq.id,
    'payment_status', v_prq.status,
    'payment_verified_at', v_prq.verified_at,
    'shipping_order_id', v_shp.id,
    'shipping_status', v_shp.status,
    'queue_bucket', v_shp.queue_bucket,
    'queue_position', v_queue_pos,
    'queue_pass_status', v_shp.queue_pass_status,
    'active_code_round', v_shp.active_code_round,
    'correction_phase', v_shp.correction_phase,
    'correction_phase_expires_at', v_shp.correction_phase_expires_at,
    'timer_expired_flag', coalesce(v_shp.timer_expired_flag, false),
    'shipping_updated_at', v_shp.updated_at,
    'latest_refund_status', v_latest_refund_status,
    'latest_refund_updated_at', v_latest_refund_updated,
    'latest_support_updated_at', v_latest_support_updated,
    'last_signal_at', v_last_signal_at
  );
end;
$$;

revoke all on function public.get_customer_order_sync_state(text, uuid) from public, anon, authenticated;
grant execute on function public.get_customer_order_sync_state(text, uuid) to anon, authenticated;

-- ============================================================================
-- 4. ATOMIC QUEUE RECOVERY (PRESERVES VERIFIED PAYMENT & ORDER IDENTITY)
-- ============================================================================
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
  v_prq public.payment_verification_requests;
  v_shp public.shipping_orders;
  v_prq_found boolean := false;
  v_shp_found boolean := false;
  v_has_refund boolean := false;
  v_has_verified_code boolean := false;
  v_prev_pass text;
  v_prev_bucket text;
  v_prev_entered timestamptz;
  v_next_entered timestamptz;
  v_next_status text;
  v_clear_timer boolean := false;
  v_now timestamptz;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_shipping_order_id, p_access_token);
  if v_prq_id is null then
    raise exception 'Shipping order not found or invalid access token';
  end if;

  -- Step 0: Unified queue-reordering advisory lock before locking order rows
  perform pg_advisory_xact_lock(hashtext('somplay_shipping_queue_reassign'));

  select * into v_prq
  from public.payment_verification_requests
  where id = v_prq_id
  for update;
  v_prq_found := found;

  if not v_prq_found or v_prq.status <> 'approved' then
    raise exception 'Verified payment is required before requesting a new queue number';
  end if;

  select * into v_shp
  from public.shipping_orders
  where payment_request_id = v_prq_id
  for update;
  v_shp_found := found;

  if not v_shp_found then
    raise exception 'Shipping order not found';
  end if;

  select exists (
    select 1
    from public.refund_requests
    where payment_request_id = v_prq.id
       or shipping_order_id = v_shp.id
  ) into v_has_refund;

  if v_has_refund then
    raise exception 'Cannot assign a new queue number because a refund request exists for this order';
  end if;

  select exists (
    select 1
    from public.shipping_code_rounds r
    where r.shipping_order_id = v_shp.id
      and r.status = 'verified_success'
  ) into v_has_verified_code;

  if v_shp.queue_bucket = 'closed'
     or v_shp.status in ('topup_in_progress', 'completed', 'refunded', 'refund_pending', 'refund_rejected')
     or v_has_verified_code then
    raise exception 'A new queue number cannot be assigned in the current order state';
  end if;

  if v_shp.queue_pass_status not in ('passed_once', 'passed_again') then
    raise exception 'A new queue number can only be requested when your queue turn has passed';
  end if;

  v_now := clock_timestamp();
  v_prev_pass := v_shp.queue_pass_status;
  v_prev_bucket := v_shp.queue_bucket;
  v_prev_entered := v_shp.queue_entered_at;

  select greatest(
    v_now,
    coalesce(max(s.queue_entered_at), v_now) + interval '1 millisecond'
  )
  into v_next_entered
  from public.shipping_orders s
  where s.queue_bucket = 'active'
    and s.id <> v_shp.id;

  if v_shp.status in ('frozen_by_staff', 'incomplete_order', 'escalated_to_support')
     or v_shp.queue_bucket <> 'active' then
    v_clear_timer := true;
    v_next_status := case
      when v_shp.email_verification_status = 'verified_successfully' then 'awaiting_verification_code'
      when v_shp.email_verification_status = 'not_verified' then 'email_not_verified'
      else 'awaiting_account_email'
    end;
  else
    v_next_status := v_shp.status;
  end if;

  update public.shipping_orders
  set queue_bucket = 'active',
      queue_entered_at = v_next_entered,
      queue_pass_status = 'resolved',
      status = v_next_status,
      assigned_employee_id = null,
      employee_lock_expires_at = null,
      correction_phase = case when v_clear_timer then 'none' else correction_phase end,
      correction_phase_started_at = case when v_clear_timer then null else correction_phase_started_at end,
      correction_phase_expires_at = case when v_clear_timer then null else correction_phase_expires_at end,
      timer_expired_flag = case when v_clear_timer then false else timer_expired_flag end,
      customer_last_seen_at = v_now,
      customer_status_note = 'New queue number assigned while keeping your verified payment.'
  where id = v_shp.id;

  insert into public.shipping_queue_transitions (
    shipping_order_id, transition_type, from_bucket, to_bucket,
    previous_queue_entered_at, new_queue_entered_at, requested_by_customer, reason
  )
  values (
    v_shp.id,
    'customer_requested_new_queue_number',
    v_prev_bucket,
    'active',
    v_prev_entered,
    v_next_entered,
    true,
    'Customer chose Get a New Queue Number after queue pass; atomically placed at end of Active Queue'
  );

  perform public.write_system_audit(
    'shipping_order',
    v_shp.id,
    auth.uid(),
    'customer',
    coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer'),
    'customer_assigned_new_queue_number',
    v_prev_pass,
    'resolved',
    'Preserved verified payment and atomically assigned next active queue position',
    jsonb_build_object('new_queue_entered_at', v_next_entered)
  );
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'new_queue_assigned');

  return public.get_customer_order_bundle(v_shp.id, p_access_token);
end;
$$;

revoke all on function public.customer_request_new_queue_number(text, uuid) from public, anon, authenticated;
grant execute on function public.customer_request_new_queue_number(text, uuid) to anon, authenticated;

-- ============================================================================
-- 5. STRICT VERIFIED-SENDER-ONLY CUSTOMER REFUND REQUEST
--    - Drops any signature accepting a customer-supplied phone number
--    - Automatically extracts refund phone from verified original payment
-- ============================================================================
drop function if exists public.customer_request_refund(text, uuid, text, text);
drop function if exists public.customer_request_refund(text, uuid, text);
drop function if exists public.customer_request_refund(text, uuid);

create or replace function public.customer_request_refund(
  p_order_ref text,
  p_access_token uuid default null,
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
  v_existing_rfd public.refund_requests;
  v_latest_round public.shipping_code_rounds;
  v_latest_attempt public.shipping_code_attempts;
  v_prq_found boolean := false;
  v_shp_found boolean := false;
  v_existing_rfd_found boolean := false;
  v_latest_round_found boolean := false;
  v_latest_attempt_found boolean := false;
  v_has_verified_code boolean := false;
  v_email_failed boolean := false;
  v_code_failed boolean := false;
  v_is_case_a boolean := false;
  v_is_case_b boolean := false;
  v_trigger text;
  v_reason text;
  v_rfd_id text;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_order_ref, p_access_token);
  if v_prq_id is null then
    raise exception 'Order not found or invalid access token';
  end if;

  -- Step 0: Serialize refund creation per payment request
  perform pg_advisory_xact_lock(hashtext('create_rfd:' || v_prq_id));

  -- Canonical lock order: payment_verification_requests -> shipping_orders -> refund_requests -> rounds/attempts
  select * into v_prq
  from public.payment_verification_requests
  where id = v_prq_id
  for update;
  v_prq_found := found;

  if not v_prq_found or v_prq.status <> 'approved' then
    raise exception 'Refund can only be requested after payment verification succeeds';
  end if;

  -- Payment verification AND locked verified original sender phone are mandatory
  if v_prq.verified_sender_locked_at is null
     or nullif(trim(coalesce(v_prq.verified_sender_phone_raw, '')), '') is null
     or nullif(trim(coalesce(v_prq.verified_sender_phone_normalized, '')), '') is null
     or char_length(v_prq.verified_sender_phone_normalized) < 7 then
    raise exception 'Original verified sender payment phone number is missing on this order. Please contact customer support.';
  end if;

  select * into v_shp
  from public.shipping_orders
  where payment_request_id = v_prq.id
  for update;
  v_shp_found := found;

  if not v_shp_found then
    raise exception 'Shipping order has not reached verification stage yet';
  end if;

  -- Check if a refund request already exists for this order (max 1 refund per order)
  select * into v_existing_rfd
  from public.refund_requests
  where payment_request_id = v_prq.id
  order by created_at desc
  limit 1
  for update;
  v_existing_rfd_found := found;

  if v_existing_rfd_found then
    -- Safe idempotent replay when a duplicate submission arrives while still pending
    if v_existing_rfd.status in ('pending_review', 'escalated_mismatch_review', 'approved_for_manual_payout') then
      if v_shp.status <> 'refund_pending' or v_shp.queue_bucket <> 'closed' then
        update public.shipping_orders
        set status = 'refund_pending',
            queue_bucket = 'closed',
            queue_pass_status = case
              when queue_pass_status in ('passed_once', 'passed_again', 'new_number_requested') then 'resolved'
              else queue_pass_status
            end,
            assigned_employee_id = null,
            employee_lock_expires_at = null,
            correction_phase = 'none',
            correction_phase_started_at = null,
            correction_phase_expires_at = null,
            timer_expired_flag = false
        where id = v_shp.id;

        update public.shipping_code_rounds
        set status = 'closed_by_staff',
            closed_at = coalesce(closed_at, now())
        where shipping_order_id = v_shp.id
          and status = 'open';
      end if;
      return public.get_customer_order_bundle(v_prq.id, p_access_token);
    end if;
    raise exception 'A refund request has already been processed for this order';
  end if;

  -- Block strictly after code verification succeeds or once order is closed/completed/refunded
  select exists (
    select 1
    from public.shipping_code_rounds r
    where r.shipping_order_id = v_shp.id
      and r.status = 'verified_success'
  ) into v_has_verified_code;

  if v_has_verified_code
     or v_shp.status in ('topup_in_progress', 'completed', 'refunded', 'refund_pending', 'refund_rejected')
     or v_shp.queue_bucket = 'closed' then
    raise exception 'Refund is not available after verification has succeeded or after the order has closed';
  end if;

  -- Inspect ONLY the latest verification code round (prior closed/exhausted rounds do not trigger Case A once a newer round exists)
  select * into v_latest_round
  from public.shipping_code_rounds r
  where r.shipping_order_id = v_shp.id
  order by r.round_number desc
  limit 1
  for update;
  v_latest_round_found := found;

  if v_latest_round_found then
    select * into v_latest_attempt
    from public.shipping_code_attempts a
    where a.round_id = v_latest_round.id
    order by a.attempt_number_in_round desc, a.global_attempt_number desc
    limit 1
    for update;
    v_latest_attempt_found := found;
  end if;

  v_email_failed := (
    v_shp.status = 'email_not_verified'
    or v_shp.email_verification_status = 'not_verified'
  );

  v_code_failed := (
    v_shp.email_verification_status = 'verified_successfully'
    and (
      (v_latest_round_found and (
        v_latest_round.status = 'exhausted'
        or (v_latest_attempt_found and v_latest_attempt.verification_result in ('not_verified', 'rejected_expired'))
      ))
      or (not v_latest_round_found and v_shp.status = 'code_not_verified')
    )
  );

  -- Case A: Email or latest Verification Code failure
  v_is_case_a := (v_email_failed or v_code_failed);

  -- Case B: Queue number missed before verification succeeded
  v_is_case_b := (v_shp.queue_pass_status in ('passed_once', 'passed_again'));

  if not v_is_case_a and not v_is_case_b then
    raise exception 'Refund is only available if email/code verification failed or your queue number was missed';
  end if;

  if v_is_case_b and not v_is_case_a then
    v_trigger := case
      when v_shp.queue_pass_count >= 2 then 'customer_after_second_queue_pass'
      else 'customer_queue_passed'
    end;
    v_reason := coalesce(
      nullif(left(trim(coalesce(p_reason, '')), 500), ''),
      case
        when v_shp.queue_pass_status = 'passed_again' then 'Customer requested refund after missing queue turn again'
        else 'Customer requested refund after missing queue turn'
      end
    );
  else
    v_trigger := 'customer_verification_failed';
    v_reason := coalesce(
      nullif(left(trim(coalesce(p_reason, '')), 500), ''),
      case
        when v_code_failed then 'Customer requested refund after verification code failed'
        else 'Customer requested refund after email verification failed'
      end
    );
  end if;

  v_rfd_id := public.generate_somplay_code_id('RFD');
  while exists (select 1 from public.refund_requests where id = v_rfd_id) loop
    v_rfd_id := public.generate_somplay_code_id('RFD');
  end loop;

  -- Refund phone is strictly & automatically sourced from PRQ verified_sender_phone_*
  -- (Internal claimed_sender_* / phone_match_status columns mirror the verified sender for NOT NULL schema compatibility only)
  insert into public.refund_requests (
    id,
    payment_request_id,
    shipping_order_id,
    requested_by_user_id,
    verified_original_sender_raw,
    verified_original_sender_norm,
    claimed_sender_phone_raw,
    claimed_sender_phone_norm,
    phone_match_status,
    refund_amount,
    source_trigger,
    customer_reason,
    status
  )
  values (
    v_rfd_id,
    v_prq.id,
    v_shp.id,
    auth.uid(),
    v_prq.verified_sender_phone_raw,
    v_prq.verified_sender_phone_normalized,
    v_prq.verified_sender_phone_raw,
    v_prq.verified_sender_phone_normalized,
    'matched',
    v_prq.expected_price,
    v_trigger,
    v_reason,
    'pending_review'
  );

  -- Immediately close shipping order and remove from all queues so no employee can complete or requeue it
  update public.shipping_orders
  set status = 'refund_pending',
      queue_bucket = 'closed',
      queue_pass_status = case
        when queue_pass_status in ('passed_once', 'passed_again', 'new_number_requested') then 'resolved'
        else queue_pass_status
      end,
      assigned_employee_id = null,
      employee_lock_expires_at = null,
      correction_phase = 'none',
      correction_phase_started_at = null,
      correction_phase_expires_at = null,
      timer_expired_flag = false,
      customer_status_note = 'Refund request submitted. Processing within 24 hours.'
  where id = v_shp.id;

  -- Close any open verification code rounds
  update public.shipping_code_rounds
  set status = 'closed_by_staff',
      closed_at = coalesce(closed_at, now())
  where shipping_order_id = v_shp.id
    and status = 'open';

  insert into public.shipping_queue_transitions (
    shipping_order_id, transition_type, from_bucket, to_bucket,
    previous_queue_entered_at, new_queue_entered_at, requested_by_customer, reason
  )
  values (
    v_shp.id,
    'closed',
    v_shp.queue_bucket,
    'closed',
    v_shp.queue_entered_at,
    v_shp.queue_entered_at,
    true,
    v_reason
  );

  perform public.write_system_audit(
    'refund_request',
    v_rfd_id,
    auth.uid(),
    'customer',
    coalesce((select username from public.profiles where id = auth.uid()), 'Guest Customer'),
    'refund_requested',
    null,
    'pending_review',
    v_reason,
    jsonb_build_object(
      'payment_request_id', v_prq.id,
      'shipping_order_id', v_shp.id,
      'source_trigger', v_trigger,
      'verified_original_sender_raw', v_prq.verified_sender_phone_raw
    )
  );
  perform public.emit_order_sync_signal('refund', v_rfd_id, 'refund_requested');
  perform public.emit_order_sync_signal('shipping', v_shp.id, 'refund_requested');

  return public.get_customer_order_bundle(v_prq.id, p_access_token);
end;
$$;

revoke all on function public.customer_request_refund(text, uuid, text) from public, anon, authenticated;
grant execute on function public.customer_request_refund(text, uuid, text) to anon, authenticated;

-- ============================================================================
-- 6. ADMIN-ONLY REFUND MANAGEMENT RPCS
--    (No phone-matching rules; verified_original_sender_raw shown & enforced)
-- ============================================================================
create or replace function public.staff_list_refund_requests(
  p_status text default null,
  p_limit integer default 150
)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_admin public.profiles;
  v_rows jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.is_store_admin() then
    raise exception 'Administrator access required to view Refund Requests';
  end if;

  select * into v_admin
  from public.profiles
  where id = auth.uid()
    and role = 'admin'
    and is_staff_active = true;
  if not found then
    raise exception 'Active Administrator account required to view Refund Requests';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'payment_request_id', q.payment_request_id,
    'shipping_order_id', q.shipping_order_id,
    'verified_original_sender_raw', coalesce(q.verified_original_sender_raw, q.prq_verified_sender_phone_raw),
    'refund_amount', q.refund_amount,
    'source_trigger', q.source_trigger,
    'customer_reason', q.customer_reason,
    'status', q.status,
    'reviewed_by', q.reviewed_by,
    'reviewed_at', q.reviewed_at,
    'review_note', q.review_note,
    'confirmed_by', q.confirmed_by,
    'confirmed_at', q.confirmed_at,
    'confirmation_note', q.confirmation_note,
    'payout_reference', q.payout_reference,
    'product_name', q.product_name,
    'product_type', q.product_type,
    'platform', q.platform,
    'wallet_name', q.wallet_name,
    'customer_email', q.customer_email,
    'player_id', q.player_id,
    'customer_username', q.customer_username,
    'customer_full_name', q.customer_full_name,
    'created_at', q.created_at
  ) order by q.created_at desc), '[]'::jsonb)
  into v_rows
  from (
    select
      r.*,
      prq.verified_sender_phone_raw as prq_verified_sender_phone_raw,
      prq.product_name,
      prq.product_type,
      prq.platform,
      prq.wallet_name,
      shp.customer_email,
      shp.player_id,
      cust.username as customer_username,
      cust.full_name as customer_full_name
    from public.refund_requests r
    join public.payment_verification_requests prq on prq.id = r.payment_request_id
    left join public.shipping_orders shp on shp.id = r.shipping_order_id
    left join public.profiles cust on cust.id = coalesce(r.requested_by_user_id, prq.customer_user_id, shp.customer_user_id)
    where (p_status is null or r.status = p_status)
    order by r.created_at desc
    limit greatest(1, least(coalesce(p_limit, 150), 300))
  ) q;

  return v_rows;
end;
$$;

revoke all on function public.staff_list_refund_requests(text, integer) from public, anon, authenticated;
grant execute on function public.staff_list_refund_requests(text, integer) to authenticated;

create or replace function public.admin_decide_refund_request(
  p_refund_id text,
  p_decision text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin public.profiles;
  v_shp_id text;
  v_rfd public.refund_requests;
  v_rfd_found boolean := false;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_prev_status text;
  v_next_status text;
  v_next_shipping_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.is_store_admin() then
    raise exception 'Only Administrators may complete or reject refund requests';
  end if;

  select * into v_admin
  from public.profiles
  where id = auth.uid()
    and role = 'admin'
    and is_staff_active = true;
  if not found then
    raise exception 'Active Administrator account required';
  end if;
  v_actor_name := coalesce(nullif(v_admin.full_name, ''), v_admin.username, 'Admin');

  if p_decision not in ('completed', 'rejected') then
    raise exception 'Unsupported refund decision. Expected completed or rejected.';
  end if;

  select shipping_order_id into v_shp_id
  from public.refund_requests
  where id = p_refund_id;
  if not found then
    raise exception 'Refund request not found';
  end if;

  -- Canonical Lock Order: shipping_orders -> refund_requests
  if v_shp_id is not null then
    perform 1 from public.shipping_orders where id = v_shp_id for update;
  end if;

  select * into v_rfd
  from public.refund_requests
  where id = p_refund_id
  for update;
  v_rfd_found := found;
  if not v_rfd_found then
    raise exception 'Refund request not found';
  end if;

  if v_rfd.status not in ('pending_review', 'escalated_mismatch_review', 'approved_for_manual_payout') then
    raise exception 'Refund request has already been finalized';
  end if;

  v_prev_status := v_rfd.status;

  if p_decision = 'completed' then
    if nullif(trim(coalesce(v_rfd.verified_original_sender_raw, '')), '') is null
       or nullif(trim(coalesce(v_rfd.verified_original_sender_norm, '')), '') is null
       or char_length(v_rfd.verified_original_sender_norm) < 7 then
      raise exception 'Verified original sender payment number is missing; cannot complete refund.';
    end if;

    v_next_status := 'refund_confirmed_completed';
    v_next_shipping_status := 'refunded';

    update public.refund_requests
    set status = v_next_status,
        reviewed_by = coalesce(reviewed_by, v_admin.id),
        reviewed_at = coalesce(reviewed_at, now()),
        confirmed_by = v_admin.id,
        confirmed_at = now(),
        confirmation_note = v_clean_note
    where id = v_rfd.id;

    if v_rfd.shipping_order_id is not null then
      update public.shipping_orders
      set status = 'refunded',
          queue_bucket = 'closed',
          assigned_employee_id = null,
          employee_lock_expires_at = null,
          correction_phase = 'none',
          correction_phase_started_at = null,
          correction_phase_expires_at = null,
          timer_expired_flag = false,
          customer_status_note = 'Your refund has been completed and returned to your original payment sender number.'
      where id = v_rfd.shipping_order_id;
    end if;
  else
    -- Optional rejection reason: blank is permitted
    v_next_status := 'rejected';
    v_next_shipping_status := 'refund_rejected';

    update public.refund_requests
    set status = v_next_status,
        reviewed_by = v_admin.id,
        reviewed_at = now(),
        review_note = v_clean_note
    where id = v_rfd.id;

    if v_rfd.shipping_order_id is not null then
      update public.shipping_orders
      set status = 'refund_rejected',
          queue_bucket = 'closed',
          assigned_employee_id = null,
          employee_lock_expires_at = null,
          correction_phase = 'none',
          correction_phase_started_at = null,
          correction_phase_expires_at = null,
          timer_expired_flag = false,
          customer_status_note = case
            when v_clean_note <> '' then v_clean_note
            else 'Your refund request could not be approved. Please contact customer support if you need further assistance.'
          end
      where id = v_rfd.shipping_order_id;
    end if;
  end if;

  perform public.write_system_audit(
    'refund_request',
    v_rfd.id,
    v_admin.id,
    'admin',
    v_actor_name,
    case when p_decision = 'completed' then 'admin_refund_completed' else 'admin_refund_rejected' end,
    v_prev_status,
    v_next_status,
    v_clean_note,
    jsonb_build_object(
      'payment_request_id', v_rfd.payment_request_id,
      'shipping_order_id', v_rfd.shipping_order_id,
      'verified_original_sender_raw', v_rfd.verified_original_sender_raw
    )
  );
  perform public.emit_order_sync_signal('refund', v_rfd.id, p_decision);
  if v_rfd.shipping_order_id is not null then
    perform public.emit_order_sync_signal('shipping', v_rfd.shipping_order_id, 'refund_' || p_decision);
  end if;

  return jsonb_build_object(
    'refund_id', v_rfd.id,
    'status', v_next_status,
    'shipping_status', v_next_shipping_status,
    'verified_original_sender_raw', v_rfd.verified_original_sender_raw
  );
end;
$$;

revoke all on function public.admin_decide_refund_request(text, text, text) from public, anon, authenticated;
grant execute on function public.admin_decide_refund_request(text, text, text) to authenticated;

-- Lock down legacy staff_review_refund and staff_confirm_refund_payout to Admin-only
-- and remove all phone-matching / mismatch-blocking conditions
create or replace function public.staff_review_refund(
  p_refund_id text,
  p_action text,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin public.profiles;
  v_shp_id text;
  v_rfd public.refund_requests;
  v_rfd_found boolean := false;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_prev_status text;
  v_next_status text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.is_store_admin() then
    raise exception 'Only Administrators may review or reject refund requests';
  end if;

  select * into v_admin from public.profiles
  where id = auth.uid() and role = 'admin' and is_staff_active = true;
  if not found then raise exception 'Active Administrator account required'; end if;
  v_actor_name := coalesce(nullif(v_admin.full_name, ''), v_admin.username, 'Admin');

  select shipping_order_id into v_shp_id from public.refund_requests where id = p_refund_id;
  if not found then raise exception 'Refund request not found'; end if;

  if v_shp_id is not null then
    perform 1 from public.shipping_orders where id = v_shp_id for update;
  end if;

  select * into v_rfd from public.refund_requests where id = p_refund_id for update;
  v_rfd_found := found;
  if not v_rfd_found then raise exception 'Refund request not found'; end if;
  if v_rfd.status not in ('pending_review', 'escalated_mismatch_review') then
    raise exception 'Refund request is no longer awaiting review';
  end if;

  v_prev_status := v_rfd.status;

  if p_action in ('approve_for_manual_payout', 'admin_override_mismatch_approve') then
    if nullif(trim(coalesce(v_rfd.verified_original_sender_raw, '')), '') is null
       or nullif(trim(coalesce(v_rfd.verified_original_sender_norm, '')), '') is null
       or char_length(v_rfd.verified_original_sender_norm) < 7 then
      raise exception 'Original sender number is missing; cannot approve refund';
    end if;
    v_next_status := 'approved_for_manual_payout';

    update public.refund_requests
    set status = v_next_status,
        reviewed_by = v_admin.id,
        reviewed_at = now(),
        review_note = v_clean_note
    where id = v_rfd.id;
  elsif p_action = 'reject' then
    v_next_status := 'rejected';

    update public.refund_requests
    set status = v_next_status,
        reviewed_by = v_admin.id,
        reviewed_at = now(),
        review_note = v_clean_note
    where id = v_rfd.id;

    if v_rfd.shipping_order_id is not null then
      update public.shipping_orders
      set status = 'refund_rejected',
          queue_bucket = 'closed',
          assigned_employee_id = null,
          employee_lock_expires_at = null,
          correction_phase = 'none',
          correction_phase_started_at = null,
          correction_phase_expires_at = null,
          timer_expired_flag = false,
          customer_status_note = case
            when v_clean_note <> '' then v_clean_note
            else 'Your refund request could not be approved. Please contact customer support if you need further assistance.'
          end
      where id = v_rfd.shipping_order_id;
    end if;
  else
    raise exception 'Unsupported refund review action';
  end if;

  perform public.write_system_audit(
    'refund_request', v_rfd.id, v_admin.id, 'admin', v_actor_name,
    p_action, v_prev_status, v_next_status, v_clean_note,
    jsonb_build_object('verified_destination', v_rfd.verified_original_sender_raw)
  );
  perform public.emit_order_sync_signal('refund', v_rfd.id, p_action);
  if v_rfd.shipping_order_id is not null then
    perform public.emit_order_sync_signal('shipping', v_rfd.shipping_order_id, p_action);
  end if;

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
  p_action text,
  p_payout_reference text default '',
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin public.profiles;
  v_shp_id text;
  v_rfd public.refund_requests;
  v_rfd_found boolean := false;
  v_clean_ref text := left(trim(coalesce(p_payout_reference, '')), 120);
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_prev_status text;
  v_next_status text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.is_store_admin() then
    raise exception 'Only Administrators may complete refund payouts';
  end if;

  select * into v_admin from public.profiles
  where id = auth.uid() and role = 'admin' and is_staff_active = true;
  if not found then raise exception 'Active Administrator account required'; end if;
  v_actor_name := coalesce(nullif(v_admin.full_name, ''), v_admin.username, 'Admin');

  select shipping_order_id into v_shp_id from public.refund_requests where id = p_refund_id;
  if not found then raise exception 'Refund request not found'; end if;

  if v_shp_id is not null then
    perform 1 from public.shipping_orders where id = v_shp_id for update;
  end if;

  select * into v_rfd from public.refund_requests where id = p_refund_id for update;
  v_rfd_found := found;
  if not v_rfd_found then raise exception 'Refund request not found'; end if;

  if v_rfd.status not in ('pending_review', 'escalated_mismatch_review', 'approved_for_manual_payout') then
    raise exception 'Refund request has already been finalized';
  end if;

  v_prev_status := v_rfd.status;

  if p_action = 'confirm_completed' then
    if nullif(trim(coalesce(v_rfd.verified_original_sender_raw, '')), '') is null
       or nullif(trim(coalesce(v_rfd.verified_original_sender_norm, '')), '') is null
       or char_length(v_rfd.verified_original_sender_norm) < 7 then
      raise exception 'Cannot confirm payout without a verified original sender phone number';
    end if;
    v_next_status := 'refund_confirmed_completed';
  elsif p_action = 'mark_failed' then
    v_next_status := 'refund_failed';
  else
    raise exception 'Unsupported refund confirmation action';
  end if;

  update public.refund_requests
  set status = v_next_status,
      reviewed_by = coalesce(reviewed_by, v_admin.id),
      reviewed_at = coalesce(reviewed_at, now()),
      confirmed_by = v_admin.id,
      confirmed_at = now(),
      payout_reference = v_clean_ref,
      confirmation_note = v_clean_note
  where id = v_rfd.id;

  if v_rfd.shipping_order_id is not null and v_next_status = 'refund_confirmed_completed' then
    update public.shipping_orders
    set status = 'refunded',
        queue_bucket = 'closed',
        assigned_employee_id = null,
        employee_lock_expires_at = null,
        correction_phase = 'none',
        correction_phase_started_at = null,
        correction_phase_expires_at = null,
        timer_expired_flag = false,
        customer_status_note = 'Your refund has been completed and returned to your original payment sender number.'
    where id = v_rfd.shipping_order_id;
  end if;

  perform public.write_system_audit(
    'refund_request', v_rfd.id, v_admin.id, 'admin', v_actor_name,
    p_action, v_prev_status, v_next_status, v_clean_note,
    jsonb_build_object('payout_reference', v_clean_ref, 'verified_destination', v_rfd.verified_original_sender_raw)
  );
  perform public.emit_order_sync_signal('refund', v_rfd.id, p_action);
  if v_rfd.shipping_order_id is not null then
    perform public.emit_order_sync_signal('shipping', v_rfd.shipping_order_id, p_action);
  end if;

  return jsonb_build_object(
    'refund_id', v_rfd.id,
    'status', v_next_status,
    'paid_to_verified_original_sender', v_rfd.verified_original_sender_raw
  );
end;
$$;

revoke all on function public.staff_confirm_refund_payout(text, text, text, text) from public, anon, authenticated;
grant execute on function public.staff_confirm_refund_payout(text, text, text, text) to authenticated;

-- ============================================================================
-- 7. SHIPPING QUEUE LOCK UNIFICATION, REFUND GUARDS & LEGACY COMPATIBILITY
-- ============================================================================
create or replace function public.staff_claim_or_exit_shipping_order(
  p_shipping_order_id text,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.profiles;
  v_shp public.shipping_orders;
  v_shp_found boolean := false;
  v_has_refund boolean := false;
  v_prev_holder uuid;
  v_is_admin boolean;
  v_can_unassigned boolean;
  v_now timestamptz;
  v_actor_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'shipping') then
    raise exception 'Shipping permission required';
  end if;
  if p_action not in ('claim', 'exit') then
    raise exception 'Unsupported action';
  end if;

  v_can_unassigned := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'unassigned');
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  if p_action = 'claim' then
    -- Canonical Lock Order Step 1: refresh caller heartbeat in profiles BEFORE locking shipping_orders
    update public.profiles
    set staff_last_heartbeat_at = clock_timestamp()
    where id = v_staff.id;
  end if;

  -- Canonical Lock Order Step 4: serialize concurrent claims/exits on shipping_orders
  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  v_shp_found := found;
  if not v_shp_found then raise exception 'Shipping order not found'; end if;

  v_now := clock_timestamp();
  v_prev_holder := v_shp.assigned_employee_id;

  if p_action = 'claim' then
    select exists (
      select 1 from public.refund_requests r
      where r.payment_request_id = v_shp.payment_request_id
         or r.shipping_order_id = v_shp.id
    ) into v_has_refund;

    if v_shp.queue_bucket = 'closed'
       or v_shp.status in ('completed', 'refunded', 'refund_pending', 'refund_rejected')
       or v_has_refund then
      raise exception 'Closed or refund-locked shipping orders cannot be claimed';
    end if;

    if not v_is_admin and public.is_shipping_order_lock_held_by_other(
      v_shp.assigned_employee_id,
      v_shp.employee_lock_expires_at,
      v_staff.id,
      v_now
    ) then
      raise exception 'This shipping order is actively held by an online employee';
    end if;

    if not v_is_admin and v_prev_holder is distinct from v_staff.id and not v_can_unassigned then
      raise exception 'You do not have permission to claim unassigned or reclaimable shipping orders';
    end if;

    update public.shipping_orders
    set assigned_employee_id = v_staff.id,
        employee_lock_expires_at = v_now + interval '15 minutes'
    where id = v_shp.id;

    perform public.write_system_audit(
      'shipping_order', v_shp.id, v_staff.id, v_staff.role, v_actor_name,
      'shipping_order_claimed', v_shp.status, v_shp.status,
      case when v_prev_holder is not null and v_prev_holder <> v_staff.id then 'Reclaimed after previous handler went offline/expired' else 'Claimed order' end,
      jsonb_build_object('previous_holder', v_prev_holder)
    );
    perform public.emit_order_sync_signal('shipping', v_shp.id, 'order_claimed');
    return jsonb_build_object('shipping_order_id', v_shp.id, 'assigned_employee_id', v_staff.id);

  else
    if v_prev_holder is distinct from v_staff.id and not v_is_admin then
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
  end if;
end;
$$;

revoke all on function public.staff_claim_or_exit_shipping_order(text, text) from public, anon, authenticated;
grant execute on function public.staff_claim_or_exit_shipping_order(text, text) to authenticated;

create or replace function public.staff_manage_shipping_queue(
  p_shipping_order_id text,
  p_action text,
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
  v_round public.shipping_code_rounds;
  v_shp_found boolean := false;
  v_round_found boolean := false;
  v_has_refund boolean := false;
  v_is_admin boolean;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_clean_requested_status text := nullif(trim(coalesce(p_resume_to_status, '')), '');
  v_derived_status text;
  v_has_verified_attempt boolean := false;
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
  v_clear_timer boolean := false;
  v_now timestamptz;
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

  -- Step 0: Unified queue-reordering advisory lock BEFORE locking shipping_orders
  perform pg_advisory_xact_lock(hashtext('somplay_shipping_queue_reassign'));

  -- Canonical Lock Order Step 4: shipping_orders -> Step 5: shipping_code_rounds -> shipping_code_attempts
  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  v_shp_found := found;
  if not v_shp_found then raise exception 'Shipping order not found'; end if;

  v_now := clock_timestamp();

  if not v_is_admin and public.is_shipping_order_lock_held_by_other(
    v_shp.assigned_employee_id,
    v_shp.employee_lock_expires_at,
    v_staff.id,
    v_now
  ) then
    raise exception 'Order is locked by another online employee';
  end if;

  select exists (
    select 1 from public.refund_requests r
    where r.payment_request_id = v_shp.payment_request_id
       or r.shipping_order_id = v_shp.id
  ) into v_has_refund;

  if v_shp.queue_bucket = 'closed'
     or v_shp.status in ('completed', 'refunded', 'refund_pending', 'refund_rejected')
     or v_has_refund then
    raise exception 'Closed or refund-locked shipping orders cannot change queues';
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
    if v_prev_bucket <> 'active' then
      raise exception 'Only Active Queue orders can be requeued from a queue pass';
    end if;
    if v_shp.queue_pass_status not in ('passed_once', 'new_number_requested', 'passed_again') then
      raise exception 'Order is not in a passed-queue state';
    end if;
    v_next_bucket := 'active';
    select greatest(
      v_now,
      coalesce(max(s.queue_entered_at), v_now) + interval '1 millisecond'
    )
    into v_next_entered
    from public.shipping_orders s
    where s.queue_bucket = 'active'
      and s.id <> v_shp.id;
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
    if v_prev_bucket not in ('frozen', 'incomplete', 'support') then
      raise exception 'Only orders in Frozen, Incomplete, or Support queues can be resumed to Active Queue';
    end if;

    -- Derive authoritative target status strictly from persisted DB verification state
    if v_shp.email_verification_status <> 'verified_successfully' then
      v_derived_status := 'awaiting_account_email';
    elsif v_shp.active_code_round >= 1 then
      select * into v_round
      from public.shipping_code_rounds
      where shipping_order_id = v_shp.id
        and round_number = v_shp.active_code_round
      for update;
      v_round_found := found;

      if v_round_found then
        select exists (
          select 1
          from public.shipping_code_attempts a
          where a.shipping_order_id = v_shp.id
            and a.round_id = v_round.id
            and a.verification_result = 'verified_successfully'
        )
        into v_has_verified_attempt;
      end if;

      if v_round_found and v_round.status = 'verified_success' and v_has_verified_attempt then
        v_derived_status := 'topup_in_progress';
      else
        v_derived_status := 'awaiting_verification_code';
      end if;
    else
      v_derived_status := 'queued_for_shipping';
    end if;

    if v_clean_requested_status is not null and v_clean_requested_status <> v_derived_status then
      raise exception 'Requested resume status (%) does not match verified order state (%)', v_clean_requested_status, v_derived_status;
    end if;

    v_next_bucket := 'active';
    select greatest(
      v_now,
      coalesce(max(s.queue_entered_at), v_now) + interval '1 millisecond'
    )
    into v_next_entered
    from public.shipping_orders s
    where s.queue_bucket = 'active'
      and s.id <> v_shp.id;
    v_next_status := v_derived_status;
    v_transition_type := case v_prev_bucket
      when 'frozen' then 'resumed_from_frozen'
      when 'incomplete' then 'resumed_from_incomplete'
      else 'resumed_from_support'
    end;
    v_clear_lock := true;
    v_clear_timer := true;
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
      correction_phase = case when v_clear_timer then 'none' else correction_phase end,
      correction_phase_started_at = case when v_clear_timer then null else correction_phase_started_at end,
      correction_phase_expires_at = case when v_clear_timer then null else correction_phase_expires_at end,
      timer_expired_flag = case when v_clear_timer then false else timer_expired_flag end,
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
  v_round public.shipping_code_rounds;
  v_shp_found boolean := false;
  v_round_found boolean := false;
  v_has_refund boolean := false;
  v_is_admin boolean;
  v_has_verified_attempt boolean := false;
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_now timestamptz;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into v_staff from public.profiles
  where id = auth.uid() and role in ('admin', 'employee') and is_staff_active = true;
  if not found then raise exception 'Authorized active staff access required'; end if;

  v_is_admin := (v_staff.role = 'admin');
  if not v_is_admin and not public.staff_has_capability(v_staff.staff_permissions, 'shipping') then
    raise exception 'Shipping completion permission required';
  end if;
  v_actor_name := coalesce(nullif(v_staff.full_name, ''), v_staff.username);

  -- Canonical Lock Order Step 4: shipping_orders -> Step 5: shipping_code_rounds -> shipping_code_attempts
  select * into v_shp from public.shipping_orders where id = p_shipping_order_id for update;
  v_shp_found := found;
  if not v_shp_found then raise exception 'Shipping order not found'; end if;

  v_now := clock_timestamp();

  if not v_is_admin and public.is_shipping_order_lock_held_by_other(
    v_shp.assigned_employee_id,
    v_shp.employee_lock_expires_at,
    v_staff.id,
    v_now
  ) then
    raise exception 'Order is locked by another online employee';
  end if;

  select exists (
    select 1 from public.refund_requests r
    where r.payment_request_id = v_shp.payment_request_id
       or r.shipping_order_id = v_shp.id
  ) into v_has_refund;

  if v_has_refund then
    raise exception 'Cannot complete shipping order because a refund request exists';
  end if;

  if v_shp.queue_bucket <> 'active' or v_shp.status <> 'topup_in_progress' then
    raise exception 'Order can only be completed after code verification while in topup_in_progress';
  end if;

  if v_shp.email_verification_status <> 'verified_successfully' or v_shp.active_code_round < 1 then
    raise exception 'Order cannot be completed without verified email and a verified code round';
  end if;

  select * into v_round
  from public.shipping_code_rounds
  where shipping_order_id = v_shp.id
    and round_number = v_shp.active_code_round
  for update;
  v_round_found := found;

  if not v_round_found or v_round.status <> 'verified_success' then
    raise exception 'Active code round must be verified_success before completing order';
  end if;

  select exists (
    select 1
    from public.shipping_code_attempts a
    where a.shipping_order_id = v_shp.id
      and a.round_id = v_round.id
      and a.verification_result = 'verified_successfully'
  )
  into v_has_verified_attempt;

  if not v_has_verified_attempt then
    raise exception 'No verified code attempt exists for the active code round';
  end if;

  update public.shipping_orders
  set status = 'completed',
      queue_bucket = 'closed',
      completed_at = v_now,
      handled_by = v_staff.id,
      assigned_employee_id = coalesce(assigned_employee_id, v_staff.id),
      employee_lock_expires_at = null,
      correction_phase = 'none',
      correction_phase_started_at = null,
      correction_phase_expires_at = null,
      timer_expired_flag = false,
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

-- Keep admin_correct_verified_sender_phone aligned without mismatch escalation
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
      claimed_sender_phone_raw = v_clean_phone,
      claimed_sender_phone_norm = v_norm_phone,
      phone_match_status = 'matched'
  where payment_request_id = v_prq.id
    and status <> 'refund_confirmed_completed';

  perform set_config('somplay.allow_verified_sender_correction', 'off', true);

  perform public.write_system_audit(
    'payment_request', v_prq.id, v_staff.id, v_staff.role, v_actor_name,
    'verified_sender_phone_corrected', v_old_norm, v_norm_phone, v_clean_reason,
    jsonb_build_object('new_raw', v_clean_phone)
  );
  perform public.emit_order_sync_signal('payment', v_prq.id, 'verified_sender_corrected');

  return jsonb_build_object('payment_request_id', v_prq.id, 'verified_sender_phone_raw', v_clean_phone);
end;
$$;

revoke all on function public.admin_correct_verified_sender_phone(text, text, text) from public, anon, authenticated;
grant execute on function public.admin_correct_verified_sender_phone(text, text, text) to authenticated;

-- Disable legacy customer refund phone-input path & enforce Admin-only + refund-close guards on legacy 010 RPCs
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
returns store_orders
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
  if p_action = 'request_refund' then
    raise exception 'Refund requests must be submitted from the verified order tracking view without entering a refund phone number';
  end if;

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

create or replace function public.staff_process_store_order(
  p_order_id text,
  p_action text,
  p_note text default ''
)
returns store_orders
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

  if exists (
    select 1
    from public.payment_verification_requests prq
    join public.refund_requests r on r.payment_request_id = prq.id
    where prq.legacy_store_order_id = v_order.id
  ) then
    raise exception 'This legacy order has an active or finalized refund request and cannot be processed here';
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
    if not v_is_admin then
      raise exception 'Only Administrators may complete or reject refund requests';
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
    if v_order.status in ('completed', 'refund_completed', 'refund_not_completed') then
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

commit;
