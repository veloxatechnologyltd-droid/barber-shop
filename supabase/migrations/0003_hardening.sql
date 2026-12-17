-- ---------------------------------------------------------------------------
-- 0003: idempotency, input limits, least-privilege grants, invite expiry and
-- brute-force protection, audit log, and search_path hardening.
-- ---------------------------------------------------------------------------

-- --- 1. Input limits (money bounds, text lengths, formats) --------------------

alter table shops     add constraint shops_name_len     check (length(name) <= 80),
                      add constraint shops_location_len check (location is null or length(location) <= 120),
                      add constraint shops_phone_e164   check (phone is null or phone ~ '^\+[0-9]{8,15}$');
alter table staff     add constraint staff_name_len     check (length(name) <= 60),
                      add constraint staff_phone_e164   check (phone is null or phone ~ '^\+[0-9]{8,15}$');
alter table services  add constraint services_name_len  check (length(name) <= 60),
                      add constraint services_price_max check (price <= 1000000);          -- GHS 10,000
alter table customers add constraint customers_name_len check (name is null or length(name) <= 80),
                      add constraint customers_notes_len check (notes is null or length(notes) <= 500);
alter table sales     add constraint sales_note_len     check (note is null or length(note) <= 200),
                      add constraint sales_reason_len   check (void_reason is null or length(void_reason) <= 200);
alter table sale_items add constraint sale_items_price_max check (price <= 1000000 and list_price <= 1000000);
alter table expenses  add constraint expenses_category_len check (length(category) <= 60),
                      add constraint expenses_note_len  check (note is null or length(note) <= 200),
                      add constraint expenses_amount_max check (amount <= 100000000);       -- GHS 1,000,000

-- Dates relative to today can't be CHECK constraints; use a trigger.
create function check_expense_date() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.spent_on > current_date + 1 then raise exception 'expense date is in the future'; end if;
  if new.spent_on < current_date - 730 then raise exception 'expense date is more than 2 years ago'; end if;
  return new;
end $$;
create trigger expenses_date_check before insert or update of spent_on on expenses
  for each row execute function check_expense_date();

-- --- 2. Least-privilege column grants ----------------------------------------
-- Revoking table-level privileges also drops column privileges, so revoke first.
revoke insert, update, delete on shops, staff, services, customers, expenses from anon, authenticated;

grant update (name, phone, location) on shops to authenticated;
grant insert (id, shop_id, name, phone, role, cuts_hair, commission_pct, active) on staff to authenticated;
grant update (name, phone, role, cuts_hair, commission_pct, active) on staff to authenticated;
grant insert (id, shop_id, name, price, active, sort) on services to authenticated;
grant update (name, price, active, sort) on services to authenticated;
grant insert (id, shop_id, name, phone, notes) on customers to authenticated;
grant update (name, phone, notes) on customers to authenticated;
grant insert (id, shop_id, category, amount, payment, note, spent_on, recorded_by) on expenses to authenticated;
grant update (category, amount, payment, note, spent_on) on expenses to authenticated;
grant delete on expenses to authenticated;   -- RLS: owner only; every delete is audited

-- Join codes are secrets: no client can read them from the table (the owner
-- gets a code from make_invite_code). Every other staff column stays readable.

-- --- 3. Audit log --------------------------------------------------------------

create table audit_log (
  id         bigint generated always as identity primary key,
  shop_id    uuid not null,              -- no FK: history outlives deleted rows
  actor      uuid,                       -- auth user, null for system changes
  table_name text not null,
  row_id     uuid,
  action     text not null,              -- insert | update | delete
  old_row    jsonb,
  new_row    jsonb,
  at         timestamptz not null default now()
);
create index on audit_log (shop_id, at desc);
alter table audit_log enable row level security;
create policy audit_read on audit_log for select using (is_owner(shop_id));
revoke all on audit_log from anon, authenticated;
grant select on audit_log to authenticated;

create function audit_row() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb := coalesce(to_jsonb(new), to_jsonb(old));
begin
  insert into audit_log (shop_id, actor, table_name, row_id, action, old_row, new_row)
  values (coalesce(v->>'shop_id', v->>'id')::uuid, auth.uid(), tg_table_name, (v->>'id')::uuid,
          lower(tg_op), to_jsonb(old), to_jsonb(new));
  return coalesce(new, old);
end $$;
revoke execute on function audit_row() from public, anon, authenticated;

create trigger audit_shops    after update                     on shops    for each row execute function audit_row();
create trigger audit_staff    after insert or update           on staff    for each row execute function audit_row();
create trigger audit_services after insert or update or delete on services for each row execute function audit_row();
create trigger audit_expenses after update or delete           on expenses for each row execute function audit_row();
create trigger audit_sales    after update of voided_at        on sales    for each row execute function audit_row();

-- --- 4. Invites: expiry, retry-safe claim, brute-force limit ----------------------

alter table staff add column invite_expires_at timestamptz,
                  add column invite_used_at    timestamptz;
revoke select on staff from anon, authenticated;
grant select (id, shop_id, user_id, name, phone, role, cuts_hair, commission_pct, active, created_at,
              invite_expires_at, invite_used_at) on staff to authenticated;
update staff set invite_expires_at = now() + interval '7 days' where invite_code is not null and user_id is null;

create table invite_attempts (
  user_id uuid not null,
  at      timestamptz not null default now()
);
create index on invite_attempts (user_id, at);
alter table invite_attempts enable row level security;   -- no policies: functions only
revoke all on invite_attempts from anon, authenticated;

