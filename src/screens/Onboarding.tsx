import { useState } from "react";
import { KeyRound, Store } from "lucide-react";
import { useAuth } from "../auth";
import { normalizePhone } from "../lib/format";
import { supabase } from "../lib/supabase";
import { Button, Card, ErrorText, Field, Input, useBusy } from "../ui";

export default function Onboarding() {
  const { refresh, signOut, session, loadError } = useAuth();
  const [mode, setMode] = useState<"choose" | "create" | "join">("choose");
  const [shopName, setShopName] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, run] = useBusy();
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState(false);
  // One id per form: pressing Create again (or a network retry) returns the same shop.
  const [shopId] = useState(() => crypto.randomUUID());

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const p = phone.trim() ? normalizePhone(phone) : null;
      if (phone.trim() && !p) return setErr("That phone number doesn't look right.");
      setErr(null);
      const { data, error } = await supabase.rpc("create_shop", { p_name: shopName, p_owner_name: name, p_phone: p, p_id: shopId });
      if (error) return setErr(error.message === "shop limit reached (3)" ? "You already have 3 shops. Contact support to add more." : error.message);
      localStorage.setItem("barber.shop", data as string);
      setCreated(true);
      await refresh();
    });
  };

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      setErr(null);
      const { data, error } = await supabase.rpc("claim_invite", { p_code: code });
      if (error) return setErr(error.message);
      if (!data) return setErr("That code is wrong, used or expired. Ask the owner for a new one.");
      localStorage.setItem("barber.shop", data as string);
      await refresh();
    });
  };

  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-white px-5 py-10">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-bold">Welcome</h1>
        <p className="mb-6 text-slate-500">Signed in as {session?.user.email}</p>

        {(loadError || created) && (
          <div className="mb-6 space-y-3 rounded-2xl bg-red-50 p-4 text-sm text-red-800">
            <p className="font-semibold">
              {created ? "Your shop was created, but it could not be opened." : "We could not load your shop."}
            </p>
            {created && <p>Please don't create it again. Check your connection and try below.</p>}
            {loadError && <p className="text-red-700">{loadError}</p>}
            <Button variant="secondary" size="sm" onClick={() => void refresh()}>Try again</Button>
          </div>
        )}

        {mode === "choose" && !created && (
          <div className="space-y-3">
            <button onClick={() => setMode("create")} className="w-full text-left">
              <Card className="flex items-center gap-4 p-4 hover:border-brand-500">
                <div className="rounded-xl bg-brand-50 p-3 text-brand-700"><Store /></div>
                <div>
                  <p className="font-semibold">I own a barbershop</p>
                  <p className="text-sm text-slate-500">Set up your shop and price list</p>
                </div>
              </Card>
            </button>
            <button onClick={() => setMode("join")} className="w-full text-left">
              <Card className="flex items-center gap-4 p-4 hover:border-brand-500">
                <div className="rounded-xl bg-brand-50 p-3 text-brand-700"><KeyRound /></div>
                <div>
                  <p className="font-semibold">I work at a shop</p>
                  <p className="text-sm text-slate-500">Enter the join code from the owner</p>
                </div>
              </Card>
            </button>
          </div>
        )}

        {mode === "create" && !created && (
          <form onSubmit={create} className="space-y-4">
            <Field label="Shop name"><Input required maxLength={80} value={shopName} onChange={(e) => setShopName(e.target.value)} placeholder="e.g. Kings Cut Barbering Salon" /></Field>
            <Field label="Your name"><Input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Shop phone (optional)"><Input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="024 000 0000" /></Field>
            <p className="text-sm text-slate-500">We add a starter price list. You can change every price in Settings.</p>
            <ErrorText>{err}</ErrorText>
            <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? "Creating…" : "Create my shop"}</Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => setMode("choose")}>Back</Button>
          </form>
        )}

        {mode === "join" && (
          <form onSubmit={join} className="space-y-4">
            <Field label="Join code" hint="6 letters and numbers, e.g. K7P3XQ">
              <Input
                required
                autoCapitalize="characters"
                maxLength={6}
                className="text-center text-2xl font-bold tracking-[0.3em] uppercase"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </Field>
            <ErrorText>{err}</ErrorText>
            <Button type="submit" size="lg" className="w-full" disabled={busy || code.length < 6}>{busy ? "Joining…" : "Join shop"}</Button>
            <Button type="button" variant="ghost" className="w-full" onClick={() => setMode("choose")}>Back</Button>
          </form>
        )}

        <button onClick={() => void signOut()} className="mt-8 w-full text-center text-sm text-slate-500 underline">Sign out</button>
      </div>
    </div>
  );
}
