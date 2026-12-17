# CLAUDE.md

Magra: barbershop sales/expenses/customers app. Vite + React + TS + Tailwind v4,
Supabase (Postgres + Auth). Read README.md first.

## Layout
- `supabase/migrations/` SQL, applied in filename order. **Never edit an applied migration**; add `NNNN_name.sql`.
- `supabase/tests/` SQL tests run by `supabase/tests/run.sh` (docker + psql).
- `src/auth.tsx` session + current shop, staff and price list (cached for offline).
- `src/lib/outbox.ts` offline queue for sales and expenses.
- `src/screens/` one file per screen. `src/ui.tsx` shared components.
- `brand/` logo source; `public/` generated icons (logo.svg, icon-192/512, apple-touch-icon, favicon).

## Rules
1. **Shop isolation is the #1 invariant.** Every business table has `shop_id` and RLS. A new table without policies is a bug; add a test proving another shop can't read or write it.
2. **Money is integer pesewas** (GHS × 100). Format only at display (`cedi()`).
3. **Sales are written only via `record_sale`** (idempotent on client UUID) and cancelled only via `void_sale` (owner, with reason). Never delete sales.
4. Phones are stored E.164 (`+233…`); use `normalizePhone()`.
5. Role rules live in SQL (`shop_report`, policies), not just in the UI.
6. Brand colour is the logo blue `#0036d3` (`brand-700`). Blue and white, simple.
