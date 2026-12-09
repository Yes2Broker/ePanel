"use client";
// draft-exempt: a filter choice for a download; nothing is typed or saved.

import { useEffect, useState } from "react";
import { Download, FileDown } from "lucide-react";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/pickers";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import { todayISO } from "@/lib/utils";

export interface AnalyticsData { rows: string[][]; filter: { id: string; label: string }[] }

/** A CSV cell: quoted when it holds a comma, quote or line break. */
export const csvCell = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** Save a UTF-8 CSV (CRLF lines, no BOM, so the first header is exactly as given). */
export function downloadCsv(fileName: string, head: string[], rows: unknown[][]) {
  const text = [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = fileName; a.click(); URL.revokeObjectURL(a.href);
}
const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "") || "x";

/**
 * "Export for Analytics" (Admin only; the database checks it too): a button, then a popup with one
 * filter ("All" by default) and "Download CSV". File: <prefix>_<all or filter>_<YYYY-MM-DD>.csv.
 */
export function AnalyticsExportButton({ filterLabel, allLabel, head, filePrefix, load }: {
  filterLabel: string; allLabel: string; head: string[]; filePrefix: string; load: (filter: string | null) => Promise<AnalyticsData>;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<AnalyticsData["filter"] | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setPick(""); setChoices(null);
    load(null).then((d) => setChoices(d.filter)).catch((e) => { toast(errorMessage(e), "error"); setChoices([]); });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const download = async () => {
    setBusy(true);
    try {
      const d = await load(pick || null);
      const label = pick ? choices?.find((c) => c.id === pick)?.label ?? pick : "all";
      downloadCsv(`${filePrefix}_${pick ? slug(label) : "all"}_${todayISO()}.csv`, head, d.rows);
      toast(`${d.rows.length} row${d.rows.length === 1 ? "" : "s"} exported.`); setOpen(false);
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  return (
    <>
      <SecondaryButton onClick={() => setOpen(true)}><FileDown className="h-4 w-4" />Export for Analytics</SecondaryButton>
      <Modal open={open} onClose={() => setOpen(false)} title="Export for Analytics" size="sm"
        footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={() => setOpen(false)}>Cancel</SecondaryButton><PrimaryButton onClick={download} disabled={busy || !choices}><Download className="h-4 w-4" />{busy ? "Preparing…" : "Download CSV"}</PrimaryButton></div>}>
        <div className="space-y-3">
          <span className="block text-xs font-medium text-ink-muted">{filterLabel}</span>
          <Select variant="field" className="w-full" value={pick} onChange={setPick} ariaLabel={`Export ${filterLabel.toLowerCase()}`} autoSingle={false}
            options={[{ value: "", label: allLabel }, ...(choices ?? []).map((c) => ({ value: c.id, label: c.label }))]} />
          <p className="text-xs text-ink-faint">Every row (all dates, oldest first) with full mobile numbers.</p>
        </div>
      </Modal>
    </>
  );
}
