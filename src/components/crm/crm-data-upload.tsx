"use client";

import { useRef, useState } from "react";
import { Database, Upload } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SecondaryButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { CrmResult, crmWhen } from "@/components/performance/crm-panel";
import type { CrmMatch } from "@/types";
import type { CrmDataOut } from "./crm-data-worker";

/**
 * Lists page (Admin): "Upload CRM data". One upload of the CRM Lead Tracking Report replaces the
 * lead counts of Performance and Cost Per Lead together (crm_data_upload: the old data is deleted
 * and the new saved in one go; if anything fails, nothing changes). The file is read in a Web
 * Worker (crm-data-worker.ts); only counts go to the database, never names, phones or emails.
 */
export function CrmDataCard() {
  const toast = useToast();
  const info = useApi(() => api.crmDataInfo(), []);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ perf: CrmMatch; note: string } | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return toast("Upload the CRM report as .xlsx or .csv.", "error");
    setBusy("Reading the file…");
    const worker = new Worker(new URL("./crm-data-worker.ts", import.meta.url));
    try {
      const buf = await file.arrayBuffer();
      const out = await new Promise<CrmDataOut>((resolve) => {
        worker.onmessage = (e) => resolve(e.data);
        worker.onerror = () => resolve({ ok: false, error: "Couldn't read the file." });
        worker.postMessage({ name: file.name, buf }, [buf]);
      });
      if (!out.ok) throw new Error(out.error);
      if (!out.perf?.total) throw new Error("No \"Owner Name\" / \"Status Name\" columns. Upload the CRM Lead Tracking Report.");
      if (!out.cpl?.total) throw new Error("No \"Source Name\" column. Upload the CRM Lead Tracking Report.");
      setBusy("Saving…");
      const r = await api.crmDataUpload(out.perf.rows, out.perf.total, out.cpl.rows, out.cpl.total, out.cpl.dated);
      const missing = [!out.cpl.hasProject && "Project", !out.cpl.dated && "Created Date"].filter(Boolean).join(" or ");
      setResult({ perf: r, note: `Cost Per Lead: ${out.cpl.total.toLocaleString("en-IN")} leads.${missing ? ` No ${missing} column, so leads aren't split by it.` : ""} The old data was replaced.` });
      info.reload();
    } catch (e) { toast(errorMessage(e), "error"); }
    finally { worker.terminate(); setBusy(null); if (input.current) input.current.value = ""; }
  };

  const d = info.data;
  const line = (label: string, x: { at: string; total: number; by: string | null } | null) => (
    <p className="text-sm text-ink-muted"><span className="font-medium text-ink">{label}:</span>{" "}
      {x ? <>{x.total.toLocaleString("en-IN")} leads · {crmWhen(x.at)}{x.by ? ` by ${x.by}` : ""}</> : "not uploaded yet"}</p>
  );
  return (
    <section aria-label="CRM data" data-crm-card><Card className="flex flex-wrap items-center gap-3 p-4">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand"><Database className="h-5 w-5" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">CRM data</p>
        <p className="text-xs text-ink-faint">Upload the CRM Lead Tracking Report. Each upload replaces the old data for Performance and Cost Per Lead.</p>
        {info.error ? <p className="mt-1 text-sm text-status-danger">{info.error}</p> : !d ? <Skeleton className="mt-1 h-10 w-64" /> : (
          <div className="mt-1" data-crm-info>{line("Performance", d.perf)}{line("Cost Per Lead", d.cpl)}</div>
        )}
      </div>
      {/* draft-exempt: file picker */}
      <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" aria-label="CRM data file" onChange={(e) => pick(e.target.files?.[0])} />
      <SecondaryButton onClick={() => input.current?.click()} disabled={!!busy}><Upload className="h-4 w-4" />{busy ?? "Upload CRM data"}</SecondaryButton>
      {result && <CrmResult result={result.perf} note={result.note} onClose={() => setResult(null)} />}
    </Card></section>
  );
}
