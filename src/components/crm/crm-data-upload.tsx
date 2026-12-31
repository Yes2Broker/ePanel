"use client";

import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { SecondaryButton } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { CrmResult } from "@/components/performance/crm-panel";
import type { CrmMatch } from "@/types";
import type { CrmDataOut } from "./crm-data-worker";

/**
 * "Upload CRM data": one upload of the CRM Lead Tracking Report updates both Performance (Admin)
 * and Cost Per Lead (that permission). The file is read in a Web Worker (crm-data-worker.ts); only
 * counts go to the database (crm_upload, cpl_upload). Each part is saved only for someone allowed.
 */
export function CrmDataUploadButton({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const { user, permissions } = useSession();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ perf: CrmMatch | null; cplNote: string | null } | null>(null);
  const canPerf = user?.role === "Admin";
  const canCpl = !!permissions?.cpl || user?.role === "Admin";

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
      setBusy("Saving…");
      const problems: string[] = [];
      let perf: CrmMatch | null = null, cplNote: string | null = null;
      if (canPerf) {
        if (!out.perf?.total) problems.push("Performance: no \"Owner Name\" / \"Status Name\" columns, so it wasn't updated.");
        else try { perf = await api.crmUpload(out.perf.rows, out.perf.total); } catch (e) { problems.push(`Performance: ${errorMessage(e)}`); }
      }
      if (canCpl) {
        if (!out.cpl?.total) problems.push("Cost Per Lead: no \"Source Name\" column, so it wasn't updated.");
        else try {
          await api.cplUpload(out.cpl.rows, out.cpl.total, out.cpl.dated);
          const missing = [!out.cpl.hasProject && "Project", !out.cpl.dated && "Created Date"].filter(Boolean).join(" or ");
          cplNote = `Cost Per Lead: ${out.cpl.total.toLocaleString("en-IN")} leads updated.${missing ? ` No ${missing} column, so leads aren't split by it.` : ""}`;
        } catch (e) { problems.push(`Cost Per Lead: ${errorMessage(e)}`); }
      }
      problems.forEach((p) => toast(p, "error"));
      if (perf) setResult({ perf, cplNote });
      else if (cplNote) toast(cplNote);
      if (perf || cplNote) onDone();
    } catch (e) { toast(errorMessage(e), "error"); }
    finally { worker.terminate(); setBusy(null); if (input.current) input.current.value = ""; }
  };
  return (
    <>
      {/* draft-exempt: file picker */}
      <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" aria-label="CRM data file" onChange={(e) => pick(e.target.files?.[0])} />
      <SecondaryButton onClick={() => input.current?.click()} disabled={!!busy} title={canPerf && canCpl ? "Updates Performance and Cost Per Lead" : undefined}>
        <Upload className="h-4 w-4" />{busy ?? "Upload CRM data"}
      </SecondaryButton>
      {result?.perf && <CrmResult result={result.perf} note={result.cplNote} onClose={() => setResult(null)} />}
    </>
  );
}
