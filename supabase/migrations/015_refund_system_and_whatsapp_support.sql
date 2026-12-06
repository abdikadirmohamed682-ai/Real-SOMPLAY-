-- ============================================================================
-- SOMPLAY MIGRATION 015: Complete Refund System & WhatsApp Support Settings
-- ============================================================================
-- Prerequisites: Migrations 001-013 already applied.
-- Strictly additive & idempotent:
--   - Preserves all existing store_settings, products, orders, and payments.
--   - Enforces strict Case A (email/code verification failure) or Case B
--     (missed queue turn prior to verification success) refund eligibility.
--   - Enforces Admin-only refund review, completion, and rejection in DB RPCs.
--   - Adds 'refund_rejected' shipping status so rejected orders stay closed.
--   - Adds atomic queue reassignment in customer_request_new_queue_number.
--   - Adds configurable Customer Support WhatsApp Link with default URL.
-- ============================================================================

begin;

-- ============================================================================
-- 1. STORE SETTINGS: DEFAULT WHATSAPP SUPPORT URL (NON-DESTRUCTIVE)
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
  v_store_settings jsonb := '{}'::jsonb;
  v_whatsapp_url text;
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

  v_whatsapp_url := coalesce(
    nullif(trim(coalesce(v_row.store_settings ->> 'whatsapp_support_url', '')), ''),
    'https://wa.me/message/X4WU6UTJLK2ID1'
  );
  v_store_settings := coalesce(v_row.store_settings, '{}'::jsonb) || jsonb_build_object(
    'whatsapp_support_url', v_whatsapp_url
  );

  return jsonb_build_object(
    'id', v_row.id,
    'store_settings', v_store_settings,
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

create or replace function public.admin_get_store_settings()
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_row public.store_settings;
  v_whatsapp_url text;
  v_store_settings jsonb;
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

  v_whatsapp_url := coalesce(
    nullif(trim(coalesce(v_row.store_settings ->> 'whatsapp_support_url', '')), ''),
    'https://wa.me/message/X4WU6UTJLK2ID1'
  );
  v_store_settings := coalesce(v_row.store_settings, '{}'::jsonb) || jsonb_build_object(
    'whatsapp_support_url', v_whatsapp_url
  );

  return jsonb_build_object(
    'id', v_row.id,
    'store_settings', v_store_settings,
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
  v_admin public.profiles;
  v_existing public.store_settings;
  v_has_existing boolean := false;
  v_existing_store jsonb := '{}'::jsonb;
  v_existing_payment jsonb := '{}'::jsonb;
  v_existing_website jsonb := '{}'::jsonb;
  v_existing_wallets jsonb := '[]'::jsonb;
  v_incoming_wallets jsonb := '[]'::jsonb;
  v_has_incoming_wallets boolean := false;
  v_merged_wallets jsonb := '[]'::jsonb;
  v_seen_ids text[] := array[]::text[];
  v_processed_ids text[] := array[]::text[];
  v_wallet jsonb;
  v_match jsonb;
  v_wallet_id text;
  v_wallet_name text;
  v_wallet_number text;
  v_wallet_enabled boolean;
  v_merged_wallet jsonb;
  v_qr_enabled boolean;
  v_qr_account_name text;
  v_qr_account_number text;
  v_qr_image_url text;
  v_qr_image_path text;
  v_existing_qr_url text;
  v_existing_qr_path text;
  v_whatsapp_url text;
  v_merged_store jsonb;
  v_merged_payment jsonb;
  v_merged_website jsonb;
  v_audit_wallet_ids jsonb := '[]'::jsonb;
  v_audit_enabled_wallet_ids jsonb := '[]'::jsonb;
  v_row public.store_settings;
begin
  if not public.is_store_admin() then
    raise exception 'Administrator access required';
  end if;

  select * into v_admin
  from public.profiles
  where id = auth.uid();

  if p_store_settings is null or jsonb_typeof(p_store_settings) <> 'object' then
    raise exception 'store_settings must be a JSON object';
  end if;

  if p_payment_settings is null or jsonb_typeof(p_payment_settings) <> 'object' then
    raise exception 'payment_settings must be a JSON object';
  end if;

  if p_website_content is null or jsonb_typeof(p_website_content) <> 'object' then
    raise exception 'website_content must be a JSON object';
  end if;

  select * into v_existing
  from public.store_settings
  where id = 'default'
  for update;

  v_has_existing := found;
  if v_has_existing then
    v_existing_store := case
      when jsonb_typeof(v_existing.store_settings) = 'object' then v_existing.store_settings
      else '{}'::jsonb
    end;
    v_existing_payment := case
      when jsonb_typeof(v_existing.payment_settings) = 'object' then v_existing.payment_settings
      else '{}'::jsonb
    end;
    v_existing_website := case
      when jsonb_typeof(v_existing.website_content) = 'object' then v_existing.website_content
      else '{}'::jsonb
    end;
    v_existing_wallets := case
      when jsonb_typeof(v_existing_payment -> 'wallets') = 'array' then v_existing_payment -> 'wallets'
      else '[]'::jsonb
    end;
  end if;

  -- Validate Customer Support WhatsApp Link if provided
  if p_store_settings ? 'whatsapp_support_url'
     and jsonb_typeof(p_store_settings -> 'whatsapp_support_url') <> 'null' then
    v_whatsapp_url := trim(coalesce(p_store_settings ->> 'whatsapp_support_url', ''));
    if v_whatsapp_url <> '' then
      if char_length(v_whatsapp_url) > 500
         or v_whatsapp_url !~* '^https://(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|web\.whatsapp\.com)(/|\?|$)' then
        raise exception 'Customer Support WhatsApp Link must be a valid https:// WhatsApp URL (e.g. https://wa.me/message/...)';
      end if;
    else
      v_whatsapp_url := 'https://wa.me/message/X4WU6UTJLK2ID1';
    end if;
  else
    v_whatsapp_url := coalesce(
      nullif(trim(coalesce(v_existing_store ->> 'whatsapp_support_url', '')), ''),
      'https://wa.me/message/X4WU6UTJLK2ID1'
    );
  end if;

  if p_payment_settings ? 'wallets' then
    if jsonb_typeof(p_payment_settings -> 'wallets') <> 'array' then
      raise exception 'payment_settings.wallets must be an array';
    end if;
    v_has_incoming_wallets := true;
    v_incoming_wallets := p_payment_settings -> 'wallets';

    for v_wallet in
      select elem from jsonb_array_elements(v_incoming_wallets) as elem
    loop
      if jsonb_typeof(v_wallet) <> 'object' then
        raise exception 'Each payment wallet must be a JSON object';
      end if;

      v_wallet_id := trim(coalesce(v_wallet ->> 'id', ''));
      if v_wallet_id = ''
         or (
           v_wallet_id not in ('golis_sahal', 'hormuud_evc', 'zaad_dollar')
           and not exists (
             select 1
             from jsonb_array_elements(v_existing_wallets) as ew
             where jsonb_typeof(ew) = 'object'
               and trim(coalesce(ew ->> 'id', '')) = v_wallet_id
           )
         ) then
        raise exception 'Each payment wallet must specify a valid id (golis_sahal, hormuud_evc, or zaad_dollar)';
      end if;

      if v_wallet_id = any(v_seen_ids) then
        raise exception 'Duplicate payment wallet id: %', v_wallet_id;
      end if;
      v_seen_ids := array_append(v_seen_ids, v_wallet_id);
    end loop;
  end if;

  -- Preserve all existing wallets & credentials safely
  for v_wallet in
    select elem from jsonb_array_elements(v_existing_wallets) as elem
  loop
    if jsonb_typeof(v_wallet) <> 'object' then
      continue;
    end if;

    v_wallet_id := trim(coalesce(v_wallet ->> 'id', ''));
    if v_wallet_id = '' then
      continue;
    end if;

    v_match := null;
    if v_has_incoming_wallets then
      select elem into v_match
      from jsonb_array_elements(v_incoming_wallets) as elem
      where jsonb_typeof(elem) = 'object'
        and trim(coalesce(elem ->> 'id', '')) = v_wallet_id
      limit 1;
    end if;

    if v_match is not null then
      v_wallet_name := coalesce(
        nullif(trim(coalesce(v_match ->> 'name', '')), ''),
        nullif(trim(coalesce(v_wallet ->> 'name', '')), ''),
        ''
      );
      v_wallet_number := coalesce(
        nullif(trim(coalesce(v_match ->> 'receiving_number', '')), ''),
        nullif(trim(coalesce(v_wallet ->> 'receiving_number', '')), ''),
        ''
      );
      if (v_match ? 'enabled') and jsonb_typeof(v_match -> 'enabled') = 'boolean' then
        v_wallet_enabled := (v_match -> 'enabled') = 'true'::jsonb;
      else
        v_wallet_enabled := coalesce((v_wallet -> 'enabled') = 'true'::jsonb, false);
      end if;

      v_merged_wallet := v_wallet || v_match || jsonb_build_object(
        'id', v_wallet_id,
        'name', v_wallet_name,
        'receiving_number', v_wallet_number,
        'enabled', v_wallet_enabled
      );
    else
      v_wallet_name := trim(coalesce(v_wallet ->> 'name', ''));
      v_wallet_number := trim(coalesce(v_wallet ->> 'receiving_number', ''));
      v_wallet_enabled := coalesce((v_wallet -> 'enabled') = 'true'::jsonb, false);
      v_merged_wallet := v_wallet;
    end if;

    if v_wallet_enabled and (v_wallet_name = '' or v_wallet_number = '') then
      raise exception 'Enabled payment wallet % must include both name and receiving_number', v_wallet_id;
    end if;

    v_merged_wallets := v_merged_wallets || jsonb_build_array(v_merged_wallet);
    v_processed_ids := array_append(v_processed_ids, v_wallet_id);
  end loop;

  if v_has_incoming_wallets then
    for v_wallet in
      select elem from jsonb_array_elements(v_incoming_wallets) as elem
    loop
      v_wallet_id := trim(coalesce(v_wallet ->> 'id', ''));
      if v_wallet_id = any(v_processed_ids) then
        continue;
      end if;

      v_wallet_name := trim(coalesce(v_wallet ->> 'name', ''));
      v_wallet_number := trim(coalesce(v_wallet ->> 'receiving_number', ''));
      v_wallet_enabled := coalesce((v_wallet -> 'enabled') = 'true'::jsonb, false);

      if v_wallet_enabled and (v_wallet_name = '' or v_wallet_number = '') then
        raise exception 'Enabled payment wallet % must include both name and receiving_number', v_wallet_id;
      end if;

      v_merged_wallet := v_wallet || jsonb_build_object(
        'id', v_wallet_id,
        'name', v_wallet_name,
        'receiving_number', v_wallet_number,
        'enabled', v_wallet_enabled
      );
      v_merged_wallets := v_merged_wallets || jsonb_build_array(v_merged_wallet);
      v_processed_ids := array_append(v_processed_ids, v_wallet_id);
    end loop;
  end if;

  v_existing_qr_url := trim(coalesce(v_existing_payment ->> 'qr_image_url', ''));
  v_existing_qr_path := trim(coalesce(v_existing_payment ->> 'qr_image_path', ''));

  if (p_payment_settings ? 'qr_enabled') and jsonb_typeof(p_payment_settings -> 'qr_enabled') = 'boolean' then
    v_qr_enabled := (p_payment_settings -> 'qr_enabled') = 'true'::jsonb;
  else
    v_qr_enabled := coalesce((v_existing_payment -> 'qr_enabled') = 'true'::jsonb, false);
  end if;

  if (p_payment_settings ? 'qr_account_name') and jsonb_typeof(p_payment_settings -> 'qr_account_name') <> 'null' then
    v_qr_account_name := coalesce(
      nullif(trim(coalesce(p_payment_settings ->> 'qr_account_name', '')), ''),
      nullif(trim(coalesce(v_existing_payment ->> 'qr_account_name', '')), ''),
      ''
    );
  else
    v_qr_account_name := trim(coalesce(v_existing_payment ->> 'qr_account_name', ''));
  end if;

  if (p_payment_settings ? 'qr_account_number') and jsonb_typeof(p_payment_settings -> 'qr_account_number') <> 'null' then
    v_qr_account_number := coalesce(
      nullif(trim(coalesce(p_payment_settings ->> 'qr_account_number', '')), ''),
      nullif(trim(coalesce(v_existing_payment ->> 'qr_account_number', '')), ''),
      ''
    );
  else
    v_qr_account_number := trim(coalesce(v_existing_payment ->> 'qr_account_number', ''));
  end if;

  if (p_payment_settings ? 'qr_image_url') and jsonb_typeof(p_payment_settings -> 'qr_image_url') <> 'null' then
    v_qr_image_url := trim(coalesce(p_payment_settings ->> 'qr_image_url', ''));
  else
    v_qr_image_url := v_existing_qr_url;
  end if;

  if (p_payment_settings ? 'qr_image_path') and jsonb_typeof(p_payment_settings -> 'qr_image_path') <> 'null' then
    v_qr_image_path := trim(coalesce(p_payment_settings ->> 'qr_image_path', ''));
  elsif (p_payment_settings ? 'qr_image_url')
        and jsonb_typeof(p_payment_settings -> 'qr_image_url') <> 'null'
        and v_qr_image_url = '' then
    v_qr_image_path := '';
  else
    v_qr_image_path := v_existing_qr_path;
  end if;

  if v_qr_image_url <> '' then
    if char_length(v_qr_image_url) > 2048 or v_qr_image_url !~* '^(https?://|/(?!/))' then
      raise exception 'QR image URL must be a valid https://, http://, or relative / path';
    end if;
  end if;

  if v_qr_image_path <> '' then
    if char_length(v_qr_image_path) > 512
       or left(v_qr_image_path, 1) = '/'
       or position('..' in v_qr_image_path) > 0
       or position('\' in v_qr_image_path) > 0
       or (storage.foldername(v_qr_image_path))[1] is distinct from 'qr'
       or v_qr_image_path not like 'qr/%'
       or char_length(v_qr_image_path) <= 3 then
      raise exception 'QR image storage path must be inside the qr/ folder';
    end if;
  end if;

  if v_qr_image_url = '' then
    v_qr_image_path := '';
  end if;

  v_merged_store := v_existing_store || p_store_settings || jsonb_build_object(
    'whatsapp_support_url', v_whatsapp_url
  );
  v_merged_website := v_existing_website || p_website_content;
  v_merged_payment := v_existing_payment || p_payment_settings || jsonb_build_object(
    'wallets', v_merged_wallets,
    'qr_enabled', v_qr_enabled,
    'qr_account_name', v_qr_account_name,
    'qr_account_number', v_qr_account_number,
    'qr_image_url', v_qr_image_url,
    'qr_image_path', v_qr_image_path
  );

  insert into public.store_settings (
    id,
    store_settings,
    payment_settings,
    website_content,
    updated_by
  )
  values (
    'default',
    v_merged_store,
    v_merged_payment,
    v_merged_website,
    auth.uid()
  )
  on conflict (id) do update
  set store_settings = excluded.store_settings,
      payment_settings = excluded.payment_settings,
      website_content = excluded.website_content,
      updated_by = auth.uid()
  returning * into v_row;

  select
    coalesce(jsonb_agg(elem ->> 'id'), '[]'::jsonb),
    coalesce(jsonb_agg(elem ->> 'id') filter (where (elem -> 'enabled') = 'true'::jsonb), '[]'::jsonb)
  into v_audit_wallet_ids, v_audit_enabled_wallet_ids
  from jsonb_array_elements(v_merged_wallets) as elem;

  perform public.write_system_audit(
    'store_settings',
    'default',
    auth.uid(),
    'admin',
    coalesce(nullif(trim(v_admin.full_name), ''), nullif(trim(v_admin.username), ''), 'Admin'),
    'save_store_settings',
    case when coalesce((v_existing_payment -> 'qr_enabled') = 'true'::jsonb, false) then 'qr_enabled' else 'qr_disabled' end,
    case when v_qr_enabled then 'qr_enabled' else 'qr_disabled' end,
    'Updated store, payment, and website settings',
    jsonb_build_object(
      'ios_enabled', coalesce((v_merged_store -> 'ios_enabled') = 'true'::jsonb, false),
      'allow_guest_orders', coalesce((v_merged_store -> 'allow_guest_orders') = 'true'::jsonb, true),
      'whatsapp_support_url', v_whatsapp_url,
      'wallet_ids', v_audit_wallet_ids,
      'enabled_wallet_ids', v_audit_enabled_wallet_ids,
      'qr_enabled', v_qr_enabled,
      'has_qr_image', (v_qr_image_url <> ''),
      'qr_image_changed', (
        v_qr_image_url is distinct from v_existing_qr_url
        or v_qr_image_path is distinct from v_existing_qr_path
      )
    )
  );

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
-- 2. SHIPPING & REFUND SCHEMA CONSTRAINTS (IDEMPOTENT)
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

-- ============================================================================
-- 3. CUSTOMER BUNDLE FETCH (INCLUDE REJECTION REASON & NOTES)
-- ============================================================================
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
  v_prev_pass text;
  v_prev_bucket text;
  v_prev_entered timestamptz;
  v_next_entered timestamptz;
  v_next_status text;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_shipping_order_id, p_access_token);
  if v_prq_id is null then
    raise exception 'Shipping order not found or invalid access token';
  end if;

  -- Serialize active-queue tail assignment across concurrent requests
  perform pg_advisory_xact_lock(hashtext('somplay_shipping_queue_reassign'));

  select * into v_prq
  from public.payment_verification_requests
  where id = v_prq_id
  for update;

  if not found or v_prq.status <> 'approved' then
    raise exception 'Verified payment is required before requesting a new queue number';
  end if;

  select * into v_shp
  from public.shipping_orders
  where payment_request_id = v_prq_id
  for update;

  if not found then
    raise exception 'Shipping order not found';
  end if;

  if exists (select 1 from public.refund_requests where payment_request_id = v_prq.id) then
    raise exception 'Cannot assign a new queue number because a refund request exists for this order';
  end if;

  if v_shp.status in ('topup_in_progress', 'completed', 'refunded', 'refund_pending', 'refund_rejected')
     or exists (
       select 1 from public.shipping_code_rounds r
       where r.shipping_order_id = v_shp.id
         and r.status = 'verified_success'
     ) then
    raise exception 'A new queue number cannot be assigned in the current order state';
  end if;

  if v_shp.queue_pass_status not in ('passed_once', 'passed_again') then
    raise exception 'A new queue number can only be requested when your queue turn has passed';
  end if;

  v_prev_pass := v_shp.queue_pass_status;
  v_prev_bucket := v_shp.queue_bucket;
  v_prev_entered := v_shp.queue_entered_at;

  select greatest(
    clock_timestamp(),
    coalesce(max(s.queue_entered_at), clock_timestamp()) + interval '1 millisecond'
  )
  into v_next_entered
  from public.shipping_orders s
  where s.queue_bucket = 'active'
    and s.id <> v_shp.id;

  v_next_status := case
    when v_shp.status in ('frozen_by_staff', 'incomplete_order', 'escalated_to_support')
      or v_shp.queue_bucket <> 'active' then
      case
        when v_shp.email_verification_status = 'verified_successfully' then 'awaiting_verification_code'
        when v_shp.email_verification_status = 'not_verified' then 'email_not_verified'
        else 'awaiting_account_email'
      end
    else v_shp.status
  end;

  update public.shipping_orders
  set queue_bucket = 'active',
      queue_entered_at = v_next_entered,
      queue_pass_status = 'resolved',
      status = v_next_status,
      assigned_employee_id = null,
      employee_lock_expires_at = null,
      customer_last_seen_at = now(),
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
-- 5. STRICT CUSTOMER REFUND REQUEST (CASE A & CASE B ONLY, IDEMPOTENT)
-- ============================================================================
drop function if exists public.customer_request_refund(text, uuid, text, text);
drop function if exists public.customer_request_refund(text, uuid, text);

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
  v_is_case_a boolean := false;
  v_is_case_b boolean := false;
  v_has_verified_code boolean := false;
  v_has_exhausted_round boolean := false;
  v_trigger text;
  v_reason text;
  v_rfd_id text;
begin
  v_prq_id := public.resolve_authorized_prq_id(p_order_ref, p_access_token);
  if v_prq_id is null then
    raise exception 'Order not found or invalid access token';
  end if;

  -- Canonical lock order: payment_verification_requests -> shipping_orders -> refund_requests
  select * into v_prq
  from public.payment_verification_requests
  where id = v_prq_id
  for update;

  if not found or v_prq.status <> 'approved' then
    raise exception 'Refund can only be requested after payment verification succeeds';
  end if;

  select * into v_shp
  from public.shipping_orders
  where payment_request_id = v_prq.id
  for update;

  if not found then
    raise exception 'Shipping order has not reached verification stage yet';
  end if;

  -- Check if a refund request already exists for this order (max 1 refund per order)
  select * into v_existing_rfd
  from public.refund_requests
  where payment_request_id = v_prq.id
  order by created_at desc
  limit 1
  for update;

  if found then
    -- Idempotent replay when duplicate submission hits while refund is pending
    if v_existing_rfd.status in ('pending_review', 'escalated_mismatch_review', 'approved_for_manual_payout') then
      if v_shp.status <> 'refund_pending' or v_shp.queue_bucket <> 'closed' then
        update public.shipping_orders
        set status = 'refund_pending',
            queue_bucket = 'closed',
            assigned_employee_id = null,
            employee_lock_expires_at = null
        where id = v_shp.id;
      end if;
      return public.get_customer_order_bundle(v_prq.id, p_access_token);
    end if;
    raise exception 'A refund request has already been processed for this order';
  end if;

  -- Require verified original sender phone number from payment verification
  if nullif(trim(coalesce(v_prq.verified_sender_phone_raw, '')), '') is null
     or nullif(trim(coalesce(v_prq.verified_sender_phone_normalized, '')), '') is null
     or char_length(v_prq.verified_sender_phone_normalized) < 7 then
    raise exception 'Original verified sender payment phone number is missing on this order. Please contact customer support.';
  end if;

  -- Block strictly after email & code verification succeed or when order is closed/completed/refunded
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

  select exists (
    select 1
    from public.shipping_code_rounds r
    where r.shipping_order_id = v_shp.id
      and r.status = 'exhausted'
  ) into v_has_exhausted_round;

  -- Case A: Email or Verification Code failure
  v_is_case_a := (
    v_shp.status in ('email_not_verified', 'code_not_verified')
    or v_shp.email_verification_status = 'not_verified'
    or (v_shp.email_verification_status = 'verified_successfully' and v_has_exhausted_round)
  );

  -- Case B: Queue number was missed before verification succeeded
  v_is_case_b := (
    v_shp.queue_pass_status in ('passed_once', 'passed_again')
  );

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
        when v_shp.status = 'code_not_verified' or v_has_exhausted_round
          then 'Customer requested refund after verification code failed'
        else 'Customer requested refund after email verification failed'
      end
    );
  end if;

  v_rfd_id := public.generate_somplay_code_id('RFD');
  while exists (select 1 from public.refund_requests where id = v_rfd_id) loop
    v_rfd_id := public.generate_somplay_code_id('RFD');
  end loop;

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

  -- Remove order from active purchase / fulfillment queue so customer cannot resume it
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
      correction_phase_expires_at = null,
      customer_status_note = 'Refund request submitted. Processing within 24 hours.'
  where id = v_shp.id;

  -- Close any open code rounds cleanly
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
      'source_trigger', v_trigger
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
  v_rows jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.is_store_admin() then
    raise exception 'Administrator access required to view Refund Requests';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'payment_request_id', q.payment_request_id,
    'shipping_order_id', q.shipping_order_id,
    'verified_original_sender_raw', q.verified_original_sender_raw,
    'claimed_sender_phone_raw', q.claimed_sender_phone_raw,
    'phone_match_status', q.phone_match_status,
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
  v_clean_note text := left(trim(coalesce(p_note, '')), 500);
  v_actor_name text;
  v_prev_status text;
  v_next_status text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.is_store_admin() then
    raise exception 'Only Administrators may complete or reject refund requests';
  end if;

  select * into v_admin
  from public.profiles
  where id = auth.uid() and role = 'admin' and is_staff_active = true;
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
  if not found then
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
          customer_status_note = 'Your refund has been completed and returned to your original payment sender number.'
      where id = v_rfd.shipping_order_id;
    end if;
  else
    -- Optional rejection reason: blank is permitted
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
    'verified_original_sender_raw', v_rfd.verified_original_sender_raw
  );
end;
$$;

revoke all on function public.admin_decide_refund_request(text, text, text) from public, anon, authenticated;
grant execute on function public.admin_decide_refund_request(text, text, text) to authenticated;

-- Lock down legacy staff_review_refund and staff_confirm_refund_payout to Admin-only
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
  if not found then raise exception 'Refund request not found'; end if;
  if v_rfd.status not in ('pending_review', 'escalated_mismatch_review') then
    raise exception 'Refund request is no longer awaiting review';
  end if;

  v_prev_status := v_rfd.status;

  if p_action in ('approve_for_manual_payout', 'admin_override_mismatch_approve') then
    if v_rfd.verified_original_sender_raw is null or v_rfd.verified_original_sender_norm is null then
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
  if not found then raise exception 'Refund request not found'; end if;

  if v_rfd.status not in ('pending_review', 'escalated_mismatch_review', 'approved_for_manual_payout') then
    raise exception 'Refund request has already been finalized';
  end if;

  v_prev_status := v_rfd.status;

  if p_action = 'confirm_completed' then
    if v_rfd.verified_original_sender_raw is null or v_rfd.verified_original_sender_norm is null then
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

commit;
