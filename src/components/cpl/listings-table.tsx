"use client";
// draft-exempt: search / filter / sort controls only (no data entry).

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, IndianRupee, Pencil, Search, Trash2, X } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SecondaryButton } from "@/components/ui/button";
import { DatePicker, Select } from "@/components/ui/pickers";
import { EmptyState, tableHeadCls } from "@/components/ui/page";
import { formatDate } from "@/lib/utils";
import { rupees } from "@/components/cpl/cpl-parts";
import type { CplProject } from "@/types";

type Key = "name" | "platform" | "status" | "activationDate" | "terminationDate" | "cost" | "leads" | "cpl";
const COLS: { key: Key; label: string; right?: boolean }[] = [
  { key: "name", label: "Project" }, { key: "platform", label: "Platform" }, { key: "status", label: "Status" },
  { key: "activationDate", label: "Activation" }, { key: "terminationDate", label: "Termination" },
  { key: "cost", label: "Cost", right: true }, { key: "leads", label: "Leads", right: true }, { key: "cpl", label: "CPL", right: true },
];
const STATUS_ORDER: Record<string, number> = { Active: 0, Upcoming: 1, Ended: 2 };
const td = "whitespace-nowrap px-3 py-2.5";
const num = `${td} text-right tabular-nums`;
const STATUS_CLS: Record<string, string> = { Active: "bg-status-successBg text-status-success", Upcoming: "bg-brand/15 text-ink", Ended: "bg-surface text-ink-faint" };
const all = (label: string, xs: string[]) => [{ value: "", label }, ...Array.from(new Set(xs)).sort().map((x) => ({ value: x, label: x }))];

/** Listings: filter (search, platform, status, activation dates), sort by any column, total at the bottom. */
export function ListingsTable({ rows, onEdit, onDelete }: { rows: CplProject[]; onEdit: (p: CplProject) => void; onDelete: (p: CplProject) => void }) {
  const [f, setF] = useState({ q: "", platform: "", status: "", from: "", to: "" });
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: "activationDate", dir: -1 });
  const filtered = f.q || f.platform || f.status || f.from || f.to;
  const shown = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    const out = rows.filter((p) => (!q || p.name.toLowerCase().includes(q)) && (!f.platform || p.platform === f.platform) && (!f.status || p.status === f.status)
      && (!f.from || p.activationDate >= f.from) && (!f.to || p.activationDate <= f.to));
    const val = (p: CplProject): string | number => sort.key === "status" ? STATUS_ORDER[p.status] ?? 9
      : sort.key === "cpl" ? (p.cpl ?? (sort.dir === 1 ? Infinity : -Infinity)) : (p[sort.key] as string | number);
    return out.sort((a, b) => {
      const x = val(a), y = val(b);
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en", { sensitivity: "base" });
      return c * sort.dir || a.name.localeCompare(b.name);
    });
  }, [rows, f, sort]);
  const cost = shown.reduce((t, p) => t + Number(p.cost), 0), leads = shown.reduce((t, p) => t + p.leads, 0);
  const by = (key: Key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "name" || key === "platform" || key === "status" ? 1 : -1 }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-full sm:basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search project" aria-label="Search listings"
            className="min-h-10 w-full rounded-pill border border-surface-border bg-white py-2 pl-9 pr-3 text-base focus:outline-none focus:ring-2 focus:ring-brand sm:text-sm" />
        </label>
        <Select value={f.platform} onChange={(v) => setF({ ...f, platform: v })} ariaLabel="Filter by platform" options={all("All platforms", rows.map((p) => p.platform))} />
        <Select value={f.status} onChange={(v) => setF({ ...f, status: v })} ariaLabel="Filter by status"
          options={[{ value: "", label: "All statuses" }, { value: "Active", label: "Active" }, { value: "Upcoming", label: "Upcoming" }, { value: "Ended", label: "Ended" }]} />
        <DatePicker value={f.from} onChange={(v) => setF({ ...f, from: v })} ariaLabel="Activation from" placeholder="Activation from" max={f.to || undefined} />
        <DatePicker value={f.to} onChange={(v) => setF({ ...f, to: v })} ariaLabel="Activation to" placeholder="Activation to" min={f.from || undefined} />
        {filtered && <SecondaryButton onClick={() => setF({ q: "", platform: "", status: "", from: "", to: "" })}><X className="h-4 w-4" />Clear filters</SecondaryButton>}
      </div>
      {!shown.length ? <EmptyState icon={IndianRupee} title="No listings match" text="Change or clear the filters." /> : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm" aria-label="Listings">
            <thead className={tableHeadCls}><tr>
              {COLS.map((c) => {
                const on = sort.key === c.key;
                const Icon = !on ? ArrowUpDown : sort.dir === 1 ? ArrowUp : ArrowDown;
                return (
                  <th key={c.key} className={`whitespace-nowrap px-3 py-2.5 ${c.right ? "text-right" : ""}`} aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
                    <button type="button" onClick={() => by(c.key)} className={`inline-flex items-center gap-1 uppercase hover:text-ink ${on ? "text-ink" : ""}`} aria-label={`Sort by ${c.label}`}>
                      {c.label}<Icon className={`h-3.5 w-3.5 ${on ? "" : "opacity-40"}`} />
                    </button>
                  </th>);
              })}
              <th className="px-3 py-2.5" />
            </tr></thead>
            <tbody>{shown.map((p) => (
              <tr key={p.id} className="border-b border-surface-border" data-project={p.name}>
                <td className={`${td} font-medium text-ink`}>{p.name}</td><td className={`${td} text-ink-muted`}>{p.platform}</td>
                <td className={td}><span className={`rounded-pill px-2 py-0.5 text-xs font-medium ${STATUS_CLS[p.status] ?? ""}`}>{p.status}</span></td>
                <td className={`${td} text-ink-muted`} data-activation>{formatDate(p.activationDate)}</td><td className={`${td} text-ink-muted`} data-termination>{formatDate(p.terminationDate)}</td>
                <td className={num}>{rupees(p.cost)}</td><td className={num} data-leads>{p.leads}</td><td className={`${num} font-semibold text-ink`} data-cpl>{rupees(p.cpl)}</td>
                <td className="px-2 py-1.5"><div className="flex">
                  <button type="button" onClick={() => onEdit(p)} aria-label={`Edit ${p.name}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-ink"><Pencil className="h-4 w-4" /></button>
                  <button type="button" onClick={() => onDelete(p)} aria-label={`Remove ${p.name}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-status-danger"><Trash2 className="h-4 w-4" /></button>
                </div></td>
              </tr>))}</tbody>
            <tfoot>
              <tr className="border-t-2 border-surface-border bg-surface font-semibold text-ink" data-total>
                <td className={td} colSpan={5}>Total · {shown.length} listing{shown.length === 1 ? "" : "s"}{filtered ? " (filtered)" : ""}</td>
                <td className={num} data-total-cost>{rupees(Math.round(cost * 100) / 100)}</td>
                <td className={num} data-total-leads>{leads}</td>
                <td className={num} data-total-cpl>{rupees(leads ? Math.round((cost / leads) * 100) / 100 : null)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
          <p className="border-t border-surface-border px-3 py-2 text-xs text-ink-faint">Cost = subscription cost ÷ projects in the package. Leads = CRM leads with this source and project between its dates. Total CPL = total cost ÷ total leads.</p>
        </Card>
      )}
    </div>
  );
}
