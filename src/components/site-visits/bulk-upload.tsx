"use client";

import { kmProblem } from "@/components/site-visits/fields";
import { DraftForm, useDraftFields } from "@/lib/drafts";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileUp, XCircle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton, Toggle } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cleanMobile, svMinDate, dayLabel, matchMember, normaliseSource, normaliseType, parseDate } from "@/lib/site-visits";
import { cn, todayISO } from "@/lib/utils";
import type { ListKind, SvGroup, SvMeta, SvRowInput } from "@/types";
import { refreshListOptions, useListOptions } from "@/lib/lists";

const HEADERS = ["Date", "Visit Done By", "CustomerName", "Mobile No.", "Location", "Visited Project", "Source", "Visit type", "Remarks", "Kilometres"];
const k = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const COLS: Record<string, string[]> = {
  date: ["date", "visitdate"], by: ["visitdoneby", "doneby", "visitby", "employee", "executive"], customer: ["customername", "customer", "name", "clientname", "client"],
  mobile: ["mobileno", "mobile", "mobilenumber", "phone", "phoneno", "contact", "contactno"], locality: ["location", "locality", "area"],
  projects: ["visitedproject", "visitedprojects", "project", "projects"], source: ["source", "leadsource"], type: ["visittype", "type"],
  remarks: ["remarks", "remark", "notes", "comment", "comments"], group: ["group", "groupname", "team"],
  km: ["kilometres", "kilometers", "kilometre", "kilometer", "km", "kms"],
  travelled: ["travelled by", "traveled by", "travelled_by", "traveled_by", "travelledby", "travelled"],
};

type Status = "ok" | "fixed" | "error";
interface Missing { kind: ListKind; name: string }
interface Parsed { n: number; raw: Record<string, unknown>; status: Status; notes: string[]; missing: Missing[]; dup: boolean; group: SvGroup | null; row: SvRowInput }
const KIND_LABEL: Record<string, string> = { project: "Project", location: "Location", source: "Source", visit_type: "Visit type" };

