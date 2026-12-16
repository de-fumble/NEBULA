-- Nebula Technologies: phone swap estimator.
-- Paste this whole file into Supabase > SQL Editor and press Run. Run schema.sql first.
-- It is safe to run again: rates and questions you have already edited are kept.

-- ---------- Tables ----------

create or replace function public.valid_swap_model_options(o jsonb)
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
         or jsonb_typeof(e -> 'value') is distinct from 'number'
         or (e ->> 'value')::numeric < 0
    )
  end
$$;

create or replace function public.valid_swap_question_options(o jsonb)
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
         or (e ->> 'type') is null
         or (e ->> 'type') not in ('percent', 'fixed', 'add_percent', 'add_fixed', 'reject')
         or jsonb_typeof(e -> 'amount') is distinct from 'number'
         or (e ->> 'amount')::numeric < 0
         or ((e ->> 'type') = 'percent' and (e ->> 'amount')::numeric > 100)
         or ((e ->> 'type') = 'add_percent' and (e ->> 'amount')::numeric > 1000)
    )
  end
$$;

create table if not exists public.swap_settings (
  id boolean primary key default true check (id),
  is_enabled boolean not null default true,
  headline text not null default 'What is your iPhone worth?',
  intro text not null default 'Answer a few quick questions about your phone for an instant estimate, then put it towards your next iPhone.',
  disclaimer text not null default 'This is an estimate. We confirm the final value after inspecting your phone in person.',
  reject_message text not null default 'We can''t accept this phone as it is. Message us and we''ll tell you what your options are.',
  show_breakdown boolean not null default true,
  percent_mode text not null default 'compound' check (percent_mode in ('compound', 'add')),
  spread_percent numeric not null default 8 check (spread_percent between 0 and 50),
  round_to integer not null default 5000 check (round_to >= 1),
  minimum_value integer not null default 0 check (minimum_value >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.swap_models (
  id text primary key default gen_random_uuid()::text,
  name text not null check (length(trim(name)) between 1 and 80),
  options jsonb not null check (public.valid_swap_model_options(options)),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.swap_questions (
  id text primary key default gen_random_uuid()::text,
  label text not null check (length(trim(label)) between 1 and 160),
  help text not null default '',
  options jsonb not null check (public.valid_swap_question_options(options)),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists swap_settings_updated_at on public.swap_settings;
create trigger swap_settings_updated_at before update on public.swap_settings
  for each row execute function public.set_updated_at();

drop trigger if exists swap_models_updated_at on public.swap_models;
create trigger swap_models_updated_at before update on public.swap_models
  for each row execute function public.set_updated_at();

drop trigger if exists swap_questions_updated_at on public.swap_questions;
create trigger swap_questions_updated_at before update on public.swap_questions
  for each row execute function public.set_updated_at();

-- Moves every rate by a percentage in one step, for when market prices shift.
create or replace function public.adjust_swap_rates(percent numeric)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if percent is null or percent < -90 or percent > 500 then
    raise exception 'Enter a percentage between -90 and 500';
  end if;
  update public.swap_models m
  set options = (
    select jsonb_agg(
      jsonb_set(e, '{value}', to_jsonb(round((e ->> 'value')::numeric * (1 + percent / 100) / 1000) * 1000))
      order by ord
    )
    from jsonb_array_elements(m.options) with ordinality as t(e, ord)
  )
  where true;
end
$$;

revoke all on function public.adjust_swap_rates(numeric) from public, anon;
grant execute on function public.adjust_swap_rates(numeric) to authenticated;

-- ---------- Access rules ----------

alter table public.swap_settings enable row level security;
alter table public.swap_models enable row level security;
alter table public.swap_questions enable row level security;

revoke all on public.swap_settings, public.swap_models, public.swap_questions from anon, authenticated;
grant select on public.swap_settings, public.swap_models, public.swap_questions to anon;
grant select, update on public.swap_settings to authenticated;
grant select, insert, update, delete on public.swap_models, public.swap_questions to authenticated;

drop policy if exists "Anyone reads swap settings" on public.swap_settings;
create policy "Anyone reads swap settings" on public.swap_settings
  for select to anon, authenticated using (true);

drop policy if exists "Admins change swap settings" on public.swap_settings;
create policy "Admins change swap settings" on public.swap_settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Anyone sees visible swap phones" on public.swap_models;
create policy "Anyone sees visible swap phones" on public.swap_models
  for select to anon using (is_active);

drop policy if exists "Signed-in users see visible swap phones, admins see all" on public.swap_models;
create policy "Signed-in users see visible swap phones, admins see all" on public.swap_models
  for select to authenticated using (is_active or public.is_admin());

drop policy if exists "Admins add swap phones" on public.swap_models;
create policy "Admins add swap phones" on public.swap_models
  for insert to authenticated with check (public.is_admin());

drop policy if exists "Admins change swap phones" on public.swap_models;
create policy "Admins change swap phones" on public.swap_models
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins delete swap phones" on public.swap_models;
create policy "Admins delete swap phones" on public.swap_models
  for delete to authenticated using (public.is_admin());

drop policy if exists "Anyone sees visible swap questions" on public.swap_questions;
create policy "Anyone sees visible swap questions" on public.swap_questions
  for select to anon using (is_active);

drop policy if exists "Signed-in users see visible swap questions, admins see all" on public.swap_questions;
create policy "Signed-in users see visible swap questions, admins see all" on public.swap_questions
  for select to authenticated using (is_active or public.is_admin());

drop policy if exists "Admins add swap questions" on public.swap_questions;
create policy "Admins add swap questions" on public.swap_questions
  for insert to authenticated with check (public.is_admin());

drop policy if exists "Admins change swap questions" on public.swap_questions;
create policy "Admins change swap questions" on public.swap_questions
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins delete swap questions" on public.swap_questions;
create policy "Admins delete swap questions" on public.swap_questions
  for delete to authenticated using (public.is_admin());

-- ---------- Starting data (SAMPLE RATES: update them in the dashboard) ----------

insert into public.swap_settings (id) values (true) on conflict (id) do nothing;

insert into public.swap_models (id, name, options, sort_order) values
  ('ip17-pro-max', 'iPhone 17 Pro Max', '[{"label":"256GB","value":1500000},{"label":"512GB","value":1635000},{"label":"1TB","value":1770000}]'::jsonb, 10),
  ('ip17-pro', 'iPhone 17 Pro', '[{"label":"256GB","value":1300000},{"label":"512GB","value":1415000},{"label":"1TB","value":1535000}]'::jsonb, 20),
  ('ip17', 'iPhone 17', '[{"label":"256GB","value":900000},{"label":"512GB","value":980000}]'::jsonb, 30),
  ('ip16-pro-max', 'iPhone 16 Pro Max', '[{"label":"256GB","value":1150000},{"label":"512GB","value":1255000},{"label":"1TB","value":1355000}]'::jsonb, 40),
  ('ip16-pro', 'iPhone 16 Pro', '[{"label":"128GB","value":980000},{"label":"256GB","value":1070000},{"label":"512GB","value":1155000},{"label":"1TB","value":1245000}]'::jsonb, 50),
  ('ip16', 'iPhone 16', '[{"label":"128GB","value":720000},{"label":"256GB","value":785000},{"label":"512GB","value":850000}]'::jsonb, 60),
  ('ip15-pro-max', 'iPhone 15 Pro Max', '[{"label":"256GB","value":880000},{"label":"512GB","value":960000},{"label":"1TB","value":1040000}]'::jsonb, 70),
  ('ip15-pro', 'iPhone 15 Pro', '[{"label":"128GB","value":740000},{"label":"256GB","value":805000},{"label":"512GB","value":875000},{"label":"1TB","value":940000}]'::jsonb, 80),
  ('ip15', 'iPhone 15', '[{"label":"128GB","value":560000},{"label":"256GB","value":610000},{"label":"512GB","value":660000}]'::jsonb, 90),
  ('ip14-pro-max', 'iPhone 14 Pro Max', '[{"label":"128GB","value":620000},{"label":"256GB","value":675000},{"label":"512GB","value":730000},{"label":"1TB","value":785000}]'::jsonb, 100),
  ('ip14-pro', 'iPhone 14 Pro', '[{"label":"128GB","value":540000},{"label":"256GB","value":590000},{"label":"512GB","value":635000},{"label":"1TB","value":685000}]'::jsonb, 110),
  ('ip14', 'iPhone 14', '[{"label":"128GB","value":410000},{"label":"256GB","value":445000},{"label":"512GB","value":485000}]'::jsonb, 120),
  ('ip13-pro-max', 'iPhone 13 Pro Max', '[{"label":"128GB","value":480000},{"label":"256GB","value":525000},{"label":"512GB","value":565000},{"label":"1TB","value":610000}]'::jsonb, 130),
  ('ip13-pro', 'iPhone 13 Pro', '[{"label":"128GB","value":420000},{"label":"256GB","value":460000},{"label":"512GB","value":495000},{"label":"1TB","value":535000}]'::jsonb, 140),
  ('ip13', 'iPhone 13', '[{"label":"128GB","value":320000},{"label":"256GB","value":350000},{"label":"512GB","value":380000}]'::jsonb, 150),
  ('ip12-pro-max', 'iPhone 12 Pro Max', '[{"label":"128GB","value":340000},{"label":"256GB","value":370000},{"label":"512GB","value":400000}]'::jsonb, 160),
  ('ip12-pro', 'iPhone 12 Pro', '[{"label":"128GB","value":290000},{"label":"256GB","value":315000},{"label":"512GB","value":340000}]'::jsonb, 170),
  ('ip12', 'iPhone 12', '[{"label":"64GB","value":210000},{"label":"128GB","value":230000},{"label":"256GB","value":250000}]'::jsonb, 180),
  ('ip11', 'iPhone 11', '[{"label":"64GB","value":160000},{"label":"128GB","value":175000},{"label":"256GB","value":190000}]'::jsonb, 190)
on conflict (id) do nothing;

insert into public.swap_questions (id, label, help, options, sort_order) values
  ('sim', 'What type of SIM or network does it have?', 'Locked means it only works on one network. Wi-Fi only means it can''t connect to any mobile network.', '[{"label":"Physical SIM (with or without eSIM)","type":"percent","amount":0},{"label":"eSIM only","type":"percent","amount":10},{"label":"Locked to a network","type":"percent","amount":25},{"label":"Wi-Fi only","type":"percent","amount":40}]'::jsonb, 5),
  ('screen', 'What condition is the screen in?', '', '[{"label":"Perfect, no marks","type":"percent","amount":0},{"label":"Light scratches","type":"percent","amount":5},{"label":"Deep scratches or marks","type":"percent","amount":15},{"label":"Cracked","type":"percent","amount":30}]'::jsonb, 10),
  ('body', 'What condition are the body and back glass in?', '', '[{"label":"Like new","type":"percent","amount":0},{"label":"Light wear","type":"percent","amount":5},{"label":"Dents or heavy wear","type":"percent","amount":15},{"label":"Back glass cracked","type":"percent","amount":25}]'::jsonb, 20),
  ('battery', 'What is the battery health?', 'On your iPhone: Settings > Battery > Battery Health.', '[{"label":"90% or higher","type":"percent","amount":0},{"label":"80% to 89%","type":"percent","amount":7},{"label":"Below 80%","type":"fixed","amount":35000}]'::jsonb, 30),
  ('functions', 'Does everything work?', 'Check Face ID or Touch ID, cameras, speakers and buttons.', '[{"label":"Everything works","type":"percent","amount":0},{"label":"Face ID or Touch ID does not work","type":"percent","amount":20},{"label":"A camera does not work","type":"percent","amount":20},{"label":"Something else does not work","type":"percent","amount":15}]'::jsonb, 40),
  ('repairs', 'Has the phone been repaired?', '', '[{"label":"Never, all original parts","type":"percent","amount":0},{"label":"Screen or battery replaced","type":"percent","amount":10},{"label":"Other parts replaced","type":"percent","amount":15}]'::jsonb, 50),
  ('icloud', 'Can you sign the phone out of iCloud?', 'We can only accept phones that are signed out and not locked to anyone else.', '[{"label":"Yes, I can sign it out","type":"percent","amount":0},{"label":"No, it is locked to an account","type":"reject","amount":0}]'::jsonb, 60)
on conflict (id) do nothing;
