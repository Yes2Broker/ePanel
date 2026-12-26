"use client";
// draft-exempt: file picker and a type switch; nothing typed to keep.

import { useRef, useState } from "react";
import { Download, FileUp } from "lucide-react";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { saveFile } from "@/components/cpl/table-kit";

type Kind = "subscriptions" | "projects";
/** Columns per import: [field sent to cpl_import, CSV header, other accepted headers]. */
const FIELDS: Record<Kind, { field: string; head: string; also: string[]; required?: boolean }[]> = {
  subscriptions: [
    { field: "platform", head: "Platform", also: ["source", "source name"], required: true },
    { field: "cost", head: "Subscription cost", also: ["cost"], required: true },
    { field: "projects", head: "Projects in package", also: ["number of projects in package", "projects", "no of projects"], required: true },
    { field: "validityDays", head: "Project validity (days)", also: ["validity of project (days)", "project validity", "validity days"], required: true },
    { field: "activationDate", head: "Activation date", also: ["subscription activation date", "start date"], required: true },
    { field: "validityMonths", head: "Validity (months)", also: ["validity period (months)", "months", "validity period"], required: true },
  ],
  projects: [
    { field: "project", head: "Project", also: ["project name", "name"], required: true },
    { field: "platform", head: "Platform", also: ["source", "source name"], required: true },
    { field: "activationDate", head: "Activation date", also: ["activation", "start date", "start"] },
    { field: "terminationDate", head: "End date", also: ["termination date", "termination", "end"] },
    { field: "subscriptionDate", head: "Subscription start", also: ["subscription activation date", "subscription date"] },
  ],
};
const SAMPLE: Record<Kind, string> = {
  subscriptions: "Platform,Subscription cost,Projects in package,Project validity (days),Activation date,Validity (months)\nHousing,160500,60,30,08-12-2026,6\n99 Acres,90000,20,30,01-01-2027,12\n",
  projects: "Project,Platform,Activation date,End date,Subscription start\nTilak Prime,Housing,08-12-2026,,\nDev Pinnacle,Housing,08-12-2026,20-12-2026,\n",
};
const NOTE: Record<Kind, string> = {
  subscriptions: "Platform = a Source in Lists. Dates as DD-MM-YYYY.",
  projects: "Project as written in the CRM; Platform = a Source in Lists. Activation date empty = today. End date empty = the subscription's project validity. Subscription start only when the platform has two subscriptions running on that date.",
};
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const pad = (n: number) => String(n).padStart(2, "0");

/** A date cell (Excel number or text, day first) as yyyy-mm-dd; "" when empty; null when unreadable. */
function toIso(v: unknown, parseCode: (n: number) => { y: number; m: number; d: number } | null): string | null {
  if (v == null || String(v).trim() === "") return "";
  if (typeof v === "number") { const p = parseCode(v); return p ? `${p.y}-${pad(p.m)}-${pad(p.d)}` : null; }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m && +m[2] <= 12 && +m[1] <= 31) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  return null;
}

/** The CRM project name sharing the most words with `name` (for "did you mean"). */
function closest(name: string, crm: string[]) {
  const words = (t: string) => t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && w !== "the");
  const mine = new Set(words(name));
  let best = "", score = 0;
  for (const c of crm) { const n = words(c).filter((w) => mine.has(w)).length; if (n > score) { score = n; best = c; } }
  return best;
}

export function CplImportButton({ onDone, crmProjects }: { onDone: () => void; crmProjects: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SecondaryButton onClick={() => setOpen(true)}><FileUp className="h-4 w-4" />Import</SecondaryButton>
      {open && <ImportModal crmProjects={crmProjects} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone(); }} />}
    </>
  );
}

