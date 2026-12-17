// Offline-first writes. Sales and expenses go into a queue in localStorage and
// are sent in order. A network failure keeps the job for later; a server
// rejection (e.g. a removed barber) moves it to `failed` so it is not retried
// forever and the user can see it. record_sale is idempotent on the sale id, and
// expense ids are client-generated, so a replay after a lost response is safe.

import { supabase } from "./supabase";

// Each job carries the user who made it. Only that user's session sends it, so on
// a shared phone one person's queued sales are never sent under another login.
export type Job =
  | { id: string; kind: "sale"; payload: Record<string, unknown>; at: string; uid: string }
  | { id: string; kind: "expense"; payload: Record<string, unknown>; at: string; uid: string };

type Failed = Job & { error: string };

const KEY = "barber.outbox";
const FAILED = "barber.outbox.failed";
const listeners = new Set<() => void>();

const read = <T>(k: string): T[] => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "[]");
  } catch {
    return [];
  }
};
const write = (k: string, v: unknown[]) => {
  localStorage.setItem(k, JSON.stringify(v));
  listeners.forEach((l) => l());
};

export const pending = () => read<Job>(KEY);
export const failed = () => read<Failed>(FAILED);
export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const clearFailed = () => write(FAILED, []);

export function isNetworkError(message: string): boolean {
  return /failed to fetch|network|load failed|fetch failed|timeout|offline/i.test(message);
}

async function send(job: Job): Promise<string | null> {
  if (job.kind === "sale") {
    const { error } = await supabase.rpc("record_sale", { p: job.payload });
    return error ? error.message : null;
  }
  const { error } = await supabase.from("expenses").insert(job.payload);
  if (error && error.code === "23505") return null; // already inserted on an earlier try
  return error ? error.message : null;
}

let flushing: Promise<void> | null = null;

export function flush(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    const { data } = await supabase.auth.getSession();
    const uid = data.session?.user.id;
    if (!uid) return;
    while (true) {
      const job = pending().find((j) => j.uid === uid);
      if (!job) break;
      let err: string | null;
      try {
        err = await send(job);
      } catch (e) {
        err = String(e);
      }
      if (err && (isNetworkError(err) || !navigator.onLine)) break; // try later
      const rest = pending().filter((j) => j.id !== job.id);
      write(KEY, rest);
      if (err) write(FAILED, [...failed(), { ...job, error: err }]);
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/** Jobs still waiting that belong to this user. */
export const pendingFor = (uid: string | undefined) => pending().filter((j) => j.uid === uid);

export function enqueue(job: Omit<Job, "at">): Promise<void> {
  write(KEY, [...pending(), { ...job, at: new Date().toISOString() } as Job]);
  return flush();
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flush());
  setInterval(() => void flush(), 30_000);
}

export function retryFailed(): Promise<void> {
  const f = failed();
  write(FAILED, []);
  write(KEY, [...pending(), ...f.map(({ error, ...job }) => job as Job)]);
  return flush();
}
