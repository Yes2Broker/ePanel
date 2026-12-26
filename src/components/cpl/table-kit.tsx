"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

export type Col<T> = { key: string; label: string; right?: boolean; value: (r: T) => string | number | null; textFirst?: boolean };

/** Rows sorted by a clicked column (text A-Z first, numbers / dates high first; empty values last). */
export function useSorted<T>(rows: T[], cols: Col<T>[], first: { key: string; dir: 1 | -1 }, tie: (a: T, b: T) => number) {
  const [sort, setSort] = useState(first);
  const sorted = useMemo(() => {
    const col = cols.find((c) => c.key === sort.key) ?? cols[0];
    return [...rows].sort((a, b) => {
      const x = col.value(a), y = col.value(b);
      if (x == null || y == null) return x == null && y == null ? tie(a, b) : x == null ? 1 : -1;
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { sensitivity: "base", numeric: true });
      return c * sort.dir || tie(a, b);
    });
  }, [rows, cols, sort, tie]);
  const by = (key: string) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: cols.find((c) => c.key === key)?.textFirst ? 1 : -1 }));
  return { sorted, sort, by };
}

export function SortTh<T>({ col, sort, by }: { col: Col<T>; sort: { key: string; dir: 1 | -1 }; by: (k: string) => void }) {
  const on = sort.key === col.key;
  const Icon = !on ? ArrowUpDown : sort.dir === 1 ? ArrowUp : ArrowDown;
  return (
    <th className={`whitespace-nowrap px-3 py-2.5 ${col.right ? "text-right" : ""}`} aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => by(col.key)} className={`inline-flex items-center gap-1 uppercase hover:text-ink ${on ? "text-ink" : ""}`} aria-label={`Sort by ${col.label}`}>
        {col.label}<Icon className={`h-3.5 w-3.5 ${on ? "" : "opacity-40"}`} />
      </button>
    </th>
  );
}

export const STATUS_CLS: Record<string, string> = {
  Active: "bg-status-successBg text-status-success", Upcoming: "bg-brand/15 text-ink", Ended: "bg-surface text-ink-faint", Expired: "bg-surface text-ink-faint",
};
export const StatusPill = ({ s }: { s: string }) => <span className={`rounded-pill px-2 py-0.5 text-xs font-medium ${STATUS_CLS[s] ?? ""}`}>{s}</span>;
export const STATUS_ORDER: Record<string, number> = { Active: 0, Upcoming: 1, Ended: 2, Expired: 2 };
export const td = "whitespace-nowrap px-3 py-2.5";
export const num = `${td} text-right tabular-nums`;
export const allOpt = (label: string, xs: string[]) => [{ value: "", label }, ...Array.from(new Set(xs)).sort().map((x) => ({ value: x, label: x }))];
export const searchCls = "min-h-10 w-full rounded-pill border border-surface-border bg-white py-2 pl-9 pr-3 text-base focus:outline-none focus:ring-2 focus:ring-brand sm:text-sm";

/** Saves text as a file (CSV gets a BOM so Excel reads ₹ and accents). */
export function saveFile(name: string, text: string, type = "text/csv;charset=utf-8") {
  const blob = new Blob([type.startsWith("text/csv") ? "\uFEFF" + text : text], { type });
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const csvCell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\n");
