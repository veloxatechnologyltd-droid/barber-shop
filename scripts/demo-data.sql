-- Fills the FIRST shop in the database with ~30 days of realistic sales and
-- expenses, for demos and screenshots. Local use only:
--   psql postgresql://postgres:postgres@127.0.0.1:57322/postgres -f scripts/demo-data.sql
do $$
declare
  v_shop uuid := (select id from shops order by created_at limit 1);
  v_owner uuid := (select id from staff where shop_id = v_shop and role = 'owner');
  d int; n int; i int; b uuid; svc services; v_sale uuid; v_cust uuid; v_at timestamptz;
begin
  for i in 1..40 loop
    insert into customers (shop_id, name, phone)
    values (v_shop, (array['Kofi','Ama','Yaw','Esi','Kwabena','Akua','Kwesi','Abena','Fiifi','Nana'])[1 + i % 10] || ' ' ||
                    (array['Mensah','Owusu','Boateng','Asante','Appiah','Darko','Ofori','Agyei'])[1 + i % 8],
            '+23324' || lpad((1000000 + i * 7919)::text, 7, '0'))
    on conflict do nothing;
  end loop;
  for d in 1..30 loop
    n := case extract(dow from current_date - d) when 6 then 22 when 5 then 16 when 0 then 6 else 9 end + floor(random() * 5)::int;
    for i in 1..n loop
      select id into b from staff where shop_id = v_shop and cuts_hair and active order by random() limit 1;
      select * into svc from services where shop_id = v_shop and active order by case when name like 'Haircut%' then random() * 0.3 else random() end limit 1;
      v_at := (current_date - d) + interval '8 hours' + (random() * interval '12 hours');
      v_cust := case when random() < 0.6 then (select id from customers where shop_id = v_shop order by random() limit 1) end;
      v_sale := gen_random_uuid();
      insert into sales (id, shop_id, barber_id, recorded_by, customer_id, payment, total, list_total, created_at)
      values (v_sale, v_shop, b, v_owner, v_cust, case when random() < 0.55 then 'cash' else 'momo' end::pay_method, svc.price, svc.price, v_at);
      insert into sale_items (sale_id, shop_id, service_id, name, list_price, price) values (v_sale, v_shop, svc.id, svc.name, svc.price, svc.price);
    end loop;
  end loop;
  insert into expenses (shop_id, category, amount, spent_on, recorded_by) values
    (v_shop, 'Rent', 80000, date_trunc('month', current_date), v_owner),
    (v_shop, 'Electricity', 25000, current_date - 10, v_owner),
    (v_shop, 'Blades & supplies', 6000, current_date - 3, v_owner),
    (v_shop, 'Products', 18000, current_date - 8, v_owner),
    (v_shop, 'Water', 4000, current_date - 12, v_owner);
end $$;
