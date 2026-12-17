-- ---------------------------------------------------------------------------
-- Veloxa Barber: initial multi-tenant schema.
--
-- Every business row carries shop_id; RLS limits access to staff of that shop.
-- Money is integer pesewas (GHS * 100). Ids are client-generated UUIDs so the
-- offline outbox can replay inserts safely.
--
-- Roles
--   owner    everything: prices, staff, expenses, reports, voiding sales
--   cashier  collects money: records sales for any barber and records expenses;
--            sees sales but not expenses or profit (except their own expenses)
--   barber   records and sees only their own sales and commission
-- A staff row without user_id is a barber who has no login; the cashier or
-- owner records sales for them.
-- ---------------------------------------------------------------------------

create extension if not exists pgcrypto;

create type staff_role as enum ('owner', 'cashier', 'barber');
create type pay_method as enum ('cash', 'momo', 'card');

-- --- tenants and staff -------------------------------------------------------

create table shops (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) > 0),
  phone      text,
  location   text,
  timezone   text not null default 'Africa/Accra',
  currency   text not null default 'GHS',
  created_at timestamptz not null default now()
);

create table staff (
  id             uuid primary key default gen_random_uuid(),
  shop_id        uuid not null references shops on delete cascade,
  user_id        uuid references auth.users on delete set null,
  name           text not null check (length(trim(name)) > 0),
  phone          text,
  role           staff_role not null default 'barber',
  cuts_hair      boolean not null default true,
  commission_pct numeric(5,2) not null default 0 check (commission_pct between 0 and 100),
  invite_code    text unique,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  unique (shop_id, user_id)
);
create index on staff (user_id);

