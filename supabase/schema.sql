-- Nebula Technologies: database setup.
-- Paste this whole file into Supabase > SQL Editor and press Run.
-- It is safe to run again: it never overwrites products you have already edited.

-- ---------- Tables ----------

create table if not exists public.categories (
  id text primary key check (id ~ '^[a-z0-9-]+$'),
  label text not null check (length(trim(label)) between 1 and 60),
  tag text not null check (length(trim(tag)) between 1 and 30),
  kind text not null check (kind in ('iphone', 'accessory')),
  art text not null default 'case',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.valid_product_options(o jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(o) <> 'array' or jsonb_array_length(o) = 0 then false
    else not exists (
      select 1 from jsonb_array_elements(o) e
      where jsonb_typeof(e -> 'label') is distinct from 'string'
         or length(trim(e ->> 'label')) = 0
         or jsonb_typeof(e -> 'price') is distinct from 'number'
         or (e ->> 'price')::numeric < 0
    )
  end
$$;

create table if not exists public.products (
  id text primary key default gen_random_uuid()::text,
  name text not null check (length(trim(name)) between 1 and 120),
  category_id text not null references public.categories (id) on update cascade on delete restrict,
  blurb text not null default '',
  specs jsonb not null default '[]'::jsonb check (jsonb_typeof(specs) = 'array'),
  art text not null default 'pro',
  tint text not null default '#d8d6d0' check (tint ~ '^#[0-9a-fA-F]{6}$'),
  image_url text check (image_url is null or image_url ~ '^https://'),
  options jsonb not null check (public.valid_product_options(options)),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  trending_order integer,
  pick_order integer,
  is_hero boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists products_category_idx on public.products (category_id);
create unique index if not exists products_one_hero_idx on public.products (is_hero) where is_hero;

-- Who may edit the shop. Rows are only ever added from the SQL Editor (see make-admin.sql).
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end
$$;

drop trigger if exists categories_updated_at on public.categories;
create trigger categories_updated_at before update on public.categories
  for each row execute function public.set_updated_at();

drop trigger if exists products_updated_at on public.products;
create trigger products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

-- ---------- Access rules ----------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Moves the hero spot in one step, so the shop never has zero or two heroes mid-change.
create or replace function public.set_hero(product_id text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.products set is_hero = false where is_hero;
  if product_id is not null then
    update public.products set is_hero = true where id = product_id;
  end if;
end
$$;

revoke all on function public.set_hero(text) from public, anon;
grant execute on function public.set_hero(text) to authenticated;

alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.admins enable row level security;

revoke all on public.categories, public.products, public.admins from anon, authenticated;
grant select on public.categories, public.products to anon;
grant select, insert, update, delete on public.categories, public.products to authenticated;
grant select on public.admins to authenticated;

drop policy if exists "Anyone sees visible categories" on public.categories;
create policy "Anyone sees visible categories" on public.categories
  for select to anon using (is_active);

drop policy if exists "Signed-in users see visible categories, admins see all" on public.categories;
create policy "Signed-in users see visible categories, admins see all" on public.categories
  for select to authenticated using (is_active or public.is_admin());

drop policy if exists "Admins add categories" on public.categories;
create policy "Admins add categories" on public.categories
  for insert to authenticated with check (public.is_admin());

drop policy if exists "Admins change categories" on public.categories;
create policy "Admins change categories" on public.categories
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins delete categories" on public.categories;
create policy "Admins delete categories" on public.categories
  for delete to authenticated using (public.is_admin());

drop policy if exists "Anyone sees visible products" on public.products;
create policy "Anyone sees visible products" on public.products
  for select to anon using (is_active);

drop policy if exists "Signed-in users see visible products, admins see all" on public.products;
create policy "Signed-in users see visible products, admins see all" on public.products
  for select to authenticated using (is_active or public.is_admin());

drop policy if exists "Admins add products" on public.products;
create policy "Admins add products" on public.products
  for insert to authenticated with check (public.is_admin());

drop policy if exists "Admins change products" on public.products;
create policy "Admins change products" on public.products
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins delete products" on public.products;
create policy "Admins delete products" on public.products
  for delete to authenticated using (public.is_admin());

drop policy if exists "Users see their own admin row" on public.admins;
create policy "Users see their own admin row" on public.admins
  for select to authenticated using (user_id = auth.uid());

-- ---------- Product photos ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Admins see product photos" on storage.objects;
create policy "Admins see product photos" on storage.objects
  for select to authenticated using (bucket_id = 'product-images' and public.is_admin());

drop policy if exists "Admins add product photos" on storage.objects;
create policy "Admins add product photos" on storage.objects
  for insert to authenticated with check (bucket_id = 'product-images' and public.is_admin());

drop policy if exists "Admins change product photos" on storage.objects;
create policy "Admins change product photos" on storage.objects
  for update to authenticated using (bucket_id = 'product-images' and public.is_admin())
  with check (bucket_id = 'product-images' and public.is_admin());

drop policy if exists "Admins delete product photos" on storage.objects;
create policy "Admins delete product photos" on storage.objects
  for delete to authenticated using (bucket_id = 'product-images' and public.is_admin());

-- ---------- Starting catalogue (SAMPLE PRICES: update them in the dashboard) ----------

insert into public.categories (id, label, tag, kind, art, sort_order) values
  ('new', 'New iPhones', 'New', 'iphone', 'pro', 10),
  ('used', 'UK Used iPhones', 'UK Used', 'iphone', 'square3', 20),
  ('protect', 'Cases & Protection', 'Accessory', 'accessory', 'case', 30),
  ('power', 'Power', 'Accessory', 'accessory', 'stand', 40),
  ('sound', 'Sound', 'Accessory', 'accessory', 'buds', 50),
  ('carry', 'Carry', 'Accessory', 'accessory', 'strap', 60)
on conflict (id) do nothing;

insert into public.products (id, name, category_id, blurb, specs, art, tint, options, sort_order, trending_order, pick_order, is_hero) values
  ('ip18pm', 'iPhone 18 Pro Max', 'new', 'The largest Pro. Brand new and sealed.', '["Brand new, sealed","Pro triple camera"]'::jsonb, 'pro', '#3a3a3c', '[{"label":"256GB","price":2450000},{"label":"512GB","price":2800000},{"label":"1TB","price":3250000}]'::jsonb, 10, 1, null, true),
  ('ip18p', 'iPhone 18 Pro', 'new', 'Pro cameras and performance in the smaller size.', '["Brand new, sealed","Pro triple camera"]'::jsonb, 'pro', '#c9c6bf', '[{"label":"256GB","price":2150000},{"label":"512GB","price":2480000},{"label":"1TB","price":2900000}]'::jsonb, 20, 2, null, false),
  ('ipair', 'iPhone Air', 'new', 'The thinnest iPhone, for people who want less in the pocket.', '["Brand new, sealed","Single rear camera"]'::jsonb, 'air', '#e4e2dc', '[{"label":"256GB","price":1650000},{"label":"512GB","price":1900000},{"label":"1TB","price":2250000}]'::jsonb, 30, null, null, false),
  ('ip17pm', 'iPhone 17 Pro Max', 'new', 'Last year''s largest Pro with a long battery life.', '["Brand new, sealed","Pro triple camera"]'::jsonb, 'pro', '#b8561f', '[{"label":"256GB","price":2050000},{"label":"512GB","price":2350000},{"label":"1TB","price":2750000},{"label":"2TB","price":3300000}]'::jsonb, 40, null, null, false),
  ('ip17', 'iPhone 17', 'new', 'The everyday iPhone that suits most people.', '["Brand new, sealed","Dual rear camera"]'::jsonb, 'pill', '#a9b8c9', '[{"label":"256GB","price":1250000},{"label":"512GB","price":1500000}]'::jsonb, 50, 3, null, false),
  ('ip16', 'iPhone 16', 'new', 'A new iPhone at a friendlier price.', '["Brand new, sealed","Dual rear camera"]'::jsonb, 'pill', '#d8d6d0', '[{"label":"128GB","price":1000000},{"label":"256GB","price":1150000}]'::jsonb, 60, null, null, false),
  ('uk16pm', 'UK Used iPhone 16 Pro Max', 'used', 'Big screen and Pro cameras for much less than new.', '["UK Used","Battery health shown at handover"]'::jsonb, 'square3', '#c7c2b6', '[{"label":"256GB","price":1500000},{"label":"512GB","price":1700000}]'::jsonb, 70, 4, null, false),
  ('uk15pm', 'UK Used iPhone 15 Pro Max', 'used', 'Titanium body and USB-C, still a strong all-rounder.', '["UK Used","Battery health shown at handover"]'::jsonb, 'square3', '#4b4e52', '[{"label":"256GB","price":1150000},{"label":"512GB","price":1300000}]'::jsonb, 80, null, null, false),
  ('uk15p', 'UK Used iPhone 15 Pro', 'used', 'Pro power in a size that fits one hand.', '["UK Used","Battery health shown at handover"]'::jsonb, 'square3', '#dad6cc', '[{"label":"128GB","price":880000},{"label":"256GB","price":980000}]'::jsonb, 90, null, null, false),
  ('uk14pm', 'UK Used iPhone 14 Pro Max', 'used', 'Dynamic Island and a large display on a smaller budget.', '["UK Used","Battery health shown at handover"]'::jsonb, 'square3', '#5a4b63', '[{"label":"128GB","price":780000},{"label":"256GB","price":860000}]'::jsonb, 100, null, null, false),
  ('uk13', 'UK Used iPhone 13', 'used', 'A dependable first iPhone that still runs the latest apps.', '["UK Used","Battery health shown at handover"]'::jsonb, 'square2', '#e8a6ad', '[{"label":"128GB","price":460000},{"label":"256GB","price":530000}]'::jsonb, 110, null, null, false),
  ('uk12', 'UK Used iPhone 12', 'used', 'Our lowest-priced way into iPhone.', '["UK Used","Battery health shown at handover"]'::jsonb, 'square2', '#2c3f55', '[{"label":"64GB","price":300000},{"label":"128GB","price":350000}]'::jsonb, 120, null, null, false),
  ('case-aramid', 'Aramid Fibre Magnetic Case', 'protect', 'Very thin, very strong, and it snaps to magnetic chargers.', '["Magnetic ring built in","Tell us your iPhone model"]'::jsonb, 'case', '#2a2a2a', '[{"label":"Standard","price":45000}]'::jsonb, 130, null, 1, false),
  ('case-clear', 'Crystal Clear Magnetic Case', 'protect', 'Shows off the colour you paid for and resists yellowing.', '["Magnetic ring built in","Tell us your iPhone model"]'::jsonb, 'case', '#f4f4f2', '[{"label":"Standard","price":22000}]'::jsonb, 140, null, null, false),
  ('glass', 'Edge-to-Edge Screen Guard', 'protect', 'Tempered glass with an alignment frame for a clean fit.', '["Includes fitting frame","Tell us your iPhone model"]'::jsonb, 'glass', '#eef1f2', '[{"label":"Standard","price":12000}]'::jsonb, 150, null, null, false),
  ('lens', 'Camera Lens Guard Set', 'protect', 'Individual metal-ringed guards for each camera lens.', '["One set per phone","Tell us your iPhone model"]'::jsonb, 'lens', '#d9d9d6', '[{"label":"Standard","price":15000}]'::jsonb, 160, null, null, false),
  ('gan', '35W Dual USB-C GaN Charger', 'power', 'Small enough for a pocket, with enough power for two devices.', '["Two USB-C ports","35W total output"]'::jsonb, 'charger', '#f4f4f2', '[{"label":"Standard","price":38000}]'::jsonb, 170, null, 2, false),
  ('stand', '3-in-1 Magnetic Charging Stand', 'power', 'Charges your iPhone, watch and earbuds from one spot.', '["Magnetic phone mount","Folds for travel"]'::jsonb, 'stand', '#d8d6d0', '[{"label":"Standard","price":95000}]'::jsonb, 180, null, 3, false),
  ('bank', '10,000mAh Magnetic Power Bank', 'power', 'Snaps on and charges without a cable in the way.', '["Wireless and USB-C","10,000mAh capacity"]'::jsonb, 'bank', '#3a3a3c', '[{"label":"Standard","price":70000}]'::jsonb, 190, null, null, false),
  ('cable', 'Braided USB-C Fast Cable', 'power', 'A woven cable that doesn''t give up at the neck.', '["USB-C to USB-C","Fast-charge rated"]'::jsonb, 'cable', '#3a3a3c', '[{"label":"1m","price":14000},{"label":"2m","price":19000}]'::jsonb, 200, null, null, false),
  ('buds', 'AirPods Pro', 'sound', 'Active noise cancellation with an easy iPhone pairing.', '["Noise cancellation","USB-C charging case"]'::jsonb, 'buds', '#ffffff', '[{"label":"Standard","price":390000}]'::jsonb, 210, null, 4, false),
  ('buds-lite', 'AirPods', 'sound', 'The simple, comfortable everyday pair.', '["Open-fit design","USB-C charging case"]'::jsonb, 'buds', '#f4f4f2', '[{"label":"Standard","price":240000}]'::jsonb, 220, null, null, false),
  ('strap', 'Woven Crossbody Phone Strap', 'carry', 'Wear your phone and keep both hands free.', '["Adjustable length","Works with most cases"]'::jsonb, 'strap', '#3a3a3c', '[{"label":"Standard","price":28000}]'::jsonb, 230, null, null, false),
  ('wallet', 'Magnetic Leather Card Wallet', 'carry', 'Holds your everyday cards on the back of your phone.', '["Holds up to three cards","Magnetic attachment"]'::jsonb, 'wallet', '#7a4a2b', '[{"label":"Standard","price":42000}]'::jsonb, 240, null, null, false),
  ('tag', 'AirTag', 'carry', 'Find your keys, bag or luggage in the Find My app.', '["Works with Find My","Replaceable battery"]'::jsonb, 'tag', '#f4f4f2', '[{"label":"Single","price":42000},{"label":"4-pack","price":145000}]'::jsonb, 250, null, null, false)
on conflict (id) do nothing;
