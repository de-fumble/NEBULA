-- Nebula Books: the shop's internal bookkeeping (sales, stock, expenses, debts, customers).
-- Run supabase/schema.sql first. Then paste this whole file into Supabase > SQL Editor and press Run.
-- Safe to run again: it never deletes records. Only logins listed in public.admins can see or change any of it.

-- ---------- Tables ----------

create table if not exists public.books_contacts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  phone text not null default '' check (length(phone) <= 40),
  email text not null default '' check (length(email) <= 160),
  kind text not null default 'customer' check (kind in ('customer', 'supplier', 'both')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Things counted by quantity, such as cases and chargers.
create table if not exists public.books_items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  sku text unique check (sku is null or length(trim(sku)) between 1 and 40),
  product_id text references public.products (id) on update cascade on delete set null,
  on_hand integer not null default 0 check (on_hand >= 0),
  cost_price numeric(14, 2) not null default 0 check (cost_price >= 0),
  sell_price numeric(14, 2) not null default 0 check (sell_price >= 0),
  reorder_level integer not null default 0 check (reorder_level >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Every delivery of counted stock. Adding one raises the count and averages the cost.
create table if not exists public.books_restocks (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.books_items (id) on delete restrict,
  quantity integer not null check (quantity > 0),
  unit_cost numeric(14, 2) not null check (unit_cost >= 0),
  supplier_id uuid references public.books_contacts (id) on delete set null,
  received_on date not null default current_date,
  notes text not null default '',
  created_at timestamptz not null default now()
);

-- Phones, one row per handset.
create table if not exists public.books_units (
  id uuid primary key default gen_random_uuid(),
  product_id text references public.products (id) on update cascade on delete set null,
  model text not null check (length(trim(model)) between 1 and 120),
  storage text not null default '',
  colour text not null default '',
  condition text not null default 'uk_used' check (condition in ('new', 'uk_used', 'used', 'refurbished')),
  imei text check (imei is null or imei ~ '^[0-9]{15}$'),
  serial text not null default '',
  battery_health integer check (battery_health between 1 and 100),
  cost_price numeric(14, 2) not null check (cost_price >= 0),
  asking_price numeric(14, 2) check (asking_price is null or asking_price >= 0),
  status text not null default 'in_stock' check (status in ('in_stock', 'reserved', 'sold', 'written_off')),
  source text not null default 'purchase' check (source in ('purchase', 'swap', 'other')),
  supplier_id uuid references public.books_contacts (id) on delete set null,
  acquired_on date not null default current_date,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A phone can be sold and later bought back, so an IMEI is only unique among unsold phones.
create unique index if not exists books_units_imei_idx on public.books_units (imei) where imei is not null and status <> 'sold';
create index if not exists books_units_status_idx on public.books_units (status);

create sequence if not exists public.books_sale_number;

create table if not exists public.books_sales (
  id uuid primary key default gen_random_uuid(),
  number integer not null unique default nextval('public.books_sale_number'),
  contact_id uuid references public.books_contacts (id) on delete set null,
  customer_name text not null default '',
  customer_phone text not null default '',
  sold_on date not null default current_date,
  due_on date,
  subtotal numeric(14, 2) not null default 0 check (subtotal >= 0),
  discount numeric(14, 2) not null default 0 check (discount >= 0),
  total numeric(14, 2) not null default 0 check (total >= 0),
  cost_total numeric(14, 2) not null default 0 check (cost_total >= 0),
  notes text not null default '',
  is_void boolean not null default false,
  voided_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter sequence public.books_sale_number owned by public.books_sales.number;
create index if not exists books_sales_sold_on_idx on public.books_sales (sold_on);
create index if not exists books_sales_contact_idx on public.books_sales (contact_id);

create table if not exists public.books_sale_lines (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.books_sales (id) on delete cascade,
  position integer not null default 0,
  unit_id uuid references public.books_units (id) on delete restrict,
  item_id uuid references public.books_items (id) on delete set null,
  description text not null check (length(trim(description)) between 1 and 200),
  quantity integer not null default 1 check (quantity > 0),
  unit_price numeric(14, 2) not null check (unit_price >= 0),
  unit_cost numeric(14, 2) not null default 0 check (unit_cost >= 0)
);

create index if not exists books_sale_lines_sale_idx on public.books_sale_lines (sale_id);
create index if not exists books_sale_lines_unit_idx on public.books_sale_lines (unit_id);

-- Money owed that isn't an unpaid sale: supplier credit, loans, a customer's IOU.
create table if not exists public.books_debts (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('owed_to_me', 'i_owe')),
  contact_id uuid references public.books_contacts (id) on delete set null,
  person_name text not null check (length(trim(person_name)) between 1 and 120),
  amount numeric(14, 2) not null check (amount > 0),
  reason text not null default '',
  incurred_on date not null default current_date,
  due_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Money in against a sale, or money in/out against a debt. A trade-in is a payment made with a phone.
create table if not exists public.books_payments (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid references public.books_sales (id) on delete cascade,
  debt_id uuid references public.books_debts (id) on delete cascade,
  amount numeric(14, 2) not null check (amount > 0),
  method text not null default 'transfer' check (method in ('cash', 'transfer', 'pos', 'swap', 'other')),
  unit_id uuid references public.books_units (id) on delete restrict,
  paid_on date not null default current_date,
  note text not null default '',
  created_at timestamptz not null default now(),
  check ((sale_id is null) <> (debt_id is null)),
  check ((method = 'swap') = (unit_id is not null))
);

create index if not exists books_payments_sale_idx on public.books_payments (sale_id);
create index if not exists books_payments_debt_idx on public.books_payments (debt_id);
create index if not exists books_payments_paid_on_idx on public.books_payments (paid_on);

create table if not exists public.books_expenses (
  id uuid primary key default gen_random_uuid(),
  spent_on date not null default current_date,
  category text not null check (length(trim(category)) between 1 and 60),
  description text not null default '',
  amount numeric(14, 2) not null check (amount > 0),
  method text not null default 'transfer' check (method in ('cash', 'transfer', 'pos', 'other')),
  contact_id uuid references public.books_contacts (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists books_expenses_spent_on_idx on public.books_expenses (spent_on);

-- The account pool: money put into the business (and taken out). Profit and loss are worked out
-- from the books themselves, so only capital movements are stored here.
create table if not exists public.books_capital (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('initial', 'top_up', 'withdrawal')),
  amount numeric(14, 2) not null,
  note text not null default '',
  entered_on date not null default current_date,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check ((kind = 'withdrawal' and amount < 0) or (kind <> 'withdrawal' and amount > 0))
);

create index if not exists books_capital_entered_on_idx on public.books_capital (entered_on);

-- The audit log: who signed in and out, what they looked at, and every change to the books.
-- Rows are written only by the database (changes) or through books_audit_log (sign-ins, views).
-- Nobody using Books can edit or delete them, and resetting the books leaves them in place.
create table if not exists public.books_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  email text not null default '',
  kind text not null check (kind in ('session', 'change', 'view', 'security')),
  action text not null,
  summary text not null default '',
  details jsonb not null default '{}'::jsonb,
  device text not null default ''
);

create index if not exists books_audit_at_idx on public.books_audit (at desc);
create index if not exists books_audit_user_idx on public.books_audit (user_id, at desc);

-- ---------- Keeping the numbers consistent ----------

drop trigger if exists books_contacts_updated_at on public.books_contacts;
create trigger books_contacts_updated_at before update on public.books_contacts
  for each row execute function public.set_updated_at();
drop trigger if exists books_items_updated_at on public.books_items;
create trigger books_items_updated_at before update on public.books_items
  for each row execute function public.set_updated_at();
drop trigger if exists books_units_updated_at on public.books_units;
create trigger books_units_updated_at before update on public.books_units
  for each row execute function public.set_updated_at();
drop trigger if exists books_sales_updated_at on public.books_sales;
create trigger books_sales_updated_at before update on public.books_sales
  for each row execute function public.set_updated_at();
drop trigger if exists books_debts_updated_at on public.books_debts;
create trigger books_debts_updated_at before update on public.books_debts
  for each row execute function public.set_updated_at();
drop trigger if exists books_expenses_updated_at on public.books_expenses;
create trigger books_expenses_updated_at before update on public.books_expenses
  for each row execute function public.set_updated_at();

-- True inside books_record_sale and books_void_sale, which are the only places allowed to move totals and sold status.
create or replace function public.books_in_rpc()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(current_setting('books.rpc', true), '') = 'on'
$$;

create or replace function public.books_restock_apply()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform set_config('books.quiet_items', 'on', true);
  update public.books_items
     set cost_price = round((on_hand * cost_price + new.quantity * new.unit_cost) / (on_hand + new.quantity), 2),
         on_hand = on_hand + new.quantity
   where id = new.item_id;
  return new;
end
$$;

drop trigger if exists books_restocks_apply on public.books_restocks;
create trigger books_restocks_apply after insert on public.books_restocks
  for each row execute function public.books_restock_apply();

create or replace function public.books_sale_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not public.books_in_rpc() and (new.number, new.subtotal, new.discount, new.total, new.cost_total, new.is_void, new.voided_at)
     is distinct from (old.number, old.subtotal, old.discount, old.total, old.cost_total, old.is_void, old.voided_at) then
    raise exception 'A sale''s items and totals can''t be edited. Void it and record it again.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists books_sales_guard on public.books_sales;
create trigger books_sales_guard before update on public.books_sales
  for each row execute function public.books_sale_guard();

create or replace function public.books_unit_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not public.books_in_rpc() and (old.status = 'sold') <> (new.status = 'sold') then
    raise exception 'A phone is marked sold by recording a sale, and back in stock by voiding it.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists books_units_guard on public.books_units;
create trigger books_units_guard before update on public.books_units
  for each row execute function public.books_unit_guard();

-- Stops a sale or debt from being paid more than it's worth.
create or replace function public.books_payment_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  cap numeric;
  paid numeric;
begin
  if new.sale_id is not null then
    select s.total into cap from public.books_sales s where s.id = new.sale_id and not s.is_void for update;
    if cap is null then
      raise exception 'This sale has been voided.' using errcode = 'P0001';
    end if;
    select coalesce(sum(p.amount), 0) into paid from public.books_payments p where p.sale_id = new.sale_id and p.id <> new.id;
  else
    select d.amount into cap from public.books_debts d where d.id = new.debt_id for update;
    select coalesce(sum(p.amount), 0) into paid from public.books_payments p where p.debt_id = new.debt_id and p.id <> new.id;
  end if;
  if paid + new.amount > cap then
    raise exception 'That''s more than the % still owed.', '₦' || to_char(greatest(cap - paid, 0), 'FM999,999,999,990') using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists books_payments_guard on public.books_payments;
create trigger books_payments_guard before insert or update on public.books_payments
  for each row execute function public.books_payment_guard();

create or replace function public.books_debt_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  paid numeric;
begin
  select coalesce(sum(p.amount), 0) into paid from public.books_payments p where p.debt_id = new.id;
  if new.amount < paid then
    raise exception 'The amount can''t be less than the % already paid.', '₦' || to_char(paid, 'FM999,999,999,990') using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists books_debts_guard on public.books_debts;
create trigger books_debts_guard before update on public.books_debts
  for each row execute function public.books_debt_guard();

-- ---------- Audit log ----------

-- Writes one audit row as the signed-in person. Used by the functions and triggers below only.
create or replace function public.books_audit_write(p_kind text, p_action text, p_summary text, p_details jsonb default '{}'::jsonb, p_device text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  select u.email into v_email from auth.users u where u.id = auth.uid();
  insert into public.books_audit (user_id, email, kind, action, summary, details, device)
  values (auth.uid(), coalesce(v_email, ''), p_kind, left(p_action, 80), left(coalesce(p_summary, ''), 600),
          coalesce(p_details, '{}'::jsonb), left(coalesce(p_device, ''), 120));
end
$$;

-- Lets the app record sign-ins, sign-outs, pages viewed and security events.
-- Changes can't be written this way: only the database records those, so they can't be faked.
create or replace function public.books_audit_log(kind text, action text, summary text default '', details jsonb default '{}'::jsonb, device text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if books_audit_log.kind not in ('session', 'view', 'security') then
    raise exception 'Only sign-ins, views and security events can be logged from the app.' using errcode = 'P0001';
  end if;
  -- Anyone signed in can record their own sign-in or a refused attempt; only admins record views.
  if books_audit_log.kind = 'view' and not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  perform public.books_audit_write(books_audit_log.kind, books_audit_log.action, books_audit_log.summary,
                                   coalesce(books_audit_log.details, '{}'::jsonb), books_audit_log.device);
end
$$;

-- Records every direct change to a books table: what was added, changed (field by field) or deleted.
-- Changes made by recording, editing or voiding a sale are logged once by those functions instead.
create or replace function public.books_audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_row jsonb;
  v_thing text;
  v_label text;
  v_amount numeric;
  v_changes jsonb := '{}'::jsonb;
  v_key text;
  v_verb text;
begin
  if public.books_in_rpc() then
    return null;
  end if;
  if tg_table_name = 'books_items' and tg_op = 'UPDATE' and coalesce(current_setting('books.quiet_items', true), '') = 'on' then
    perform set_config('books.quiet_items', '', true);
    return null;
  end if;
  v_row := coalesce(v_new, v_old);

  if tg_op = 'UPDATE' then
    for v_key in select key from jsonb_each(v_new) loop
      continue when v_key in ('updated_at', 'created_at');
      if v_new -> v_key is distinct from v_old -> v_key then
        v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_array(v_old -> v_key, v_new -> v_key));
      end if;
    end loop;
    if v_changes = '{}'::jsonb then
      return null;
    end if;
  end if;

  v_thing := case tg_table_name
    when 'books_contacts' then 'person' when 'books_items' then 'accessory' when 'books_restocks' then 'delivery'
    when 'books_units' then 'phone' when 'books_sales' then 'sale' when 'books_debts' then 'debt'
    when 'books_payments' then 'payment' when 'books_expenses' then 'expense' when 'books_capital' then 'capital entry'
    else tg_table_name end;

  v_label := case tg_table_name
    when 'books_payments' then coalesce(
      (select 'on sale #' || s.number from public.books_sales s where s.id = (v_row ->> 'sale_id')::uuid),
      (select 'with ' || d.person_name from public.books_debts d where d.id = (v_row ->> 'debt_id')::uuid), '')
    when 'books_restocks' then coalesce((select (v_row ->> 'quantity') || ' × ' || i.name from public.books_items i where i.id = (v_row ->> 'item_id')::uuid), '')
    when 'books_capital' then case v_row ->> 'kind' when 'initial' then 'starting capital' when 'top_up' then 'capital added' else 'money taken out' end
    when 'books_sales' then '#' || (v_row ->> 'number')
    else coalesce(nullif(v_row ->> 'name', ''), nullif(concat_ws(' ', v_row ->> 'model', nullif(v_row ->> 'storage', '')), ''),
                  nullif(v_row ->> 'person_name', ''), nullif(v_row ->> 'category', ''), '')
    end;

  v_amount := case tg_table_name
    when 'books_restocks' then (v_row ->> 'quantity')::numeric * (v_row ->> 'unit_cost')::numeric
    when 'books_units' then (v_row ->> 'cost_price')::numeric
    when 'books_items' then null
    else abs((v_row ->> 'amount')::numeric) end;

  v_verb := case tg_op when 'INSERT' then 'Added' when 'UPDATE' then 'Changed' else 'Deleted' end;

  perform public.books_audit_write('change', lower(v_verb) || ' ' || v_thing,
    v_verb || ' ' || v_thing || case when v_label <> '' then ': ' || v_label else '' end
      || case when v_amount is not null and tg_op <> 'UPDATE' then ' · ₦' || to_char(v_amount, 'FM999,999,999,990') else '' end,
    jsonb_build_object('table', tg_table_name, 'id', v_row ->> 'id', 'changes', v_changes,
                       'row', case when tg_op <> 'UPDATE' then v_row - 'created_at' - 'updated_at' end));
  return null;
end
$$;

do $$
declare
  t text;
begin
  foreach t in array array['books_contacts', 'books_items', 'books_restocks', 'books_units', 'books_sales',
                           'books_debts', 'books_payments', 'books_expenses', 'books_capital'] loop
    execute format('drop trigger if exists books_audit on public.%I', t);
    execute format('create trigger books_audit after insert or update or delete on public.%I for each row execute function public.books_audit_row()', t);
  end loop;
end
$$;

-- ---------- Recording and voiding sales ----------

-- Adds a sale's items, then sets its totals. Phones and accessories move out of stock as they're sold.
-- Used by books_record_sale and books_update_sale only.
create or replace function public.books_apply_lines(v_sale uuid, sale jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_discount numeric := coalesce(nullif(sale ->> 'discount', '')::numeric, 0);
  v_line jsonb;
  v_unit public.books_units%rowtype;
  v_item public.books_items%rowtype;
  v_qty integer;
  v_price numeric;
  v_cost numeric;
  v_desc text;
  v_cost_in numeric;
  v_sub numeric := 0;
  v_costs numeric := 0;
  v_pos integer := 0;
begin
  if jsonb_typeof(sale -> 'lines') is distinct from 'array' or jsonb_array_length(sale -> 'lines') = 0 then
    raise exception 'Add at least one item to the sale.' using errcode = 'P0001';
  end if;
  if v_discount < 0 then
    raise exception 'The discount can''t be negative.' using errcode = 'P0001';
  end if;

  for v_line in select value from jsonb_array_elements(sale -> 'lines') loop
    v_pos := v_pos + 1;
    v_qty := coalesce(nullif(v_line ->> 'quantity', '')::integer, 1);
    v_price := nullif(v_line ->> 'unit_price', '')::numeric;
    v_desc := nullif(trim(v_line ->> 'description'), '');
    -- What the item cost the shop. Optional: phones and accessories default to their stock cost.
    v_cost_in := nullif(v_line ->> 'unit_cost', '')::numeric;
    if v_cost_in < 0 then
      raise exception 'A cost can''t be negative.' using errcode = 'P0001';
    end if;
    if v_qty < 1 then
      raise exception 'Quantities must be at least 1.' using errcode = 'P0001';
    end if;
    if v_price is null or v_price < 0 then
      raise exception 'Every item needs a price.' using errcode = 'P0001';
    end if;

    if nullif(v_line ->> 'unit_id', '') is not null then
      select * into v_unit from public.books_units u where u.id = (v_line ->> 'unit_id')::uuid for update;
      if not found or v_unit.status not in ('in_stock', 'reserved') then
        raise exception 'One of these phones is no longer in stock. Refresh and try again.' using errcode = 'P0001';
      end if;
      v_qty := 1;
      -- A cost entered at the till also corrects the phone's own record.
      v_cost := coalesce(v_cost_in, v_unit.cost_price);
      update public.books_units set status = 'sold', cost_price = v_cost where id = v_unit.id;
      insert into public.books_sale_lines (sale_id, position, unit_id, description, quantity, unit_price, unit_cost)
      values (v_sale, v_pos, v_unit.id,
        coalesce(v_desc, concat_ws(' ', v_unit.model, nullif(v_unit.storage, ''), nullif(v_unit.colour, ''))),
        1, v_price, v_cost);

    elsif nullif(v_line ->> 'item_id', '') is not null then
      update public.books_items i set on_hand = i.on_hand - v_qty
       where i.id = (v_line ->> 'item_id')::uuid and i.on_hand >= v_qty
       returning * into v_item;
      if not found then
        select * into v_item from public.books_items i where i.id = (v_line ->> 'item_id')::uuid;
        if not found then
          raise exception 'One of these accessories no longer exists. Refresh and try again.' using errcode = 'P0001';
        end if;
        raise exception 'Only % of "%" left in stock.', v_item.on_hand, v_item.name using errcode = 'P0001';
      end if;
      v_cost := coalesce(v_cost_in, v_item.cost_price);
      insert into public.books_sale_lines (sale_id, position, item_id, description, quantity, unit_price, unit_cost)
      values (v_sale, v_pos, v_item.id, coalesce(v_desc, v_item.name), v_qty, v_price, v_cost);

    else
      if v_desc is null then
        raise exception 'Every item needs a description.' using errcode = 'P0001';
      end if;
      v_cost := coalesce(v_cost_in, 0);
      insert into public.books_sale_lines (sale_id, position, description, quantity, unit_price, unit_cost)
      values (v_sale, v_pos, v_desc, v_qty, v_price, v_cost);
    end if;

    v_sub := v_sub + v_qty * v_price;
    v_costs := v_costs + v_qty * v_cost;
  end loop;

  if v_discount > v_sub then
    raise exception 'The discount is more than the sale.' using errcode = 'P0001';
  end if;

  update public.books_sales set discount = v_discount, subtotal = v_sub, total = v_sub - v_discount, cost_total = v_costs where id = v_sale;
end
$$;

-- Adds new trade-ins (as phones in stock, paid for with the sale) and money payments to a sale.
-- Trade-ins that carry a unit_id already exist and are skipped here. Used by the two functions below only.
create or replace function public.books_apply_payments(v_sale uuid, sale jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_trade jsonb;
  v_pay jsonb;
  v_value numeric;
  v_new_unit uuid;
  v_number integer;
  v_sold_on date;
begin
  select s.number, s.sold_on into v_number, v_sold_on from public.books_sales s where s.id = v_sale;

  for v_trade in select value from jsonb_array_elements(coalesce(sale -> 'trade_ins', '[]'::jsonb)) loop
    continue when nullif(v_trade ->> 'unit_id', '') is not null;
    v_value := nullif(v_trade ->> 'value', '')::numeric;
    if nullif(trim(v_trade ->> 'model'), '') is null then
      raise exception 'Every trade-in needs a model.' using errcode = 'P0001';
    end if;
    if v_value is null or v_value <= 0 then
      raise exception 'Every trade-in needs a value.' using errcode = 'P0001';
    end if;
    insert into public.books_units (product_id, model, storage, colour, condition, imei, battery_health,
                                    cost_price, asking_price, source, acquired_on, notes)
    values (
      nullif(v_trade ->> 'product_id', ''),
      trim(v_trade ->> 'model'),
      coalesce(trim(v_trade ->> 'storage'), ''),
      coalesce(trim(v_trade ->> 'colour'), ''),
      coalesce(nullif(v_trade ->> 'condition', ''), 'used'),
      nullif(trim(v_trade ->> 'imei'), ''),
      nullif(v_trade ->> 'battery_health', '')::integer,
      v_value,
      nullif(v_trade ->> 'asking_price', '')::numeric,
      'swap',
      v_sold_on,
      trim(coalesce(v_trade ->> 'notes', '') || ' Traded in on sale #' || v_number || '.')
    )
    returning id into v_new_unit;
    insert into public.books_payments (sale_id, amount, method, unit_id, paid_on)
    values (v_sale, v_value, 'swap', v_new_unit, v_sold_on);
  end loop;

  for v_pay in select value from jsonb_array_elements(coalesce(sale -> 'payments', '[]'::jsonb)) loop
    v_value := nullif(v_pay ->> 'amount', '')::numeric;
    if v_value is null or v_value <= 0 then
      continue;
    end if;
    if coalesce(v_pay ->> 'method', '') not in ('cash', 'transfer', 'pos', 'other') then
      raise exception 'Choose how each payment was made.' using errcode = 'P0001';
    end if;
    insert into public.books_payments (sale_id, amount, method, paid_on, note)
    values (v_sale, v_value, v_pay ->> 'method', coalesce(nullif(v_pay ->> 'paid_on', '')::date, v_sold_on), coalesce(v_pay ->> 'note', ''));
  end loop;
end
$$;

-- Records a whole sale in one step: items, trade-ins and payments.
create or replace function public.books_record_sale(sale jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale uuid;
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  perform set_config('books.rpc', 'on', true);

  insert into public.books_sales (contact_id, customer_name, customer_phone, sold_on, due_on, notes, created_by)
  values (
    nullif(sale ->> 'contact_id', '')::uuid,
    coalesce(trim(sale ->> 'customer_name'), ''),
    coalesce(trim(sale ->> 'customer_phone'), ''),
    coalesce(nullif(sale ->> 'sold_on', '')::date, current_date),
    nullif(sale ->> 'due_on', '')::date,
    coalesce(sale ->> 'notes', ''),
    auth.uid()
  )
  returning id into v_sale;

  perform public.books_apply_lines(v_sale, sale);
  perform public.books_apply_payments(v_sale, sale);

  perform public.books_audit_write('change', 'recorded sale',
    (select 'Recorded sale #' || s.number || ' · ' || coalesce(nullif(s.customer_name, ''), 'walk-in customer') || ' · ₦' || to_char(s.total, 'FM999,999,999,990')
       from public.books_sales s where s.id = v_sale),
    jsonb_build_object('sale_id', v_sale, 'items', (select jsonb_agg(l.description) from public.books_sale_lines l where l.sale_id = v_sale),
                       'trade_ins', jsonb_array_length(coalesce(sale -> 'trade_ins', '[]'::jsonb)),
                       'paid', (select coalesce(sum(p.amount), 0) from public.books_payments p where p.sale_id = v_sale)));
  return v_sale;
end
$$;

-- Changes a recorded sale in one step. Its old items go back into stock and its money payments are
-- replaced by the ones sent. Trade-ins sent with a unit_id are kept (and updated while still in stock);
-- trade-ins left out are removed, which needs the phone to still be in stock.
create or replace function public.books_update_sale(sale_id uuid, sale jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.books_sales%rowtype;
  v_keep uuid[];
  v_gone uuid[];
  v_trade jsonb;
  v_unit public.books_units%rowtype;
  v_value numeric;
  v_sold_on date := coalesce(nullif(sale ->> 'sold_on', '')::date, current_date);
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  perform set_config('books.rpc', 'on', true);

  select * into v_sale from public.books_sales s where s.id = books_update_sale.sale_id for update;
  if not found then
    raise exception 'This sale no longer exists. Refresh and try again.' using errcode = 'P0001';
  end if;
  if v_sale.is_void then
    raise exception 'A voided sale can''t be edited.' using errcode = 'P0001';
  end if;

  -- Undo the old items.
  update public.books_units u set status = 'in_stock'
   where u.id in (select l.unit_id from public.books_sale_lines l where l.sale_id = v_sale.id and l.unit_id is not null);
  update public.books_items i set on_hand = i.on_hand + q.quantity
    from (select l.item_id, sum(l.quantity) as quantity from public.books_sale_lines l
           where l.sale_id = v_sale.id and l.item_id is not null group by l.item_id) q
   where i.id = q.item_id;
  delete from public.books_sale_lines l where l.sale_id = v_sale.id;

  -- Money payments are replaced as a whole.
  delete from public.books_payments p where p.sale_id = v_sale.id and p.method <> 'swap';

  -- Trade-ins that were taken off the sale go back to the customer.
  select coalesce(array_agg((t ->> 'unit_id')::uuid), '{}') into v_keep
    from jsonb_array_elements(coalesce(sale -> 'trade_ins', '[]'::jsonb)) t
   where nullif(t ->> 'unit_id', '') is not null;
  if exists (select 1 from public.books_payments p join public.books_units u on u.id = p.unit_id
              where p.sale_id = v_sale.id and p.method = 'swap' and not (p.unit_id = any(v_keep))
                and u.status not in ('in_stock', 'reserved')) then
    raise exception 'A trade-in on this sale has already been sold or written off, so it can''t be removed.' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(p.unit_id), '{}') into v_gone
    from public.books_payments p
   where p.sale_id = v_sale.id and p.method = 'swap' and not (p.unit_id = any(v_keep));
  delete from public.books_payments p where p.sale_id = v_sale.id and p.unit_id = any(v_gone);
  delete from public.books_units u where u.id = any(v_gone);

  update public.books_sales set
    contact_id = nullif(sale ->> 'contact_id', '')::uuid,
    customer_name = coalesce(trim(sale ->> 'customer_name'), ''),
    customer_phone = coalesce(trim(sale ->> 'customer_phone'), ''),
    sold_on = v_sold_on,
    due_on = nullif(sale ->> 'due_on', '')::date,
    notes = coalesce(sale ->> 'notes', '')
  where id = v_sale.id;

  perform public.books_apply_lines(v_sale.id, sale);

  -- Kept trade-ins: update them while they're still in stock.
  for v_trade in select value from jsonb_array_elements(coalesce(sale -> 'trade_ins', '[]'::jsonb)) loop
    continue when nullif(v_trade ->> 'unit_id', '') is null;
    select * into v_unit from public.books_units u
     where u.id = (v_trade ->> 'unit_id')::uuid
       and exists (select 1 from public.books_payments p where p.unit_id = u.id and p.sale_id = v_sale.id)
     for update;
    if not found then
      raise exception 'A trade-in on this sale no longer exists. Refresh and try again.' using errcode = 'P0001';
    end if;
    v_value := nullif(v_trade ->> 'value', '')::numeric;
    if v_value is null or v_value <= 0 then
      raise exception 'Every trade-in needs a value.' using errcode = 'P0001';
    end if;
    if v_unit.status in ('in_stock', 'reserved') then
      if nullif(trim(v_trade ->> 'model'), '') is null then
        raise exception 'Every trade-in needs a model.' using errcode = 'P0001';
      end if;
      update public.books_units set
        model = trim(v_trade ->> 'model'),
        storage = coalesce(trim(v_trade ->> 'storage'), ''),
        colour = coalesce(trim(v_trade ->> 'colour'), ''),
        condition = coalesce(nullif(v_trade ->> 'condition', ''), condition),
        imei = nullif(trim(v_trade ->> 'imei'), ''),
        battery_health = nullif(v_trade ->> 'battery_health', '')::integer,
        asking_price = nullif(v_trade ->> 'asking_price', '')::numeric,
        cost_price = v_value,
        acquired_on = v_sold_on
      where id = v_unit.id;
    elsif v_value <> v_unit.cost_price then
      raise exception 'The trade-in % has already been sold, so its value can''t change.', v_unit.model using errcode = 'P0001';
    end if;
    update public.books_payments set amount = v_value, paid_on = v_sold_on
     where unit_id = v_unit.id and books_payments.sale_id = v_sale.id;
  end loop;

  perform public.books_apply_payments(v_sale.id, sale);

  perform public.books_audit_write('change', 'edited sale',
    (select 'Edited sale #' || s.number || ' · ' || coalesce(nullif(s.customer_name, ''), 'walk-in customer')
       || case when s.total <> v_sale.total then ' · total ₦' || to_char(v_sale.total, 'FM999,999,999,990') || ' → ₦' || to_char(s.total, 'FM999,999,999,990') else '' end
       from public.books_sales s where s.id = v_sale.id),
    jsonb_build_object('sale_id', v_sale.id, 'before', jsonb_build_object('total', v_sale.total, 'cost', v_sale.cost_total, 'customer', v_sale.customer_name),
                       'after', (select jsonb_build_object('total', s.total, 'cost', s.cost_total, 'customer', s.customer_name) from public.books_sales s where s.id = v_sale.id)));
end
$$;

-- Cancels a sale: its phones and accessories go back into stock, and its payments and trade-ins are removed.
create or replace function public.books_void_sale(sale_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sale public.books_sales%rowtype;
  v_trade_units uuid[];
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  perform set_config('books.rpc', 'on', true);

  select * into v_sale from public.books_sales s where s.id = books_void_sale.sale_id for update;
  if not found or v_sale.is_void then
    raise exception 'This sale has already been voided.' using errcode = 'P0001';
  end if;

  select array_agg(p.unit_id) into v_trade_units
    from public.books_payments p where p.sale_id = v_sale.id and p.unit_id is not null;

  if exists (select 1 from public.books_units u where u.id = any(coalesce(v_trade_units, '{}')) and u.status not in ('in_stock', 'reserved')) then
    raise exception 'A phone traded in on this sale has already been sold or written off. Void that sale first.' using errcode = 'P0001';
  end if;

  update public.books_units u set status = 'in_stock'
   where u.id in (select l.unit_id from public.books_sale_lines l where l.sale_id = v_sale.id and l.unit_id is not null);

  update public.books_items i set on_hand = i.on_hand + q.quantity
    from (select l.item_id, sum(l.quantity) as quantity from public.books_sale_lines l
           where l.sale_id = v_sale.id and l.item_id is not null group by l.item_id) q
   where i.id = q.item_id;

  delete from public.books_payments p where p.sale_id = v_sale.id;
  delete from public.books_units u where u.id = any(coalesce(v_trade_units, '{}'));

  update public.books_sales set is_void = true, voided_at = now() where id = v_sale.id;

  perform public.books_audit_write('change', 'voided sale',
    'Voided sale #' || v_sale.number || ' · ' || coalesce(nullif(v_sale.customer_name, ''), 'walk-in customer') || ' · ₦' || to_char(v_sale.total, 'FM999,999,999,990'),
    jsonb_build_object('sale_id', v_sale.id));
end
$$;

-- ---------- Lists with balances ----------

drop view if exists public.books_sales_list;
create view public.books_sales_list with (security_invoker = true) as
select s.*,
       coalesce(p.paid, 0) as paid,
       case when s.is_void then 0 else s.total - coalesce(p.paid, 0) end as balance,
       coalesce(c.name, nullif(s.customer_name, ''), 'Walk-in customer') as customer
  from public.books_sales s
  left join (select sale_id, sum(amount) as paid from public.books_payments where sale_id is not null group by sale_id) p on p.sale_id = s.id
  left join public.books_contacts c on c.id = s.contact_id;

drop view if exists public.books_debts_list;
create view public.books_debts_list with (security_invoker = true) as
select d.*,
       coalesce(p.paid, 0) as paid,
       d.amount - coalesce(p.paid, 0) as balance
  from public.books_debts d
  left join (select debt_id, sum(amount) as paid from public.books_payments where debt_id is not null group by debt_id) p on p.debt_id = d.id;

-- The overview numbers for a date range, worked out in the database.
create or replace function public.books_summary(from_date date, to_date date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'sales', coalesce((select sum(total) from public.books_sales where not is_void and sold_on between from_date and to_date), 0),
    'sales_count', (select count(*) from public.books_sales where not is_void and sold_on between from_date and to_date),
    'cost', coalesce((select sum(cost_total) from public.books_sales where not is_void and sold_on between from_date and to_date), 0),
    'discounts', coalesce((select sum(discount) from public.books_sales where not is_void and sold_on between from_date and to_date), 0),
    'expenses', coalesce((select sum(amount) from public.books_expenses where spent_on between from_date and to_date), 0),
    'received', coalesce((select sum(p.amount) from public.books_payments p
                           left join public.books_debts d on d.id = p.debt_id
                          where p.method <> 'swap' and p.paid_on between from_date and to_date
                            and (p.sale_id is not null or d.direction = 'owed_to_me')), 0),
    'paid_out', coalesce((select sum(p.amount) from public.books_payments p
                           join public.books_debts d on d.id = p.debt_id
                          where d.direction = 'i_owe' and p.paid_on between from_date and to_date), 0),
    'traded_in', coalesce((select sum(amount) from public.books_payments where method = 'swap' and paid_on between from_date and to_date), 0),
    'by_method', coalesce((select jsonb_object_agg(method, total) from (
                   select p.method, sum(p.amount) as total from public.books_payments p
                     left join public.books_debts d on d.id = p.debt_id
                    where p.method <> 'swap' and p.paid_on between from_date and to_date
                      and (p.sale_id is not null or d.direction = 'owed_to_me')
                    group by p.method) m), '{}'::jsonb),
    'owed_to_me', coalesce((select sum(balance) from public.books_sales_list where not is_void and balance > 0), 0)
                + coalesce((select sum(balance) from public.books_debts_list where direction = 'owed_to_me' and balance > 0), 0),
    'i_owe', coalesce((select sum(balance) from public.books_debts_list where direction = 'i_owe' and balance > 0), 0),
    'phones_in_stock', (select count(*) from public.books_units where status in ('in_stock', 'reserved')),
    'stock_value', coalesce((select sum(cost_price) from public.books_units where status in ('in_stock', 'reserved')), 0)
                 + coalesce((select sum(on_hand * cost_price) from public.books_items where is_active), 0),
    'best_sellers', coalesce((select jsonb_agg(b) from (
                      select regexp_replace(l.description, '\s+(\d+\s?(GB|TB)).*$', ' \1', 'i') as name,
                             sum(l.quantity) as quantity, sum(l.quantity * l.unit_price) as revenue
                        from public.books_sale_lines l join public.books_sales s on s.id = l.sale_id
                       where not s.is_void and s.sold_on between from_date and to_date
                       group by 1 order by 3 desc limit 5) b), '[]'::jsonb),
    'expense_categories', coalesce((select jsonb_agg(e) from (
                      select category, sum(amount) as total from public.books_expenses
                       where spent_on between from_date and to_date
                       group by category order by 2 desc limit 6) e), '[]'::jsonb)
  ) into result;
  return result;
end
$$;

-- ---------- Settings: counts and reset ----------

-- How many records each part of the books holds.
create or replace function public.books_counts()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'sales', (select count(*) from public.books_sales),
    'payments', (select count(*) from public.books_payments),
    'expenses', (select count(*) from public.books_expenses),
    'debts', (select count(*) from public.books_debts),
    'phones', (select count(*) from public.books_units),
    'accessories', (select count(*) from public.books_items),
    'restocks', (select count(*) from public.books_restocks),
    'contacts', (select count(*) from public.books_contacts),
    'capital', (select count(*) from public.books_capital)
  );
end
$$;

-- Wipes the books back to zero: every sale, payment, expense, debt, phone, accessory and delivery,
-- and optionally the people list. Sale numbers start again from #1. The shop catalogue is not touched.
-- The caller must pass the word RESET, so it can't run by accident.
create or replace function public.books_reset(confirm text, keep_contacts boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if confirm is distinct from 'RESET' then
    raise exception 'Type RESET to confirm.' using errcode = 'P0001';
  end if;
  perform set_config('books.rpc', 'on', true);

  -- "where true" because Supabase refuses deletes without a WHERE clause.
  delete from public.books_payments where true;
  delete from public.books_sale_lines where true;
  delete from public.books_sales where true;
  delete from public.books_debts where true;
  delete from public.books_expenses where true;
  delete from public.books_restocks where true;
  delete from public.books_units where true;
  delete from public.books_items where true;
  delete from public.books_capital where true;
  if not coalesce(keep_contacts, false) then
    delete from public.books_contacts where true;
  end if;

  perform setval('public.books_sale_number', 1, false);

  perform public.books_audit_write('security', 'reset the books',
    'Reset the books: every sale, payment, expense, debt, stock record and capital entry deleted'
      || case when coalesce(keep_contacts, false) then ' (people kept)' else '' end,
    jsonb_build_object('keep_contacts', coalesce(keep_contacts, false)));
end
$$;

-- ---------- Account pool ----------

-- What the business is worth, how it got there, and where the money sits now.
--   pool  = capital in + gross profit - expenses - write-offs
--   pool  = cash + stock + owed to you - you owe   (so cash is worked out from the rest)
create or replace function public.books_pool()
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_capital numeric;
  v_revenue numeric;
  v_cost numeric;
  v_expenses numeric;
  v_writeoffs numeric;
  v_stock numeric;
  v_receivable numeric;
  v_payable numeric;
  v_pool numeric;
  v_months jsonb;
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  select coalesce(sum(amount), 0) into v_capital from public.books_capital;
  select coalesce(sum(total), 0), coalesce(sum(cost_total), 0) into v_revenue, v_cost from public.books_sales where not is_void;
  select coalesce(sum(amount), 0) into v_expenses from public.books_expenses;
  select coalesce(sum(cost_price), 0) into v_writeoffs from public.books_units where status = 'written_off';
  select coalesce((select sum(cost_price) from public.books_units where status in ('in_stock', 'reserved')), 0)
       + coalesce((select sum(on_hand * cost_price) from public.books_items), 0) into v_stock;
  select coalesce((select sum(balance) from public.books_sales_list where not is_void and balance > 0), 0)
       + coalesce((select sum(balance) from public.books_debts_list where direction = 'owed_to_me' and balance > 0), 0) into v_receivable;
  select coalesce(sum(balance), 0) into v_payable from public.books_debts_list where direction = 'i_owe' and balance > 0;
  v_pool := v_capital + v_revenue - v_cost - v_expenses - v_writeoffs;

  -- The last 12 months, oldest first, with the pool at the end of each month.
  with months as (
    select generate_series(date_trunc('month', current_date) - interval '11 months', date_trunc('month', current_date), interval '1 month')::date as m
  ), per as (
    select mo.m,
      coalesce((select sum(total) from public.books_sales where not is_void and date_trunc('month', sold_on) = mo.m), 0) as revenue,
      coalesce((select sum(cost_total) from public.books_sales where not is_void and date_trunc('month', sold_on) = mo.m), 0) as cost,
      coalesce((select sum(amount) from public.books_expenses where date_trunc('month', spent_on) = mo.m), 0) as expenses,
      coalesce((select sum(cost_price) from public.books_units where status = 'written_off' and date_trunc('month', updated_at) = mo.m), 0) as writeoffs,
      coalesce((select sum(amount) from public.books_capital where date_trunc('month', entered_on) = mo.m), 0) as capital
    from months mo
  ), before as (
    select
      coalesce((select sum(amount) from public.books_capital where entered_on < (select min(m) from months)), 0)
      + coalesce((select sum(total - cost_total) from public.books_sales where not is_void and sold_on < (select min(m) from months)), 0)
      - coalesce((select sum(amount) from public.books_expenses where spent_on < (select min(m) from months)), 0)
      - coalesce((select sum(cost_price) from public.books_units where status = 'written_off' and updated_at < (select min(m) from months)), 0) as v
  )
  , running as (
    select per.*, (select v from before) + sum(capital + revenue - cost - expenses - writeoffs) over (order by m) as pool
      from per
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'month', to_char(m, 'YYYY-MM'), 'revenue', revenue, 'gross', revenue - cost, 'expenses', expenses,
           'writeoffs', writeoffs, 'net', revenue - cost - expenses - writeoffs, 'capital', capital, 'pool', pool
         ) order by m), '[]'::jsonb)
    into v_months
    from running;

  return jsonb_build_object(
    'capital', v_capital,
    'capital_entries', (select count(*) from public.books_capital),
    'started_on', (select min(entered_on) from public.books_capital),
    'revenue', v_revenue,
    'cost', v_cost,
    'gross', v_revenue - v_cost,
    'expenses', v_expenses,
    'writeoffs', v_writeoffs,
    'net', v_revenue - v_cost - v_expenses - v_writeoffs,
    'pool', v_pool,
    'stock', v_stock,
    'receivable', v_receivable,
    'payable', v_payable,
    'cash', v_pool - v_stock - v_receivable + v_payable,
    'traded_in', coalesce((select sum(amount) from public.books_payments where method = 'swap'), 0),
    'sales_count', (select count(*) from public.books_sales where not is_void),
    'months', v_months
  );
end
$$;

-- Every movement of cash, newest first: what came in and what went out, and why.
-- It adds up to the pool's cash figure (stock counted by hand aside).
create or replace function public.books_cashbook(max_rows integer default 40)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  with moves as (
    select c.entered_on as on_date, c.created_at as at, 'capital' as kind,
           case c.kind when 'initial' then 'Starting capital' when 'top_up' then 'Capital added' else 'Money taken out' end
             || case when c.note <> '' then ' · ' || c.note else '' end as label,
           c.amount
      from public.books_capital c
    union all
    select p.paid_on, p.created_at, 'sale', 'Payment for sale #' || s.number || ' · ' || coalesce(nullif(s.customer_name, ''), 'walk-in customer'), p.amount
      from public.books_payments p join public.books_sales s on s.id = p.sale_id
     where p.method <> 'swap' and not s.is_void
    union all
    select d.incurred_on, d.created_at, 'debt',
           case d.direction when 'owed_to_me' then 'Money given to ' || d.person_name else 'Owed to ' || d.person_name end
             || case when d.reason <> '' then ' · ' || d.reason else '' end,
           case d.direction when 'owed_to_me' then -d.amount else d.amount end
      from public.books_debts d
    union all
    select p.paid_on, p.created_at, 'debt_payment',
           case d.direction when 'owed_to_me' then 'Collected from ' || d.person_name else 'Paid to ' || d.person_name end,
           case d.direction when 'owed_to_me' then p.amount else -p.amount end
      from public.books_payments p join public.books_debts d on d.id = p.debt_id
    union all
    select e.spent_on, e.created_at, 'expense', e.category || case when e.description <> '' then ' · ' || e.description else '' end, -e.amount
      from public.books_expenses e
    union all
    select u.acquired_on, u.created_at, 'stock', 'Bought ' || concat_ws(' ', u.model, nullif(u.storage, '')), -u.cost_price
      from public.books_units u where u.source <> 'swap'
    union all
    select r.received_on, r.created_at, 'stock', 'Restocked ' || r.quantity || ' × ' || i.name, -(r.quantity * r.unit_cost)
      from public.books_restocks r join public.books_items i on i.id = r.item_id
    union all
    select s.sold_on, s.created_at, 'cost', 'Cost of ' || l.description || ' (sale #' || s.number || ')', -(l.quantity * l.unit_cost)
      from public.books_sale_lines l join public.books_sales s on s.id = l.sale_id
     where l.unit_id is null and l.item_id is null and l.unit_cost > 0 and not s.is_void
  )
  select coalesce(jsonb_agg(jsonb_build_object('on', on_date, 'kind', kind, 'label', label, 'amount', amount) order by on_date desc, at desc), '[]'::jsonb)
    into result
    from (select * from moves where amount <> 0 order by on_date desc, at desc limit greatest(coalesce(max_rows, 40), 1)) m;
  return result;
end
$$;

-- Sets the starting capital, replacing any earlier starting entry rather than adding to it.
-- Top-ups and withdrawals are left as they are.
create or replace function public.books_set_starting_capital(amount numeric, entered_on date default null, note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if books_set_starting_capital.amount is null or books_set_starting_capital.amount <= 0 then
    raise exception 'Enter the starting capital.' using errcode = 'P0001';
  end if;
  perform set_config('books.rpc', 'on', true);
  perform public.books_audit_write('change', 'set starting capital',
    'Set starting capital to ₦' || to_char(books_set_starting_capital.amount, 'FM999,999,999,990')
      || coalesce((select ' (was ₦' || to_char(sum(c.amount), 'FM999,999,999,990') || ')' from public.books_capital c where c.kind = 'initial' having count(*) > 0), ''),
    '{}'::jsonb);
  delete from public.books_capital c where c.kind = 'initial';
  insert into public.books_capital (kind, amount, entered_on, note, created_by)
  values ('initial', books_set_starting_capital.amount, coalesce(books_set_starting_capital.entered_on, current_date),
          coalesce(books_set_starting_capital.note, ''), auth.uid());
end
$$;

-- ---------- Access rules: admins only ----------

alter table public.books_contacts enable row level security;
alter table public.books_items enable row level security;
alter table public.books_restocks enable row level security;
alter table public.books_units enable row level security;
alter table public.books_sales enable row level security;
alter table public.books_sale_lines enable row level security;
alter table public.books_debts enable row level security;
alter table public.books_payments enable row level security;
alter table public.books_expenses enable row level security;
alter table public.books_capital enable row level security;
alter table public.books_audit enable row level security;

revoke all on public.books_contacts, public.books_items, public.books_restocks, public.books_units,
  public.books_sales, public.books_sale_lines, public.books_debts, public.books_payments,
  public.books_expenses, public.books_capital, public.books_audit, public.books_sales_list, public.books_debts_list from anon, authenticated;
revoke all on sequence public.books_sale_number from anon, authenticated;

grant select, insert, update, delete on public.books_contacts, public.books_items, public.books_units,
  public.books_debts, public.books_payments, public.books_expenses to authenticated;
grant select, insert on public.books_restocks to authenticated;
grant select, insert, delete on public.books_capital to authenticated;
grant select on public.books_audit to authenticated;
grant select, update on public.books_sales to authenticated;
grant select on public.books_sale_lines, public.books_sales_list, public.books_debts_list to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['books_contacts', 'books_items', 'books_units', 'books_debts', 'books_expenses'] loop
    execute format('drop policy if exists "Admins manage %1$s" on public.%1$I', t);
    execute format('create policy "Admins manage %1$s" on public.%1$I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end
$$;

drop policy if exists "Admins see restocks" on public.books_restocks;
create policy "Admins see restocks" on public.books_restocks
  for select to authenticated using (public.is_admin());
drop policy if exists "Admins add restocks" on public.books_restocks;
create policy "Admins add restocks" on public.books_restocks
  for insert to authenticated with check (public.is_admin());

-- Capital entries are added or removed, never edited, so the history stays honest.
drop policy if exists "Admins see capital" on public.books_capital;
create policy "Admins see capital" on public.books_capital
  for select to authenticated using (public.is_admin());
drop policy if exists "Admins add capital" on public.books_capital;
create policy "Admins add capital" on public.books_capital
  for insert to authenticated with check (public.is_admin());
drop policy if exists "Admins remove capital" on public.books_capital;
create policy "Admins remove capital" on public.books_capital
  for delete to authenticated using (public.is_admin());

-- The audit log can be read by admins and written only by the database. No one can edit or delete it.
drop policy if exists "Admins see the audit log" on public.books_audit;
create policy "Admins see the audit log" on public.books_audit
  for select to authenticated using (public.is_admin());

drop policy if exists "Admins see sales" on public.books_sales;
create policy "Admins see sales" on public.books_sales
  for select to authenticated using (public.is_admin());
drop policy if exists "Admins change sale details" on public.books_sales;
create policy "Admins change sale details" on public.books_sales
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins see sale lines" on public.books_sale_lines;
create policy "Admins see sale lines" on public.books_sale_lines
  for select to authenticated using (public.is_admin());

-- Trade-in payments are tied to a phone in stock, so only voiding the sale removes them.
drop policy if exists "Admins see payments" on public.books_payments;
create policy "Admins see payments" on public.books_payments
  for select to authenticated using (public.is_admin());
drop policy if exists "Admins add payments" on public.books_payments;
create policy "Admins add payments" on public.books_payments
  for insert to authenticated with check (public.is_admin() and method <> 'swap');
drop policy if exists "Admins change payments" on public.books_payments;
create policy "Admins change payments" on public.books_payments
  for update to authenticated using (public.is_admin() and method <> 'swap') with check (public.is_admin() and method <> 'swap');
drop policy if exists "Admins delete payments" on public.books_payments;
create policy "Admins delete payments" on public.books_payments
  for delete to authenticated using (public.is_admin() and method <> 'swap');

revoke all on function public.books_record_sale(jsonb) from public, anon;
revoke all on function public.books_void_sale(uuid) from public, anon;
revoke all on function public.books_summary(date, date) from public, anon;
revoke all on function public.books_in_rpc() from public, anon;
revoke all on function public.books_update_sale(uuid, jsonb) from public, anon;
revoke all on function public.books_apply_lines(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.books_apply_payments(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.books_record_sale(jsonb) to authenticated;
grant execute on function public.books_void_sale(uuid) to authenticated;
grant execute on function public.books_summary(date, date) to authenticated;
grant execute on function public.books_in_rpc() to authenticated;
grant execute on function public.books_update_sale(uuid, jsonb) to authenticated;
revoke all on function public.books_counts() from public, anon;
revoke all on function public.books_reset(text, boolean) from public, anon;
grant execute on function public.books_counts() to authenticated;
grant execute on function public.books_reset(text, boolean) to authenticated;
revoke all on function public.books_pool() from public, anon;
grant execute on function public.books_pool() to authenticated;
revoke all on function public.books_set_starting_capital(numeric, date, text) from public, anon;
grant execute on function public.books_set_starting_capital(numeric, date, text) to authenticated;
revoke all on function public.books_cashbook(integer) from public, anon;
grant execute on function public.books_cashbook(integer) to authenticated;
revoke all on function public.books_audit_write(text, text, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.books_audit_row() from public, anon, authenticated;
revoke all on function public.books_audit_log(text, text, text, jsonb, text) from public, anon;
grant execute on function public.books_audit_log(text, text, text, jsonb, text) to authenticated;