-- Helpers. security definer so policies can call them without RLS recursion.
create function my_staff_id(s uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from staff where shop_id = s and user_id = auth.uid() and active;
$$;

create function my_role(s uuid) returns staff_role
language sql stable security definer set search_path = public as $$
  select role from staff where shop_id = s and user_id = auth.uid() and active;
$$;

create function is_member(s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select my_role(s) is not null;
$$;

create function is_owner(s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role(s) = 'owner', false);
$$;

create function handles_money(s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role(s) in ('owner', 'cashier'), false);
$$;

-- --- catalogue ---------------------------------------------------------------

create table services (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references shops on delete cascade,
  name       text not null check (length(trim(name)) > 0),
  price      int not null check (price >= 0),           -- pesewas
  active     boolean not null default true,
  sort       int not null default 0,
  created_at timestamptz not null default now()
);
create index on services (shop_id);

-- --- customers ---------------------------------------------------------------

create table customers (
  id         uuid primary key default gen_random_uuid(),
  shop_id    uuid not null references shops on delete cascade,
  name       text,
  phone      text check (phone is null or phone ~ '^\+[0-9]{8,15}$'),  -- E.164
  notes      text,
  created_at timestamptz not null default now(),
  check (name is not null or phone is not null)
);
create unique index customers_shop_phone on customers (shop_id, phone) where phone is not null;

-- --- sales -------------------------------------------------------------------

create table sales (
  id          uuid primary key,                            -- client-generated
  shop_id     uuid not null references shops on delete cascade,
  barber_id   uuid not null references staff,
  recorded_by uuid not null references staff,
  customer_id uuid references customers on delete set null,
  payment     pay_method not null,
  total       int not null check (total >= 0),             -- pesewas, after discounts
  list_total  int not null check (list_total >= 0),        -- pesewas at price-list rates
  note        text,
  created_at  timestamptz not null default now(),
  voided_at   timestamptz,
  voided_by   uuid references staff,
  void_reason text
);
create index on sales (shop_id, created_at);
create index on sales (barber_id, created_at);
create index on sales (customer_id);

create table sale_items (
  id         uuid primary key default gen_random_uuid(),
  sale_id    uuid not null references sales on delete cascade,
  shop_id    uuid not null references shops on delete cascade,
  service_id uuid references services on delete set null,
  name       text not null,
  list_price int not null check (list_price >= 0),
  price      int not null check (price >= 0),
  qty        int not null default 1 check (qty between 1 and 50)
);
create index on sale_items (sale_id);

-- --- expenses ----------------------------------------------------------------

create table expenses (
  id          uuid primary key default gen_random_uuid(),   -- client may supply
  shop_id     uuid not null references shops on delete cascade,
  category    text not null check (length(trim(category)) > 0),
  amount      int not null check (amount > 0),              -- pesewas
  payment     pay_method not null default 'cash',
  note        text,
  spent_on    date not null default current_date,
  recorded_by uuid not null references staff,
  created_at  timestamptz not null default now()
);
create index on expenses (shop_id, spent_on);

-- --- row level security ------------------------------------------------------

alter table shops      enable row level security;
alter table staff      enable row level security;
alter table services   enable row level security;
alter table customers  enable row level security;
alter table sales      enable row level security;
alter table sale_items enable row level security;
alter table expenses   enable row level security;

create policy shops_read   on shops for select using (is_member(id));
create policy shops_update on shops for update using (is_owner(id)) with check (is_owner(id));

create policy staff_read   on staff for select using (is_member(shop_id));
create policy staff_insert on staff for insert with check (is_owner(shop_id) and role <> 'owner' and user_id is null);
create policy staff_update on staff for update using (is_owner(shop_id)) with check (is_owner(shop_id));

create policy services_read  on services for select using (is_member(shop_id));
create policy services_write on services for all using (is_owner(shop_id)) with check (is_owner(shop_id));

create policy customers_read   on customers for select using (is_member(shop_id));
create policy customers_insert on customers for insert with check (is_member(shop_id));
create policy customers_update on customers for update using (handles_money(shop_id)) with check (handles_money(shop_id));

-- Sales are written only through record_sale / void_sale.
create policy sales_read on sales for select
  using (handles_money(shop_id) or barber_id = my_staff_id(shop_id));
create policy sale_items_read on sale_items for select
  using (exists (select 1 from sales s where s.id = sale_id));

create policy expenses_read on expenses for select
  using (is_owner(shop_id) or recorded_by = my_staff_id(shop_id));
create policy expenses_insert on expenses for insert
  with check (handles_money(shop_id) and recorded_by = my_staff_id(shop_id));
create policy expenses_update on expenses for update using (is_owner(shop_id)) with check (is_owner(shop_id));
create policy expenses_delete on expenses for delete using (is_owner(shop_id));

revoke insert, update, delete on sales, sale_items from anon, authenticated;
revoke all on shops, staff, services, customers, sales, sale_items, expenses from anon;
-- Staff may not move themselves between shops, change their own login, or mint codes.
revoke update on staff from authenticated;
grant update (name, phone, role, cuts_hair, commission_pct, active) on staff to authenticated;
revoke update on shops from authenticated;
grant update (name, phone, location) on shops to authenticated;

-- The owner row must stay an owner, and nobody may promote a staff to owner.
create function guard_staff_role() returns trigger language plpgsql as $$
begin
  if (old.role = 'owner') <> (new.role = 'owner') then
    raise exception 'owner role cannot be changed';
  end if;
  if old.role = 'owner' and not new.active then
    raise exception 'the owner cannot be deactivated';
  end if;
  return new;
end $$;
create trigger staff_role_guard before update on staff for each row execute function guard_staff_role();

-- --- functions -----------------------------------------------------------------

-- Create a shop with the caller as owner and a starter price list.
create function create_shop(p_name text, p_owner_name text, p_phone text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare s uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into shops (name, phone) values (trim(p_name), p_phone) returning id into s;
  insert into staff (shop_id, user_id, name, role, cuts_hair)
  values (s, auth.uid(), trim(p_owner_name), 'owner', true);
  insert into services (shop_id, name, price, sort) values
    (s, 'Haircut',            3000, 1),
    (s, 'Haircut & Beard',    4500, 2),
    (s, 'Beard Trim',         1500, 3),
    (s, 'Kids Cut',           2000, 4),
    (s, 'Shave (Clean)',      2000, 5),
    (s, 'Hair Dye',           5000, 6);
  return s;
end $$;

-- Owner makes a one-time join code for a staff row that has no login yet.
create function make_invite_code(p_staff uuid) returns text
language plpgsql security definer set search_path = public as $$
declare st staff; c text;
begin
  select * into st from staff where id = p_staff;
  if st.id is null or not is_owner(st.shop_id) then raise exception 'not allowed'; end if;
  if st.user_id is not null then raise exception 'this staff member already has a login'; end if;
  loop
    select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
      into c from generate_series(1, 6);
    exit when not exists (select 1 from staff where invite_code = c);
  end loop;
  update staff set invite_code = c where id = p_staff;
  return c;
end $$;

-- A signed-in user joins a shop with the code the owner gave them.
create function claim_invite(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare st staff;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into st from staff where invite_code = upper(trim(p_code)) and active;
  if st.id is null then raise exception 'invalid or used code'; end if;
  if exists (select 1 from staff where shop_id = st.shop_id and user_id = auth.uid()) then
    raise exception 'you are already in this shop';
  end if;
  update staff set user_id = auth.uid(), invite_code = null where id = st.id;
  return st.shop_id;
end $$;

-- Record a sale atomically. Idempotent on p->>'id' so an offline replay is safe.
-- p: {id, shop_id, barber_id, payment, created_at?, note?,
--     customer?: {name?, phone?},
--     items: [{service_id, price?, qty?}]}
create function record_sale(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_shop  uuid := (p->>'shop_id')::uuid;
  v_id    uuid := (p->>'id')::uuid;
  v_me    uuid := my_staff_id(v_shop);
  v_role  staff_role := my_role(v_shop);
  v_barber uuid := (p->>'barber_id')::uuid;
  v_cust  uuid;
  v_phone text := nullif(trim(p->'customer'->>'phone'), '');
  v_cname text := nullif(trim(p->'customer'->>'name'), '');
  v_at    timestamptz := coalesce((p->>'created_at')::timestamptz, now());
  it jsonb; svc services; v_price int; v_qty int;
  v_total int := 0; v_list int := 0;
begin
  if v_me is null then raise exception 'not allowed'; end if;
  if exists (select 1 from sales where id = v_id) then return v_id; end if;
  if v_role = 'barber' and v_barber <> v_me then
    raise exception 'barbers can only record their own sales';
  end if;
  if not exists (select 1 from staff where id = v_barber and shop_id = v_shop and active) then
    raise exception 'unknown barber';
  end if;
  if jsonb_array_length(coalesce(p->'items', '[]')) = 0 then raise exception 'sale has no items'; end if;
  -- Offline sales may carry their own time, but not from the future or long ago.
  if v_at > now() + interval '5 minutes' or v_at < now() - interval '7 days' then v_at := now(); end if;

  if v_phone is not null then
    insert into customers (shop_id, name, phone) values (v_shop, v_cname, v_phone)
    on conflict (shop_id, phone) where phone is not null
    do update set name = coalesce(customers.name, excluded.name)
    returning id into v_cust;
  elsif v_cname is not null then
    insert into customers (shop_id, name) values (v_shop, v_cname) returning id into v_cust;
  end if;

  insert into sales (id, shop_id, barber_id, recorded_by, customer_id, payment, total, list_total, note, created_at)
  values (v_id, v_shop, v_barber, v_me, v_cust, (p->>'payment')::pay_method, 0, 0, nullif(trim(p->>'note'), ''), v_at);

  for it in select * from jsonb_array_elements(p->'items') loop
    select * into svc from services where id = (it->>'service_id')::uuid and shop_id = v_shop;
    if svc.id is null then raise exception 'unknown service'; end if;
    v_qty := coalesce((it->>'qty')::int, 1);
    v_price := coalesce((it->>'price')::int, svc.price);
    insert into sale_items (sale_id, shop_id, service_id, name, list_price, price, qty)
    values (v_id, v_shop, svc.id, svc.name, svc.price, v_price, v_qty);
    v_total := v_total + v_price * v_qty;
    v_list := v_list + svc.price * v_qty;
  end loop;

  update sales set total = v_total, list_total = v_list where id = v_id;
  return v_id;
end $$;

-- Only the owner can cancel a sale; it stays on record with who and why.
create function void_sale(p_sale uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v_shop uuid;
begin
  select shop_id into v_shop from sales where id = p_sale;
  if v_shop is null or not is_owner(v_shop) then raise exception 'not allowed'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'give a reason'; end if;
  update sales set voided_at = now(), voided_by = my_staff_id(v_shop), void_reason = trim(p_reason)
  where id = p_sale and voided_at is null;
end $$;

-- Figures for a period, scoped to what the caller may see:
--   owner: whole shop incl. expenses and profit; cashier: whole shop sales;
--   barber: only their own sales.
create function shop_report(p_shop uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_role staff_role := my_role(p_shop);
  v_me   uuid := my_staff_id(p_shop);
  v_tz   text;
  r jsonb;
begin
  if v_role is null then raise exception 'not allowed'; end if;
  select timezone into v_tz from shops where id = p_shop;

  with s as (
    select * from sales
    where shop_id = p_shop and voided_at is null
      and created_at >= p_from and created_at < p_to
      and (v_role <> 'barber' or barber_id = v_me)
  ),
  e as (
    select * from expenses
    where v_role = 'owner' and shop_id = p_shop
      and spent_on >= (p_from at time zone v_tz)::date
      and spent_on <  (p_to at time zone v_tz)::date
  ),
  days as (
    select d::date as day from generate_series((p_from at time zone v_tz)::date,
                                               (p_to at time zone v_tz)::date - 1, interval '1 day') d
  )
  select jsonb_build_object(
    'role', v_role,
    'revenue',    coalesce((select sum(total) from s), 0),
    'sales',      (select count(*) from s),
    'discounts',  coalesce((select sum(list_total - total) from s), 0),
    'cash',       coalesce((select sum(total) from s where payment = 'cash'), 0),
    'momo',       coalesce((select sum(total) from s where payment = 'momo'), 0),
    'card',       coalesce((select sum(total) from s where payment = 'card'), 0),
    'customers',  (select count(distinct customer_id) from s),
    'expenses',   case when v_role = 'owner' then coalesce((select sum(amount) from e), 0) end,
    'by_barber', coalesce((
      select jsonb_agg(x order by x.revenue desc) from (
        select st.id, st.name, coalesce(sum(s.total), 0)::int as revenue, count(s.id)::int as sales,
               round(coalesce(sum(s.total), 0) * st.commission_pct / 100)::int as commission
        from staff st left join s on s.barber_id = st.id
        where st.shop_id = p_shop and st.cuts_hair
          and (v_role <> 'barber' or st.id = v_me)
          and (st.active or s.id is not null)
        group by st.id) x), '[]'),
    'by_service', coalesce((
      select jsonb_agg(x order by x.revenue desc) from (
        select i.name, sum(i.qty)::int as qty, sum(i.price * i.qty)::int as revenue
        from sale_items i join s on s.id = i.sale_id group by i.name) x), '[]'),
    'by_day', coalesce((
      select jsonb_agg(x order by x.day) from (
        select d.day,
               coalesce((select sum(total) from s where (s.created_at at time zone v_tz)::date = d.day), 0)::int as revenue,
               coalesce((select sum(amount) from e where e.spent_on = d.day), 0)::int as expenses
        from days d) x), '[]'),
    'by_hour', coalesce((
      select jsonb_agg(x order by x.hour) from (
        select extract(hour from s.created_at at time zone v_tz)::int as hour, count(*)::int as sales
        from s group by 1) x), '[]'),
    'expense_categories', case when v_role = 'owner' then coalesce((
      select jsonb_agg(x order by x.amount desc) from (
        select category, sum(amount)::int as amount from e group by category) x), '[]') end
  ) into r;
  return r;
end $$;

-- Customers with visit stats, filtered by what the caller may see of sales.
create view customer_stats with (security_invoker = true) as
select c.id, c.shop_id, c.name, c.phone, c.notes, c.created_at,
       count(s.id)::int                as visits,
       coalesce(sum(s.total), 0)::int  as spent,
       max(s.created_at)               as last_visit
from customers c
left join sales s on s.customer_id = c.id and s.voided_at is null
group by c.id;

revoke all on customer_stats from anon;
revoke execute on function create_shop, make_invite_code, claim_invite, record_sale, void_sale, shop_report,
  my_staff_id, my_role, is_member, is_owner, handles_money from public, anon;
grant execute on function create_shop, make_invite_code, claim_invite, record_sale, void_sale, shop_report,
  my_staff_id, my_role, is_member, is_owner, handles_money to authenticated;
