-- Roles, tenant isolation, sales and reports. Run via supabase/tests/run.sh.
\set ON_ERROR_STOP 1

insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'),  -- owner of shop A
  ('00000000-0000-0000-0000-00000000000b'),  -- owner of shop B
  ('00000000-0000-0000-0000-00000000000c'),  -- cashier in A
  ('00000000-0000-0000-0000-00000000000d');  -- barber in A

create function pg_temp.expect(ok boolean, label text) returns void language plpgsql as $$
begin
  if not ok then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;

-- Owner A creates a shop, gets a starter price list, adds staff.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select create_shop('Kings Cut', 'Kwame') as shop_a \gset
select pg_temp.expect((select count(*) from services where shop_id = :'shop_a') = 6, 'starter price list created');
select id as owner_a from staff where shop_id = :'shop_a' and role = 'owner' \gset
select id as svc_cut from services where shop_id = :'shop_a' and name = 'Haircut' \gset
select id as svc_beard from services where shop_id = :'shop_a' and name = 'Beard Trim' \gset

insert into staff (id, shop_id, name, role, cuts_hair) values
  ('aaaaaaaa-0000-0000-0000-000000000001', :'shop_a', 'Ama (till)', 'cashier', false),
  ('aaaaaaaa-0000-0000-0000-000000000002', :'shop_a', 'Kojo', 'barber', true),
  ('aaaaaaaa-0000-0000-0000-000000000003', :'shop_a', 'Yaw (no phone)', 'barber', true);
update staff set commission_pct = 40 where id = 'aaaaaaaa-0000-0000-0000-000000000002';
select make_invite_code('aaaaaaaa-0000-0000-0000-000000000001') as code_cashier \gset
select make_invite_code('aaaaaaaa-0000-0000-0000-000000000002') as code_barber \gset
select pg_temp.expect(:'code_cashier' ~ '^[A-Z2-9]{6}$', 'invite code format');

\set ON_ERROR_STOP 0
insert into staff (shop_id, name, role) values (:'shop_a', 'Second owner', 'owner');
update staff set role = 'owner' where id = 'aaaaaaaa-0000-0000-0000-000000000002';
\set ON_ERROR_STOP 1
select pg_temp.expect((select count(*) from staff where shop_id = :'shop_a' and role = 'owner') = 1, 'cannot add or promote another owner');

-- Staff claim their codes.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select pg_temp.expect(claim_invite(lower(:'code_cashier')) = :'shop_a', 'cashier joins with code (case-insensitive)');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select claim_invite(:'code_barber');
\set ON_ERROR_STOP 0
select claim_invite(:'code_barber');
\set ON_ERROR_STOP 1
reset role;
select pg_temp.expect((select invite_used_at is not null from staff where id = 'aaaaaaaa-0000-0000-0000-000000000002'), 'code is single-use');
set role authenticated;

-- Barber records own sale with a new customer; cannot record for others.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select record_sale(jsonb_build_object('id', '10000000-0000-0000-0000-000000000001', 'shop_id', :'shop_a',
  'barber_id', 'aaaaaaaa-0000-0000-0000-000000000002', 'payment', 'momo',
  'customer', jsonb_build_object('name', 'Esi', 'phone', '+233241111111'),
  'items', jsonb_build_array(jsonb_build_object('service_id', :'svc_cut'),
                             jsonb_build_object('service_id', :'svc_beard', 'price', 1000))));
-- Replay of the same offline sale is a no-op.
select record_sale(jsonb_build_object('id', '10000000-0000-0000-0000-000000000001', 'shop_id', :'shop_a',
  'barber_id', 'aaaaaaaa-0000-0000-0000-000000000002', 'payment', 'momo',
  'items', jsonb_build_array(jsonb_build_object('service_id', :'svc_cut'))));
\set ON_ERROR_STOP 0
select record_sale(jsonb_build_object('id', gen_random_uuid(), 'shop_id', :'shop_a',
  'barber_id', 'aaaaaaaa-0000-0000-0000-000000000003', 'payment', 'cash',
  'items', jsonb_build_array(jsonb_build_object('service_id', :'svc_cut'))));
insert into sales (id, shop_id, barber_id, recorded_by, payment, total, list_total)
values (gen_random_uuid(), :'shop_a', 'aaaaaaaa-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000002', 'cash', 1, 1);
insert into expenses (shop_id, category, amount, recorded_by) values (:'shop_a', 'Blades', 500, 'aaaaaaaa-0000-0000-0000-000000000002');
\set ON_ERROR_STOP 1
select pg_temp.expect((select count(*) from sales) = 1, 'barber: one sale, replay idempotent, no direct inserts');
select pg_temp.expect((select total from sales) = 4000 and (select list_total from sales) = 4500, 'server computes total and discount');

-- Cashier records for the barber without a phone, plus an expense.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select record_sale(jsonb_build_object('id', '10000000-0000-0000-0000-000000000002', 'shop_id', :'shop_a',
  'barber_id', 'aaaaaaaa-0000-0000-0000-000000000003', 'payment', 'cash',
  'customer', jsonb_build_object('phone', '+233241111111'),
  'items', jsonb_build_array(jsonb_build_object('service_id', :'svc_cut', 'qty', 2))));
