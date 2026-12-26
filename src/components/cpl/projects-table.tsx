"use client";
// draft-exempt: search / filter / sort controls only (no data entry).

import { useCallback, useMemo, useState } from "react";
import { IndianRupee, Pencil, Search, Trash2, X } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SecondaryButton } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { EmptyState, tableHeadCls } from "@/components/ui/page";
import { formatDate } from "@/lib/utils";
import { allOpt, searchCls, SortTh, STATUS_ORDER, StatusPill, td, useSorted, type Col } from "@/components/cpl/table-kit";
import type { CplProject, CplSubscription } from "@/types";

type Row = CplProject & { sub: string };
const COLS: Col<Row>[] = [
  { key: "name", label: "Project", value: (p) => p.name, textFirst: true },
  { key: "platform", label: "Platform", value: (p) => p.platform, textFirst: true },
  { key: "sub", label: "Subscription", value: (p) => p.sub },
  { key: "activationDate", label: "Activation", value: (p) => p.activationDate },
  { key: "terminationDate", label: "Termination", value: (p) => p.terminationDate },
  { key: "status", label: "Status", value: (p) => STATUS_ORDER[p.status] ?? 9, textFirst: true },
];
const tie = (a: Row, b: Row) => a.name.localeCompare(b.name);
const subText = (s: CplSubscription | undefined) => (s ? `${s.platform} · from ${formatDate(s.activationDate)}` : "");

/** Projects: every project on a subscription, to add, edit and remove; filter and sort. */
export function ProjectsTable({ rows, subs, onEdit, onDelete }: { rows: CplProject[]; subs: CplSubscription[]; onEdit: (p: CplProject) => void; onDelete: (p: CplProject) => void }) {
  const DEF = { q: "", platform: "", status: "Active", sub: "" };   // opens on Active projects
  const [f, setF] = useState(DEF);
  const filtered = JSON.stringify(f) !== JSON.stringify(DEF);
  const list = useMemo<Row[]>(() => {
    const q = f.q.trim().toLowerCase();
    return rows.map((p) => ({ ...p, sub: subs.find((s) => s.id === p.subscriptionId)?.activationDate ?? "" }))
      .filter((p) => (!q || p.name.toLowerCase().includes(q)) && (!f.platform || p.platform === f.platform) && (f.status === "all" || p.status === f.status) && (!f.sub || p.subscriptionId === f.sub));
  }, [rows, subs, f]);
  const { sorted, sort, by } = useSorted(list, COLS, { key: "activationDate", dir: -1 }, useCallback(tie, []));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-full sm:basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search project" aria-label="Search projects" className={searchCls} />
        </label>
        <Select value={f.platform} onChange={(v) => setF({ ...f, platform: v })} ariaLabel="Filter projects by platform" options={allOpt("All platforms", rows.map((p) => p.platform))} />
        <Select value={f.sub} onChange={(v) => setF({ ...f, sub: v })} ariaLabel="Filter by subscription"
          options={[{ value: "", label: "All subscriptions" }, ...subs.map((s) => ({ value: s.id, label: subText(s) }))]} />
        <Select value={f.status} onChange={(v) => setF({ ...f, status: v })} ariaLabel="Filter projects by status"
          options={[{ value: "all", label: "All statuses" }, { value: "Active", label: "Active" }, { value: "Upcoming", label: "Upcoming" }, { value: "Ended", label: "Ended" }]} />
        {filtered && <SecondaryButton onClick={() => setF(DEF)}><X className="h-4 w-4" />Clear filters</SecondaryButton>}
      </div>
      <p className="text-sm text-ink-muted">{sorted.length} project{sorted.length === 1 ? "" : "s"}{sorted.length !== rows.length ? ` of ${rows.length}` : ""}</p>
      {!sorted.length ? <EmptyState icon={IndianRupee} title="No projects match" text="Change or clear the filters." /> : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-sm" aria-label="Projects">
            <thead className={tableHeadCls}><tr>{COLS.map((c) => <SortTh key={c.key} col={c} sort={sort} by={by} />)}<th className="px-3 py-2.5" /></tr></thead>
            <tbody>{sorted.map((p) => (
              <tr key={p.id} className="border-b border-surface-border last:border-0" data-manage={p.name}>
                <td className={`${td} font-medium text-ink`}>{p.name}</td><td className={`${td} text-ink-muted`}>{p.platform}</td>
                <td className={`${td} text-ink-muted`}>{subText(subs.find((s) => s.id === p.subscriptionId))}</td>
                <td className={`${td} text-ink-muted`}>{formatDate(p.activationDate)}</td><td className={`${td} text-ink-muted`}>{formatDate(p.terminationDate)}</td>
                <td className={td}><StatusPill s={p.status} /></td>
                <td className="px-2 py-1.5"><div className="flex justify-end">
                  <button type="button" onClick={() => onEdit(p)} aria-label={`Edit ${p.name}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-ink"><Pencil className="h-4 w-4" /></button>
                  <button type="button" onClick={() => onDelete(p)} aria-label={`Remove ${p.name}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-status-danger"><Trash2 className="h-4 w-4" /></button>
                </div></td>
              </tr>))}</tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
