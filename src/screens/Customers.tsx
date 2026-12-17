import { useState } from "react";
import { MessageCircle, Phone, Plus, Search, Users } from "lucide-react";
import { useAuth } from "../auth";
import { ago, cedi, daysAgo, displayPhone, normalizePhone, whatsappLink } from "../lib/format";
import { Customer, supabase } from "../lib/supabase";
import { Button, Card, Empty, ErrorText, Field, Input, PageHeader, Segmented, Sheet, isDuplicate, must, toast, useBusy, useLoad } from "../ui";

type Filter = "all" | "missed" | "top";

export default function Customers() {
  const { shop, role } = useAuth();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<Customer | null>(null);
  const [adding, setAdding] = useState(false);

  const { data, error, reload } = useLoad(async () =>
    must(await supabase.from("customer_stats").select("*").eq("shop_id", shop!.id).order("last_visit", { ascending: false, nullsFirst: false }).limit(1000)) as Customer[],
  [shop?.id]);

  const term = q.trim().toLowerCase();
  const digits = term.replace(/\D/g, "").replace(/^0/, "");
  let list = (data ?? []).filter((c) =>
    !term || (c.name ?? "").toLowerCase().includes(term) || (digits.length >= 3 && (c.phone ?? "").includes(digits))
  );
  if (filter === "missed") list = list.filter((c) => (daysAgo(c.last_visit) ?? 0) >= 30 && c.phone);
  if (filter === "top") list = [...list].sort((a, b) => b.spent - a.spent).slice(0, 50);

  return (
    <div>
      <PageHeader
        title="Customers"
        sub={data ? `${data.length} saved` : undefined}
        action={<Button variant="secondary" onClick={() => setAdding(true)}><Plus size={18} /> Add</Button>}
      />
      <div className="mb-3 flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3">
        <Search size={18} className="text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or phone" className="h-11 flex-1 outline-none" />
      </div>
      <Segmented className="mb-4 w-full sm:w-auto" value={filter} onChange={setFilter}
        options={[{ value: "all", label: "All" }, { value: "missed", label: "Not seen 30+ days" }, { value: "top", label: "Top spenders" }]} />

      {filter === "missed" && list.length > 0 && (
        <p className="mb-3 rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-800">
          These customers haven't been back in a month. Tap WhatsApp to invite them back.
        </p>
      )}

      <ErrorText>{error}</ErrorText>
      {data && list.length === 0 && (
        <Empty icon={<Users />} title={data.length ? "No match" : "No customers yet"}>
          {!data.length && "Add the customer's phone when you record a sale and they appear here."}
        </Empty>
      )}

      <Card className="divide-y divide-slate-100">
        {list.map((c) => (
          <div key={c.id} className="flex items-center gap-3 p-4">
            <button onClick={() => setOpen(c)} className="min-w-0 flex-1 text-left">
              <p className="truncate font-medium">{c.name || displayPhone(c.phone)}</p>
              <p className="truncate text-sm text-slate-500">
                {c.visits} {c.visits === 1 ? "visit" : "visits"} · {cedi(c.spent)} · last {ago(c.last_visit)}
              </p>
            </button>
            {c.phone && (
              <>
                <a aria-label={`Call ${c.name ?? ""}`} href={`tel:${c.phone}`} className="rounded-xl p-2.5 text-brand-700 hover:bg-brand-50"><Phone size={20} /></a>
                <a aria-label={`WhatsApp ${c.name ?? ""}`} target="_blank" rel="noreferrer"
                  href={whatsappLink(c.phone, message(c, shop!.name))} className="rounded-xl p-2.5 text-green-700 hover:bg-green-50">
                  <MessageCircle size={20} />
                </a>
              </>
            )}
          </div>
        ))}
      </Card>

      <CustomerSheet customer={open} onClose={() => setOpen(null)} canEdit={role !== "barber"} onSaved={reload} />
      <AddCustomer open={adding} onClose={() => setAdding(false)} shopId={shop!.id} onSaved={reload} />
    </div>
  );
}

function message(c: Customer, shopName: string) {
  const first = c.name?.split(" ")[0];
  const hi = first ? `Hello ${first}` : "Hello";
  const n = daysAgo(c.last_visit);
  return n !== null && n >= 30
    ? `${hi}, we miss you at ${shopName}! It's been a while since your last cut. Come in this week for a fresh look. 💈`
    : `${hi}, thank you for choosing ${shopName}. 💈`;
}

function CustomerSheet({ customer, onClose, canEdit, onSaved }: { customer: Customer | null; onClose: () => void; canEdit: boolean; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [busy, run] = useBusy();
  if (customer && loadedFor !== customer.id) {
    setLoadedFor(customer.id);
    setName(customer.name ?? "");
    setNotes(customer.notes ?? "");
  }
  if (!customer) return null;

  const save = () => run(async () => {
    const { error } = await supabase.from("customers").update({ name: name.trim() || null, notes: notes.trim() || null }).eq("id", customer!.id);
    if (error) return toast(error.message);
    toast("Saved");
    onSaved();
    onClose();
  });

  return (
    <Sheet open onClose={onClose} title={customer.name || displayPhone(customer.phone)}>
      <dl className="mb-4 grid grid-cols-2 gap-y-2 text-sm">
        <dt className="text-slate-500">Phone</dt><dd className="text-right">{displayPhone(customer.phone) || "—"}</dd>
        <dt className="text-slate-500">Visits</dt><dd className="text-right">{customer.visits}</dd>
        <dt className="text-slate-500">Total spent</dt><dd className="tabular text-right">{cedi(customer.spent)}</dd>
        <dt className="text-slate-500">Last visit</dt><dd className="text-right">{ago(customer.last_visit)}</dd>
      </dl>
      {canEdit ? (
        <div className="space-y-3">
          <Field label="Name"><Input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Notes" hint="e.g. likes skin fade, no. 2 on top"><Input maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <Button className="w-full" disabled={busy} onClick={() => void save()}>Save</Button>
        </div>
      ) : customer.notes && <p className="rounded-xl bg-slate-50 p-3 text-sm">{customer.notes}</p>}
    </Sheet>
  );
}

function AddCustomer({ open, onClose, shopId, onSaved }: { open: boolean; onClose: () => void; shopId: string; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const [busy, run] = useBusy();
  // The phone number is unique per shop, so a double tap or a retry cannot add the customer twice.
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const p = normalizePhone(phone);
      if (!p) return setErr("Enter a valid phone number");
      const { error } = await supabase.from("customers").insert({ shop_id: shopId, name: name.trim() || null, phone: p });
      if (error) return setErr(isDuplicate(error) ? "A customer with this phone already exists" : error.message);
      toast("Customer added");
      setName(""); setPhone(""); setErr(null);
      onSaved();
      onClose();
    });
  };

  return (
    <Sheet open={open} onClose={onClose} title="Add customer">
      <form onSubmit={save} className="space-y-4">
        <Field label="Name"><Input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Phone"><Input type="tel" inputMode="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="024 111 1111" /></Field>
        <ErrorText>{err}</ErrorText>
        <Button type="submit" className="w-full" disabled={busy}>Add customer</Button>
      </form>
    </Sheet>
  );
}