insert into expenses (shop_id, category, amount, recorded_by) values (:'shop_a', 'Blades', 500, 'aaaaaaaa-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) from sales) = 2, 'cashier sees all sales');
select pg_temp.expect((select count(*) from customers) = 1, 'returning customer matched by phone');
select pg_temp.expect((select visits from customer_stats) = 2, 'customer has two visits');
select pg_temp.expect(shop_report(:'shop_a', now() - interval '1 day', now() + interval '1 day')->>'expenses' is null, 'cashier report hides expenses');
\set ON_ERROR_STOP 0
select void_sale('10000000-0000-0000-0000-000000000001', 'mistake');
update services set price = 1 where shop_id = :'shop_a';
\set ON_ERROR_STOP 1

-- Barber sees only their own figures.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select pg_temp.expect((select count(*) from sales) = 1, 'barber sees only own sales');
select pg_temp.expect((select count(*) from expenses) = 0, 'barber sees no expenses');
select shop_report(:'shop_a', now() - interval '1 day', now() + interval '1 day') as rb \gset
select pg_temp.expect((:'rb'::jsonb->>'revenue')::int = 4000, 'barber report = own revenue');
select pg_temp.expect((:'rb'::jsonb->'by_barber'->0->>'commission')::int = 1600, 'barber sees 40% commission');
select pg_temp.expect(jsonb_array_length(:'rb'::jsonb->'by_barber') = 1, 'barber report lists only self');

-- Owner sees everything, voids a sale.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select pg_temp.expect((select min(price) from services where shop_id = :'shop_a') > 1, 'cashier could not change prices');
select shop_report(:'shop_a', now() - interval '1 day', now() + interval '1 day') as ro \gset
select pg_temp.expect((:'ro'::jsonb->>'revenue')::int = 10000, 'owner revenue 40 + 60');
select pg_temp.expect((:'ro'::jsonb->>'expenses')::int = 500, 'owner sees expenses');
select pg_temp.expect((:'ro'::jsonb->>'cash')::int = 6000 and (:'ro'::jsonb->>'momo')::int = 4000, 'cash/momo split');
select pg_temp.expect((:'ro'::jsonb->>'discounts')::int = 500, 'discounts reported');
select void_sale('10000000-0000-0000-0000-000000000002', 'customer not served');
select pg_temp.expect((shop_report(:'shop_a', now() - interval '1 day', now() + interval '1 day')->>'revenue')::int = 4000, 'voided sale excluded');
select pg_temp.expect((select voided_by from sales where id = '10000000-0000-0000-0000-000000000002') = :'owner_a', 'void records who');

-- Owner B sees and changes nothing in A.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select create_shop('Other Shop', 'Bee') as shop_b \gset
select pg_temp.expect((select count(*) from sales) = 0, 'B cannot read A sales');
select pg_temp.expect((select count(*) from customers) = 0, 'B cannot read A customers');
select pg_temp.expect((select count(*) from staff) = 1, 'B sees only own staff');
select pg_temp.expect((select count(*) from services) = 6, 'B sees only own services');
\set ON_ERROR_STOP 0
select shop_report(:'shop_a', now() - interval '1 day', now() + interval '1 day');
select record_sale(jsonb_build_object('id', gen_random_uuid(), 'shop_id', :'shop_a',
  'barber_id', :'owner_a', 'payment', 'cash', 'items', jsonb_build_array(jsonb_build_object('service_id', :'svc_cut'))));
select make_invite_code('aaaaaaaa-0000-0000-0000-000000000003');
insert into customers (shop_id, name) values (:'shop_a', 'intruder');
insert into staff (shop_id, name) values (:'shop_a', 'intruder');
\set ON_ERROR_STOP 1
update services set price = 1 where shop_id = :'shop_a';
update shops set name = 'hacked' where id = :'shop_a';

reset role;
select pg_temp.expect((select count(*) from customers where name = 'intruder') = 0, 'B cannot insert A customers');
select pg_temp.expect((select count(*) from staff where name = 'intruder') = 0, 'B cannot add A staff');
select pg_temp.expect((select count(*) from sales where shop_id = :'shop_a') = 2, 'B cannot record A sales');
select pg_temp.expect((select invite_code from staff where id = 'aaaaaaaa-0000-0000-0000-000000000003') is null, 'B cannot mint A codes');
select pg_temp.expect((select name from shops where id = :'shop_a') = 'Kings Cut', 'B cannot rename A');
select pg_temp.expect((select min(price) from services where shop_id = :'shop_a') > 1, 'B cannot change A prices');

-- Anonymous gets nothing.
set role anon;
\set ON_ERROR_STOP 0
select count(*) from sales;
select create_shop('x', 'y');
\set ON_ERROR_STOP 1
reset role;

\echo ALL TESTS PASSED