export function BulkUpload({ meta, groupId: forGroup, onSaved }: { meta: SvMeta; groupId?: string | null; onSaved: () => void }) {
  const toast = useToast();
  const [groupId, setGroupId] = useState(forGroup ?? meta.leaderOf ?? meta.groups[0]?.id ?? "");
  const [rows, setRows] = useState<Parsed[] | null>(null);
  const [file, setFile] = useState("");
  const [skipDup, setSkipDup] = useState(true);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lists = useListOptions();

  const template = async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([meta.manager ? [...HEADERS, "Group"] : HEADERS]), "Site Visits");
    XLSX.writeFile(wb, "Y2B_Site_Visits_Template.xlsx");
  };

  const [json, setJson] = useState<Record<string, unknown>[] | null>(null);
  // Drafts: the uploaded rows (and file name) stay until saved, Clear, or Ctrl+Shift+R; the preview is rebuilt from them.
  const draft = useDraftFields(`sv-bulk:${forGroup ?? "all"}`, { groupId: [groupId, setGroupId], file: [file, setFile], json: [json, setJson], skipDup: [skipDup, setSkipDup] },
    { fresh: () => ({ groupId: forGroup ?? meta.leaderOf ?? meta.groups[0]?.id ?? "", file: "", json: null, skipDup: true }) });
  // The preview is always built from the file rows for the chosen group (also after a group change or a restored draft).
  useEffect(() => { if (json) void clean(json).then(setRows).catch(() => undefined); else setRows(null); }, [json, groupId]); // eslint-disable-line react-hooks/exhaustive-deps
  const read = async (f: File) => {
    setBusy(true); setFile(f.name);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array", cellDates: true, raw: f.name.toLowerCase().endsWith(".csv") });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const j = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: true });
      draft.touch(); setJson(j);
    } catch (e) { toast(`Couldn't read the file: ${errorMessage(e)}`, "error"); setRows(null); } finally { setBusy(false); }
  };

  // Every value must be in Lists (fresh copy, so an "Add to Lists" just made counts).
  const clean = async (json: Record<string, unknown>[]): Promise<Parsed[]> => {
    const today = todayISO();
    const lists = await api.listOptions();
    const fallback = meta.groups.find((g) => g.id === groupId) ?? null;
    const norm = (x: string) => x.trim().replace(/\s+/g, " ").toLowerCase();
    const find = (kind: ListKind, name: string) => lists[kind].find((i) => i.active && norm(i.name) === norm(name));
    const first = lists.visit_type.find((t) => t.role === "first")?.id ?? null;
    const revisit = lists.visit_type.find((t) => t.role === "revisit")?.id ?? null;
    const out = json.filter((r) => Object.values(r).some((v) => String(v).trim() !== "")).map((raw, i): Parsed => {
      const byKey: Record<string, unknown> = {};
      for (const [h, v] of Object.entries(raw)) byKey[k(h)] = v;
      const get = (c: string) => { for (const a of COLS[c]) if (a in byKey) return byKey[a]; return ""; };
      const notes: string[] = []; const missing: Missing[] = []; let err = false, fixed = false;
      const fail = (s: string) => { notes.push(s); err = true; };
      const fix = (s: string) => { notes.push(s); fixed = true; };
      const notListed = (kind: ListKind, label: string, name: string) => { fail(`${label} "${name}" not in Lists`); missing.push({ kind, name: name.trim().replace(/\s+/g, " ") }); };
      // Group: the Group column (Admin) or the chosen group.
      let group = fallback;
      const gName = String(get("group")).trim();
      if (gName && meta.manager) group = meta.groups.find((g) => k(g.name) === k(gName)) ?? null;
      if (gName && !group) fail(`Unknown group "${gName}"`);
      else if (!group) fail("Unknown group");
      const rawDate = get("date");
      const date = parseDate(rawDate);
      if (!date) fail(rawDate === "" ? "Date missing" : `Bad date "${String(rawDate)}"`);
      else if (!meta.manager && date < svMinDate(today)) fail(`Date ${dayLabel(date)} is more than 3 months back (from ${dayLabel(svMinDate(today))})`);
      else if (date > today) fail(`Date ${dayLabel(date)} is in the future`);
      const rawMob = String(get("mobile")).trim();
      const mobile = cleanMobile(rawMob);
      if (!mobile) fail(rawMob ? `Bad mobile "${rawMob}"` : "Mobile missing");
      else if (mobile !== rawMob) fix(`Mobile cleaned to ${mobile}`);
      const customer = String(get("customer")).trim();
      if (!customer) fail("Customer name missing");
      const byName = String(get("by")).trim().replace(/\s+/g, " ");
      // Blank and the group has one member: that member (auto-select rule).
      const onlyMember = !byName && group?.members.length === 1 ? group.members[0] : null;
      const member = onlyMember ?? (group ? matchMember(group, byName) : null);
      if (onlyMember) fix(`Visit done by filled: ${onlyMember.name} (only member)`);
      else if (!byName) fail("Visit done by missing");
      else if (!member && group) fail(`"${byName}" is not a member of ${group.name}`);
      else if (member && member.name !== byName) fix(`"${byName}" matched to ${member.name}`);
      // Kilometres: required (0 to 500; 0 is fine, blank is not) in groups with "Kilometre input"; ignored elsewhere.
      const rawKm = String(get("km")).trim();
      let km = "";
      let travelledById: string | null = null;
      if (group?.kmEnabled) {
        const prob = kmProblem(rawKm);
        if (prob) fail(rawKm ? `Bad kilometres "${rawKm}"` : "Kilometres missing");
        else km = rawKm;
        // Travelled by (optional): an employee by name; blank = Visit done by.
        const rawTb = String(get("travelled")).trim().replace(/\s+/g, " ");
        if (rawTb) {
          const people = group.travellers?.length ? group.travellers : group.members;
          const t = people.find((p) => k(p.name) === k(rawTb)) ?? (() => { const f = people.filter((p) => k(p.name.split(" ")[0]) === k(rawTb)); return f.length === 1 ? f[0] : undefined; })();
          if (!t) fail(`Travelled by "${rawTb}" is not an employee`);
          else { travelledById = t.id; if (t.name !== rawTb) fix(`Travelled by "${rawTb}" matched to ${t.name}`); }
        }
      }
      // Location
      const rawLoc = String(get("locality")).trim();
      const loc = rawLoc ? find("location", rawLoc) : undefined;
      if (rawLoc && !loc) notListed("location", "Location", rawLoc);
      // Source: as in Lists, or a known spelling of one ("Refrence" -> Reference, "TBD" -> blank).
      const rawSrc = String(get("source")).trim();
      let src = rawSrc ? find("source", rawSrc) : undefined;
      if (rawSrc && !src) {
        const canon = normaliseSource(rawSrc);
        if (canon === "") fix(`Source "${rawSrc}" left blank`);
        else if (canon && (src = find("source", canon))) fix(`Source "${rawSrc}" read as ${src.name}`);
        else notListed("source", "Source", rawSrc);
      }
      // Visit type (blank = first visit / revisit, decided below)
      const rawType = String(get("type")).trim();
      let typ = rawType ? find("visit_type", rawType) : undefined;
      if (rawType && !typ) {
        const canon = normaliseType(rawType);
        if (canon && (typ = find("visit_type", canon))) fix(`Visit type read as ${typ.name}`);
        else notListed("visit_type", "Visit type", rawType);
      }
      // Projects
      const projectIds: string[] = [];
      for (const p of String(get("projects")).split(/[,;/|]/).map((x) => x.trim()).filter(Boolean)) {
        const hit = find("project", p);
        if (hit) { if (!projectIds.includes(hit.id)) projectIds.push(hit.id); } else notListed("project", "Project", p);
      }
      // Only the group's projects (unless it covers all projects).
      if (group && !group.allProjects && group.projects.length) {
        const ok = new Set(group.projects.map((x) => x.id));
        for (const id of projectIds.filter((x) => !ok.has(x))) fix(`"${lists.project.find((x) => x.id === id)?.name ?? "Project"}" is not a project of ${group.name}: removed`);
        projectIds.splice(0, projectIds.length, ...projectIds.filter((x) => ok.has(x)));
      }
      // None left and the group has one project: that project (auto-select rule); Location then fills from it below.
      if (!projectIds.length && group?.projects.length === 1 && group.projects[0].id) {
        const only = lists.project.find((x) => x.id === group.projects[0].id && x.active);
        if (only) { projectIds.push(only.id); fix(`Project filled: ${only.name} (only project)`); }
      }
      // Blank Location: the (first) project's usual Location from Lists.
      let locationId = loc?.id ?? null;
      if (!rawLoc && projectIds.length) {
        const pl = lists.project.find((x) => x.id === projectIds[0])?.locationId;
        const name = pl ? lists.location.find((l) => l.id === pl)?.name : undefined;
        if (pl && name) { locationId = pl; fix(`Location filled from project: ${name}`); }
      }
      return {
        n: i + 2, raw, notes, missing, dup: false, group, status: err ? "error" : fixed ? "fixed" : "ok",
        row: { date: date ?? "", doneById: member?.id ?? null, doneByName: "", customer, mobile: mobile ?? rawMob,
          locationId, projectIds, sourceId: src?.id ?? null, typeId: typ?.id ?? null, remarks: String(get("remarks")).trim(), km, travelledById },
      };
    });
    // Repeats: already saved (same date, mobile, a project in common) or twice in this file. Blank type -> Revisit when seen before.
    const mobiles = Array.from(new Set(out.filter((r) => r.status !== "error").map((r) => r.row.mobile)));
    const seen: Awaited<ReturnType<typeof api.svLookup>> = {};
    for (let i = 0; i < mobiles.length; i += 300) Object.assign(seen, await api.svLookup(mobiles.slice(i, i + 300)));
    const overlap = (a: string[], b: string[]) => (!a.length && !b.length) || a.some((p) => b.includes(p));
    out.forEach((r, i) => {
      if (r.status === "error") return;
      const old = seen[r.row.mobile]?.visits ?? [];
      const earlier = out.slice(0, i).filter((o) => o.status !== "error" && o.row.mobile === r.row.mobile);
      if (old.some((v) => v.date === r.row.date && overlap(v.projectIds, r.row.projectIds))) { r.dup = true; r.notes.push("Duplicate: already saved"); }
      else if (earlier.some((o) => o.row.date === r.row.date && overlap(o.row.projectIds, r.row.projectIds))) { r.dup = true; r.notes.push(`Duplicate of row ${earlier[0].n}`); }
      if (!r.row.typeId) {
        const before = old.some((v) => v.date < r.row.date) || earlier.some((o) => o.row.date < r.row.date);
        r.row.typeId = before && revisit ? revisit : first;
        if (before) { r.notes.push("Seen before: set to Revisit"); r.status = "fixed"; }
      }
    });
    return out;
  };

  // Admin: add a missing value to Lists right here, then check the file again.
  const missingAll = Array.from(new Map((rows ?? []).flatMap((r) => r.missing).map((m) => [`${m.kind}|${m.name.toLowerCase()}`, m])).values());
  const addToLists = async (m: Missing) => {
    setBusy(true);
    try { await api.listSave(m.kind, null, m.name); refreshListOptions(); toast(`${m.name} added to Lists.`); if (json) setRows(await clean(json)); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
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
      draft.clear();
      setRows(bad.length ? bad : null);
      if (!bad.length) setFile("");
      if (!bad.length) setJson(null);
      onSaved();
    } catch (e) { toast(`${saved ? `${saved} saved, then: ` : ""}${errorMessage(e)}`, "error"); } finally { setBusy(false); }
  };
  const downloadErrors = async () => {
    const XLSX = await import("xlsx");
    const sheet = XLSX.utils.json_to_sheet(bad.map((r) => ({ ...r.raw, Problem: r.notes.join("; ") })));
    const blob = new Blob([XLSX.utils.sheet_to_csv(sheet)], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "Y2B_Site_Visits_Errors.csv"; a.click(); URL.revokeObjectURL(a.href);
  };

  const typeNames = Object.fromEntries((lists?.visit_type ?? []).map((t) => [t.id, t.name]));
  const count = (s: Status) => (rows ?? []).filter((r) => r.status === s).length;
  return (
    <DraftForm draft={draft} className="space-y-3">
      <Card className="space-y-3 p-4">
        <p className="text-sm text-ink-muted">CSV or Excel with the columns Date, Visit Done By, CustomerName, Mobile No., Location, Visited Project, Source, and optional Visit type and Remarks{meta.manager ? " (and Group, to upload for several groups at once)" : ""}. Kilometres is needed for groups with kilometre input.</p>
        <div className="flex flex-wrap items-center gap-2">
          {meta.manager && <Select value={groupId} onChange={(v) => { if (v === groupId) return; setGroupId(v); setRows(null); }} ariaLabel="Upload for group" options={meta.groups.map((g) => ({ value: g.id, label: g.name }))} />}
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
                  {r.row.km && <span className="font-normal text-ink-muted"> · {r.row.km} km{r.row.travelledById && r.row.travelledById !== r.row.doneById ? ` · travelled by ${(r.group?.travellers ?? []).find((t) => t.id === r.row.travelledById)?.name ?? ""}` : ""}</span>}
                  {r.row.typeId && <span className="font-normal text-ink-muted"> · {typeNames[r.row.typeId] ?? ""}</span>}
                  {r.group && meta.manager && <span className="font-normal text-ink-muted"> · {r.group.name}</span>}
                </p>
                {r.notes.length > 0 && <p className="break-words text-xs text-ink-muted">{r.notes.join(" · ")}</p>}
              </li>
            ))}
          </ul>
          {missingAll.length > 0 && (
            <section className="rounded-card border border-status-danger/30 bg-white p-3" aria-label="Not in Lists">
              <p className="text-sm font-medium text-ink">Not in Lists</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {missingAll.map((m) => (
                  <li key={`${m.kind}|${m.name}`} className="inline-flex items-center gap-2 rounded-full bg-status-dangerBg px-3 py-1 text-sm text-status-danger">
                    <span>{KIND_LABEL[m.kind]}: {m.name}</span>
                    {meta.manager && <button type="button" disabled={busy} onClick={() => addToLists(m)} className="text-xs font-semibold text-ink underline-offset-2 hover:underline">Add to Lists</button>}
                  </li>
                ))}
              </ul>
              {!meta.manager && <p className="mt-2 text-xs text-ink-muted">Ask Admin to add these to Lists, then upload again (or fix the spelling in the file).</p>}
            </section>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {bad.length > 0 ? <SecondaryButton onClick={downloadErrors}><Download className="h-4 w-4" />Download error rows ({bad.length})</SecondaryButton> : <span />}
            <PrimaryButton onClick={save} disabled={busy || !valid.length}>{busy ? "Saving…" : `Save ${valid.length} valid row${valid.length === 1 ? "" : "s"}`}</PrimaryButton>
          </div>
        </>
      )}
    </DraftForm>
  );
}
