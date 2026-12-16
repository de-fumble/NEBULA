-- Nebula Technologies: iPhone image catalogue.
-- Paste this whole file into Supabase > SQL Editor and press Run. Run schema.sql first.
-- It is safe to run again: it never changes images or edits you have made.

-- ---------- Tables ----------

create table if not exists public.iphone_models (
  id uuid primary key default gen_random_uuid(),
  model_name text not null unique check (length(trim(model_name)) between 1 and 80),
  model_slug text not null unique check (model_slug ~ '^[a-z0-9-]+$'),
  generation text not null,
  release_year integer not null check (release_year between 2007 and 2100),
  model_numbers text[] not null default '{}',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- storage_path, public_image_url and image_metadata always mirror the variant's main
-- approved image. A trigger keeps them current: set them through iphone_variant_images.
create table if not exists public.iphone_variants (
  id uuid primary key default gen_random_uuid(),
  model_id uuid not null references public.iphone_models (id) on delete cascade,
  colour_name text not null check (length(trim(colour_name)) between 1 and 60),
  colour_slug text not null check (colour_slug ~ '^[a-z0-9-]+$'),
  storage_path text,
  public_image_url text,
  image_metadata jsonb not null default '{}'::jsonb,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (model_id, colour_slug)
);

create table if not exists public.iphone_variant_images (
  id uuid primary key default gen_random_uuid(),
  variant_id uuid not null references public.iphone_variants (id) on delete cascade,
  image_type text not null default 'product' check (image_type ~ '^[a-z0-9-]+$'),
  storage_path text not null unique,
  public_image_url text not null check (public_image_url ~ '^https://'),
  width integer check (width > 0),
  height integer check (height > 0),
  bytes integer check (bytes > 0),
  sha256 text not null unique,
  -- Where the image came from and the right to use it. Required for every image.
  source_name text not null check (length(trim(source_name)) > 0),
  source_id text not null,
  source_url text check (source_url is null or source_url ~ '^https://'),
  author text,
  license_name text not null check (length(trim(license_name)) > 0),
  license_url text check (license_url is null or license_url ~ '^https://'),
  attribution text,
  attribution_required boolean not null default false,
  -- Customers only ever see approved images.
  review_status text not null default 'pending' check (review_status in ('pending', 'approved', 'rejected')),
  is_primary boolean not null default false,
  sort_order integer not null default 0,
  image_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_name, source_id)
);

create index if not exists iphone_variants_model_idx on public.iphone_variants (model_id);
create index if not exists iphone_images_variant_idx on public.iphone_variant_images (variant_id);
create unique index if not exists iphone_images_one_primary_idx on public.iphone_variant_images (variant_id) where is_primary;

drop trigger if exists iphone_models_updated_at on public.iphone_models;
create trigger iphone_models_updated_at before update on public.iphone_models
  for each row execute function public.set_updated_at();

drop trigger if exists iphone_variants_updated_at on public.iphone_variants;
create trigger iphone_variants_updated_at before update on public.iphone_variants
  for each row execute function public.set_updated_at();

drop trigger if exists iphone_images_updated_at on public.iphone_variant_images;
create trigger iphone_images_updated_at before update on public.iphone_variant_images
  for each row execute function public.set_updated_at();

-- Copies the main approved image onto its variant.
create or replace function public.sync_iphone_variant_image()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid := coalesce(new.variant_id, old.variant_id);
  best record;
begin
  select storage_path, public_image_url, width, height, source_name, author, license_name, attribution
    into best
    from public.iphone_variant_images
    where variant_id = target and review_status = 'approved'
    order by is_primary desc, sort_order, created_at
    limit 1;
  update public.iphone_variants set
    storage_path = best.storage_path,
    public_image_url = best.public_image_url,
    image_metadata = case when best.storage_path is null then '{}'::jsonb else jsonb_build_object(
      'width', best.width, 'height', best.height, 'source_name', best.source_name,
      'author', best.author, 'license_name', best.license_name, 'attribution', best.attribution) end
    where id = target;
  return coalesce(new, old);
end
$$;

revoke all on function public.sync_iphone_variant_image() from public, anon, authenticated;

drop trigger if exists iphone_images_sync on public.iphone_variant_images;
create trigger iphone_images_sync after insert or update or delete on public.iphone_variant_images
  for each row execute function public.sync_iphone_variant_image();

