// Session + current shop context. Staff list and price list are cached in
// localStorage so the sale screen still works when the network is down.

import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Role, Service, Shop, Staff, supabase } from "./lib/supabase";

type Membership = Staff & { shops: Shop };

type Ctx = {
  session: Session | null;
  loading: boolean;
  /** Set when the shop could not be loaded (not just "user has no shop"). */
  loadError: string | null;
  memberships: Membership[];
  shop: Shop | null;
  me: Staff | null;
  role: Role | null;
  staff: Staff[];
  services: Service[];
  selectShop: (id: string) => void;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthCtx = createContext<Ctx | null>(null);
export const useAuth = () => {
  const c = useContext(AuthCtx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
};

const SHOP_KEY = "barber.shop";
// Explicit columns: invite codes are not readable from the table (see 0003).
const STAFF_COLS = "id, shop_id, user_id, name, phone, role, cuts_hair, commission_pct, active, invite_expires_at";
const cacheKey = (shopId: string) => `barber.cache.${shopId}`;

function readCache(shopId: string): { staff: Staff[]; services: Service[]; memberships?: Membership[] } | null {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(shopId)) ?? "null");
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [shopId, setShopId] = useState<string | null>(() => localStorage.getItem(SHOP_KEY));
  const [staff, setStaff] = useState<Staff[]>([]);
  const [services, setServices] = useState<Service[]>([]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const uid = session?.user.id;

  const refresh = useCallback(async () => {
    if (!uid) return;
    const { data, error } = await supabase
      .from("staff")
      .select(`${STAFF_COLS}, shops(*)`)
      .eq("user_id", uid)
      .eq("active", true);
    if (error) {
      // Offline: fall back to the last known shop.
      const id = localStorage.getItem(SHOP_KEY);
      const c = id ? readCache(id) : null;
      if (c?.memberships) {
        setMemberships(c.memberships);
        setStaff(c.staff);
        setServices(c.services);
      } else {
        setLoadError(error.message);
      }
      setLoading(false);
      return;
    }
    setLoadError(null);
    const ms = (data ?? []) as unknown as Membership[]; // shops(*) is a to-one join
    setMemberships(ms);
    const current = ms.find((m) => m.shop_id === localStorage.getItem(SHOP_KEY)) ?? ms[0];
    if (!current) {
      setLoading(false);
      return;
    }
    setShopId(current.shop_id);
    localStorage.setItem(SHOP_KEY, current.shop_id);
    const [st, sv] = await Promise.all([
      supabase.from("staff").select(STAFF_COLS).eq("shop_id", current.shop_id).order("created_at"),
      supabase.from("services").select("*").eq("shop_id", current.shop_id).order("sort").order("name"),
    ]);
    const staffRows = (st.data ?? []) as Staff[];
    const serviceRows = (sv.data ?? []) as Service[];
    setStaff(staffRows);
    setServices(serviceRows);
    localStorage.setItem(cacheKey(current.shop_id), JSON.stringify({ staff: staffRows, services: serviceRows, memberships: ms }));
    setLoading(false);
  }, [uid]);

  useEffect(() => {
    if (uid) {
      setLoading(true);
      void refresh();
    }
  }, [uid, refresh]);

  const current = memberships.find((m) => m.shop_id === shopId) ?? null;

  const value: Ctx = {
    session,
    loading,
    loadError,
    memberships,
    shop: current?.shops ?? null,
    me: current,
    role: current?.role ?? null,
    staff,
    services,
    selectShop: (id) => {
      localStorage.setItem(SHOP_KEY, id);
      setShopId(id);
      void refresh();
    },
    refresh,
    signOut: async () => {
      await supabase.auth.signOut();
      localStorage.removeItem(SHOP_KEY);
      setMemberships([]);
      setStaff([]);
      setServices([]);
    },
  };

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
