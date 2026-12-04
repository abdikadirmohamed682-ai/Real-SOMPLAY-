-- ============================================================================
-- SOMPLAY MIGRATION 013: QR Image Storage/Checkout & Shipping product_type
-- ============================================================================
-- Prerequisites: Migrations 001-012 already applied.
-- Strictly narrow, additive & idempotent:
--   - NEVER clears, resets, overwrites, or disables existing store_settings rows.
--   - Does NOT modify create_payment_request or staff_get_shipping_order_detail.
--   - Does NOT modify RLS or grants on existing order/payment/token tables.
-- ============================================================================

begin;

-- ============================================================================
-- 1. ADMIN-ONLY PAYMENT QR CODE STORAGE BUCKET (store-payment-qr)
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'store-payment-qr',
  'store-payment-qr',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do nothing;

drop policy if exists "Public can view payment QR images" on storage.objects;
drop policy if exists "Admin can upload payment QR images" on storage.objects;
drop policy if exists "Admin can update payment QR images" on storage.objects;
drop policy if exists "Admin can delete payment QR images" on storage.objects;
drop policy if exists "Restrict store-payment-qr insert to admin" on storage.objects;
drop policy if exists "Restrict store-payment-qr update to admin" on storage.objects;
drop policy if exists "Restrict store-payment-qr delete to admin" on storage.objects;
drop policy if exists "Restrict store-payment-qr anon insert" on storage.objects;
drop policy if exists "Restrict store-payment-qr anon update" on storage.objects;
drop policy if exists "Restrict store-payment-qr anon delete" on storage.objects;

-- Public read so active customer checkout can render the saved QR image
create policy "Public can view payment QR images"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'store-payment-qr');

-- Permissive admin-only writes restricted strictly to qr/ folder
create policy "Admin can upload payment QR images"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'store-payment-qr'
    and public.is_store_admin()
    and (storage.foldername(name))[1] = 'qr'
    and name like 'qr/%'
    and left(name, 1) <> '/'
    and position('..' in name) = 0
  );

create policy "Admin can update payment QR images"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'store-payment-qr'
    and public.is_store_admin()
    and (storage.foldername(name))[1] = 'qr'
    and name like 'qr/%'
    and left(name, 1) <> '/'
    and position('..' in name) = 0
  )
  with check (
    bucket_id = 'store-payment-qr'
    and public.is_store_admin()
    and (storage.foldername(name))[1] = 'qr'
    and name like 'qr/%'
    and left(name, 1) <> '/'
    and position('..' in name) = 0
  );

create policy "Admin can delete payment QR images"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'store-payment-qr'
    and public.is_store_admin()
    and (storage.foldername(name))[1] = 'qr'
    and name like 'qr/%'
    and left(name, 1) <> '/'
    and position('..' in name) = 0
  );

-- Restrictive policies guaranteeing anon and non-admin staff can never write
create policy "Restrict store-payment-qr insert to admin"
  on storage.objects
  as restrictive
  for insert
  to authenticated
  with check (
    bucket_id is distinct from 'store-payment-qr'
    or (
      public.is_store_admin()
      and (storage.foldername(name))[1] = 'qr'
      and name like 'qr/%'
      and left(name, 1) <> '/'
      and position('..' in name) = 0
    )
  );

create policy "Restrict store-payment-qr update to admin"
  on storage.objects
  as restrictive
  for update
  to authenticated
  using (
    bucket_id is distinct from 'store-payment-qr'
    or (
      public.is_store_admin()
      and (storage.foldername(name))[1] = 'qr'
      and name like 'qr/%'
      and left(name, 1) <> '/'
      and position('..' in name) = 0
    )
  )
  with check (
    bucket_id is distinct from 'store-payment-qr'
    or (
      public.is_store_admin()
      and (storage.foldername(name))[1] = 'qr'
      and name like 'qr/%'
      and left(name, 1) <> '/'
      and position('..' in name) = 0
    )
  );

create policy "Restrict store-payment-qr delete to admin"
  on storage.objects
  as restrictive
  for delete
  to authenticated
  using (
    bucket_id is distinct from 'store-payment-qr'
    or (
      public.is_store_admin()
      and (storage.foldername(name))[1] = 'qr'
      and name like 'qr/%'
      and left(name, 1) <> '/'
      and position('..' in name) = 0
    )
  );

create policy "Restrict store-payment-qr anon insert"
  on storage.objects
  as restrictive
  for insert
  to anon
  with check (bucket_id is distinct from 'store-payment-qr');

create policy "Restrict store-payment-qr anon update"
  on storage.objects
  as restrictive
  for update
  to anon
  using (bucket_id is distinct from 'store-payment-qr')
  with check (bucket_id is distinct from 'store-payment-qr');

create policy "Restrict store-payment-qr anon delete"
  on storage.objects
  as restrictive
  for delete
  to anon
  using (bucket_id is distinct from 'store-payment-qr');

