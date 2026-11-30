"use client";

import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileUp, XCircle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton, Toggle } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cleanMobile, dayLabel, matchMember, normaliseSource, normaliseType, parseDate } from "@/lib/site-visits";
import { cn, todayISO } from "@/lib/utils";
import type { SvGroup, SvMeta, SvRowInput } from "@/types";

const HEADERS = ["Date", "Visit Done By", "CustomerName", "Mobile No.", "Location", "Visited Project", "Source", "Visit type", "Remarks"];
const k = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const COLS: Record<string, string[]> = {
  date: ["date", "visitdate"], by: ["visitdoneby", "doneby", "visitby", "employee", "executive"], customer: ["customername", "customer", "name", "clientname", "client"],
  mobile: ["mobileno", "mobile", "mobilenumber", "phone", "phoneno", "contact", "contactno"], locality: ["location", "locality", "area"],
  projects: ["visitedproject", "visitedprojects", "project", "projects"], source: ["source", "leadsource"], type: ["visittype", "type"],
  remarks: ["remarks", "remark", "notes", "comment", "comments"], group: ["group", "groupname", "team"],
};

type Status = "ok" | "fixed" | "error";
interface Parsed { n: number; raw: Record<string, unknown>; status: Status; notes: string[]; dup: boolean; group: SvGroup | null; row: SvRowInput }

