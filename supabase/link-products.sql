-- Nebula Technologies: connects shop products to the iPhone image catalogue.
-- Paste this whole file into Supabase > SQL Editor and press Run. Run iphone-catalogue.sql first.
-- It is safe to run again: products you have already linked or unlinked by hand are left alone
-- once the column exists, except that any still-empty product with a matching name gets linked.

alter table public.products
  add column if not exists iphone_model_id uuid references public.iphone_models (id) on delete set null;

create index if not exists products_iphone_model_idx on public.products (iphone_model_id);

-- Links iPhones by name, so "UK Used iPhone 15 Pro" links to "iPhone 15 Pro". Returns what it linked.
update public.products p
set iphone_model_id = m.id
from public.iphone_models m, public.categories c
where p.iphone_model_id is null
  and c.id = p.category_id
  and c.kind = 'iphone'
  and lower(regexp_replace(trim(p.name), '^uk\s+used\s+', '', 'i')) = lower(m.model_name)
returning p.name, m.model_name;