-- ============================================================================
-- 2. CHECKOUT & ADMIN STORE SETTINGS RPC UPDATES FOR QR IMAGE SUPPORT
--    (Preserves all existing/disabled wallet credentials, merges JSONB safely,
--     validates qr_image_path inside qr/, and logs secret-free audit events)
-- ============================================================================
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
  v_qr_image_url text := '';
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
  if v_qr_enabled then
    v_qr_image_url := trim(coalesce(v_row.payment_settings ->> 'qr_image_url', ''));
    if v_qr_image_url !~* '^(https?://|/(?!/))' then
      v_qr_image_url := '';
    end if;
  end if;

  return jsonb_build_object(
    'wallets', v_wallets,
    'qr_enabled', v_qr_enabled,
    'qr_account_name', case when v_qr_enabled then coalesce(v_row.payment_settings ->> 'qr_account_name', '') else '' end,
    'qr_account_number', case when v_qr_enabled then coalesce(v_row.payment_settings ->> 'qr_account_number', '') else '' end,
    'qr_image_url', v_qr_image_url
  );
end;
$$;

revoke all on function public.get_checkout_payment_settings(uuid) from public, anon, authenticated;
grant execute on function public.get_checkout_payment_settings(uuid) to anon, authenticated;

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

  -- 1) Preserve all existing wallets (including disabled wallets and existing IDs),
  --    merging incoming updates without ever erasing existing names or receiving numbers
  --    when incoming fields are omitted, null, or blank.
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

  -- 2) Append any newly provided allowed wallets not yet present in v_existing_wallets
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

  -- 3) Preserve and validate QR settings without wiping omitted/blank fields unexpectedly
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

  -- 4) Safe JSONB merge (preserving unmentioned/extra keys across all three JSONB columns)
  v_merged_store := v_existing_store || p_store_settings;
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

  -- 5) Secret-free audit logging (never logs wallet receiving numbers or QR account numbers)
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
-- 3. LEAST-PRIVILEGE SHIPPING product_type VISIBILITY
--    (create_payment_request and staff_get_shipping_order_detail intentionally
--     not modified so live Migration 012 behavior remains untouched)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.staff_list_shipping_queue(p_bucket text DEFAULT 'active'::text, p_limit integer DEFAULT 150)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_staff public.profiles;
  v_is_admin boolean;
  v_can_ship boolean;
  v_can_email boolean;
  v_can_code boolean;
  v_can_pay boolean;
  v_can_unassigned boolean;
  v_now timestamptz := now();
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
  v_can_pay := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'payment');
  v_can_unassigned := v_is_admin or public.staff_has_capability(v_staff.staff_permissions, 'unassigned');
  if not (v_can_ship or v_can_email or v_can_code) then
    raise exception 'Shipping, email, or code verification permission required';
  end if;
  with active_fifo as (
    select
      s.id,
      row_number() over (order by s.queue_entered_at asc, s.created_at asc, s.id asc) as global_pos
    from public.shipping_orders s
    where s.queue_bucket = 'active'
  )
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
    'product_type', q.product_type,
    'platform', q.platform,
    'expected_price', case when v_can_pay then q.expected_price else null end,
    'email_verification_status', q.email_verification_status,
    'active_code_round', q.active_code_round,
    'total_code_attempts_used', q.total_code_attempts_used,
    'assigned_employee_id', q.assigned_employee_id,
    'correction_phase', q.correction_phase,
    'correction_phase_expires_at', q.correction_phase_expires_at,
    'timer_expired_flag', q.timer_expired_flag,
    'queue_entered_at', q.queue_entered_at,
    'created_at', q.created_at
  ) order by q.queue_entered_at asc, q.created_at asc, q.id asc), '[]'::jsonb)
  into v_rows
  from (
    select
      s.*,
      prq.product_name,
      prq.product_type,
      prq.platform,
      prq.expected_price,
      af.global_pos as queue_position
    from public.shipping_orders s
    join public.payment_verification_requests prq on prq.id = s.payment_request_id
    left join active_fifo af on af.id = s.id
    where (p_bucket is null or s.queue_bucket = p_bucket)
      and (
        v_is_admin
        or s.assigned_employee_id = v_staff.id
        or (
          v_can_unassigned
          and not public.is_shipping_order_lock_held_by_other(
            s.assigned_employee_id,
            s.employee_lock_expires_at,
            v_staff.id,
            v_now
          )
        )
      )
    order by s.queue_entered_at asc, s.created_at asc, s.id asc
    limit greatest(1, least(coalesce(p_limit, 150), 300))
  ) q;
  return v_rows;
end;
$function$;

revoke all on function public.staff_list_shipping_queue(text, integer) from public, anon, authenticated;
grant execute on function public.staff_list_shipping_queue(text, integer) to authenticated;

commit;
