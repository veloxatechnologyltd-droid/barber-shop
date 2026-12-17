import { useState } from "react";
import { supabase } from "../lib/supabase";
import { Button, ErrorText, Field, Input, Logo, Segmented } from "../ui";
import { InstallBanner } from "../components/InstallHelp";

export default function Login() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setInfo(null);
    const r =
      mode === "in"
        ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
        : await supabase.auth.signUp({ email: email.trim(), password });
    setBusy(false);
    if (r.error) return setErr(r.error.message);
    if (mode === "up" && !r.data.session) setInfo("Check your email to confirm your account, then sign in.");
  }

  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-white px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo size={72} className="mb-4" />
          <h1 className="text-2xl font-bold">Magra</h1>
          <p className="mt-1 text-slate-500">Know your sales, expenses and customers.</p>
        </div>
        <Segmented
          className="mb-6 w-full"
          value={mode}
          onChange={setMode}
          options={[{ value: "in", label: "Sign in" }, { value: "up", label: "Create account" }]}
        />
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email">
            <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password" hint={mode === "up" ? "At least 6 characters" : undefined}>
            <Input
              type="password"
              autoComplete={mode === "in" ? "current-password" : "new-password"}
              minLength={6}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <ErrorText>{err}</ErrorText>
          {info && <p className="rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-800">{info}</p>}
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? "Please wait…" : mode === "in" ? "Sign in" : "Create account"}
          </Button>
        </form>
        <InstallBanner className="mt-6" />
        <p className="mt-6 text-center text-sm text-slate-500">
          Barber or cashier? Create an account, then enter the join code from your shop owner.
        </p>
      </div>
    </div>
  );
}
