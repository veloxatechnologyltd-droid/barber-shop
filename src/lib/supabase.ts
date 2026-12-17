import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

if (!url || !key) throw new Error("Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local");

export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true },
});

export type Role = "owner" | "cashier" | "barber";
export type PayMethod = "cash" | "momo" | "card";

export type Shop = { id: string; name: string; phone: string | null; location: string | null; paid_until?: string | null; suspended_reason?: string | null };

export type Staff = {
  id: string;
  shop_id: string;
  user_id: string | null;
  name: string;
  phone: string | null;
  role: Role;
  cuts_hair: boolean;
  commission_pct: number;
  invite_expires_at: string | null;
  active: boolean;
};

export type Service = { id: string; shop_id: string; name: string; price: number; active: boolean; sort: number };

export type Customer = {
  id: string;
  shop_id: string;
  name: string | null;
  phone: string | null;
  notes: string | null;
  created_at: string;
  visits: number;
  spent: number;
  last_visit: string | null;
};

export type SaleItem = { name: string; price: number; list_price: number; qty: number };

export type Sale = {
  id: string;
  barber_id: string;
  recorded_by: string;
  customer_id: string | null;
  payment: PayMethod;
  total: number;
  list_total: number;
  note: string | null;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
  sale_items: SaleItem[];
  customers: { name: string | null; phone: string | null } | null;
};

export type Expense = {
  id: string;
  category: string;
  amount: number;
  payment: PayMethod;
  note: string | null;
  spent_on: string;
  recorded_by: string;
  created_at: string;
};

export type Report = {
  role: Role;
  revenue: number;
  sales: number;
  discounts: number;
  cash: number;
  momo: number;
  card: number;
  customers: number;
  expenses: number | null;
  by_barber: { id: string; name: string; revenue: number; sales: number; commission: number }[];
  by_service: { name: string; qty: number; revenue: number }[];
  by_day: { day: string; revenue: number; expenses: number }[];
  by_hour: { hour: number; sales: number }[];
  expense_categories: { category: string; amount: number }[] | null;
};

export const PAY_LABEL: Record<PayMethod, string> = { cash: "Cash", momo: "MoMo", card: "Card" };
export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", cashier: "Cashier", barber: "Barber" };

export function errMsg(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}
