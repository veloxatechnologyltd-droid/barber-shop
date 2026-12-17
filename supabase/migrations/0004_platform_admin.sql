-- ---------------------------------------------------------------------------
-- 0004: platform super admin.
--  - platform_admins: who is a Magra super admin. No client can write it; add
--    people with SQL in the dashboard.
--  - Shops can be suspended or lapse (paid_until). Users can be blocked.
--    Enforced in my_role/my_staff_id, so every RLS policy and function locks
--    out instantly, not just the screens.
--  - Super admins can READ every shop (full view) but change nothing inside a
--    shop. Their powers are suspend/restore, paid-until and block/unblock,
--    each written to admin_log.
-- ---------------------------------------------------------------------------

create table platform_admins (
  user_id    uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
alter table platform_admins enable row level security;   -- no policies: functions only
revoke all on platform_admins from anon, authenticated;

create table blocked_users (
  user_id    uuid primary key references auth.users on delete cascade,
  reason     text not null check (length(trim(reason)) between 1 and 200),
  blocked_by uuid,
  blocked_at timestamptz not null default now()
);
alter table blocked_users enable row level security;
revoke all on blocked_users from anon, authenticated;

alter table shops add column suspended_at     timestamptz,
                  add column suspended_reason text check (suspended_reason is null or length(suspended_reason) <= 200),
                  add column paid_until       date;     -- null = no end date (pilot / free)

create table admin_log (
  id      bigint generated always as identity primary key,
  admin   uuid not null,
  action  text not null,
  target  jsonb not null,
  at      timestamptz not null default now()
);
alter table admin_log enable row level security;
revoke all on admin_log from anon, authenticated;

create function is_platform_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from platform_admins where user_id = auth.uid())
     and not exists (select 1 from blocked_users where user_id = auth.uid());
$$;

-- --- access now requires: active staff, shop not suspended/lapsed, user not blocked

create or replace function my_role(s uuid) returns staff_role
language sql stable security definer set search_path = public, pg_temp as $$
  select st.role from staff st join shops sh on sh.id = st.shop_id
   where st.shop_id = s and st.user_id = auth.uid() and st.active
     and sh.suspended_at is null and (sh.paid_until is null or sh.paid_until >= current_date)
     and not exists (select 1 from blocked_users b where b.user_id = auth.uid());
$$;

create or replace function my_staff_id(s uuid) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select st.id from staff st join shops sh on sh.id = st.shop_id
   where st.shop_id = s and st.user_id = auth.uid() and st.active
     and sh.suspended_at is null and (sh.paid_until is null or sh.paid_until >= current_date)
     and not exists (select 1 from blocked_users b where b.user_id = auth.uid());
$$;

-- A blocked user cannot create a shop or claim an invite.
create function guard_blocked_staff() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.user_id is not null and exists (select 1 from blocked_users where user_id = new.user_id) then
    raise exception 'account suspended';
  end if;
  return new;
end $$;
create trigger staff_blocked_guard before insert or update of user_id on staff
  for each row execute function guard_blocked_staff();

-- --- read-only full view for super admins ------------------------------------------

drop policy shops_read on shops;
create policy shops_read on shops for select using (is_member(id) or is_platform_admin());
drop policy staff_read on staff;
create policy staff_read on staff for select using (is_member(shop_id) or is_platform_admin());
drop policy services_read on services;
create policy services_read on services for select using (is_member(shop_id) or is_platform_admin());
drop policy customers_read on customers;
create policy customers_read on customers for select using (is_member(shop_id) or is_platform_admin());
drop policy sales_read on sales;
create policy sales_read on sales for select
  using (handles_money(shop_id) or barber_id = my_staff_id(shop_id) or is_platform_admin());
drop policy expenses_read on expenses;
create policy expenses_read on expenses for select
  using (is_owner(shop_id) or recorded_by = my_staff_id(shop_id) or is_platform_admin());
drop policy audit_read on audit_log;
create policy audit_read on audit_log for select using (is_owner(shop_id) or is_platform_admin());

-- shop_report: super admins get the owner's view of any shop.
create or replace function shop_report(p_shop uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_role staff_role := my_role(p_shop);
  v_me   uuid := my_staff_id(p_shop);
  v_tz   text;
  r jsonb;
begin
  if v_role is null and is_platform_admin() then v_role := 'owner'; end if;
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

-- --- what the app needs at sign-in (works even when access is revoked) ------------

create function my_memberships() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'is_admin', exists (select 1 from platform_admins where user_id = auth.uid()),
    'blocked',  (select jsonb_build_object('reason', reason, 'at', blocked_at) from blocked_users where user_id = auth.uid()),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'staff', to_jsonb(st) - 'invite_code',
        'shop', jsonb_build_object('id', sh.id, 'name', sh.name, 'phone', sh.phone, 'location', sh.location,
                                   'paid_until', sh.paid_until, 'suspended_reason', sh.suspended_reason),
        'status', case when sh.suspended_at is not null then 'suspended'
                       when sh.paid_until is not null and sh.paid_until < current_date then 'expired'
                       else 'active' end)
        order by st.created_at)
      from staff st join shops sh on sh.id = st.shop_id
      where st.user_id = auth.uid() and st.active), '[]'));
$$;

-- --- super admin functions -------------------------------------------------------

