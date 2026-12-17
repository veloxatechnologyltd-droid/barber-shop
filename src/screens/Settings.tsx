import { useState } from "react";
import { ChevronRight, KeyRound, LogOut, Plus, Share2, Smartphone, Wallet } from "lucide-react";
import { useAuth } from "../auth";
import { cedi, normalizePhone, pesewasToInput, toPesewas } from "../lib/format";
import { Role, ROLE_LABEL, Service, Staff, supabase } from "../lib/supabase";
import { Button, Card, ErrorText, Field, Input, PageHeader, Segmented, Sheet, toast } from "../ui";

export default function Settings() {
  const { role, me, shop, memberships, selectShop, signOut, session } = useAuth();
  return (
    <div className="space-y-6">
      <PageHeader title={role === "owner" ? "Settings" : "More"} />

      {role !== "barber" && (
        <a href="#/expenses" className="block lg:hidden">
          <Card className="flex items-center gap-3 p-4">
            <div className="rounded-xl bg-brand-50 p-2.5 text-brand-700"><Wallet size={20} /></div>
            <span className="flex-1 font-medium">Expenses</span>
            <ChevronRight className="text-slate-400" />
          </Card>
        </a>
      )}

      {role === "owner" && (
        <>
          <ShopDetails />
          <PriceList />
          <StaffList />
        </>
      )}

      <section>
        <h2 className="mb-2 font-semibold">Account</h2>
        <Card className="divide-y divide-slate-100">
          <div className="p-4">
            <p className="font-medium">{me!.name}</p>
            <p className="text-sm text-slate-500">{ROLE_LABEL[role!]} at {shop!.name} · {session?.user.email}</p>
          </div>
          {memberships.length > 1 && (
            <div className="p-4">
              <Field label="Switch shop">
                <select className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3" value={shop!.id} onChange={(e) => selectShop(e.target.value)}>
                  {memberships.map((m) => <option key={m.shop_id} value={m.shop_id}>{m.shops.name}</option>)}
                </select>
              </Field>
            </div>
          )}
          <div className="flex gap-3 p-4 text-sm text-slate-600">
            <Smartphone size={18} className="mt-0.5 shrink-0 text-brand-700" />
            <p>
              <b>Put it on your home screen.</b> iPhone: open in Safari, tap Share, then "Add to Home Screen".
              Android: open in Chrome, tap ⋮, then "Install app" or "Add to Home screen".
            </p>
          </div>
          <button onClick={() => void signOut()} className="flex w-full items-center gap-3 p-4 text-left font-medium text-red-700">
            <LogOut size={18} /> Sign out
          </button>
        </Card>
      </section>
    </div>
  );
}

function ShopDetails() {
  const { shop, refresh } = useAuth();
  const [name, setName] = useState(shop!.name);
  const [phone, setPhone] = useState(shop!.phone ?? "");
  const [location, setLocation] = useState(shop!.location ?? "");
  const [err, setErr] = useState<string | null>(null);
  const dirty = name !== shop!.name || phone !== (shop!.phone ?? "") || location !== (shop!.location ?? "");

  async function save() {
    const p = phone.trim() ? normalizePhone(phone) : null;
    if (phone.trim() && !p) return setErr("Check the phone number");
    const { error } = await supabase.from("shops").update({ name: name.trim(), phone: p, location: location.trim() || null }).eq("id", shop!.id);
    if (error) return setErr(error.message);
    setErr(null);
    toast("Shop saved");
    await refresh();
  }

  return (
    <section>
      <h2 className="mb-2 font-semibold">Shop</h2>
      <Card className="space-y-3 p-4">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Phone"><Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label="Location"><Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Madina, near the market" /></Field>
        </div>
        <ErrorText>{err}</ErrorText>
        {dirty && <Button onClick={() => void save()}>Save shop</Button>}
      </Card>
    </section>
  );
}

