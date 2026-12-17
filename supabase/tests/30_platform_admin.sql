-- Super admin: full read view, suspend/restore shops, paid-until, block users.
\set ON_ERROR_STOP 1

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@magra.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'owner@shop.test'),
  ('00000000-0000-0000-0000-0000000000a3', 'barber@shop.test'),
  ('00000000-0000-0000-0000-0000000000a4', 'nobody@shop.test');

create function pg_temp.expect(ok boolean, label text) returns void language plpgsql as $$
begin
  if not ok then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;
create function pg_temp.fails(sql text) returns boolean language plpgsql as $$
begin execute sql; return false; exception when others then return true; end $$;

-- Only SQL (not a client) can make someone a super admin.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a4';
select pg_temp.expect(pg_temp.fails($$insert into platform_admins values ('00000000-0000-0000-0000-0000000000a4')$$), 'clients cannot make themselves admin');
select pg_temp.expect(pg_temp.fails('select admin_shops()'), 'non-admin cannot list shops');
reset role;
insert into platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000a1');
set role authenticated;

-- An owner with a barber and a sale.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select create_shop('Sharp Cuts', 'Ama') as shop \gset
select id as svc from services where shop_id = :'shop' and name = 'Haircut' \gset
select id as owner_staff from staff where shop_id = :'shop' and role = 'owner' \gset
insert into staff (id, shop_id, name, role) values ('aaaaaaaa-0000-0000-0000-0000000000b1', :'shop', 'Kojo', 'barber');
select make_invite_code('aaaaaaaa-0000-0000-0000-0000000000b1') as code \gset
insert into customers (shop_id, name, phone) values (:'shop', 'Esi', '+233241234567');
select record_sale(jsonb_build_object('id', gen_random_uuid(), 'shop_id', :'shop', 'barber_id', :'owner_staff',
  'payment', 'cash', 'items', jsonb_build_array(jsonb_build_object('service_id', :'svc'))));
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
select claim_invite(:'code');

-- Admin: full read view, no writes inside shops.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
create temp view my_shop_row as select x from jsonb_array_elements(admin_shops()) x where x->>'id' = :'shop';
select pg_temp.expect(jsonb_array_length(admin_shops()) = (select count(*) from shops), 'admin lists all shops');
select pg_temp.expect((select x->>'owner_email' from my_shop_row) = 'owner@shop.test', 'admin sees owner email');
select pg_temp.expect((select (x->>'sales')::int from my_shop_row) = 1, 'admin sees sales count');
select pg_temp.expect((select count(*) from customers where shop_id = :'shop') = 1, 'admin can read customers');
select pg_temp.expect((select count(*) from sales where shop_id = :'shop') = 1, 'admin can read sales');
select pg_temp.expect((shop_report(:'shop', now() - interval '1 day', now() + interval '1 day')->>'revenue')::int = 3000, 'admin gets the owner report');
select pg_temp.expect(jsonb_array_length(admin_shop_people(:'shop')) = 2, 'admin sees shop people');
select pg_temp.expect(pg_temp.fails(format($$update services set price = 1 where shop_id = %L$$, :'shop'))
  or (select min(price) from services where shop_id = :'shop') > 1, 'admin cannot change prices');
select pg_temp.expect(pg_temp.fails(format($$select record_sale(jsonb_build_object('id', gen_random_uuid(), 'shop_id', %L,
  'barber_id', %L, 'payment', 'cash', 'items', jsonb_build_array(jsonb_build_object('service_id', %L))))$$, :'shop', :'owner_staff', :'svc')),
  'admin cannot record sales in a shop');
select pg_temp.expect(pg_temp.fails(format($$insert into customers (shop_id, name) values (%L, 'x')$$, :'shop')), 'admin cannot add customers');

-- Suspend the shop: everyone in it is locked out, data kept.
select admin_set_shop_suspended(:'shop', true, 'unpaid');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect((select count(*) from sales) = 0, 'suspended: owner sees no sales');
select pg_temp.expect(pg_temp.fails(format($$select shop_report(%L, now() - interval '1 day', now())$$, :'shop')), 'suspended: no report');
select pg_temp.expect(my_memberships()->'memberships'->0->>'status' = 'suspended', 'app is told the shop is suspended');
select pg_temp.expect(pg_temp.fails(format($$update shops set suspended_at = null where id = %L$$, :'shop')), 'owner cannot un-suspend');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
select pg_temp.expect(pg_temp.fails(format($$select record_sale(jsonb_build_object('id', gen_random_uuid(), 'shop_id', %L,
  'barber_id', 'aaaaaaaa-0000-0000-0000-0000000000b1', 'payment', 'cash', 'items', jsonb_build_array(jsonb_build_object('service_id', %L))))$$, :'shop', :'svc')),
  'suspended: barber cannot record sales');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select admin_set_shop_suspended(:'shop', false);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect((select count(*) from sales) = 1, 'restored: owner sees sales again');

-- Paid-until: lapsed shops lock, renewed shops open.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select admin_set_paid_until(:'shop', current_date - 1);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect((select count(*) from sales) = 0, 'lapsed: locked');
select pg_temp.expect(my_memberships()->'memberships'->0->>'status' = 'expired', 'app is told the shop expired');
select pg_temp.expect(pg_temp.fails(format($$update shops set paid_until = '2099-01-01' where id = %L$$, :'shop')), 'owner cannot extend own subscription');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select admin_set_paid_until(:'shop', current_date);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect((select count(*) from sales) = 1, 'paid through today: open');

-- Block one person: locked out everywhere, cannot rejoin or create shops.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect((admin_find_user('BARBER@shop.test')->>'id') = '00000000-0000-0000-0000-0000000000a3', 'find user by email');
select admin_set_user_blocked('00000000-0000-0000-0000-0000000000a3', true, 'left the shop');
select pg_temp.expect(pg_temp.fails($$select admin_set_user_blocked('00000000-0000-0000-0000-0000000000a1', true, 'x')$$), 'admin cannot block self');
select pg_temp.expect(pg_temp.fails($$select admin_set_user_blocked('00000000-0000-0000-0000-0000000000a3', true, ' ')$$), 'block needs a reason');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
select pg_temp.expect((select count(*) from services) = 0, 'blocked: sees nothing');
select pg_temp.expect(my_memberships()->'blocked'->>'reason' = 'left the shop', 'app is told the account is blocked');
select pg_temp.expect(pg_temp.fails($$select create_shop('Escape', 'K')$$), 'blocked: cannot create a shop');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect((select count(*) from sales) = 1, 'blocking the barber does not affect the owner');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select admin_set_user_blocked('00000000-0000-0000-0000-0000000000a3', false);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
select pg_temp.expect((select count(*) from services) > 0, 'unblocked: access back');

-- Every admin action is logged; only admins can read it.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect(jsonb_array_length(admin_recent_log()) = 6, 'six admin actions logged');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select pg_temp.expect(pg_temp.fails('select admin_recent_log()'), 'owner cannot read admin log');
select pg_temp.expect(pg_temp.fails('select * from admin_log'), 'admin log table is private');
select pg_temp.expect(pg_temp.fails('select * from blocked_users'), 'blocked list is private');
select pg_temp.expect((my_memberships()->>'is_admin')::boolean = false, 'owner is not admin');

reset role;
\echo ALL 0004 TESTS PASSED