-- Makes one image the main one for its colour, in one step.
create or replace function public.set_iphone_primary_image(image_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  target uuid;
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select variant_id into target from public.iphone_variant_images where id = image_id;
  update public.iphone_variant_images set is_primary = false where variant_id = target and is_primary;
  update public.iphone_variant_images set is_primary = true, review_status = 'approved' where id = image_id;
end
$$;

revoke all on function public.set_iphone_primary_image(uuid) from public, anon;
grant execute on function public.set_iphone_primary_image(uuid) to authenticated;

-- ---------- Access rules ----------

alter table public.iphone_models enable row level security;
alter table public.iphone_variants enable row level security;
alter table public.iphone_variant_images enable row level security;

revoke all on public.iphone_models, public.iphone_variants, public.iphone_variant_images from anon, authenticated;
grant select on public.iphone_models, public.iphone_variants, public.iphone_variant_images to anon;
grant select, insert, update, delete on public.iphone_models, public.iphone_variants, public.iphone_variant_images to authenticated;

drop policy if exists "Anyone sees visible iPhone models" on public.iphone_models;
create policy "Anyone sees visible iPhone models" on public.iphone_models
  for select to anon using (is_active);

drop policy if exists "Signed-in users see visible iPhone models, admins see all" on public.iphone_models;
create policy "Signed-in users see visible iPhone models, admins see all" on public.iphone_models
  for select to authenticated using (is_active or public.is_admin());

drop policy if exists "Admins manage iPhone models" on public.iphone_models;
create policy "Admins manage iPhone models" on public.iphone_models
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Anyone sees iPhone colours" on public.iphone_variants;
create policy "Anyone sees iPhone colours" on public.iphone_variants
  for select to anon, authenticated using (true);

drop policy if exists "Admins add iPhone colours" on public.iphone_variants;
create policy "Admins add iPhone colours" on public.iphone_variants
  for insert to authenticated with check (public.is_admin());

drop policy if exists "Admins change iPhone colours" on public.iphone_variants;
create policy "Admins change iPhone colours" on public.iphone_variants
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins delete iPhone colours" on public.iphone_variants;
create policy "Admins delete iPhone colours" on public.iphone_variants
  for delete to authenticated using (public.is_admin());

drop policy if exists "Anyone sees approved iPhone images" on public.iphone_variant_images;
create policy "Anyone sees approved iPhone images" on public.iphone_variant_images
  for select to anon using (review_status = 'approved');

drop policy if exists "Signed-in users see approved iPhone images, admins see all" on public.iphone_variant_images;
create policy "Signed-in users see approved iPhone images, admins see all" on public.iphone_variant_images
  for select to authenticated using (review_status = 'approved' or public.is_admin());

drop policy if exists "Admins add iPhone images" on public.iphone_variant_images;
create policy "Admins add iPhone images" on public.iphone_variant_images
  for insert to authenticated with check (public.is_admin());

drop policy if exists "Admins change iPhone images" on public.iphone_variant_images;
create policy "Admins change iPhone images" on public.iphone_variant_images
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins delete iPhone images" on public.iphone_variant_images;
create policy "Admins delete iPhone images" on public.iphone_variant_images
  for delete to authenticated using (public.is_admin());

-- ---------- Storage: iphone-assets/{model-slug}/{colour-slug}/{image-type}.webp ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('iphone-assets', 'iphone-assets', true, 10485760, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Admins see iPhone assets" on storage.objects;
create policy "Admins see iPhone assets" on storage.objects
  for select to authenticated using (bucket_id = 'iphone-assets' and public.is_admin());

drop policy if exists "Admins add iPhone assets" on storage.objects;
create policy "Admins add iPhone assets" on storage.objects
  for insert to authenticated with check (bucket_id = 'iphone-assets' and public.is_admin());

drop policy if exists "Admins change iPhone assets" on storage.objects;
create policy "Admins change iPhone assets" on storage.objects
  for update to authenticated using (bucket_id = 'iphone-assets' and public.is_admin())
  with check (bucket_id = 'iphone-assets' and public.is_admin());

drop policy if exists "Admins delete iPhone assets" on storage.objects;
create policy "Admins delete iPhone assets" on storage.objects
  for delete to authenticated using (bucket_id = 'iphone-assets' and public.is_admin());

-- ---------- Models and colours, from https://support.apple.com/en-us/108044 (published 2026-10-22) ----------

insert into public.iphone_models (model_name, model_slug, generation, release_year, model_numbers, sort_order) values
  ('iPhone Duo', 'iphone-duo', 'iPhone Duo', 2026, array['A3447', 'A3719', 'A3721', 'A3720'], 10),
  ('iPhone 18 Pro Max', 'iphone-18-pro-max', 'iPhone 18', 2026, array['A3473', 'A3716', 'A3718', 'A3717'], 20),
  ('iPhone 18 Pro', 'iphone-18-pro', 'iPhone 18', 2026, array['A3472', 'A3713', 'A3715', 'A3714'], 30),
  ('iPhone 17e', 'iphone-17e', 'iPhone 17', 2026, array['A3575', 'A3635', 'A3634'], 40),
  ('iPhone 17 Pro Max', 'iphone-17-pro-max', 'iPhone 17', 2025, array['A3257', 'A3525', 'A3527', 'A3526'], 50),
  ('iPhone 17 Pro', 'iphone-17-pro', 'iPhone 17', 2025, array['A3256', 'A3522', 'A3524', 'A3523'], 60),
  ('iPhone 17', 'iphone-17', 'iPhone 17', 2025, array['A3258', 'A3519', 'A3521', 'A3520'], 70),
  ('iPhone Air', 'iphone-air', 'iPhone Air', 2025, array['A3260', 'A3516', 'A3518', 'A3517'], 80),
  ('iPhone 16e', 'iphone-16e', 'iPhone 16', 2025, array['A3212', 'A3408', 'A3410', 'A3409'], 90),
  ('iPhone 16 Pro Max', 'iphone-16-pro-max', 'iPhone 16', 2024, array['A3084', 'A3295', 'A3297', 'A3296'], 100),
  ('iPhone 16 Pro', 'iphone-16-pro', 'iPhone 16', 2024, array['A3083', 'A3292', 'A3294', 'A3293'], 110),
  ('iPhone 16 Plus', 'iphone-16-plus', 'iPhone 16', 2024, array['A3082', 'A3289', 'A3291', 'A3290'], 120),
  ('iPhone 16', 'iphone-16', 'iPhone 16', 2024, array['A3081', 'A3286', 'A3288', 'A3287'], 130),
  ('iPhone 15 Pro Max', 'iphone-15-pro-max', 'iPhone 15', 2023, array['A2849', 'A3105', 'A3108', 'A3106'], 140),
  ('iPhone 15 Pro', 'iphone-15-pro', 'iPhone 15', 2023, array['A2848', 'A3101', 'A3104', 'A3102'], 150),
  ('iPhone 15 Plus', 'iphone-15-plus', 'iPhone 15', 2023, array['A2847', 'A3093', 'A3096', 'A3094'], 160),
  ('iPhone 15', 'iphone-15', 'iPhone 15', 2023, array['A2846', 'A3089', 'A3092', 'A3090'], 170),
  ('iPhone 14 Pro Max', 'iphone-14-pro-max', 'iPhone 14', 2022, array['A2651', 'A2893', 'A2896', 'A2895', 'A2894'], 180),
  ('iPhone 14 Pro', 'iphone-14-pro', 'iPhone 14', 2022, array['A2650', 'A2889', 'A2892', 'A2891', 'A2890'], 190),
  ('iPhone 14 Plus', 'iphone-14-plus', 'iPhone 14', 2022, array['A2632', 'A2885', 'A2888', 'A2887', 'A2886'], 200),
  ('iPhone 14', 'iphone-14', 'iPhone 14', 2022, array['A2649', 'A2881', 'A2884', 'A2883', 'A2882'], 210),
  ('iPhone SE (3rd generation)', 'iphone-se-3rd-generation', 'iPhone SE', 2022, array['A2595', 'A2782', 'A2784', 'A2785', 'A2783'], 220),
  ('iPhone 13 Pro Max', 'iphone-13-pro-max', 'iPhone 13', 2021, array['A2484', 'A2641', 'A2644', 'A2645', 'A2643'], 230),
  ('iPhone 13 Pro', 'iphone-13-pro', 'iPhone 13', 2021, array['A2483', 'A2636', 'A2639', 'A2640', 'A2638'], 240),
  ('iPhone 13', 'iphone-13', 'iPhone 13', 2021, array['A2482', 'A2631', 'A2634', 'A2635', 'A2633'], 250),
  ('iPhone 13 mini', 'iphone-13-mini', 'iPhone 13', 2021, array['A2481', 'A2626', 'A2629', 'A2630', 'A2628'], 260),
  ('iPhone 12 Pro Max', 'iphone-12-pro-max', 'iPhone 12', 2020, array['A2342', 'A2410', 'A2412', 'A2411'], 270),
  ('iPhone 12 Pro', 'iphone-12-pro', 'iPhone 12', 2020, array['A2341', 'A2406', 'A2408', 'A2407'], 280),
  ('iPhone 12', 'iphone-12', 'iPhone 12', 2020, array['A2172', 'A2402', 'A2404', 'A2403'], 290),
  ('iPhone 12 mini', 'iphone-12-mini', 'iPhone 12', 2020, array['A2176', 'A2398', 'A2400', 'A2399'], 300),
  ('iPhone SE (2nd generation)', 'iphone-se-2nd-generation', 'iPhone SE', 2020, array['A2275', 'A2298', 'A2296'], 310),
  ('iPhone 11 Pro Max', 'iphone-11-pro-max', 'iPhone 11', 2019, array['A2161', 'A2220', 'A2218'], 320),
  ('iPhone 11 Pro', 'iphone-11-pro', 'iPhone 11', 2019, array['A2160', 'A2217', 'A2215'], 330),
  ('iPhone 11', 'iphone-11', 'iPhone 11', 2019, array['A2111', 'A2223', 'A2221'], 340)
on conflict (model_slug) do nothing;

insert into public.iphone_variants (model_id, colour_name, colour_slug, sort_order)
select m.id, v.colour_name, v.colour_slug, v.sort_order
from (values
  ('iphone-duo', 'Night Sky', 'night-sky', 10),
  ('iphone-duo', 'Star White', 'star-white', 20),
  ('iphone-18-pro-max', 'Black', 'black', 10),
  ('iphone-18-pro-max', 'Silver', 'silver', 20),
  ('iphone-18-pro-max', 'Glacier', 'glacier', 30),
  ('iphone-18-pro-max', 'Burgundy', 'burgundy', 40),
  ('iphone-18-pro', 'Black', 'black', 10),
  ('iphone-18-pro', 'Silver', 'silver', 20),
  ('iphone-18-pro', 'Glacier', 'glacier', 30),
  ('iphone-18-pro', 'Burgundy', 'burgundy', 40),
  ('iphone-17e', 'Black', 'black', 10),
  ('iphone-17e', 'White', 'white', 20),
  ('iphone-17e', 'Soft Pink', 'soft-pink', 30),
  ('iphone-17-pro-max', 'Silver', 'silver', 10),
  ('iphone-17-pro-max', 'Cosmic Orange', 'cosmic-orange', 20),
  ('iphone-17-pro-max', 'Deep Blue', 'deep-blue', 30),
  ('iphone-17-pro', 'Silver', 'silver', 10),
  ('iphone-17-pro', 'Cosmic Orange', 'cosmic-orange', 20),
  ('iphone-17-pro', 'Deep Blue', 'deep-blue', 30),
  ('iphone-17', 'Black', 'black', 10),
  ('iphone-17', 'White', 'white', 20),
  ('iphone-17', 'Mist Blue', 'mist-blue', 30),
  ('iphone-17', 'Sage', 'sage', 40),
  ('iphone-17', 'Lavender', 'lavender', 50),
  ('iphone-air', 'Space Black', 'space-black', 10),
  ('iphone-air', 'Cloud White', 'cloud-white', 20),
  ('iphone-air', 'Light Gold', 'light-gold', 30),
  ('iphone-air', 'Sky Blue', 'sky-blue', 40),
  ('iphone-16e', 'Black', 'black', 10),
  ('iphone-16e', 'White', 'white', 20),
  ('iphone-16-pro-max', 'Black Titanium', 'black-titanium', 10),
  ('iphone-16-pro-max', 'White Titanium', 'white-titanium', 20),
  ('iphone-16-pro-max', 'Natural Titanium', 'natural-titanium', 30),
  ('iphone-16-pro-max', 'Desert Titanium', 'desert-titanium', 40),
  ('iphone-16-pro', 'Black Titanium', 'black-titanium', 10),
  ('iphone-16-pro', 'White Titanium', 'white-titanium', 20),
  ('iphone-16-pro', 'Natural Titanium', 'natural-titanium', 30),
  ('iphone-16-pro', 'Desert Titanium', 'desert-titanium', 40),
  ('iphone-16-plus', 'Black', 'black', 10),
  ('iphone-16-plus', 'White', 'white', 20),
  ('iphone-16-plus', 'Pink', 'pink', 30),
  ('iphone-16-plus', 'Teal', 'teal', 40),
  ('iphone-16-plus', 'Ultramarine', 'ultramarine', 50),
  ('iphone-16', 'Black', 'black', 10),
  ('iphone-16', 'White', 'white', 20),
  ('iphone-16', 'Pink', 'pink', 30),
  ('iphone-16', 'Teal', 'teal', 40),
  ('iphone-16', 'Ultramarine', 'ultramarine', 50),
  ('iphone-15-pro-max', 'Black Titanium', 'black-titanium', 10),
  ('iphone-15-pro-max', 'White Titanium', 'white-titanium', 20),
  ('iphone-15-pro-max', 'Blue Titanium', 'blue-titanium', 30),
  ('iphone-15-pro-max', 'Natural Titanium', 'natural-titanium', 40),
  ('iphone-15-pro', 'Black Titanium', 'black-titanium', 10),
  ('iphone-15-pro', 'White Titanium', 'white-titanium', 20),
  ('iphone-15-pro', 'Blue Titanium', 'blue-titanium', 30),
  ('iphone-15-pro', 'Natural Titanium', 'natural-titanium', 40),
  ('iphone-15-plus', 'Black', 'black', 10),
  ('iphone-15-plus', 'Blue', 'blue', 20),
  ('iphone-15-plus', 'Green', 'green', 30),
  ('iphone-15-plus', 'Yellow', 'yellow', 40),
  ('iphone-15-plus', 'Pink', 'pink', 50),
  ('iphone-15', 'Black', 'black', 10),
  ('iphone-15', 'Blue', 'blue', 20),
  ('iphone-15', 'Green', 'green', 30),
  ('iphone-15', 'Yellow', 'yellow', 40),
  ('iphone-15', 'Pink', 'pink', 50),
  ('iphone-14-pro-max', 'Silver', 'silver', 10),
  ('iphone-14-pro-max', 'Gold', 'gold', 20),
  ('iphone-14-pro-max', 'Space Black', 'space-black', 30),
  ('iphone-14-pro-max', 'Deep Purple', 'deep-purple', 40),
  ('iphone-14-pro', 'Silver', 'silver', 10),
  ('iphone-14-pro', 'Gold', 'gold', 20),
  ('iphone-14-pro', 'Space Black', 'space-black', 30),
  ('iphone-14-pro', 'Deep Purple', 'deep-purple', 40),
  ('iphone-14-plus', 'Midnight', 'midnight', 10),
  ('iphone-14-plus', 'Starlight', 'starlight', 20),
  ('iphone-14-plus', '(PRODUCT)RED', 'product-red', 30),
  ('iphone-14-plus', 'Blue', 'blue', 40),
  ('iphone-14-plus', 'Purple', 'purple', 50),
  ('iphone-14-plus', 'Yellow', 'yellow', 60),
  ('iphone-14', 'Midnight', 'midnight', 10),
  ('iphone-14', 'Starlight', 'starlight', 20),
  ('iphone-14', '(PRODUCT)RED', 'product-red', 30),
  ('iphone-14', 'Blue', 'blue', 40),
  ('iphone-14', 'Purple', 'purple', 50),
  ('iphone-14', 'Yellow', 'yellow', 60),
  ('iphone-se-3rd-generation', '(PRODUCT)RED', 'product-red', 10),
  ('iphone-se-3rd-generation', 'Starlight', 'starlight', 20),
  ('iphone-se-3rd-generation', 'Midnight', 'midnight', 30),
  ('iphone-13-pro-max', 'Graphite', 'graphite', 10),
  ('iphone-13-pro-max', 'Gold', 'gold', 20),
  ('iphone-13-pro-max', 'Silver', 'silver', 30),
  ('iphone-13-pro-max', 'Sierra Blue', 'sierra-blue', 40),
  ('iphone-13-pro-max', 'Alpine Green', 'alpine-green', 50),
  ('iphone-13-pro', 'Graphite', 'graphite', 10),
  ('iphone-13-pro', 'Gold', 'gold', 20),
  ('iphone-13-pro', 'Silver', 'silver', 30),
  ('iphone-13-pro', 'Sierra Blue', 'sierra-blue', 40),
  ('iphone-13-pro', 'Alpine Green', 'alpine-green', 50),
  ('iphone-13', '(PRODUCT)RED', 'product-red', 10),
  ('iphone-13', 'Starlight', 'starlight', 20),
  ('iphone-13', 'Midnight', 'midnight', 30),
  ('iphone-13', 'Blue', 'blue', 40),
  ('iphone-13', 'Pink', 'pink', 50),
  ('iphone-13', 'Green', 'green', 60),
  ('iphone-13-mini', '(PRODUCT)RED', 'product-red', 10),
  ('iphone-13-mini', 'Starlight', 'starlight', 20),
  ('iphone-13-mini', 'Midnight', 'midnight', 30),
  ('iphone-13-mini', 'Blue', 'blue', 40),
  ('iphone-13-mini', 'Pink', 'pink', 50),
  ('iphone-13-mini', 'Green', 'green', 60),
  ('iphone-12-pro-max', 'Silver', 'silver', 10),
  ('iphone-12-pro-max', 'Graphite', 'graphite', 20),
  ('iphone-12-pro-max', 'Gold', 'gold', 30),
  ('iphone-12-pro-max', 'Pacific Blue', 'pacific-blue', 40),
  ('iphone-12-pro', 'Silver', 'silver', 10),
  ('iphone-12-pro', 'Graphite', 'graphite', 20),
  ('iphone-12-pro', 'Gold', 'gold', 30),
  ('iphone-12-pro', 'Pacific Blue', 'pacific-blue', 40),
  ('iphone-12', 'Black', 'black', 10),
  ('iphone-12', 'White', 'white', 20),
  ('iphone-12', '(PRODUCT)RED', 'product-red', 30),
  ('iphone-12', 'Green', 'green', 40),
  ('iphone-12', 'Blue', 'blue', 50),
  ('iphone-12', 'Purple', 'purple', 60),
  ('iphone-12-mini', 'Black', 'black', 10),
  ('iphone-12-mini', 'White', 'white', 20),
  ('iphone-12-mini', '(PRODUCT)RED', 'product-red', 30),
  ('iphone-12-mini', 'Green', 'green', 40),
  ('iphone-12-mini', 'Blue', 'blue', 50),
  ('iphone-12-mini', 'Purple', 'purple', 60),
  ('iphone-se-2nd-generation', 'White', 'white', 10),
  ('iphone-se-2nd-generation', 'Black', 'black', 20),
  ('iphone-se-2nd-generation', '(PRODUCT)RED', 'product-red', 30),
  ('iphone-11-pro-max', 'Silver', 'silver', 10),
  ('iphone-11-pro-max', 'Space Gray', 'space-gray', 20),
  ('iphone-11-pro-max', 'Gold', 'gold', 30),
  ('iphone-11-pro-max', 'Midnight Green', 'midnight-green', 40),
  ('iphone-11-pro', 'Silver', 'silver', 10),
  ('iphone-11-pro', 'Space Gray', 'space-gray', 20),
  ('iphone-11-pro', 'Gold', 'gold', 30),
  ('iphone-11-pro', 'Midnight Green', 'midnight-green', 40),
  ('iphone-11', 'Purple', 'purple', 10),
  ('iphone-11', 'Green', 'green', 20),
  ('iphone-11', 'Yellow', 'yellow', 30),
  ('iphone-11', 'Black', 'black', 40),
  ('iphone-11', 'White', 'white', 50),
  ('iphone-11', '(PRODUCT)RED', 'product-red', 60)
) as v (model_slug, colour_name, colour_slug, sort_order)
join public.iphone_models m on m.model_slug = v.model_slug
on conflict (model_id, colour_slug) do nothing;
