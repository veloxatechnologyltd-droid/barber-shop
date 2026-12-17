# Magra

Live: https://magra-omega.vercel.app

Sales, expenses and customer tracking for barbershops. Works on phones (iPhone
and Android, installs to the home screen) and on desktop, and keeps recording
sales when the network drops.

| Desktop | Phone |
|---|---|
| ![Dashboard](docs/screenshots/dashboard-desktop.png) | ![Phone](docs/screenshots/dashboard-phone.png) |

## What it does

- **Record a sale in 3 taps**: service, payment (Cash / MoMo / Card), save. Optional customer phone.
- **Each shop sets its own services and prices.** A barber can charge less on one sale; the owner sees it as a discount.
- **Expenses**: rent, light bill, blades, products, staff pay and more.
- **Dashboard**: money in, expenses, profit, cash vs MoMo, money per day, busiest hours, best services.
- **Barbers**: cuts, money in and commission per barber.
- **Customers**: visit history, total spent, "not seen in 30 days" list with one-tap WhatsApp.
- **Works offline**: sales and expenses queue on the phone and sync when back online.

## Roles

| Role | Can do |
|---|---|
| Owner | Everything: prices, staff, expenses, profit, cancel sales |
| Cashier | The person who collects money: records sales for every barber, records expenses. No profit, no price changes |
| Barber | Records and sees only their own cuts and commission |

Barbers don't need a login: the owner or cashier can record sales for them.
Staff join with a one-time 6-letter code the owner sends on WhatsApp.

## Run it locally

Needs Node 22+, Docker.

```bash
npm install
npx supabase@2.120.0 start -x studio,edge-runtime,logflare,vector,supavisor,imgproxy,postgres-meta,storage-api
cp .env.example .env.local   # paste ANON_KEY from: npx supabase status
npm run dev
```

Local Supabase uses ports 573xx (API `http://127.0.0.1:57321`). Demo data for the
first shop: `psql postgresql://postgres:postgres@127.0.0.1:57322/postgres -f scripts/demo-data.sql`.

## Tests

```bash
npm test               # unit tests (money, phones, date ranges)
npm run test:db        # migrations + role/tenant security tests in a throwaway Postgres
```

## Deploy

1. Create a Supabase project (EU West is closest to Ghana), then
   `npx supabase link --project-ref <ref> && npx supabase db push`.
2. In Supabase Auth settings set the Site URL to your app domain.
3. Host the static build (`npm run build` → `dist/`) on Vercel, Netlify or Cloudflare Pages
   with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` set.

### Current production

- Vercel project `magra` (team `ananse`, account veloxatechnologyltd-droid). Deploy: `vercel deploy --prod`.
- Supabase project `barber-shop` (`etmjdlztaudhkjplfmmt`). Email confirmation is off for the pilot.
- Migrations 0001–0004 were applied through the SQL Editor. Before the first `supabase db push`, run
  `npx supabase migration repair --status applied 0001 0002 0003 0004` so they are not applied twice.
- **Deploy order:** apply a new migration to production *before* deploying app code that needs it.

## Super admin

Magra super admins see every shop (read-only), and can suspend/restore a shop, set a shop's
paid-until date (the shop locks the day after), and block/unblock any person. Every action is in
the admin activity log. Admin status can only be granted with SQL in the Supabase dashboard:

```sql
insert into platform_admins (user_id) select id from auth.users where email = 'you@example.com';
```

## Security model

- **Row-level security on every table**; each shop sees only its own rows. Roles (owner / cashier / barber) are enforced in SQL, not just the UI.
- **Least-privilege grants:** clients may only insert/update the specific columns the app edits (e.g. nobody can move a customer to another shop or rewrite who recorded an expense). Sales are written only through `record_sale` and cancelled only through `void_sale`.
- **Idempotent writes:** sales, expenses, services, staff and shops use client-generated ids, so retries and offline replays never duplicate. `record_sale` and `create_shop` take advisory locks so even simultaneous retries are safe. Forms ignore double taps.
- **Input limits** in the database: prices ≤ GH₵ 10,000, expenses ≤ GH₵ 1,000,000, no negative amounts, ≤ 20 items per sale, expense dates not in the future, text length caps, E.164 phones.
- **Join codes:** 6 characters, single-use, expire after 7 days, hidden from table reads, 10 wrong guesses per hour then locked out.
- **Audit log** (owner-only, append-only): price and staff changes, expense edits/deletes and sale cancellations, with who, when, old and new values.
- **Offline queue** is tied to the user who recorded each sale; it is never sent under another login.
- **Web:** strict Content-Security-Policy, no framing, HSTS, nosniff, restrictive Permissions-Policy. Only the publishable Supabase key ships to browsers.
- Tests: `npm run test:db` (112 checks), run against a database as strict as hosted Supabase.