function ImportModal({ onClose, onDone, crmProjects }: { onClose: () => void; onDone: () => void; crmProjects: string[] }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind>("subscriptions");
  const [file, setFile] = useState("");
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const fields = FIELDS[kind];
  // Project names the CRM upload doesn't have (they'd get 0 leads): warn, with the closest CRM name.
  const crmKeys = new Set(crmProjects.map(key));
  const unknown = kind !== "projects" ? [] : Array.from(new Set(rows.map((r) => r.project).filter((n) => n && !crmKeys.has(key(n)))))
    .map((n) => ({ name: n, near: closest(n, crmProjects) }));
  const reset = () => { setRows([]); setProblems([]); setFile(""); if (input.current) input.current.value = ""; };

  const read = async (f: File | undefined) => {
    if (!f) return;
    reset(); setFile(f.name);
    try {
      const XLSX = await import("xlsx");
      const buf = await f.arrayBuffer();
      const wb = /\.csv$/i.test(f.name)
        ? XLSX.read(new TextDecoder("utf-8").decode(buf).replace(/^\uFEFF/, ""), { type: "string", raw: true })
        : XLSX.read(buf, { type: "array", cellDates: false });
      const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
      const head = (grid[0] ?? []).map((h) => key(String(h)));
      const idx = fields.map((c) => head.findIndex((h) => h === key(c.head) || c.also.some((a) => key(a) === h)));
      const missing = fields.filter((c, i) => c.required && idx[i] < 0).map((c) => c.head);
      if (missing.length) { setProblems([`Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. Download the sample to see the layout.`]); return; }
      const out: Record<string, string>[] = [], bad: string[] = [];
      grid.slice(1).forEach((r, n) => {
        if (!r.some((v) => String(v ?? "").trim() !== "")) return;
        const row: Record<string, string> = {};
        fields.forEach((c, i) => {
          const v = idx[i] >= 0 ? r[idx[i]] : "";
          if (/date/i.test(c.field)) {
            const d = toIso(v, (x) => XLSX.SSF.parse_date_code(x));
            if (d === null) bad.push(`Row ${n + 2}: "${String(v)}" in ${c.head} isn't a date (use DD-MM-YYYY).`);
            row[c.field] = d ?? "";
          } else row[c.field] = c.field === "platform" || c.field === "project" ? String(v ?? "").trim() : String(v ?? "").replace(/[₹,\s]/g, "");
          if (c.required && !row[c.field] && !bad.some((b) => b.startsWith(`Row ${n + 2}:`))) bad.push(`Row ${n + 2}: ${c.head} is empty.`);
        });
        out.push(row);
      });
      if (!out.length) bad.push("The file has no rows under the header.");
      setRows(out); setProblems(bad);
    } catch { setProblems(["Couldn't read the file. Use the sample CSV (or .xlsx with the same columns)."]); }
  };

  const run = async () => {
    setBusy(true);
    try {
      const n = await api.cplImport(kind, rows);
      toast(`${n} ${kind === "subscriptions" ? "subscription" : "project"}${n === 1 ? "" : "s"} imported.`);
      onDone();
    } catch (e) { setProblems(errorMessage(e).split("\n")); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title="Import" size="lg"
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton onClick={run} disabled={busy || !rows.length || problems.length > 0}>{busy ? "Importing…" : `Import ${rows.length || ""} row${rows.length === 1 ? "" : "s"}`}</PrimaryButton></div>}>
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={kind} onChange={(v) => { setKind(v as Kind); reset(); }} ariaLabel="What to import"
            options={[{ value: "subscriptions", label: "Subscriptions" }, { value: "projects", label: "Projects" }]} />
          <SecondaryButton onClick={() => saveFile(`Y2B_CPL_${kind}_sample.csv`, SAMPLE[kind])}><Download className="h-4 w-4" />Sample CSV</SecondaryButton>
        </div>
        <p className="text-xs text-ink-faint">Columns: {fields.map((c) => c.head + (c.required ? "" : " (optional)")).join(", ")}. {NOTE[kind]} All rows are added together, or none if any row has a problem.</p>
        <input ref={input} type="file" accept=".csv,.xlsx,.xls" className="hidden" aria-label="Import file" onChange={(e) => read(e.target.files?.[0])} />
        <SecondaryButton onClick={() => input.current?.click()}><FileUp className="h-4 w-4" />{file || "Choose CSV / Excel file"}</SecondaryButton>
        {rows.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-surface-border" data-import-preview>
            <table className="w-full text-left text-xs">
              <thead className="bg-surface text-ink-muted"><tr><th className="px-2 py-1.5">Row</th>{fields.map((c) => <th key={c.field} className="whitespace-nowrap px-2 py-1.5">{c.head}</th>)}</tr></thead>
              <tbody>{rows.slice(0, 8).map((r, i) => <tr key={i} className="border-t border-surface-border"><td className="px-2 py-1.5 text-ink-faint">{i + 2}</td>
                {fields.map((c) => <td key={c.field} className="whitespace-nowrap px-2 py-1.5">{r[c.field]}</td>)}</tr>)}</tbody>
            </table>
            {rows.length > 8 && <p className="border-t border-surface-border px-2 py-1.5 text-xs text-ink-faint">…and {rows.length - 8} more</p>}
          </div>
        )}
        {unknown.length > 0 && problems.length === 0 && (
          <div className="rounded-lg border border-status-warning/40 bg-status-warningBg p-3 text-ink" data-import-unknown>
            <p className="font-medium">{unknown.length} project name{unknown.length === 1 ? " isn't" : "s aren't"} in the CRM data, so {unknown.length === 1 ? "it" : "they"} will get 0 leads:</p>
            <ul className="mt-1 space-y-0.5 text-xs">{unknown.map((u) => <li key={u.name}>{u.name}{u.near ? <span className="text-ink-muted"> · CRM has &quot;{u.near}&quot;</span> : ""}</li>)}</ul>
            <p className="mt-1 text-xs text-ink-muted">Fix the names in the file to match the CRM, or import anyway.</p>
          </div>
        )}
        {problems.length > 0 && (
          <ul className="space-y-1 rounded-lg border border-status-danger/30 bg-status-dangerBg p-3 text-status-danger" data-import-problems>
            {problems.map((p, i) => <li key={i}>{p}</li>)}
          </ul>
        )}
      </div>
    </Modal>
  );
}
