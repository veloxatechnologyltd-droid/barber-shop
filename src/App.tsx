import { useEffect, useState, useSyncExternalStore } from "react";
import { CloudOff, LayoutDashboard, LogOut, Plus, Receipt, Settings as Cog, ShieldCheck, Users, Wallet } from "lucide-react";
import { useAuth } from "./auth";
import { Logo, Toaster } from "./ui";
import * as outbox from "./lib/outbox";
import Login from "./screens/Login";
import Onboarding from "./screens/Onboarding";
import Home from "./screens/Home";
import NewSale from "./screens/NewSale";
import Sales from "./screens/Sales";
import Expenses from "./screens/Expenses";
import Customers from "./screens/Customers";
import Settings from "./screens/Settings";
import Admin from "./screens/Admin";
import { Locked } from "./screens/Locked";
import type { Role } from "./lib/supabase";

export type Route = "home" | "sale" | "sales" | "expenses" | "customers" | "settings" | "admin";

const NAV: { route: Route; label: string; icon: typeof Plus; roles: Role[] }[] = [
  { route: "home", label: "Home", icon: LayoutDashboard, roles: ["owner", "cashier", "barber"] },
  { route: "sale", label: "New sale", icon: Plus, roles: ["owner", "cashier", "barber"] },
  { route: "sales", label: "Sales", icon: Receipt, roles: ["owner", "cashier", "barber"] },
  { route: "expenses", label: "Expenses", icon: Wallet, roles: ["owner", "cashier"] },
  { route: "customers", label: "Customers", icon: Users, roles: ["owner", "cashier", "barber"] },
  { route: "settings", label: "Settings", icon: Cog, roles: ["owner", "cashier", "barber"] },
];

function useRoute(): [Route, (r: Route) => void] {
  const read = () => (window.location.hash.replace("#/", "") || "home") as Route;
  const [r, setR] = useState<Route>(read);
  useEffect(() => {
    const f = () => setR(read());
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  return [r, (to) => (window.location.hash = "/" + to)];
}

function useOutboxCount() {
  return useSyncExternalStore(outbox.subscribe, () => outbox.pending().length + outbox.failed().length * 1000);
}

export default function App() {
  const { session, loading, me, shop, role, isAdmin, blocked, locked } = useAuth();
  const [route, go] = useRoute();
  const ob = useOutboxCount();
  const waiting = ob % 1000;
  const failedCount = Math.floor(ob / 1000);

  if (!session) return (<><Login /><Toaster /></>);
  if (loading)
    return (
      <div className="flex h-full items-center justify-center text-brand-700">
        <Logo size={56} className="animate-pulse" />
      </div>
    );
  if (blocked) return (<><Locked kind="blocked" /><Toaster /></>);

  // A super admin without a shop of their own goes straight to the admin panel.
  if ((!me || !shop || !role) && isAdmin)
    return (
      <div className="min-h-full">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-2 font-bold"><Logo size={32} /> Magra admin</div>
          <SignOutButton />
        </header>
        <div className="mx-auto max-w-5xl px-4 py-6 lg:px-8"><Admin /></div>
        <Toaster />
      </div>
    );
  if ((!me || !shop || !role) && locked.length) return (<><Locked kind="shop" /><Toaster /></>);
  if (!me || !shop || !role) return (<><Onboarding /><Toaster /></>);

  const nav = NAV.filter((n) => n.roles.includes(role));
  if (isAdmin) nav.push({ route: "admin", label: "Magra admin", icon: ShieldCheck, roles: [role] });
  const allowed = nav.some((n) => n.route === route) ? route : "home";

  const screen = {
    home: <Home go={go} />,
    sale: <NewSale />,
    sales: <Sales />,
    expenses: <Expenses />,
    customers: <Customers />,
    settings: <Settings />,
    admin: <Admin />,
  }[allowed];

  // Phone bottom bar: Home, Sales, [+], Customers, More. Expenses live under More.
  const pick = (r: Route) => nav.find((n) => n.route === r)!;
  const left = [pick("home"), pick("sales")];
  const right = [pick("customers"), pick("settings")];

  return (
    <div className="min-h-full lg:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-slate-200 bg-white p-4 lg:flex">
        <div className="mb-6 flex items-center gap-3 px-2">
          <Logo size={40} />
          <div className="min-w-0">
            <p className="truncate font-bold">{shop.name}</p>
            <p className="truncate text-xs text-slate-500">{me.name} · {role}</p>
          </div>
        </div>
        <nav className="flex flex-col gap-1">
          {nav.map((n) => (
            <button
              key={n.route}
              onClick={() => go(n.route)}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-left font-medium ${
                n.route === "sale"
                  ? "mb-2 bg-brand-700 text-white hover:bg-brand-800"
                  : allowed === n.route
                  ? "bg-brand-50 text-brand-700"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <n.icon size={20} /> {n.label}
            </button>
          ))}
        </nav>
        <div className="mt-auto px-2 text-xs text-slate-400">
          Powered by <b className="text-brand-700">Magra</b>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        {(waiting > 0 || failedCount > 0) && (
          <div className={`flex items-center justify-center gap-2 px-4 py-2 text-sm ${failedCount ? "bg-red-50 text-red-800" : "bg-amber-50 text-amber-900"}`}>
            <CloudOff size={16} />
            {waiting > 0 && <span>{waiting} waiting to sync. Will send when online.</span>}
            {failedCount > 0 && (
              <span>
                {failedCount} could not be saved.{" "}
                <button className="font-semibold underline" onClick={() => void outbox.retryFailed()}>Retry</button>
              </span>
            )}
          </div>
        )}
        <div className="mx-auto max-w-5xl px-4 pb-28 pt-5 lg:px-8 lg:pb-10 lg:pt-8">{screen}</div>
      </main>

      {/* Phone bottom bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white pb-safe lg:hidden">
        <div id="nav-slot" />
        <div className="mx-auto flex max-w-md items-end justify-around px-2">
          {left.map((n) => <Tab key={n.route} n={n} active={allowed === n.route} go={go} />)}
          <button
            onClick={() => go("sale")}
            aria-label="New sale"
            className={`${allowed === "sale" ? "my-1 h-12 w-12" : "-mt-6 mb-2 h-16 w-16"} flex items-center justify-center rounded-full bg-brand-700 text-white shadow-lg shadow-brand-700/30 active:bg-brand-900`}
          >
            <Plus size={30} strokeWidth={2.5} />
          </button>
          {right.map((n) => <Tab key={n.route} n={n} active={allowed === n.route} go={go} />)}
        </div>
      </nav>
      <Toaster />
    </div>
  );
}

function Tab({ n, active, go }: { n: (typeof NAV)[number]; active: boolean; go: (r: Route) => void }) {
  return (
    <button
      onClick={() => go(n.route)}
      className={`flex w-16 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active ? "text-brand-700" : "text-slate-500"}`}
    >
      <n.icon size={22} strokeWidth={active ? 2.4 : 2} />
      {n.route === "settings" ? "More" : n.label}
    </button>
  );
}

function SignOutButton() {
  const { signOut } = useAuth();
  return (
    <button onClick={() => void signOut()} className="flex items-center gap-2 text-sm font-medium text-slate-600">
      <LogOut size={16} /> Sign out
    </button>
  );
}