export function BulkUpload({ meta, onSaved }: { meta: SvMeta; onSaved: () => void }) {
  const toast = useToast();
  const [groupId, setGroupId] = useState(meta.leaderOf ?? meta.groups[0]?.id ?? "");
  const [rows, setRows] = useState<Parsed[] | null>(null);
  const [file, setFile] = useState("");
  const [skipDup, setSkipDup] = useState(true);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const template = async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([meta.manager ? [...HEADERS, "Group"] : HEADERS]), "Site Visits");
    XLSX.writeFile(wb, "Y2B_Site_Visits_Template.xlsx");
  };

  const read = async (f: File) => {
    setBusy(true); setFile(f.name);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: true, raw: f.name.toLowerCase().endsWith(".csv") });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: true });
      setRows(await clean(json));
    } catch (e) { toast(`Couldn't read the file: ${errorMessage(e)}`, "error"); setRows(null); } finally { setBusy(false); }
  };

  const clean = async (json: Record<string, unknown>[]): Promise<Parsed[]> => {
    const today = todayISO();
    const fallback = meta.groups.find((g) => g.id === groupId) ?? null;
    const out = json.filter((r) => Object.values(r).some((v) => String(v).trim() !== "")).map((raw, i): Parsed => {
      const byKey: Record<string, unknown> = {};
      for (const [h, v] of Object.entries(raw)) byKey[k(h)] = v;
      const get = (c: string) => { for (const a of COLS[c]) if (a in byKey) return byKey[a]; return ""; };
      const notes: string[] = []; let err = false, fixed = false;
      const fail = (s: string) => { notes.push(s); err = true; };
      const fix = (s: string) => { notes.push(s); fixed = true; };
      // Group: the Group column (HR / Admin) or the chosen group.
      let group = fallback;
      const gName = String(get("group")).trim();
      if (gName && meta.manager) group = meta.groups.find((g) => k(g.name) === k(gName)) ?? null;
      if (gName && !group) fail(`Unknown group "${gName}"`);
      else if (!group) fail("Unknown group");
      const rawDate = get("date");
      const date = parseDate(rawDate);
      if (!date) fail(rawDate === "" ? "Date missing" : `Bad date "${String(rawDate)}"`);
      else if (date > today) fail(`Date ${dayLabel(date)} is in the future`);
      const rawMob = String(get("mobile")).trim();
      const mobile = cleanMobile(rawMob);
      if (!mobile) fail(rawMob ? `Bad mobile "${rawMob}"` : "Mobile missing");
      else if (mobile !== rawMob) fix(`Mobile cleaned to ${mobile}`);
      const customer = String(get("customer")).trim();
      if (!customer) fail("Customer name missing");
      const byName = String(get("by")).trim().replace(/\s+/g, " ");
      const member = group ? matchMember(group, byName) : null;
      if (!byName) fail("Visit done by missing");
      else if (!member && group) fix(`"${byName}" is not in ${group.name}: saved as Other`);
      else if (member && member.name !== byName) fix(`"${byName}" matched to ${member.name}`);
      const rawSrc = String(get("source")).trim();
      let source = normaliseSource(rawSrc);
      if (source === undefined) { fix(`Source "${rawSrc}" not recognised: left blank`); source = ""; }
      else if (source !== rawSrc) fix(source ? `Source "${rawSrc}" read as ${source}` : `Source "${rawSrc}" left blank`);
      const rawType = String(get("type")).trim();
      let type = normaliseType(rawType);
      if (type === undefined) { fix(`Visit type "${rawType}" not recognised: First visit`); type = ""; }
      else if (type && type !== rawType) fix(`Visit type read as ${type}`);
      const projects = String(get("projects")).split(/[,;/|]/).map((p) => p.trim()).filter(Boolean)
        .map((p) => [...(group?.projects.map((x) => x.name) ?? []), ...meta.builderProjects].find((x) => x.toLowerCase() === p.toLowerCase()) ?? p);
      return {
        n: i + 2, raw, notes, dup: false, group, status: err ? "error" : fixed ? "fixed" : "ok",
        row: { date: date ?? "", doneById: member?.id ?? null, doneByName: member ? "" : byName, customer, mobile: mobile ?? rawMob,
          locality: String(get("locality")).trim(), projects, source, type: type || "", remarks: String(get("remarks")).trim() },
      };
    });
    // Repeats: already saved (same date, mobile, a project in common) or twice in this file. Blank type → Revisit when seen before.
    const mobiles = Array.from(new Set(out.filter((r) => r.status !== "error").map((r) => r.row.mobile)));
    const seen: Awaited<ReturnType<typeof api.svLookup>> = {};
    for (let i = 0; i < mobiles.length; i += 300) Object.assign(seen, await api.svLookup(mobiles.slice(i, i + 300)));
    const overlap = (a: string[], b: string[]) => (!a.length && !b.length) || a.some((p) => b.some((q) => q.toLowerCase() === p.toLowerCase()));
    out.forEach((r, i) => {
      if (r.status === "error") return;
      const old = seen[r.row.mobile]?.visits ?? [];
      const earlier = out.slice(0, i).filter((o) => o.status !== "error" && o.row.mobile === r.row.mobile);
      if (old.some((v) => v.date === r.row.date && overlap(v.projects, r.row.projects))) { r.dup = true; r.notes.push("Duplicate: already saved"); }
      else if (earlier.some((o) => o.row.date === r.row.date && overlap(o.row.projects, r.row.projects))) { r.dup = true; r.notes.push(`Duplicate of row ${earlier[0].n}`); }
      if (!r.row.type) {
        const before = old.some((v) => v.date < r.row.date) || earlier.some((o) => o.row.date < r.row.date);
        r.row.type = before ? "Revisit" : "First visit";
        if (before) { r.notes.push("Seen before: set to Revisit"); r.status = "fixed"; }
      }
    });
    return out;
  };

  const valid = (rows ?? []).filter((r) => r.status !== "error" && !(skipDup && r.dup));
  const bad = (rows ?? []).filter((r) => r.status === "error");
  const save = async () => {
    setBusy(true);
    let saved = 0;
    try {
      const byGroup = new Map<string, SvRowInput[]>();
      valid.forEach((r) => byGroup.set(r.group!.id, [...(byGroup.get(r.group!.id) ?? []), r.row]));
      for (const [g, list] of Array.from(byGroup)) for (let i = 0; i < list.length; i += 200) saved += await api.svSave(g, list.slice(i, i + 200), true);
      toast(`${saved} visit${saved === 1 ? "" : "s"} saved.`);
      setRows(bad.length ? bad : null);
      if (!bad.length) setFile("");
      onSaved();
    } catch (e) { toast(`${saved ? `${saved} saved, then: ` : ""}${errorMessage(e)}`, "error"); } finally { setBusy(false); }
  };
  const downloadErrors = async () => {
    const XLSX = await import("xlsx");
    const sheet = XLSX.utils.json_to_sheet(bad.map((r) => ({ ...r.raw, Problem: r.notes.join("; ") })));
    const blob = new Blob([XLSX.utils.sheet_to_csv(sheet)], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "Y2B_Site_Visits_Errors.csv"; a.click(); URL.revokeObjectURL(a.href);
  };

  const count = (s: Status) => (rows ?? []).filter((r) => r.status === s).length;
  return (
    <div className="space-y-3">
      <Card className="space-y-3 p-4">
        <p className="text-sm text-ink-muted">CSV or Excel with the columns Date, Visit Done By, CustomerName, Mobile No., Location, Visited Project, Source, and optional Visit type and Remarks{meta.manager ? " (and Group, to upload for several groups at once)" : ""}.</p>
        <div className="flex flex-wrap items-center gap-2">
          {meta.manager && <Select value={groupId} onChange={(v) => { setGroupId(v); setRows(null); setFile(""); }} ariaLabel="Upload for group" options={meta.groups.map((g) => ({ value: g.id, label: g.name }))} />}
          <SecondaryButton onClick={template}><Download className="h-4 w-4" />Download template</SecondaryButton>
          <PrimaryButton onClick={() => input.current?.click()} disabled={busy}><FileUp className="h-4 w-4" />{busy && !rows ? "Reading…" : "Choose file"}</PrimaryButton>
          <input ref={input} type="file" accept=".csv,.xlsx,.xls" className="hidden" aria-label="Upload file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
          {file && <span className="min-w-0 truncate text-sm text-ink-faint">{file}</span>}
        </div>
      </Card>

      {rows && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm" aria-label="Upload summary">
            <span className="inline-flex items-center gap-1 text-status-success"><CheckCircle2 className="h-4 w-4" />{count("ok")} OK</span>
            <span className="inline-flex items-center gap-1 text-status-warning"><AlertTriangle className="h-4 w-4" />{count("fixed")} fixed</span>
            <span className="inline-flex items-center gap-1 text-status-danger"><XCircle className="h-4 w-4" />{count("error")} errors</span>
            <span className="text-ink-muted">{rows.filter((r) => r.dup).length} duplicates</span>
            <label className="inline-flex items-center gap-2 text-ink-muted"><Toggle checked={skipDup} onChange={setSkipDup} label="Skip duplicates" />Skip duplicates</label>
          </div>
          <ul className="space-y-1.5" aria-label="Upload preview">
            {rows.map((r) => (
              <li key={r.n} data-status={r.status} data-dup={r.dup || undefined}
                className={cn("rounded-xl border px-3 py-2 text-sm", r.status === "error" ? "border-status-danger/40 bg-status-dangerBg" : r.status === "fixed" ? "border-status-warning/40 bg-status-warningBg" : "border-status-success/30 bg-status-successBg", r.dup && skipDup && "opacity-60")}>
                <p className="break-words font-medium text-ink">
                  Row {r.n}: {r.row.customer || "(no name)"} · {r.row.mobile || "(no mobile)"} · {r.row.date ? dayLabel(r.row.date) : "(no date)"}
                  {r.row.type && <span className="font-normal text-ink-muted"> · {r.row.type}</span>}
                  {r.group && meta.manager && <span className="font-normal text-ink-muted"> · {r.group.name}</span>}
                </p>
                {r.notes.length > 0 && <p className="break-words text-xs text-ink-muted">{r.notes.join(" · ")}</p>}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {bad.length > 0 ? <SecondaryButton onClick={downloadErrors}><Download className="h-4 w-4" />Download error rows ({bad.length})</SecondaryButton> : <span />}
            <PrimaryButton onClick={save} disabled={busy || !valid.length}>{busy ? "Saving…" : `Save ${valid.length} valid row${valid.length === 1 ? "" : "s"}`}</PrimaryButton>
          </div>
        </>
      )}
    </div>
  );
}
