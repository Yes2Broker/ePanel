"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { ListItem, ListKind, ListOptions } from "@/types";

/** Lists (supabase/lists.sql) for the pickers: loaded once per tab, refreshed after a Lists change. */
let cache: ListOptions | null = null;
let loading: Promise<void> | null = null;
const subs = new Set<(o: ListOptions | null) => void>();

function load(force = false) {
  if (loading && !force) return loading;
  loading = api.listOptions().then((o) => { cache = o; subs.forEach((f) => f(o)); }).catch(() => { loading = null; });
  return loading;
}
export function refreshListOptions() { if (cache || loading) void load(true); }
export function clearListOptions() { cache = null; loading = null; }

export function useListOptions() {
  const [o, setO] = useState<ListOptions | null>(cache);
  useEffect(() => { subs.add(setO); if (!cache) void load(); else setO(cache); return () => { subs.delete(setO); }; }, []);
  return o;
}

/** Active items, plus the one already picked (so an old record still shows an inactive value). */
export function pickable(o: ListOptions | null, kind: ListKind, keep: (string | null | undefined)[] = []): ListItem[] {
  return (o?.[kind] ?? []).filter((i) => i.active || keep.includes(i.id));
}
export const listName = (o: ListOptions | null, kind: ListKind, id: string | null | undefined) => (id ? o?.[kind].find((i) => i.id === id)?.name ?? "" : "");

export const NOT_IN_LIST_NOTE = "Not in the list? Ask HR/Admin to add it.";
