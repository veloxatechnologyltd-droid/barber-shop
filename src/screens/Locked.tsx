// Shown when access is revoked: the account is blocked, or every shop the user
// belongs to is suspended or past its paid-until date. The database already
// refuses their data; this screen just explains why.

import { Ban, CalendarClock } from "lucide-react";
import { useAuth } from "../auth";
import { dayLabel } from "../lib/format";
import { Button, Card, Logo } from "../ui";

export function Locked({ kind }: { kind: "blocked" | "shop" }) {
  const { blocked, locked, signOut, refresh, session } = useAuth();
  return (
    <div className="flex min-h-full flex-col items-center justify-center bg-white px-5 py-10">
      <div className="w-full max-w-sm text-center">
        <Logo size={56} className="mx-auto mb-6" />
        {kind === "blocked" ? (
          <>
            <Ban className="mx-auto mb-3 text-red-700" size={32} />
            <h1 className="text-xl font-bold">Your account is suspended</h1>
            {blocked?.reason && <p className="mt-2 text-slate-600">Reason: {blocked.reason}</p>}
          </>
        ) : (
          <>
            <CalendarClock className="mx-auto mb-3 text-amber-700" size={32} />
            <h1 className="text-xl font-bold">Access to your shop is paused</h1>
            <div className="mt-4 space-y-2 text-left">
              {locked.map((m) => (
                <Card key={m.shop_id} className="p-4">
                  <p className="font-semibold">{m.shops.name}</p>
                  <p className="text-sm text-slate-600">
                    {m.status === "suspended"
                      ? `Suspended${m.shops.suspended_reason ? `: ${m.shops.suspended_reason}` : ""}`
                      : `Subscription ended ${m.shops.paid_until ? dayLabel(m.shops.paid_until + "T00:00:00") : ""}`}
                  </p>
                </Card>
              ))}
            </div>
            <p className="mt-4 text-sm text-slate-600">Your records are safe. Access returns as soon as it is renewed.</p>
          </>
        )}
        <p className="mt-4 text-sm text-slate-500">Contact Magra support to sort this out. Signed in as {session?.user.email}.</p>
        <div className="mt-6 flex flex-col gap-2">
          <Button variant="secondary" onClick={() => void refresh()}>Check again</Button>
          <Button variant="ghost" onClick={() => void signOut()}>Sign out</Button>
        </div>
      </div>
    </div>
  );
}
