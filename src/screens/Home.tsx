import { useState } from "react";
import { Plus, Wallet } from "lucide-react";
import type { Route } from "../App";
import { useAuth } from "../auth";
import BarChart from "../components/BarChart";
import { InstallBanner } from "../components/InstallHelp";
import { cedi, Period, periodRange } from "../lib/format";
import { Report, supabase } from "../lib/supabase";
import { Button, Card, ErrorText, Logo, Segmented, must, useLoad } from "../ui";

const PERIODS: { value: Period; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "last-month", label: "Last month" },
];

export default function Home({ go }: { go: (r: Route) => void }) {
  const { shop, me, role } = useAuth();
  const [period, setPeriod] = useState<Period>("today");
  const range = periodRange(period);

  const { data: r, error } = useLoad(
    async () =>
      must(await supabase.rpc("shop_report", { p_shop: shop!.id, p_from: range.from.toISOString(), p_to: range.to.toISOString() })) as Report,
    [shop?.id, period]
  );

  const hello = new Date().getHours() < 12 ? "Good morning" : new Date().getHours() < 17 ? "Good afternoon" : "Good evening";

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <Logo size={36} className="lg:hidden" />
          <div>
          <p className="text-sm text-slate-500">{hello}, {me!.name.split(" ")[0]}</p>
          <h1 className="text-2xl font-bold tracking-tight">{shop!.name}</h1>
          </div>
        </div>
        <div className="flex gap-2">
          {role !== "barber" && (
            <Button variant="secondary" size="sm" onClick={() => go("expenses")}><Wallet size={16} /> Expense</Button>
          )}
          <Button size="sm" onClick={() => go("sale")}><Plus size={16} /> Sale</Button>
        </div>
      </div>

      <InstallBanner className="mb-5" />
      <Segmented className="mb-5 w-full sm:w-auto" value={period} onChange={setPeriod} options={PERIODS} />
      <ErrorText>{error}</ErrorText>

      {!r ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-100" />)}
        </div>
      ) : role === "barber" ? (
        <BarberView r={r} period={period} />
      ) : (
        <ShopView r={r} period={period} owner={role === "owner"} />
      )}
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "bad" | "brand" }) {
  return (
    <Card className={`p-4 ${tone === "brand" ? "border-brand-700 bg-brand-700 text-white" : ""}`}>
      <p className={`text-sm ${tone === "brand" ? "text-brand-100" : "text-slate-500"}`}>{label}</p>
      <p className={`tabular mt-1 text-2xl font-bold tracking-tight ${tone === "bad" ? "text-red-700" : ""}`}>{value}</p>
      {sub && <p className={`mt-0.5 text-xs ${tone === "brand" ? "text-brand-100" : "text-slate-500"}`}>{sub}</p>}
    </Card>
  );
}

function dayBars(r: Report) {
  return r.by_day.map((d) => {
    const dt = new Date(d.day + "T00:00:00");
    return {
      key: d.day,
      label: r.by_day.length <= 7 ? dt.toLocaleDateString("en-GB", { weekday: "short" }) : String(dt.getDate()),
      value: d.revenue,
      tip: `${dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}: ${cedi(d.revenue)}`,
    };
  });
}

function hourBars(r: Report) {
  const counts = new Map(r.by_hour.map((h) => [h.hour, h.sales]));
  const hours = r.by_hour.map((h) => h.hour);
  const lo = Math.min(8, ...hours), hi = Math.max(20, ...hours);
  const out = [];
  for (let h = lo; h <= hi; h++) {
    const n = counts.get(h) ?? 0;
    const label = `${((h + 11) % 12) + 1}${h < 12 ? "am" : "pm"}`;
    out.push({ key: String(h), label, value: n, tip: `${label}: ${n} ${n === 1 ? "customer" : "customers"}` });
  }
  return out;
}

