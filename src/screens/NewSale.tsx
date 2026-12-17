// The screen that has to be fast: pick service(s), barber, payment, save.
// Writes go through the outbox, so it works with no network.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Minus, Pencil, Plus, UserRound } from "lucide-react";
import { useAuth } from "../auth";
import { cedi, displayPhone, normalizePhone, pesewasToInput, toPesewas } from "../lib/format";
import * as outbox from "../lib/outbox";
import { PAY_LABEL, PayMethod, supabase } from "../lib/supabase";
import { Button, Card, Input, PageHeader, Segmented, Sheet, notifyChanged, toast } from "../ui";

type Line = { service_id: string; name: string; list: number; price: number; qty: number };
const LAST_BARBER = "barber.lastBarber";

export default function NewSale() {
  const { shop, me, role, staff, services, session } = useAuth();
  const barbers = staff.filter((s) => s.active && s.cuts_hair);
  const active = services.filter((s) => s.active);

  const defaultBarber =
    role === "barber" ? me!.id : barbers.find((b) => b.id === localStorage.getItem(LAST_BARBER))?.id ?? (barbers.length === 1 ? barbers[0].id : "");
  const [barber, setBarber] = useState(defaultBarber);
  const [lines, setLines] = useState<Line[]>([]);
  const [payment, setPayment] = useState<PayMethod>("cash");
  const [phone, setPhone] = useState("");
  const [custName, setCustName] = useState("");
  const [known, setKnown] = useState<string | null>(null);
  const [showCustomer, setShowCustomer] = useState(false);
  const [editing, setEditing] = useState<Line | null>(null);
  const [saving, setSaving] = useState(false);
  // On phones, payment + save live in a bar pinned above the bottom menu.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const f = () => setSlot(mq.matches ? document.getElementById("nav-slot") : null);
    f();
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);

  const total = lines.reduce((t, l) => t + l.price * l.qty, 0);
  const e164 = useMemo(() => normalizePhone(phone), [phone]);

  // Look up a returning customer by phone (best effort; skipped offline).
  useEffect(() => {
    setKnown(null);
    if (!e164 || !shop) return;
    let live = true;
    supabase
      .from("customers")
      .select("name")
      .eq("shop_id", shop.id)
      .eq("phone", e164)
      .maybeSingle()
      .then(({ data }) => live && setKnown(data ? data.name ?? "Returning customer" : null));
    return () => {
      live = false;
    };
  }, [e164, shop]);

  function add(id: string) {
    const s = active.find((x) => x.id === id)!;
    setLines((ls) => {
      const i = ls.findIndex((l) => l.service_id === id);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      return [...ls, { service_id: id, name: s.name, list: s.price, price: s.price, qty: 1 }];
    });
  }
  const setQty = (id: string, d: number) =>
    setLines((ls) => ls.flatMap((l) => (l.service_id !== id ? [l] : l.qty + d <= 0 ? [] : [{ ...l, qty: l.qty + d }])));

  const phoneBad = phone.trim() !== "" && !e164;
  const canSave = !!barber && lines.length > 0 && !phoneBad;

  // The job is written to the outbox synchronously and the form clears at once,
  // so a second tap finds nothing to save. The ref guard covers same-frame taps.
  const inFlight = useRef(false);
  // Unlock only after React has re-rendered with the cleared form: until then a
  // tap still sees the old lines in its closure and would save them again.
  useEffect(() => {
    if (lines.length === 0) inFlight.current = false;
  }, [lines]);
  async function save() {
    if (!canSave || !shop || !session || inFlight.current) return;
    inFlight.current = true;
    const id = crypto.randomUUID();
    const amount = total;
    const payload = {
      id,
      shop_id: shop.id,
      barber_id: barber,
      payment,
      created_at: new Date().toISOString(),
      customer: e164 || custName.trim() ? { phone: e164, name: custName.trim() || null } : null,
      items: lines.map((l) => ({ service_id: l.service_id, qty: l.qty, price: l.price })),
    };
    if (role !== "barber") localStorage.setItem(LAST_BARBER, barber);
    const sent = outbox.enqueue({ id, kind: "sale", payload, uid: session.user.id });
    setLines([]);
    setPhone("");
    setCustName("");
    setShowCustomer(false);
    setPayment("cash");
    setSaving(true);
    await sent;
    setSaving(false);
    const stillWaiting = outbox.pending().some((j) => j.id === id);
    const failed = outbox.failed().some((j) => j.id === id);
    toast(failed ? "That sale could not be saved. See the red bar." : stillWaiting ? `Saved ${cedi(amount)} offline. Will sync.` : `Saved ${cedi(amount)}`);
    notifyChanged();
  }

  const payBlock = (
    <Segmented
      className="w-full lg:mb-3"
      value={payment}
      onChange={setPayment}
      options={(["cash", "momo", "card"] as PayMethod[]).map((p) => ({ value: p, label: PAY_LABEL[p] }))}
    />
  );
  const saveBtn = (
    <Button size="lg" className="w-full" disabled={!canSave} onClick={() => void save()}>
      {lines.length ? `Save ${cedi(total)}` : saving ? "Saving…" : "Tap a service"}
    </Button>
  );

  if (!active.length)
    return (
      <>
        <PageHeader title="New sale" />
        <Card className="p-6 text-center text-slate-600">No services yet. {role === "owner" ? "Add your prices in Settings." : "Ask the owner to add the price list."}</Card>
      </>
    );

  return (
    <div className="lg:grid lg:grid-cols-[1fr_340px] lg:gap-6">
      <div>
        <PageHeader title="New sale" />

        {role !== "barber" && (
          <section className="mb-5">
            <h2 className="mb-2 text-sm font-semibold text-slate-500">Who did the cut?</h2>
            <div className="flex flex-wrap gap-2">
              {barbers.map((b) => (
                <button
                  key={b.id}
                  onClick={() => setBarber(b.id)}
                  className={`flex items-center gap-2 rounded-full border px-4 py-2.5 font-medium ${
                    barber === b.id ? "border-brand-700 bg-brand-700 text-white" : "border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  {barber === b.id && <Check size={16} />} {b.name}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="mb-5">
          <h2 className="mb-2 text-sm font-semibold text-slate-500">Tap the service</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {active.map((s) => {
              const q = lines.find((l) => l.service_id === s.id)?.qty;
              return (
                <button
                  key={s.id}
                  onClick={() => add(s.id)}
                  className={`relative flex min-h-24 flex-col justify-between rounded-2xl border p-4 text-left transition-colors active:scale-[0.98] ${
                    q ? "border-brand-600 bg-brand-50" : "border-slate-200 bg-white hover:border-brand-200"
                  }`}
                >
                  <span className="font-semibold leading-tight">{s.name}</span>
                  <span className="tabular mt-2 text-brand-700">{cedi(s.price)}</span>
                  {q && (
                    <span className="absolute right-2 top-2 flex h-7 min-w-7 items-center justify-center rounded-full bg-brand-700 px-2 text-sm font-bold text-white">
                      {q}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Summary: below the grid on phones, a side panel on desktop */}
      <aside className="lg:sticky lg:top-8 lg:self-start">
        <Card className="p-4">
          {lines.length === 0 ? (
            <p className="py-2 text-center text-sm text-slate-500">Tap a service to start</p>
          ) : (
            <ul className="mb-3 divide-y divide-slate-100">
              {lines.map((l) => (
                <li key={l.service_id} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{l.name}</p>
                    <button onClick={() => setEditing(l)} className="tabular flex items-center gap-1 text-sm text-slate-500">
                      {cedi(l.price)}
                      {l.price !== l.list && <span className="text-amber-700">(was {cedi(l.list)})</span>}
                      <Pencil size={12} />
                    </button>
                  </div>
                  <button aria-label="Less" onClick={() => setQty(l.service_id, -1)} className="rounded-lg border border-slate-200 p-1.5"><Minus size={16} /></button>
                  <span className="tabular w-5 text-center font-semibold">{l.qty}</span>
                  <button aria-label="More" onClick={() => setQty(l.service_id, 1)} className="rounded-lg border border-slate-200 p-1.5"><Plus size={16} /></button>
                </li>
              ))}
            </ul>
          )}

          <div className="hidden lg:block">
            <h2 className="mb-2 text-sm font-semibold text-slate-500">Payment</h2>
            {payBlock}
          </div>

          {!showCustomer ? (
            <button onClick={() => setShowCustomer(true)} className="mb-3 flex items-center gap-2 text-sm font-medium text-brand-700">
              <UserRound size={16} /> Add customer phone (optional)
            </button>
          ) : (
            <div className="mb-3 space-y-2">
              <Input type="tel" inputMode="tel" placeholder="Customer phone, e.g. 024 111 1111" value={phone} onChange={(e) => setPhone(e.target.value)} />
              {phoneBad && <p className="text-xs text-red-700">Check the number.</p>}
              {known ? (
                <p className="text-sm text-brand-700">Returning: {known} · {displayPhone(e164)}</p>
              ) : (
                <Input placeholder="Customer name (optional)" value={custName} onChange={(e) => setCustName(e.target.value)} />
              )}
            </div>
          )}

          {!barber && <p className="mb-2 text-sm text-amber-700">Choose who did the cut.</p>}
          <div className="hidden lg:block">{saveBtn}</div>
        </Card>
        {/* room for the fixed bar on phones */}
        <div className="h-28 lg:hidden" />
      </aside>

      {slot && createPortal(
        <div className="space-y-2 border-b border-slate-100 px-3 py-2">
          {payBlock}
          {saveBtn}
        </div>,
        slot
      )}

      <PriceSheet line={editing} onClose={() => setEditing(null)} onSave={(price) => {
        setLines((ls) => ls.map((l) => (l.service_id === editing!.service_id ? { ...l, price } : l)));
        setEditing(null);
      }} />
    </div>
  );
}

function PriceSheet({ line, onClose, onSave }: { line: Line | null; onClose: () => void; onSave: (p: number) => void }) {
  const [v, setV] = useState("");
  useEffect(() => setV(line ? pesewasToInput(line.price) : ""), [line]);
  const p = toPesewas(v);
  return (
    <Sheet open={!!line} onClose={onClose} title={`Price for ${line?.name ?? ""}`}>
      <p className="mb-3 text-sm text-slate-500">Normal price {cedi(line?.list)}. A lower price is shown to the owner as a discount.</p>
      <Input autoFocus inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} className="mb-4 text-xl" />
      <Button className="w-full" disabled={p === null} onClick={() => p !== null && onSave(p)}>Use {p !== null ? cedi(p) : "price"}</Button>
    </Sheet>
  );
}
