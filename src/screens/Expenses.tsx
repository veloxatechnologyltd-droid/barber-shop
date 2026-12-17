import { useState } from "react";
import { Plus, Trash2, Wallet } from "lucide-react";
import { useAuth } from "../auth";
import { cedi, dayLabel, isoDate, Period, periodRange, toPesewas } from "../lib/format";
import * as outbox from "../lib/outbox";
import { Expense, PAY_LABEL, PayMethod, supabase } from "../lib/supabase";
import { Button, Card, Empty, ErrorText, Field, Input, PageHeader, Segmented, Sheet, must, notifyChanged, toast, useBusy, useLoad } from "../ui";

const MAX_EXPENSE = 100_000_000; // GHS 1,000,000, same cap as the database

export const CATEGORIES = ["Rent", "Electricity", "Water", "Blades & supplies", "Products", "Staff pay", "Equipment & repairs", "Transport", "Other"];

export default function Expenses() {
  const { shop, me, role, staff } = useAuth();
  const [period, setPeriod] = useState<Period>("month");
  const [adding, setAdding] = useState(false);
  const r = periodRange(period);

  const { data, error, reload } = useLoad(async () =>
    must(
      await supabase
        .from("expenses")
        .select("*")
        .eq("shop_id", shop!.id)
        .gte("spent_on", isoDate(r.from))
        .lt("spent_on", isoDate(r.to))
        .order("spent_on", { ascending: false })
        .order("created_at", { ascending: false })
    ) as Expense[],
  [shop?.id, period]);

  const total = (data ?? []).reduce((t, e) => t + e.amount, 0);
  const name = (id: string) => staff.find((s) => s.id === id)?.name ?? "";

  const [, runRemove] = useBusy();
  const remove = (e: Expense) => runRemove(async () => {
    const { error } = await supabase.from("expenses").delete().eq("id", e.id);
    if (error) return toast(error.message);
    toast("Expense deleted");
    reload();
  });

  return (
    <div>
      <PageHeader
        title="Expenses"
        sub={role === "cashier" ? "Expenses you recorded" : undefined}
        action={<Button onClick={() => setAdding(true)}><Plus size={18} /> Add</Button>}
      />
      <Segmented className="mb-4 w-full sm:w-auto" value={period} onChange={setPeriod}
        options={[{ value: "week", label: "This week" }, { value: "month", label: "This month" }, { value: "last-month", label: "Last month" }]} />

      <Card className="mb-4 bg-brand-50 p-4">
        <p className="text-sm text-brand-800">{r.label}</p>
        <p className="tabular text-2xl font-bold text-brand-900">{cedi(total)}</p>
      </Card>

      <ErrorText>{error}</ErrorText>
      {data && data.length === 0 && <Empty icon={<Wallet />} title="No expenses recorded">Record rent, light bill, blades and other spending to see your real profit.</Empty>}
      <Card className="divide-y divide-slate-100">
        {(data ?? []).map((e) => (
          <div key={e.id} className="flex items-center gap-3 p-4">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{e.category}</p>
              <p className="truncate text-sm text-slate-500">
                {dayLabel(e.spent_on + "T00:00:00")} · {PAY_LABEL[e.payment]}{e.note && ` · ${e.note}`}{role === "owner" && ` · ${name(e.recorded_by)}`}
              </p>
            </div>
            <p className="tabular font-semibold">{cedi(e.amount)}</p>
            {role === "owner" && (
              <button aria-label="Delete expense" onClick={() => void remove(e)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-700"><Trash2 size={18} /></button>
            )}
          </div>
        ))}
      </Card>

      <AddExpense open={adding} onClose={() => setAdding(false)} shopId={shop!.id} meId={me!.id} />
    </div>
  );
}

function AddExpense({ open, onClose, shopId, meId }: { open: boolean; onClose: () => void; shopId: string; meId: string }) {
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [payment, setPayment] = useState<PayMethod>("cash");
  const [day, setDay] = useState(() => isoDate(new Date()));
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const p = toPesewas(amount);

  const { session } = useAuth();
  const [busy, run] = useBusy();

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (!category) return setErr("Choose a category");
      if (!p) return setErr("Enter the amount");
      if (p > MAX_EXPENSE) return setErr("That amount is too large. Check it.");
      const id = crypto.randomUUID();
      const sent = outbox.enqueue({
        id,
        kind: "expense",
        uid: session!.user.id,
        payload: { id, shop_id: shopId, category, amount: p, payment, spent_on: day, note: note.trim() || null, recorded_by: meId },
      });
      setCategory(""); setAmount(""); setNote(""); setErr(null);
      onClose();
      await sent;
      toast(outbox.failed().some((j) => j.id === id) ? "That expense could not be saved. See the red bar." : `Expense ${cedi(p)} saved`);
      notifyChanged();
    });
  };

  return (
    <Sheet open={open} onClose={onClose} title="Add expense">
      <form onSubmit={save} className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button type="button" key={c} onClick={() => setCategory(c)}
              className={`rounded-full border px-3 py-2 text-sm font-medium ${category === c ? "border-brand-700 bg-brand-700 text-white" : "border-slate-200"}`}>
              {c}
            </button>
          ))}
        </div>
        <Field label="Amount (GH₵)"><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" className="text-xl" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><Input type="date" value={day} max={isoDate(new Date())} onChange={(e) => setDay(e.target.value)} /></Field>
          <Field label="Paid with" group>
            <Segmented className="w-full" value={payment} onChange={setPayment}
              options={[{ value: "cash", label: "Cash" }, { value: "momo", label: "MoMo" }]} />
          </Field>
        </div>
        <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. ECG prepaid" maxLength={200} /></Field>
        <ErrorText>{err}</ErrorText>
        <Button type="submit" size="lg" className="w-full" disabled={busy}>Save expense</Button>
      </form>
    </Sheet>
  );
}
