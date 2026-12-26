"use client";
// draft-exempt: search / filter / sort controls only (no data entry).

import { useCallback, useMemo, useRef, useState } from "react";
import { Download, FileSpreadsheet, IndianRupee, Search, X } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SecondaryButton } from "@/components/ui/button";
import { DatePicker, Select } from "@/components/ui/pickers";
import { EmptyState, tableHeadCls } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { formatDate, todayISO } from "@/lib/utils";
import { rupees } from "@/components/cpl/cpl-parts";
import { allOpt, num, saveFile, searchCls, SortTh, STATUS_ORDER, StatusPill, td, toCsv, useSorted, type Col } from "@/components/cpl/table-kit";
import type { CplProject } from "@/types";

type Row = CplProject & { shownLeads: number; shownCpl: number | null };
const COLS: Col<Row>[] = [
  { key: "name", label: "Project", value: (p) => p.name, textFirst: true },
  { key: "platform", label: "Platform", value: (p) => p.platform, textFirst: true },
  { key: "status", label: "Status", value: (p) => STATUS_ORDER[p.status] ?? 9, textFirst: true },
  { key: "activationDate", label: "Activation", value: (p) => p.activationDate },
  { key: "terminationDate", label: "Termination", value: (p) => p.terminationDate },
  { key: "cost", label: "Cost", right: true, value: (p) => Number(p.cost) },
  { key: "leads", label: "Leads", right: true, value: (p) => p.shownLeads },
  { key: "cpl", label: "CPL", right: true, value: (p) => p.shownCpl },
];
const round2 = (n: number) => Math.round(n * 100) / 100;
const tie = (a: Row, b: Row) => a.name.localeCompare(b.name);

/**
 * Listings (view only): search, platform, status, and "lead created" dates. With lead dates set,
 * Leads / CPL count only the leads created in that period (still inside each listing's dates).
 * Total row at the bottom; Excel-friendly CSV and an image of the table.
 */
