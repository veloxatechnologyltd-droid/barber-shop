-- Idempotency, input limits, least-privilege grants, invites, audit. Run via run.sh.
\set ON_ERROR_STOP 1

insert into auth.users values
  ('00000000-0000-0000-0000-0000000000e1'),  -- owner
  ('00000000-0000-0000-0000-0000000000e2'),  -- cashier
  ('00000000-0000-0000-0000-0000000000e3'),  -- guesser
  ('00000000-0000-0000-0000-0000000000e4');  -- barber joining late

create function pg_temp.expect(ok boolean, label text) returns void language plpgsql as $$
begin
  if not ok then raise exception 'FAIL: %', label; end if;
  raise notice 'ok - %', label;
end $$;

-- Returns true when the statement raises (and swallows the error).
create function pg_temp.fails(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';

-- --- create_shop is idempotent ----------------------------------------------
select create_shop('Fade Lab', 'Esi', null, 'eeeeeeee-0000-0000-0000-000000000001') as shop \gset
select pg_temp.expect(create_shop('Fade Lab', 'Esi', null, 'eeeeeeee-0000-0000-0000-000000000001') = :'shop', 'same request id returns same shop');
select pg_temp.expect(create_shop('fade lab ', 'Esi') = :'shop', 'repeated tap (same name, no id) returns same shop');
select pg_temp.expect((select count(*) from shops) = 1, 'only one shop after three create calls');
select pg_temp.expect((select count(*) from services) = 6, 'price list not duplicated');
select create_shop('Branch 2', 'Esi');
select create_shop('Branch 3', 'Esi');
select pg_temp.expect(pg_temp.fails($$select create_shop('Branch 4', 'Esi')$$), 'shop limit of 3 per owner');

select id as svc from services where shop_id = :'shop' and name = 'Haircut' \gset
select id as owner from staff where shop_id = :'shop' and role = 'owner' \gset

-- --- record_sale replay ------------------------------------------------------
select record_sale(jsonb_build_object('id', 'eeeeeeee-1111-0000-0000-000000000001', 'shop_id', :'shop',
  'barber_id', :'owner', 'payment', 'cash', 'customer', jsonb_build_object('name', 'Walk-in Kofi'),
  'items', jsonb_build_array(jsonb_build_object('service_id', :'svc'))));
select record_sale(jsonb_build_object('id', 'eeeeeeee-1111-0000-0000-000000000001', 'shop_id', :'shop',
  'barber_id', :'owner', 'payment', 'cash', 'customer', jsonb_build_object('name', 'Walk-in Kofi'),
  'items', jsonb_build_array(jsonb_build_object('service_id', :'svc'))));
select pg_temp.expect((select count(*) from sales where shop_id = :'shop') = 1, 'replayed sale stored once');
select pg_temp.expect((select count(*) from customers where shop_id = :'shop') = 1, 'replay does not duplicate a name-only customer');
select pg_temp.expect((select count(*) from sale_items) = 1, 'replay does not duplicate items');

-- --- money and input limits -----------------------------------------------------
select pg_temp.expect(pg_temp.fails(format($$select record_sale(jsonb_build_object('id', gen_random_uuid(), 'shop_id', %L,
  'barber_id', %L, 'payment', 'cash', 'items', jsonb_build_array(jsonb_build_object('service_id', %L, 'price', 2000000))))$$, :'shop', :'owner', :'svc')),
  'item price over GHS 10,000 rejected');
select pg_temp.expect(pg_temp.fails(format($$select record_sale(jsonb_build_object('id', gen_random_uuid(), 'shop_id', %L,
  'barber_id', %L, 'payment', 'cash', 'items', jsonb_build_array(jsonb_build_object('service_id', %L, 'price', -100))))$$, :'shop', :'owner', :'svc')),
  'negative price rejected');
select pg_temp.expect(pg_temp.fails(format($$select record_sale(jsonb_build_object('id', gen_random_uuid(), 'shop_id', %L,
  'barber_id', %L, 'payment', 'bitcoin', 'items', jsonb_build_array(jsonb_build_object('service_id', %L))))$$, :'shop', :'owner', :'svc')),
  'unknown payment method rejected');
select pg_temp.expect(pg_temp.fails(format($$select record_sale(jsonb_build_object('id', gen_random_uuid(), 'shop_id', %L,
  'barber_id', %L, 'payment', 'cash', 'items', (select jsonb_agg(jsonb_build_object('service_id', %L)) from generate_series(1, 21)))))$$, :'shop', :'owner', :'svc')),
  'more than 20 items rejected');
select pg_temp.expect(pg_temp.fails(format($$update services set price = 5000000 where id = %L$$, :'svc')), 'service price cap');
select pg_temp.expect(pg_temp.fails(format($$insert into expenses (shop_id, category, amount, recorded_by) values (%L, 'Rent', 0, %L)$$, :'shop', :'owner')), 'zero expense rejected');
select pg_temp.expect(pg_temp.fails(format($$insert into expenses (shop_id, category, amount, recorded_by, spent_on) values (%L, 'Rent', 100, %L, current_date + 10)$$, :'shop', :'owner')), 'future expense date rejected');
select pg_temp.expect(pg_temp.fails(format($$insert into customers (shop_id, name) values (%L, repeat('x', 200))$$, :'shop')), 'over-long customer name rejected');
select pg_temp.expect(pg_temp.fails(format($$update shops set phone = '0244' where id = %L$$, :'shop')), 'shop phone must be E.164');

