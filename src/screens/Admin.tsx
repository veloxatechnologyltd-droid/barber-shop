// Magra super admin: every shop, suspend/restore, paid-until, block people, activity log.
// Read-only inside shops; all actions go through admin_* functions and are logged.

import { useState } from "react";
import { Ban, CalendarClock, CheckCircle2, History, Search, ShieldCheck, Store, UserRound } from "lucide-react";
import { useAuth } from "../auth";
import { ago, cedi, dayLabel, displayPhone, isoDate, periodRange, timeOf } from "../lib/format";
import { PAY_LABEL, Report, ROLE_LABEL, Role, Sale, supabase } from "../lib/supabase";
import { Button, Card, Empty, ErrorText, Field, Input, PageHeader, Segmented, Sheet, must, notifyChanged, toast, useBusy, useLoad } from "../ui";

type AdminShop = {
  id: string; name: string; phone: string | null; location: string | null; created_at: string;
  suspended_at: string | null; suspended_reason: string | null; paid_until: string | null;
  owner_name: string | null; owner_email: string | null;
  staff: number; sales: number; month_revenue: number; last_sale: string | null;
};
type Person = { id: string; name: string; role: Role; active: boolean; user_id: string | null; email: string | null; blocked: boolean; blocked_reason: string | null };
type FoundUser = { id: string; email: string; created_at: string; is_admin: boolean; blocked: { reason: string; at: string } | null; shops: { shop: string; role: Role; active: boolean }[] };
type LogRow = { action: string; target: { reason?: string | null; paid_until?: string | null }; at: string; admin_email: string; shop_name: string | null; user_email: string | null };

const today = () => isoDate(new Date());

function status(s: AdminShop): { label: string; tone: string } {
  if (s.suspended_at) return { label: "Suspended", tone: "bg-red-50 text-red-800" };
  if (s.paid_until && s.paid_until < today()) return { label: "Expired", tone: "bg-amber-50 text-amber-900" };
  if (s.paid_until) return { label: `Paid to ${dayLabel(s.paid_until + "T00:00:00")}`, tone: "bg-green-50 text-green-800" };
  return { label: "Active", tone: "bg-brand-50 text-brand-800" };
}

export default function Admin() {
  const [tab, setTab] = useState<"shops" | "people" | "log">("shops");
  return (
    <div>
      <PageHeader title="Magra admin" sub="All shops on Magra. You can view everything; changes inside a shop are the owner's." />
      <Segmented className="mb-5 w-full sm:w-auto" value={tab} onChange={setTab}
        options={[{ value: "shops", label: "Shops" }, { value: "people", label: "Find person" }, { value: "log", label: "Activity" }]} />
      {tab === "shops" && <Shops />}
      {tab === "people" && <FindPerson />}
      {tab === "log" && <ActivityLog />}
    </div>
  );
}

// --- shops -------------------------------------------------------------------------