export function ListingsTable({ rows }: { rows: CplProject[] }) {
  const toast = useToast();
  const DEF = { q: "", platform: "", status: "Active", from: "", to: "" };   // opens on Active listings
  const [f, setF] = useState(DEF);
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const period = !!(f.from || f.to);
  const filtered = f.q || f.platform || f.status !== "all" || period;
  const withLeads = useMemo<Row[]>(() => {
    const q = f.q.trim().toLowerCase();
    return rows.filter((p) => (!q || p.name.toLowerCase().includes(q)) && (!f.platform || p.platform === f.platform) && (f.status === "all" || p.status === f.status)
        // With a lead-created period, only listings that ran during it (overlapping dates).
        && (!f.to || p.activationDate <= f.to) && (!f.from || p.terminationDate >= f.from))
      .map((p) => {
        const n = !period ? p.leads
          : p.undated + Object.entries(p.byDate ?? {}).reduce((t, [d, c]) => t + ((!f.from || d >= f.from) && (!f.to || d <= f.to) ? c : 0), 0);
        return { ...p, shownLeads: n, shownCpl: n ? round2(Number(p.cost) / n) : null };
      });
  }, [rows, f, period]);
  const { sorted, sort, by } = useSorted(withLeads, COLS, { key: "activationDate", dir: -1 }, useCallback(tie, []));
  const cost = sorted.reduce((t, p) => t + Number(p.cost), 0), leads = sorted.reduce((t, p) => t + p.shownLeads, 0);
  const totalCpl = leads ? round2(cost / leads) : null;
  const periodText = period ? `Leads created ${f.from ? formatDate(f.from) : "start"} to ${f.to ? formatDate(f.to) : "today"}` : "All leads";
  const fileBase = `Y2B_CPL_Listings_${period ? `${f.from || "start"}_to_${f.to || todayISO()}` : todayISO()}`;

  const exportCsv = () => {
    saveFile(`${fileBase}.csv`, toCsv([
      ["Project", "Platform", "Status", "Activation", "Termination", "Cost", period ? "Leads (period)" : "Leads", "CPL"],
      ...sorted.map((p) => [p.name, p.platform, p.status, p.activationDate, p.terminationDate, Number(p.cost), p.shownLeads, p.shownCpl ?? ""]),
      ["Total", `${sorted.length} listings`, "", "", "", round2(cost), leads, totalCpl ?? ""],
      [], [periodText],
    ]));
  };
  const exportImage = async () => {
    if (!ref.current) return;
    setBusy(true);
    try {
      const { toBlob } = await import("html-to-image");
      const blob = await toBlob(ref.current, { pixelRatio: 2, backgroundColor: "#ffffff", cacheBust: true });
      if (!blob) throw new Error();
      const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `${fileBase}.png`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { toast("Couldn't make the image.", "error"); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-full sm:basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search project" aria-label="Search listings" className={searchCls} />
        </label>
        <Select value={f.platform} onChange={(v) => setF({ ...f, platform: v })} ariaLabel="Filter by platform" options={allOpt("All platforms", rows.map((p) => p.platform))} />
        <Select value={f.status} onChange={(v) => setF({ ...f, status: v })} ariaLabel="Filter by status"
          options={[{ value: "all", label: "All statuses" }, { value: "Active", label: "Active" }, { value: "Upcoming", label: "Upcoming" }, { value: "Ended", label: "Ended" }]} />
        <DatePicker value={f.from} onChange={(v) => setF({ ...f, from: v })} ariaLabel="Lead created from" placeholder="Lead created from" max={f.to || undefined} />
        <DatePicker value={f.to} onChange={(v) => setF({ ...f, to: v })} ariaLabel="Lead created to" placeholder="Lead created to" min={f.from || undefined} />
        {JSON.stringify(f) !== JSON.stringify(DEF) && <SecondaryButton onClick={() => setF(DEF)}><X className="h-4 w-4" />Clear filters</SecondaryButton>}
        <div className="ml-auto flex gap-2">
          <SecondaryButton onClick={exportCsv} disabled={!sorted.length}><FileSpreadsheet className="h-4 w-4" />CSV</SecondaryButton>
          <SecondaryButton onClick={exportImage} disabled={!sorted.length || busy}><Download className="h-4 w-4" />{busy ? "Making…" : "Image"}</SecondaryButton>
        </div>
      </div>
      {!sorted.length ? <EmptyState icon={IndianRupee} title="No listings match" text="Change or clear the filters." /> : (
        <Card className="overflow-x-auto">
          <div ref={ref} className="bg-white">
            <p className="px-3 pt-3 text-sm font-semibold text-ink" data-period>Cost Per Lead · Listings <span className="font-normal text-ink-muted">· {periodText}</span></p>
            <table className="mt-2 w-full text-left text-sm" aria-label="Listings">
              <thead className={tableHeadCls}><tr>{COLS.map((c) => <SortTh key={c.key} col={c} sort={sort} by={by} />)}</tr></thead>
              <tbody>{sorted.map((p) => (
                <tr key={p.id} className="border-b border-surface-border" data-project={p.name}>
                  <td className={`${td} font-medium text-ink`}>{p.name}</td><td className={`${td} text-ink-muted`}>{p.platform}</td>
                  <td className={td}><StatusPill s={p.status} /></td>
                  <td className={`${td} text-ink-muted`} data-activation>{formatDate(p.activationDate)}</td><td className={`${td} text-ink-muted`} data-termination>{formatDate(p.terminationDate)}</td>
                  <td className={num}>{rupees(p.cost)}</td><td className={num} data-leads>{p.shownLeads}</td><td className={`${num} font-semibold text-ink`} data-cpl>{rupees(p.shownCpl)}</td>
                </tr>))}</tbody>
              <tfoot>
                <tr className="border-t-2 border-surface-border bg-surface font-semibold text-ink" data-total>
                  <td className={td} colSpan={5}>Total · {sorted.length} listing{sorted.length === 1 ? "" : "s"}{filtered ? " (filtered)" : ""}</td>
                  <td className={num} data-total-cost>{rupees(round2(cost))}</td>
                  <td className={num} data-total-leads>{leads}</td>
                  <td className={num} data-total-cpl>{rupees(totalCpl)}</td>
                </tr>
              </tfoot>
            </table>
            <p className="border-t border-surface-border px-3 py-2 text-xs text-ink-faint">Cost = subscription cost ÷ projects in the package. Leads = CRM leads with this source and project between its dates{period ? ", created in the chosen period" : ""}. Total CPL = total cost ÷ total leads.</p>
          </div>
        </Card>
      )}
    </div>
  );
}
