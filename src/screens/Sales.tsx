import { useState } from "react";
import { ChevronLeft, ChevronRight, Receipt } from "lucide-react";
import { useAuth } from "../auth";
import { cedi, dayLabel, displayPhone, isoDate, timeOf } from "../lib/format";
import { PAY_LABEL, Sale, supabase } from "../lib/supabase";
import { Button, Card, Empty, ErrorText, Input, PageHeader, Sheet, must, notifyChanged, toast, useLoad } from "../ui";

export default function Sales() {
  const { shop, role, staff } = useAuth();
  const [day, setDay] = useState(() => isoDate(new Date()));
  const [open, setOpen] = useState<Sale | null>(null);
  const name = (id: string) => staff.find((s) => s.id === id)?.name ?? "—";

  const { data, error } = useLoad(async () => {
    const from = new Date(day + "T00:00:00");
    const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1);
    return must(
      await supabase
        .from("sales")
        .select("*, sale_items(name, price, list_price, qty), customers(name, phone)")
        .eq("shop_id", shop!.id)
        .gte("created_at", from.toISOString())
        .lt("created_at", to.toISOString())
        .order("created_at", { ascending: false })
    ) as Sale[];
  }, [shop?.id, day]);

  const live = (data ?? []).filter((s) => !s.voided_at);
  const total = live.reduce((t, s) => t + s.total, 0);
  const shift = (d: number) => {
    const x = new Date(day + "T00:00:00");
    x.setDate(x.getDate() + d);
    setDay(isoDate(x));
  };
  const isToday = day === isoDate(new Date());

  return (
    <div>
      <PageHeader title={role === "barber" ? "My sales" : "Sales"} />

      <div className="mb-4 flex items-center gap-2">
        <Button variant="secondary" size="sm" aria-label="Previous day" onClick={() => shift(-1)}><ChevronLeft size={18} /></Button>
        <Input type="date" value={day} max={isoDate(new Date())} onChange={(e) => e.target.value && setDay(e.target.value)} className="h-9 max-w-44" />
        <Button variant="secondary" size="sm" aria-label="Next day" disabled={isToday} onClick={() => shift(1)}><ChevronRight size={18} /></Button>
      </div>

      <Card className="mb-4 flex items-center justify-between bg-brand-50 p-4">
        <div>
          <p className="text-sm text-brand-800">{isToday ? "Today" : dayLabel(day + "T00:00:00")}</p>
          <p className="tabular text-2xl font-bold text-brand-900">{cedi(total)}</p>
        </div>
        <p className="text-sm text-brand-800">{live.length} {live.length === 1 ? "sale" : "sales"}</p>
      </Card>

      <ErrorText>{error}</ErrorText>
      {data && data.length === 0 && <Empty icon={<Receipt />} title="No sales on this day" />}

      <Card className="divide-y divide-slate-100">
        {(data ?? []).map((s) => (
          <button key={s.id} onClick={() => setOpen(s)} className={`flex w-full items-center gap-3 p-4 text-left hover:bg-slate-50 ${s.voided_at ? "opacity-50" : ""}`}>
            <span className="tabular w-12 shrink-0 text-sm text-slate-500">{timeOf(s.created_at)}</span>
            <div className="min-w-0 flex-1">
              <p className={`truncate font-medium ${s.voided_at ? "line-through" : ""}`}>
                {s.sale_items.map((i) => (i.qty > 1 ? `${i.qty}× ${i.name}` : i.name)).join(", ")}
              </p>
              <p className="truncate text-sm text-slate-500">
                {name(s.barber_id)}
                {s.customers && ` · ${s.customers.name ?? displayPhone(s.customers.phone)}`}
                {s.voided_at && " · Cancelled"}
              </p>
            </div>
            <div className="text-right">
              <p className={`tabular font-semibold ${s.voided_at ? "line-through" : ""}`}>{cedi(s.total)}</p>
              <p className="text-xs text-slate-500">{PAY_LABEL[s.payment]}</p>
            </div>
          </button>
        ))}
      </Card>

      <SaleSheet sale={open} onClose={() => setOpen(null)} canVoid={role === "owner"} name={name} />
    </div>
  );
}

function SaleSheet({ sale, onClose, canVoid, name }: { sale: Sale | null; onClose: () => void; canVoid: boolean; name: (id: string) => string }) {
  const [reason, setReason] = useState("");
  const [voiding, setVoiding] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function doVoid() {
    const { error } = await supabase.rpc("void_sale", { p_sale: sale!.id, p_reason: reason });
    if (error) return setErr(error.message);
    toast("Sale cancelled");
    notifyChanged();
    setReason("");
    setVoiding(false);
    onClose();
  }

  if (!sale) return null;
  return (
    <Sheet open onClose={() => { setVoiding(false); setErr(null); onClose(); }} title={`Sale · ${timeOf(sale.created_at)}`}>
      <dl className="mb-4 grid grid-cols-2 gap-y-2 text-sm">
        <dt className="text-slate-500">Barber</dt><dd className="text-right font-medium">{name(sale.barber_id)}</dd>
        <dt className="text-slate-500">Recorded by</dt><dd className="text-right">{name(sale.recorded_by)}</dd>
        <dt className="text-slate-500">Payment</dt><dd className="text-right">{PAY_LABEL[sale.payment]}</dd>
        {sale.customers && (<><dt className="text-slate-500">Customer</dt><dd className="text-right">{sale.customers.name} {displayPhone(sale.customers.phone)}</dd></>)}
      </dl>
      <ul className="mb-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
        {sale.sale_items.map((i, k) => (
          <li key={k} className="flex justify-between p-3 text-sm">
            <span>{i.qty > 1 && `${i.qty}× `}{i.name}{i.price !== i.list_price && <span className="text-amber-700"> (list {cedi(i.list_price)})</span>}</span>
            <span className="tabular">{cedi(i.price * i.qty)}</span>
          </li>
        ))}
        <li className="flex justify-between p-3 font-semibold"><span>Total</span><span className="tabular">{cedi(sale.total)}</span></li>
      </ul>
      {sale.voided_at ? (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Cancelled: {sale.void_reason}</p>
      ) : canVoid && (
        voiding ? (
          <div className="space-y-3">
            <Input autoFocus placeholder="Why cancel? e.g. entered twice" value={reason} onChange={(e) => setReason(e.target.value)} />
            <ErrorText>{err}</ErrorText>
            <Button variant="danger" className="w-full" disabled={!reason.trim()} onClick={() => void doVoid()}>Cancel this sale</Button>
          </div>
        ) : (
          <Button variant="danger" className="w-full" onClick={() => setVoiding(true)}>Cancel sale…</Button>
        )
      )}
    </Sheet>
  );
}