-- Pressing "Invite" twice returns the same live code instead of a new one.
create or replace function make_invite_code(p_staff uuid) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare st staff; c text;
begin
  select * into st from staff where id = p_staff;
  if st.id is null or not is_owner(st.shop_id) then raise exception 'not allowed'; end if;
  if st.user_id is not null then raise exception 'this staff member already has a login'; end if;
  if st.invite_code is not null and st.invite_used_at is null and st.invite_expires_at > now() then
    return st.invite_code;
  end if;
  loop
    select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
      into c from generate_series(1, 6);
    exit when not exists (select 1 from staff where invite_code = c);
  end loop;
  update staff set invite_code = c, invite_expires_at = now() + interval '7 days', invite_used_at = null
  where id = p_staff;
  return c;
end $$;

-- Returns the shop id, or NULL for a wrong/expired/used code (so the failed
-- attempt is recorded rather than rolled back). A retry by the same user who
-- already claimed the code returns the same shop.
create or replace function claim_invite(p_code text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare st staff; c text := upper(trim(p_code));
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if (select count(*) from invite_attempts where user_id = auth.uid() and at > now() - interval '1 hour') >= 10 then
    raise exception 'too many wrong codes, try again in an hour';
  end if;
  select * into st from staff where invite_code = c;
  if st.id is not null and st.user_id = auth.uid() then return st.shop_id; end if;
  if st.id is null or not st.active or st.user_id is not null or st.invite_used_at is not null
     or coalesce(st.invite_expires_at, '-infinity') < now() then
    insert into invite_attempts (user_id) values (auth.uid());
    return null;
  end if;
  if exists (select 1 from staff where shop_id = st.shop_id and user_id = auth.uid()) then
    raise exception 'you are already in this shop';
  end if;
  update staff set user_id = auth.uid(), invite_used_at = now() where id = st.id;
  return st.shop_id;
end $$;

-- --- 5. Idempotent, rate-limited shop creation -----------------------------------

drop function create_shop(text, text, text);
create function create_shop(p_name text, p_owner_name text, p_phone text default null, p_id uuid default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare s uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  -- Serialise each user's create calls so concurrent retries can't both insert.
  perform pg_advisory_xact_lock(hashtextextended('create_shop:' || auth.uid()::text, 0));

  if p_id is not null then
    select sh.id into s from shops sh
      join staff o on o.shop_id = sh.id and o.role = 'owner' and o.user_id = auth.uid()
     where sh.id = p_id;
    if s is not null then return s; end if;                       -- retry of the same request
    if exists (select 1 from shops where id = p_id) then raise exception 'shop id conflict'; end if;
  end if;

  -- Same owner + same name within a day is a repeated tap, not a second shop.
  select sh.id into s from shops sh
    join staff o on o.shop_id = sh.id and o.role = 'owner' and o.user_id = auth.uid()
   where lower(trim(sh.name)) = lower(trim(p_name)) and sh.created_at > now() - interval '1 day'
   order by sh.created_at limit 1;
  if s is not null then return s; end if;

  if (select count(*) from staff where user_id = auth.uid() and role = 'owner') >= 3 then
    raise exception 'shop limit reached (3)';
  end if;

  insert into shops (id, name, phone) values (coalesce(p_id, gen_random_uuid()), trim(p_name), p_phone)
  returning id into s;
  insert into staff (shop_id, user_id, name, role, cuts_hair) values (s, auth.uid(), trim(p_owner_name), 'owner', true);
  insert into services (shop_id, name, price, sort) values
    (s, 'Haircut', 3000, 1), (s, 'Haircut & Beard', 4500, 2), (s, 'Beard Trim', 1500, 3),
    (s, 'Kids Cut', 2000, 4), (s, 'Shave (Clean)', 2000, 5), (s, 'Hair Dye', 5000, 6);
  return s;
end $$;

-- --- 6. record_sale: race-free idempotency -----------------------------------------

create or replace function record_sale(p jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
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
  v_n     int := jsonb_array_length(coalesce(p->'items', '[]'));
  it jsonb; svc services; v_price int; v_qty int;
  v_total int := 0; v_list int := 0;
begin
  if v_me is null then raise exception 'not allowed'; end if;
  if v_id is null then raise exception 'sale id required'; end if;
  -- Two copies of the same sale arriving together: the second waits, then sees the first.
  perform pg_advisory_xact_lock(hashtextextended('sale:' || v_id::text, 0));
  if exists (select 1 from sales where id = v_id) then
    if exists (select 1 from sales where id = v_id and shop_id = v_shop) then return v_id; end if;
    raise exception 'sale id conflict';
  end if;

  if v_role = 'barber' and v_barber <> v_me then raise exception 'barbers can only record their own sales'; end if;
  if not exists (select 1 from staff where id = v_barber and shop_id = v_shop and active) then
    raise exception 'unknown barber';
  end if;
  if v_n = 0 then raise exception 'sale has no items'; end if;
  if v_n > 20 then raise exception 'too many items in one sale'; end if;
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

-- --- 7. search_path hardening + execute grants --------------------------------------

alter function my_staff_id(uuid)   set search_path = public, pg_temp;
alter function my_role(uuid)       set search_path = public, pg_temp;
alter function is_member(uuid)     set search_path = public, pg_temp;
alter function is_owner(uuid)      set search_path = public, pg_temp;
alter function handles_money(uuid) set search_path = public, pg_temp;
alter function void_sale(uuid, text) set search_path = public, pg_temp;
alter function shop_report(uuid, timestamptz, timestamptz) set search_path = public, pg_temp;
alter function guard_staff_role()  set search_path = public, pg_temp;

revoke execute on function create_shop(text, text, text, uuid), check_expense_date() from public, anon;
grant execute on function create_shop(text, text, text, uuid) to authenticated;