function Shops() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<AdminShop | null>(null);
  const { data, error, reload } = useLoad(async () => must(await supabase.rpc("admin_shops")) as AdminShop[], []);
  const term = q.trim().toLowerCase();
  const list = (data ?? []).filter((s) => !term || [s.name, s.owner_name, s.owner_email, s.phone, s.location].some((v) => (v ?? "").toLowerCase().includes(term)));
  const total = (data ?? []).reduce((t, s) => t + s.month_revenue, 0);

  return (
    <>
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Card className="p-4"><p className="text-sm text-slate-500">Shops</p><p className="tabular text-2xl font-bold">{data?.length ?? "…"}</p></Card>
        <Card className="p-4"><p className="text-sm text-slate-500">Suspended</p><p className="tabular text-2xl font-bold">{(data ?? []).filter((s) => s.suspended_at).length}</p></Card>
        <Card className="p-4"><p className="text-sm text-slate-500">Money in (month)</p><p className="tabular text-xl font-bold">{cedi(total)}</p></Card>
      </div>
      <div className="mb-3 flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3">
        <Search size={18} className="text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search shop, owner, email, phone" className="h-11 flex-1 outline-none" />
      </div>
      <ErrorText>{error}</ErrorText>
      {data && !list.length && <Empty icon={<Store />} title={data.length ? "No match" : "No shops yet"} />}
      <Card className="divide-y divide-slate-100">
        {list.map((s) => {
          const st = status(s);
          return (
            <button key={s.id} onClick={() => setOpen(s)} className="flex w-full items-start gap-3 p-4 text-left hover:bg-slate-50">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {s.name}
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${st.tone}`}>{st.label}</span>
                </p>
                <p className="truncate text-sm text-slate-500">{s.owner_name} · {s.owner_email}{s.phone && ` · ${displayPhone(s.phone)}`}</p>
                <p className="text-xs text-slate-400">
                  {s.staff} staff · {s.sales} sales · last sale {ago(s.last_sale)} · joined {dayLabel(s.created_at)}
                </p>
              </div>
              <p className="tabular shrink-0 text-right text-sm font-semibold">{cedi(s.month_revenue)}<br /><span className="text-xs font-normal text-slate-400">this month</span></p>
            </button>
          );
        })}
      </Card>
      <ShopSheet shop={open} onClose={() => setOpen(null)} onChanged={() => { reload(); notifyChanged(); }} />
    </>
  );
}

function ShopSheet({ shop, onClose, onChanged }: { shop: AdminShop | null; onClose: () => void; onChanged: () => void }) {
  const [view, setView] = useState<"overview" | "people" | "sales" | "customers">("overview");
  const [reason, setReason] = useState("");
  const [until, setUntil] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, run] = useBusy();
  const [key, setKey] = useState<string | null>(null);
  if (shop && key !== shop.id) {
    setKey(shop.id);
    setView("overview");
    setReason("");
    setUntil(shop.paid_until ?? "");
    setErr(null);
  }
  if (!shop) return null;

  const act = (fn: () => PromiseLike<{ error: { message: string } | null }>, msg: string) =>
    run(async () => {
      const { error } = await fn();
      if (error) return setErr(error.message);
      setErr(null);
      toast(msg);
      onChanged();
      onClose();
    });

  return (
    <Sheet open onClose={onClose} title={shop.name}>
      <Segmented className="mb-4 w-full" value={view} onChange={setView}
        options={[{ value: "overview", label: "Overview" }, { value: "people", label: "People" }, { value: "sales", label: "Sales" }, { value: "customers", label: "Customers" }]} />

      {view === "overview" && (
        <div className="space-y-5">
          <ShopReport shopId={shop.id} />

          <section className="space-y-2">
            <h3 className="flex items-center gap-2 font-semibold"><CalendarClock size={18} /> Paid until</h3>
            <p className="text-sm text-slate-500">After this date everyone in the shop is locked out until you extend it. Leave empty for no end date.</p>
            <div className="flex gap-2">
              <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
              <Button variant="secondary" disabled={busy}
                onClick={() => void act(() => supabase.rpc("admin_set_paid_until", { p_shop: shop.id, p_until: until || null }), until ? "Paid-until saved" : "No end date")}>
                Save
              </Button>
            </div>
          </section>

          <section className="space-y-2">
            {shop.suspended_at ? (
              <>
                <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Suspended {ago(shop.suspended_at)}: {shop.suspended_reason}</p>
                <Button className="w-full" disabled={busy}
                  onClick={() => void act(() => supabase.rpc("admin_set_shop_suspended", { p_shop: shop.id, p_suspend: false }), "Shop restored")}>
                  <CheckCircle2 size={18} /> Restore access
                </Button>
              </>
            ) : (
              <>
                <h3 className="flex items-center gap-2 font-semibold"><Ban size={18} /> Suspend shop</h3>
                <p className="text-sm text-slate-500">Locks out the owner and all staff. Their data is kept and comes back when you restore.</p>
                <Input placeholder="Reason, e.g. payment overdue" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
                <Button variant="danger" className="w-full" disabled={busy || !reason.trim()}
                  onClick={() => void act(() => supabase.rpc("admin_set_shop_suspended", { p_shop: shop.id, p_suspend: true, p_reason: reason }), "Shop suspended")}>
                  Suspend {shop.name}
                </Button>
              </>
            )}
          </section>
          <ErrorText>{err}</ErrorText>
        </div>
      )}
      {view === "people" && <People shopId={shop.id} />}
      {view === "sales" && <RecentSales shopId={shop.id} />}
      {view === "customers" && <ShopCustomers shopId={shop.id} />}
    </Sheet>
  );
}

function ShopReport({ shopId }: { shopId: string }) {
  const r = periodRange("month");
  const { data } = useLoad(async () =>
    must(await supabase.rpc("shop_report", { p_shop: shopId, p_from: r.from.toISOString(), p_to: r.to.toISOString() })) as Report, [shopId]);
  if (!data) return <div className="h-20 animate-pulse rounded-xl bg-slate-100" />;
  const profit = data.revenue - (data.expenses ?? 0);
  return (
    <div className="grid grid-cols-3 gap-2 text-center">
      {([["Money in", cedi(data.revenue)], ["Expenses", cedi(data.expenses)], [profit >= 0 ? "Profit" : "Loss", cedi(Math.abs(profit))]] as const).map(([k, v]) => (
        <div key={k} className="rounded-xl bg-slate-50 p-3">
          <p className="text-xs text-slate-500">{k}</p>
          <p className="tabular text-sm font-bold">{v}</p>
        </div>
      ))}
      <p className="col-span-3 text-xs text-slate-400">This month · {data.sales} sales · {data.customers} customers</p>
    </div>
  );
}

function People({ shopId }: { shopId: string }) {
  const { session } = useAuth();
  const { data, error, reload } = useLoad(async () => must(await supabase.rpc("admin_shop_people", { p_shop: shopId })) as Person[], [shopId]);
  return (
    <>
      <ErrorText>{error}</ErrorText>
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
        {(data ?? []).map((p) => (
          <li key={p.id} className="p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">{p.name} <span className="text-xs text-slate-500">· {ROLE_LABEL[p.role]}{!p.active && " · removed"}</span></p>
                <p className="truncate text-sm text-slate-500">{p.email ?? "No login"}</p>
                {p.blocked && <p className="text-xs text-red-700">Blocked: {p.blocked_reason}</p>}
              </div>
            </div>
            {p.user_id && p.user_id !== session?.user.id && (
              <BlockControl userId={p.user_id} blocked={p.blocked} label={p.name} onDone={reload} />
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function BlockControl({ userId, blocked, label, onDone }: { userId: string; blocked: boolean; label: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, run] = useBusy();
  const call = (block: boolean) =>
    run(async () => {
      const { error } = await supabase.rpc("admin_set_user_blocked", { p_user: userId, p_block: block, p_reason: block ? reason : null });
      if (error) return setErr(error.message);
      toast(block ? `${label} blocked` : `${label} unblocked`);
      setOpen(false);
      setReason("");
      onDone();
    });
  if (blocked)
    return <Button size="sm" variant="secondary" className="mt-2" disabled={busy} onClick={() => void call(false)}>Unblock</Button>;
  if (!open)
    return <Button size="sm" variant="danger" className="mt-2" onClick={() => setOpen(true)}><Ban size={14} /> Block person</Button>;
  return (
    <div className="mt-2 space-y-2">
      <p className="text-xs text-slate-500">They lose access to every shop on Magra until you unblock them.</p>
      <Input placeholder="Reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      <ErrorText>{err}</ErrorText>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
        <Button size="sm" variant="danger" disabled={busy || !reason.trim()} onClick={() => void call(true)}>Block {label}</Button>
      </div>
    </div>
  );
}

function RecentSales({ shopId }: { shopId: string }) {
  const { data, error } = useLoad(async () =>
    must(await supabase.from("sales").select("*, sale_items(name, price, list_price, qty), customers(name, phone)")
      .eq("shop_id", shopId).order("created_at", { ascending: false }).limit(30)) as Sale[], [shopId]);
  return (
    <>
      <ErrorText>{error}</ErrorText>
      {data && !data.length && <p className="text-sm text-slate-500">No sales yet.</p>}
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
        {(data ?? []).map((s) => (
          <li key={s.id} className={`flex justify-between gap-2 p-3 ${s.voided_at ? "opacity-50 line-through" : ""}`}>
            <span className="min-w-0 truncate">{dayLabel(s.created_at)} {timeOf(s.created_at)} · {s.sale_items.map((i) => i.name).join(", ")}</span>
            <span className="tabular shrink-0">{cedi(s.total)} {PAY_LABEL[s.payment]}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function ShopCustomers({ shopId }: { shopId: string }) {
  const { data, error } = useLoad(async () =>
    must(await supabase.from("customer_stats").select("*").eq("shop_id", shopId).order("last_visit", { ascending: false, nullsFirst: false }).limit(100)) as
      { id: string; name: string | null; phone: string | null; visits: number; spent: number; last_visit: string | null }[], [shopId]);
  return (
    <>
      <ErrorText>{error}</ErrorText>
      {data && !data.length && <p className="text-sm text-slate-500">No customers yet.</p>}
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
        {(data ?? []).map((c) => (
          <li key={c.id} className="flex justify-between gap-2 p-3">
            <span className="min-w-0 truncate">{c.name || displayPhone(c.phone)} <span className="text-slate-400">{c.name && displayPhone(c.phone)}</span></span>
            <span className="tabular shrink-0 text-slate-500">{c.visits} visits · {cedi(c.spent)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

// --- find a person by email ---------------------------------------------------------

function FindPerson() {
  const [email, setEmail] = useState("");
  const [found, setFound] = useState<FoundUser | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [busy, run] = useBusy();
  const { session } = useAuth();
  const search = (e?: React.FormEvent) => {
    e?.preventDefault();
    void run(async () => {
      const { data, error } = await supabase.rpc("admin_find_user", { p_email: email });
      if (error) return setErr(error.message);
      setErr(null);
      setFound((data as FoundUser | null) ?? null);
    });
  };
  return (
    <div className="space-y-4">
      <form onSubmit={search} className="flex gap-2">
        <Input type="email" required placeholder="Their sign-in email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" disabled={busy}><Search size={18} /> Find</Button>
      </form>
      <ErrorText>{err}</ErrorText>
      {found === null && <Empty icon={<UserRound />} title="No account with that email" />}
      {found && (
        <Card className="space-y-2 p-4">
          <p className="font-semibold">{found.email} {found.is_admin && <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-800"><ShieldCheck size={12} className="inline" /> admin</span>}</p>
          <p className="text-sm text-slate-500">Joined {dayLabel(found.created_at)}</p>
          {found.blocked && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">Blocked {ago(found.blocked.at)}: {found.blocked.reason}</p>}
          <ul className="text-sm">
            {found.shops.length ? found.shops.map((s, i) => <li key={i}>{s.shop} · {ROLE_LABEL[s.role]}{!s.active && " (removed)"}</li>) : <li className="text-slate-500">Not in any shop</li>}
          </ul>
          {found.id !== session?.user.id && !found.is_admin && (
            <BlockControl userId={found.id} blocked={!!found.blocked} label={found.email} onDone={() => search()} />
          )}
        </Card>
      )}
    </div>
  );
}

// --- activity log ----------------------------------------------------------------------

const ACTION_LABEL: Record<string, string> = {
  suspend_shop: "Suspended shop", restore_shop: "Restored shop", set_paid_until: "Set paid-until",
  block_user: "Blocked person", unblock_user: "Unblocked person",
};

function ActivityLog() {
  const { data, error } = useLoad(async () => must(await supabase.rpc("admin_recent_log", { p_limit: 100 })) as LogRow[], []);
  return (
    <>
      <ErrorText>{error}</ErrorText>
      {data && !data.length && <Empty icon={<History />} title="No admin actions yet" />}
      <Card className="divide-y divide-slate-100">
        {(data ?? []).map((l, i) => (
          <div key={i} className="p-4 text-sm">
            <p className="font-medium">{ACTION_LABEL[l.action] ?? l.action}</p>
            <p className="text-slate-500">{dayLabel(l.at)} {timeOf(l.at)} · by {l.admin_email}</p>
            <p className="text-slate-700">
              {l.shop_name ?? l.user_email ?? "—"}
              {l.action === "set_paid_until" && ` → ${l.target.paid_until ? dayLabel(l.target.paid_until + "T00:00:00") : "no end date"}`}
              {l.target.reason && <span className="text-slate-500"> · {l.target.reason}</span>}
            </p>
          </div>
        ))}
      </Card>
    </>
  );
}