function PriceList() {
  const { services, shop, refresh } = useAuth();
  const [edit, setEdit] = useState<Partial<Service> | null>(null);
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">Services & prices</h2>
        <Button variant="ghost" size="sm" onClick={() => setEdit({ name: "", price: 0, active: true })}><Plus size={16} /> Add service</Button>
      </div>
      <Card className="divide-y divide-slate-100">
        {services.map((s) => (
          <button key={s.id} onClick={() => setEdit(s)} className={`flex w-full items-center justify-between p-4 text-left hover:bg-slate-50 ${s.active ? "" : "opacity-50"}`}>
            <span className="font-medium">{s.name}{!s.active && " (hidden)"}</span>
            <span className="tabular text-brand-700">{cedi(s.price)}</span>
          </button>
        ))}
      </Card>
      <ServiceSheet
        value={edit}
        onClose={() => setEdit(null)}
        onSave={async (v) => {
          const row = { name: v.name!.trim(), price: v.price!, active: v.active ?? true };
          const { error } = v.id
            ? await supabase.from("services").update(row).eq("id", v.id)
            : await supabase.from("services").insert({ ...row, shop_id: shop!.id, sort: services.length + 1 });
          if (error) return error.message;
          toast("Price list saved");
          setEdit(null);
          await refresh();
          return null;
        }}
      />
    </section>
  );
}

function ServiceSheet({ value, onClose, onSave }: { value: Partial<Service> | null; onClose: () => void; onSave: (v: Partial<Service>) => Promise<string | null> }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [active, setActive] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState<unknown>(null);
  if (value && key !== value) {
    setKey(value);
    setName(value.name ?? "");
    setPrice(value.id ? pesewasToInput(value.price ?? 0) : "");
    setActive(value.active ?? true);
    setErr(null);
  }
  if (!value) return null;
  const p = toPesewas(price);
  return (
    <Sheet open onClose={onClose} title={value.id ? "Edit service" : "New service"}>
      <div className="space-y-4">
        <Field label="Service name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Skin fade" /></Field>
        <Field label="Price (GH₵)"><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0" /></Field>
        {value.id && (
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-brand-700" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Show on the sale screen
          </label>
        )}
        <ErrorText>{err}</ErrorText>
        <Button className="w-full" disabled={!name.trim() || p === null}
          onClick={async () => setErr(await onSave({ id: value.id, name, price: p!, active }))}>
          Save
        </Button>
      </div>
    </Sheet>
  );
}