create function require_platform_admin() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not is_platform_admin() then raise exception 'not allowed'; end if;
end $$;

create function admin_shops() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform require_platform_admin();
  return coalesce((
    select jsonb_agg(x order by x.created_at desc) from (
      select sh.id, sh.name, sh.phone, sh.location, sh.created_at, sh.suspended_at, sh.suspended_reason, sh.paid_until,
             o.name as owner_name, u.email as owner_email,
             (select count(*) from staff where shop_id = sh.id and active)::int as staff,
             (select count(*) from sales where shop_id = sh.id and voided_at is null)::int as sales,
             (select coalesce(sum(total), 0) from sales where shop_id = sh.id and voided_at is null
                and created_at >= date_trunc('month', now()))::int as month_revenue,
             (select max(created_at) from sales where shop_id = sh.id) as last_sale
        from shops sh
        left join staff o on o.shop_id = sh.id and o.role = 'owner'
        left join auth.users u on u.id = o.user_id) x), '[]');
end $$;

create function admin_shop_people(p_shop uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform require_platform_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', st.id, 'name', st.name, 'role', st.role, 'active', st.active, 'user_id', st.user_id,
      'email', u.email, 'blocked', b.reason is not null, 'blocked_reason', b.reason)
      order by st.created_at)
    from staff st left join auth.users u on u.id = st.user_id
    left join blocked_users b on b.user_id = st.user_id
    where st.shop_id = p_shop), '[]');
end $$;

create function admin_find_user(p_email text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u record;
begin
  perform require_platform_admin();
  select id, email, created_at into u from auth.users where lower(email) = lower(trim(p_email));
  if u.id is null then return null; end if;
  return jsonb_build_object(
    'id', u.id, 'email', u.email, 'created_at', u.created_at,
    'is_admin', exists (select 1 from platform_admins where user_id = u.id),
    'blocked', (select jsonb_build_object('reason', reason, 'at', blocked_at) from blocked_users where user_id = u.id),
    'shops', coalesce((select jsonb_agg(jsonb_build_object('shop', sh.name, 'role', st.role, 'active', st.active))
                       from staff st join shops sh on sh.id = st.shop_id where st.user_id = u.id), '[]'));
end $$;

create function admin_set_shop_suspended(p_shop uuid, p_suspend boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform require_platform_admin();
  if p_suspend and coalesce(trim(p_reason), '') = '' then raise exception 'give a reason'; end if;
  update shops set suspended_at = case when p_suspend then now() end,
                   suspended_reason = case when p_suspend then trim(p_reason) end
   where id = p_shop;
  if not found then raise exception 'shop not found'; end if;
  insert into admin_log (admin, action, target)
  values (auth.uid(), case when p_suspend then 'suspend_shop' else 'restore_shop' end,
          jsonb_build_object('shop', p_shop, 'reason', p_reason));
end $$;

create function admin_set_paid_until(p_shop uuid, p_until date) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform require_platform_admin();
  update shops set paid_until = p_until where id = p_shop;
  if not found then raise exception 'shop not found'; end if;
  insert into admin_log (admin, action, target)
  values (auth.uid(), 'set_paid_until', jsonb_build_object('shop', p_shop, 'paid_until', p_until));
end $$;

create function admin_set_user_blocked(p_user uuid, p_block boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform require_platform_admin();
  if p_user = auth.uid() then raise exception 'you cannot block yourself'; end if;
  if p_block then
    if coalesce(trim(p_reason), '') = '' then raise exception 'give a reason'; end if;
    if exists (select 1 from platform_admins where user_id = p_user) then raise exception 'cannot block another super admin'; end if;
    insert into blocked_users (user_id, reason, blocked_by) values (p_user, trim(p_reason), auth.uid())
    on conflict (user_id) do update set reason = excluded.reason, blocked_by = excluded.blocked_by, blocked_at = now();
  else
    delete from blocked_users where user_id = p_user;
  end if;
  insert into admin_log (admin, action, target)
  values (auth.uid(), case when p_block then 'block_user' else 'unblock_user' end,
          jsonb_build_object('user', p_user, 'reason', p_reason));
end $$;

create function admin_recent_log(p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform require_platform_admin();
  return coalesce((select jsonb_agg(x order by x.at desc) from (
    select l.action, l.target, l.at, u.email as admin_email,
           (select name from shops where id = (l.target->>'shop')::uuid) as shop_name,
           (select email from auth.users where id = (l.target->>'user')::uuid) as user_email
      from admin_log l left join auth.users u on u.id = l.admin
     order by l.at desc limit least(p_limit, 200)) x), '[]');
end $$;

revoke execute on function is_platform_admin(), my_memberships(), require_platform_admin(), admin_shops(),
  admin_shop_people(uuid), admin_find_user(text), admin_set_shop_suspended(uuid, boolean, text),
  admin_set_paid_until(uuid, date), admin_set_user_blocked(uuid, boolean, text), admin_recent_log(int),
  guard_blocked_staff()
  from public, anon;
grant execute on function is_platform_admin(), my_memberships(), admin_shops(), admin_shop_people(uuid),
  admin_find_user(text), admin_set_shop_suspended(uuid, boolean, text), admin_set_paid_until(uuid, date),
  admin_set_user_blocked(uuid, boolean, text), admin_recent_log(int)
  to authenticated;