function ShopView({ r, period, owner }: { r: Report; period: Period; owner: boolean }) {
  const profit = r.revenue - (r.expenses ?? 0);
  const avg = r.sales ? Math.round(r.revenue / r.sales / 100) * 100 : 0; // whole cedis
  const pct = (x: number) => (r.revenue ? Math.round((x / r.revenue) * 100) : 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Money in" value={cedi(r.revenue)} sub={`${r.sales} ${r.sales === 1 ? "sale" : "sales"}`} tone="brand" />
        {owner ? (
          <>
            <Stat label="Expenses" value={cedi(r.expenses)} />
            <Stat label={profit >= 0 ? "Profit" : "Loss"} value={cedi(Math.abs(profit))} tone={profit < 0 ? "bad" : undefined}
              sub={r.revenue ? `${Math.round((profit / r.revenue) * 100)}% of money in` : undefined} />
          </>
        ) : (
          <>
            <Stat label="Cash" value={cedi(r.cash)} sub="Should be in the drawer" />
            <Stat label="MoMo" value={cedi(r.momo)} />
          </>
        )}
        <Stat label="Customers" value={String(r.customers)} sub={`Avg ${cedi(avg)} per sale`} />
      </div>

      {owner && (
        <Card className="grid grid-cols-3 divide-x divide-slate-100 p-0">
          {([["Cash", r.cash], ["MoMo", r.momo], ["Card", r.card]] as const).map(([k, v]) => (
            <div key={k} className="p-4">
              <p className="text-sm text-slate-500">{k}</p>
              <p className="tabular font-semibold">{cedi(v)}</p>
              <p className="text-xs text-slate-400">{pct(v)}%</p>
            </div>
          ))}
        </Card>
      )}

      {period !== "today" && period !== "yesterday" && (
        <Card className="p-4">
          <h2 className="mb-4 font-semibold">Money in per day</h2>
          <BarChart bars={dayBars(r)} title="Money in per day" />
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-3 font-semibold">Barbers</h2>
          <Table
            head={["", "Cuts", "Money in", "Commission"]}
            rows={r.by_barber.map((b) => [b.name, String(b.sales), cedi(b.revenue), cedi(b.commission)])}
            empty="No barbers yet"
          />
        </Card>
        <Card className="p-4">
          <h2 className="mb-3 font-semibold">Services</h2>
          <Table
            head={["", "Count", "Money in"]}
            rows={r.by_service.map((s) => [s.name, String(s.qty), cedi(s.revenue)])}
            empty="No sales in this period"
          />
          {r.discounts > 0 && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {cedi(r.discounts)} given as discounts (charged below the price list).
            </p>
          )}
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-1 font-semibold">Busiest hours</h2>
          <p className="mb-4 text-sm text-slate-500">Customers served per hour</p>
          {r.sales ? <BarChart bars={hourBars(r)} height={120} title="Customers per hour" /> : <p className="text-sm text-slate-500">No sales yet</p>}
        </Card>
        {owner && (
          <Card className="p-4">
            <h2 className="mb-3 font-semibold">Where the money went</h2>
            <Table
              head={["", "Amount"]}
              rows={(r.expense_categories ?? []).map((e) => [e.category, cedi(e.amount)])}
              empty="No expenses recorded"
            />
          </Card>
        )}
      </div>
    </div>
  );
}

function BarberView({ r, period }: { r: Report; period: Period }) {
  const me = r.by_barber[0];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="My earnings" value={cedi(me?.commission)} sub="Your commission" tone="brand" />
        <Stat label="Cuts" value={String(r.sales)} />
        <Stat label="Money I brought in" value={cedi(r.revenue)} />
      </div>
      {period !== "today" && (
        <Card className="p-4">
          <h2 className="mb-4 font-semibold">My money in per day</h2>
          <BarChart bars={dayBars(r)} title="My money in per day" />
        </Card>
      )}
      <Card className="p-4">
        <h2 className="mb-3 font-semibold">My services</h2>
        <Table head={["", "Count", "Money in"]} rows={r.by_service.map((s) => [s.name, String(s.qty), cedi(s.revenue)])} empty="No cuts yet" />
      </Card>
    </div>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: string[][]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-slate-500">
          {head.map((h, i) => <th key={i} className={`pb-2 font-medium ${i ? "text-right" : ""}`}>{h}</th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {rows.map((row, i) => (
          <tr key={i}>
            {row.map((c, j) => <td key={j} className={`py-2 ${j ? "tabular text-right" : "font-medium"}`}>{c}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

