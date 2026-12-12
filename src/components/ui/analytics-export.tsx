"use client";
// draft-exempt: ticks for a download; nothing is typed or saved.

import { useEffect, useState } from "react";
import { Download, FileDown } from "lucide-react";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { CheckRow } from "@/components/ui/checkbox";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api";
import { todayISO } from "@/lib/utils";

export interface AnalyticsData<R = string[]> { rows: R[]; filter: { id: string; label: string }[] }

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
 * checkbox per group / person (all ticked, plus "Select all") and "Download CSV".
 * load(list): list = the ticked ids, or null when everything is ticked (= all rows).
 * File: <prefix>_<all | the one name | selected>_<YYYY-MM-DD>.csv.
 */
export function AnalyticsExportButton<R = string[]>({ filterLabel, head, filePrefix, load, mapRow, extra, writeFile, downloadLabel = "Download CSV" }: {
  filterLabel: string; head?: string[]; filePrefix: string; load: (list: string[] | null, extra?: string[]) => Promise<AnalyticsData<R>>;
  /** Write the file yourself (e.g. an .xlsx) instead of the CSV. */ writeFile?: (rows: R[]) => void | Promise<void>;
  /** The popup's download button. */ downloadLabel?: string;
  /** A second checkbox group (e.g. Status), ticked as `defaults` each time the popup opens; its ticks go to load(). */
  extra?: { label: string; options: { id: string; label: string }[]; defaults: string[] };
  /** Optional per-row change before writing the CSV (e.g. date format). */ mapRow?: (r: R) => unknown[];
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<AnalyticsData<R>["filter"] | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [extraTicked, setExtraTicked] = useState<string[]>(extra?.defaults ?? []);
  useEffect(() => {
    if (!open) return;
    // (extra ticks reset below each time the popup opens)
    setChoices(null); setTicked([]); setExtraTicked(extra?.defaults ?? []);
    load(null, extra ? extra.options.map((o) => o.id) : undefined).then((d) => { setChoices(d.filter); setTicked(d.filter.map((c) => c.id)); }).catch((e) => { toast(errorMessage(e), "error"); setChoices([]); });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = !!choices && ticked.length === choices.length;
  const toggle = (id: string, on: boolean) => setTicked((t) => (on ? [...t, id] : t.filter((x) => x !== id)));
  const download = async () => {
    if (!choices || !ticked.length || (extra && !extraTicked.length)) return;
    setBusy(true);
    try {
      const d = await load(all ? null : ticked, extra ? extraTicked : undefined);
      const tag = all ? "all" : ticked.length === 1 ? slug(choices.find((c) => c.id === ticked[0])?.label ?? ticked[0]) : "selected";
      if (writeFile) await writeFile(d.rows);
      else downloadCsv(`${filePrefix}_${tag}_${todayISO()}.csv`, head ?? [], mapRow ? d.rows.map(mapRow) : (d.rows as unknown as unknown[][]));
      toast(`${d.rows.length} row${d.rows.length === 1 ? "" : "s"} exported.`); setOpen(false);
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  return (
    <>
      <SecondaryButton onClick={() => { setChoices(null); setTicked([]); setOpen(true); }}><FileDown className="h-4 w-4" />Export for Analytics</SecondaryButton>
      <Modal open={open} onClose={() => setOpen(false)} title="Export for Analytics" size="sm"
        footer={<div className="flex items-center justify-end gap-2">
          {choices && (!ticked.length || (extra && !extraTicked.length)) && <span className="mr-auto text-xs text-status-danger">Tick at least one{extra && !extraTicked.length ? ` ${extra.label.toLowerCase()}` : ""}.</span>}
          <SecondaryButton onClick={() => setOpen(false)}>Cancel</SecondaryButton>
          <PrimaryButton onClick={download} disabled={busy || !choices || !ticked.length || (!!extra && !extraTicked.length)}><Download className="h-4 w-4" />{busy ? "Preparing…" : downloadLabel}</PrimaryButton>
        </div>}>
        <div className="space-y-2">
          {extra && (
            <div className="mb-3 space-y-1.5" role="group" aria-label={extra.label}>
              <span className="block text-xs font-medium text-ink-muted">{extra.label}</span>
              {extra.options.map((o) => (
                <CheckRow key={o.id} checked={extraTicked.includes(o.id)} label={o.label}
                  onChange={(v) => setExtraTicked((t) => (v ? [...t, o.id] : t.filter((x) => x !== o.id)))} />
              ))}
            </div>
          )}
          <span className="block text-xs font-medium text-ink-muted">{filterLabel}</span>
          {!choices ? <p className="text-sm text-ink-faint">Loading…</p> : (
            <>
              <CheckRow checked={all} onChange={(v) => setTicked(v ? choices.map((c) => c.id) : [])} label={<span className="font-medium">Select all</span>} note={`${ticked.length} of ${choices.length}`} />
              <div className="max-h-72 space-y-1.5 overflow-y-auto pl-3" role="group" aria-label={filterLabel}>
                {choices.map((c) => <CheckRow key={c.id} checked={ticked.includes(c.id)} onChange={(v) => toggle(c.id, v)} label={c.label} />)}
              </div>
            </>
          )}
          <p className="text-xs text-ink-faint">Every row (all dates, oldest first) with full mobile numbers.</p>
        </div>
      </Modal>
    </>
  );
}