-- Expense insert with a client id is retry-safe (second insert hits the PK).
insert into expenses (id, shop_id, category, amount, recorded_by) values ('eeeeeeee-2222-0000-0000-000000000001', :'shop', 'Rent', 50000, :'owner');
select pg_temp.expect(pg_temp.fails(format($$insert into expenses (id, shop_id, category, amount, recorded_by) values ('eeeeeeee-2222-0000-0000-000000000001', %L, 'Rent', 50000, %L)$$, :'shop', :'owner')), 'duplicate expense id refused');
select pg_temp.expect((select count(*) from expenses) = 1, 'expense stored once');

-- --- least-privilege columns ------------------------------------------------------
select pg_temp.expect(pg_temp.fails(format($$update expenses set recorded_by = gen_random_uuid() where shop_id = %L$$, :'shop')), 'cannot rewrite who recorded an expense');
select pg_temp.expect(pg_temp.fails(format($$update customers set shop_id = gen_random_uuid() where shop_id = %L$$, :'shop')), 'cannot move a customer to another shop');
select pg_temp.expect(pg_temp.fails(format($$update services set shop_id = gen_random_uuid() where shop_id = %L$$, :'shop')), 'cannot move a service to another shop');
select pg_temp.expect(pg_temp.fails(format($$insert into staff (shop_id, name, invite_code) values (%L, 'x', 'AAAAAA')$$, :'shop')), 'cannot set an invite code directly');
select pg_temp.expect(pg_temp.fails(format($$update staff set invite_code = 'AAAAAA' where shop_id = %L$$, :'shop')), 'cannot overwrite invite codes');
select pg_temp.expect(pg_temp.fails('delete from services'), 'services cannot be deleted (hide instead)');
select pg_temp.expect(pg_temp.fails('update sales set total = 1'), 'sales cannot be edited directly');

-- --- invites ---------------------------------------------------------------------------
insert into staff (id, shop_id, name, role, cuts_hair) values
  ('eeeeeeee-3333-0000-0000-000000000001', :'shop', 'Till', 'cashier', false),
  ('eeeeeeee-3333-0000-0000-000000000002', :'shop', 'Late Barber', 'barber', true);
select make_invite_code('eeeeeeee-3333-0000-0000-000000000001') as code \gset
select pg_temp.expect(make_invite_code('eeeeeeee-3333-0000-0000-000000000001') = :'code', 'pressing Invite twice gives the same code');
select make_invite_code('eeeeeeee-3333-0000-0000-000000000002') as code_late \gset

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e2';
select pg_temp.expect(claim_invite(:'code') = :'shop', 'cashier joins');
select pg_temp.expect(claim_invite(:'code') = :'shop', 'retrying the same code is safe');

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e3';
select pg_temp.expect(claim_invite(:'code') is null, 'used code is refused for someone else');
select pg_temp.expect(claim_invite('ZZZZZZ') is null, 'wrong code returns null');
select claim_invite('ZZZZZ' || g) from generate_series(1, 8) g;
select pg_temp.expect(pg_temp.fails(format('select claim_invite(%L)', :'code_late')), 'locked out after 10 wrong codes, even with a valid code');

reset role;
update staff set invite_expires_at = now() - interval '1 minute' where id = 'eeeeeeee-3333-0000-0000-000000000002';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e4';
select pg_temp.expect(claim_invite(:'code_late') is null, 'expired code refused');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
select pg_temp.expect(make_invite_code('eeeeeeee-3333-0000-0000-000000000002') <> :'code_late', 'expired code is replaced by a new one');

select pg_temp.expect(pg_temp.fails('select invite_code from staff'), 'join codes are not readable from the table');
select pg_temp.expect((select count(*) from staff) > 0, 'other staff columns still readable');

-- --- audit log -------------------------------------------------------------------------
update services set price = 3500 where id = :'svc';
delete from expenses where shop_id = :'shop';
select void_sale('eeeeeeee-1111-0000-0000-000000000001', 'test');
select pg_temp.expect((select count(*) from audit_log where table_name = 'services' and action = 'update'
  and (old_row->>'price')::int = 3000 and (new_row->>'price')::int = 3500) = 1, 'price change audited with old and new');
select pg_temp.expect((select count(*) from audit_log where table_name = 'expenses' and action = 'delete') = 1, 'expense delete audited');
select pg_temp.expect((select count(*) from audit_log where table_name = 'sales') = 1, 'sale cancel audited (and only that)');
select pg_temp.expect((select actor from audit_log where table_name = 'expenses') = '00000000-0000-0000-0000-0000000000e1', 'audit records who');
select pg_temp.expect(pg_temp.fails($$insert into audit_log (shop_id, table_name, action) values (gen_random_uuid(), 'x', 'x')$$), 'clients cannot write audit log');
select pg_temp.expect(pg_temp.fails('delete from audit_log'), 'clients cannot erase audit log');

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e2';
select pg_temp.expect((select count(*) from audit_log) = 0, 'cashier cannot read audit log');
select pg_temp.expect(pg_temp.fails('select 1 from invite_attempts'), 'invite attempts are private');

reset role;
\echo ALL 0003 TESTS PASSED
