-- Hosted Supabase projects may not expose new tables to the Data API roles by
-- default ("auto expose new tables" off). Grant exactly what the app needs;
-- RLS policies still decide which rows each user can touch.

grant select, insert                 on staff     to authenticated;
grant select                         on shops     to authenticated;
grant select, insert, update, delete on services  to authenticated;
grant select, insert, update         on customers to authenticated;
grant select                         on sales, sale_items to authenticated;
grant select, insert, update, delete on expenses  to authenticated;
grant select                         on customer_stats to authenticated;

-- Column-level update grants from 0001 are kept (owner edits these only).
grant update (name, phone, location) on shops to authenticated;
grant update (name, phone, role, cuts_hair, commission_pct, active) on staff to authenticated;
