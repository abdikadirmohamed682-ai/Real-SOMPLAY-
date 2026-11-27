-- SOMPLAY Coins & Packs Store Products (Migration 009)
-- Safe & idempotent: creates public.store_products, RLS policies,
-- staff authorization helper, Supabase Storage bucket for product images,
-- and Realtime publication entry without modifying existing tables.

-- 1. STAFF AUTHORIZATION HELPER (admin or employee)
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
    );
$$;

revoke all on function public.is_store_staff() from public, anon, authenticated;
grant execute on function public.is_store_staff() to anon, authenticated;

-- 2. STORE PRODUCTS TABLE
create table if not exists public.store_products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  product_type text not null check (product_type in ('discount', 'coins', 'packs')),
  platform text not null default 'android' check (platform in ('android', 'ios')),
  image_url text not null default '',
  coin_amount integer check (coin_amount is null or coin_amount > 0),
  original_price numeric(10, 2) check (original_price is null or original_price >= 0),
  current_price numeric(10, 2) not null check (current_price >= 0),
  discount_percentage numeric(5, 2) check (
    discount_percentage is null
    or (discount_percentage >= 0 and discount_percentage <= 100)
  ),
  is_active boolean not null default true,
  display_order integer not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint store_product_name_valid check (char_length(trim(name)) between 1 and 120)
);

create index if not exists idx_store_products_catalog
  on public.store_products (platform, product_type, is_active, display_order asc, created_at asc);

drop trigger if exists trg_store_products_updated_at on public.store_products;
create trigger trg_store_products_updated_at
  before update on public.store_products
  for each row execute function public.set_updated_at();

-- 3. ROW LEVEL SECURITY & PERMISSIONS
alter table public.store_products enable row level security;

revoke all on table public.store_products from public, anon, authenticated;
grant select on table public.store_products to anon, authenticated;
grant insert, update, delete on table public.store_products to authenticated;

drop policy if exists "Public can view active store products" on public.store_products;
create policy "Public can view active store products"
  on public.store_products for select
  to anon, authenticated
  using (is_active = true or public.is_store_staff());

drop policy if exists "Staff can insert store products" on public.store_products;
create policy "Staff can insert store products"
  on public.store_products for insert
  to authenticated
  with check (public.is_store_staff());

drop policy if exists "Staff can update store products" on public.store_products;
create policy "Staff can update store products"
  on public.store_products for update
  to authenticated
  using (public.is_store_staff())
  with check (public.is_store_staff());

drop policy if exists "Staff can delete store products" on public.store_products;
create policy "Staff can delete store products"
  on public.store_products for delete
  to authenticated
  using (public.is_store_staff());

-- 4. SUPABASE STORAGE BUCKET FOR STORE PRODUCT IMAGES
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'store-product-images',
  'store-product-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view store product images" on storage.objects;
create policy "Public can view store product images"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'store-product-images');

drop policy if exists "Staff can upload store product images" on storage.objects;
create policy "Staff can upload store product images"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'store-product-images'
    and public.is_store_staff()
  );

drop policy if exists "Staff can update store product images" on storage.objects;
create policy "Staff can update store product images"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'store-product-images'
    and public.is_store_staff()
  )
  with check (
    bucket_id = 'store-product-images'
    and public.is_store_staff()
  );

drop policy if exists "Staff can delete store product images" on storage.objects;
create policy "Staff can delete store product images"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'store-product-images'
    and public.is_store_staff()
  );

-- 5. REALTIME PUBLICATION (idempotent)
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'store_products'
  ) then
    alter publication supabase_realtime add table public.store_products;
  end if;
end
$$;