function StaffList() {
  const { staff, shop, refresh } = useAuth();
  const [edit, setEdit] = useState<Partial<Staff> | null>(null);
  const [code, setCode] = useState<{ name: string; code: string } | null>(null);

  async function invite(s: Staff) {
    const { data, error } = await supabase.rpc("make_invite_code", { p_staff: s.id });
    if (error) return toast(error.message);
    await refresh();
    setCode({ name: s.name, code: data as string });
  }

  const shareText = code &&
    `Hi ${code.name}, join ${shop!.name} on Magra.\n1. Open ${window.location.origin}\n2. Create an account\n3. Choose "I work at a shop" and enter code: ${code.code}`;

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">Staff</h2>
        <Button variant="ghost" size="sm" onClick={() => setEdit({ role: "barber", cuts_hair: true, commission_pct: 0, active: true })}><Plus size={16} /> Add staff</Button>
      </div>
      <Card className="divide-y divide-slate-100">
        {staff.map((s) => (
          <div key={s.id} className={`flex items-center gap-3 p-4 ${s.active ? "" : "opacity-50"}`}>
            <button onClick={() => setEdit(s)} className="min-w-0 flex-1 text-left">
              <p className="font-medium">{s.name}{!s.active && " (removed)"}</p>
              <p className="text-sm text-slate-500">
                {ROLE_LABEL[s.role]}
                {s.cuts_hair && s.role !== "barber" && " · cuts hair"}
                {s.cuts_hair && Number(s.commission_pct) > 0 && ` · ${Number(s.commission_pct)}% commission`}
                {" · "}{s.user_id ? "has login" : "no login"}
              </p>
            </button>
            {!s.user_id && s.active && (
              <Button variant="secondary" size="sm" onClick={() => void invite(s)}><KeyRound size={16} /> {s.invite_code ? "Code" : "Invite"}</Button>
            )}
          </div>
        ))}
      </Card>
      <p className="mt-2 text-sm text-slate-500">
        Barbers don't need a login. If one person collects all the money, make them Cashier and they record sales for every barber.
      </p>

      <StaffSheet
        value={edit}
        onClose={() => setEdit(null)}
        onSave={async (v) => {
          const row = { name: v.name!.trim(), phone: v.phone || null, role: v.role!, cuts_hair: v.cuts_hair!, commission_pct: v.commission_pct ?? 0, active: v.active ?? true };
          const { error } = v.id
            ? await supabase.from("staff").update(row).eq("id", v.id)
            : await supabase.from("staff").insert({ ...row, shop_id: shop!.id });
          if (error) return error.message;
          toast("Staff saved");
          setEdit(null);
          await refresh();
          return null;
        }}
      />

      <Sheet open={!!code} onClose={() => setCode(null)} title={`Join code for ${code?.name}`}>
        <p className="mb-4 text-sm text-slate-600">They create an account, choose "I work at a shop" and type this code. It works once.</p>
        <p className="mb-5 rounded-2xl bg-brand-50 py-5 text-center text-4xl font-bold tracking-[0.3em] text-brand-800">{code?.code}</p>
        <a className="block" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(shareText ?? "")}`}>
          <Button className="w-full"><Share2 size={18} /> Send on WhatsApp</Button>
        </a>
      </Sheet>
    </section>
  );
}

function StaffSheet({ value, onClose, onSave }: { value: Partial<Staff> | null; onClose: () => void; onSave: (v: Partial<Staff>) => Promise<string | null> }) {
  const [v, setV] = useState<Partial<Staff>>({});
  const [pct, setPct] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [key, setKey] = useState<unknown>(null);
  if (value && key !== value) {
    setKey(value);
    setV(value);
    setPct(String(Number(value.commission_pct ?? 0)));
    setErr(null);
  }
  if (!value) return null;
  const isOwner = v.role === "owner";
  const pctNum = Number(pct);
  const pctOk = pct.trim() !== "" && pctNum >= 0 && pctNum <= 100;

  return (
    <Sheet open onClose={onClose} title={v.id ? `Edit ${value.name}` : "Add staff"}>
      <div className="space-y-4">
        <Field label="Name"><Input value={v.name ?? ""} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        {!isOwner && (
          <Field label="Role" group>
            <Segmented className="w-full" value={(v.role ?? "barber") as Exclude<Role, "owner">}
              onChange={(role) => setV({ ...v, role, cuts_hair: role === "barber" })}
              options={[{ value: "barber", label: "Barber" }, { value: "cashier", label: "Cashier" }]} />
          </Field>
        )}
        <p className="text-xs text-slate-500">
          {isOwner ? "You see everything." : v.role === "cashier"
            ? "Records sales for all barbers and expenses. Cannot see profit or change prices."
            : "Records and sees only their own cuts and earnings."}
        </p>
        {v.role !== "barber" && (
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-brand-700" checked={!!v.cuts_hair} onChange={(e) => setV({ ...v, cuts_hair: e.target.checked })} />
            Also cuts hair (shows in the barber list)
          </label>
        )}
        {v.cuts_hair && (
          <Field label="Commission %" hint="Share of each cut the barber earns. 0 if on a fixed wage.">
            <Input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
          </Field>
        )}
        {v.id && !isOwner && (
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-brand-700" checked={v.active !== false} onChange={(e) => setV({ ...v, active: e.target.checked })} />
            Still works here (untick to remove their access)
          </label>
        )}
        <ErrorText>{err}</ErrorText>
        <Button className="w-full" disabled={!v.name?.trim() || (v.cuts_hair && !pctOk)}
          onClick={async () => setErr(await onSave({ ...v, commission_pct: v.cuts_hair ? pctNum : 0 }))}>
          Save
        </Button>
      </div>
    </Sheet>
  );
}
