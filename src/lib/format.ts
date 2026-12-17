// Money is integer pesewas everywhere; format only at display.

export function cedi(p: number | null | undefined): string {
  const v = (p ?? 0) / 100;
  const whole = Number.isInteger(v);
  return "GH₵ " + v.toLocaleString("en-GH", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

/** "45", "45.5", "1,200" -> pesewas. Returns null for anything that isn't a positive-or-zero amount. */
export function toPesewas(input: string): number | null {
  const s = input.replace(/[,\s]/g, "").replace(/^GH₵|^GHS|^₵/i, "");
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}

export function pesewasToInput(p: number): string {
  return (p / 100).toString();
}

/** Ghana-first phone normalisation to E.164. "024 111 1111" -> "+233241111111". */
export function normalizePhone(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) return /^\d{8,15}$/.test(digits) ? "+" + digits : null;
  if (digits.startsWith("00") && digits.length >= 10) return "+" + digits.slice(2);
  if (digits.startsWith("233") && digits.length === 12) return "+" + digits;
  if (digits.startsWith("0") && digits.length === 10) return "+233" + digits.slice(1);
  if (digits.length === 9) return "+233" + digits;
  return null;
}

/** "+233241111111" -> "024 111 1111" for display. */
export function displayPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  if (e164.startsWith("+233") && e164.length === 13) {
    const l = "0" + e164.slice(4);
    return `${l.slice(0, 3)} ${l.slice(3, 6)} ${l.slice(6)}`;
  }
  return e164;
}

export function whatsappLink(e164: string, text: string): string {
  return `https://wa.me/${e164.replace(/^\+/, "")}?text=${encodeURIComponent(text)}`;
}

// --- periods -------------------------------------------------------------------
// Ghana is UTC+0 all year, and the device clock is the shop's clock.

export type Period = "today" | "yesterday" | "week" | "month" | "last-month";

export function periodRange(p: Period, now = new Date()): { from: Date; to: Date; label: string } {
  const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const add = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
  switch (p) {
    case "today":
      return { from: d0, to: add(d0, 1), label: "Today" };
    case "yesterday":
      return { from: add(d0, -1), to: d0, label: "Yesterday" };
    case "week": {
      const mondayOffset = (d0.getDay() + 6) % 7;
      const from = add(d0, -mondayOffset);
      return { from, to: add(from, 7), label: "This week" };
    }
    case "month":
      return { from: new Date(d0.getFullYear(), d0.getMonth(), 1), to: new Date(d0.getFullYear(), d0.getMonth() + 1, 1), label: "This month" };
    case "last-month":
      return { from: new Date(d0.getFullYear(), d0.getMonth() - 1, 1), to: new Date(d0.getFullYear(), d0.getMonth(), 1), label: "Last month" };
  }
}

/** Local date as YYYY-MM-DD (for <input type=date> and date columns). */
export function isoDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

export function daysAgo(iso: string | null, now = new Date()): number | null {
  if (!iso) return null;
  return Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
}

export function ago(iso: string | null): string {
  const n = daysAgo(iso);
  if (n === null) return "never";
  if (n <= 0) return "today";
  if (n === 1) return "yesterday";
  if (n < 30) return `${n} days ago`;
  const m = Math.floor(n / 30);
  return m === 1 ? "1 month ago" : `${m} months ago`;
}
