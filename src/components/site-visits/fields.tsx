"use client";
// draft-exempt: field components; the forms that use them (add-visits, visits-list edit) keep drafts.

import { useEffect, useId, useRef, useState } from "react";
import { History, AlertTriangle, Trash2, X } from "lucide-react";
import { DatePicker, Select } from "@/components/ui/pickers";
import { inputCls } from "@/components/ui/modal";
import { NotInLists } from "@/components/ui/not-in-lists";
import { cleanMobile, dayLabel } from "@/lib/site-visits";
import { NOT_IN_LIST_NOTE, pickable } from "@/lib/lists";
import { cn, todayISO } from "@/lib/utils";
import type { ListItem, ListOptions, SvGroup, SvLookup, SvMeta, SvRowInput } from "@/types";


/** Several items picked from a list (search, click / Enter adds). No free typing. */
export function ChipsInput({ value, onChange, options, label, placeholder, all, autoKey = "" }: {
  value: string[]; /** auto = true for the automatic single-option pick. */ onChange: (v: string[], auto?: boolean) => void; options: ListItem[]; label: string; placeholder?: string;
  /** Re-run the single-option pick when this changes (e.g. the group). */ autoKey?: string;
  /** Every item (incl. inactive) so already-picked ones keep their names. */ all?: ListItem[];
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const nameOf = (v: string) => (all ?? options).find((o) => o.id === v)?.name ?? v;
  const shown = options.filter((o) => !value.includes(o.id) && (!q.trim() || o.name.toLowerCase().includes(q.trim().toLowerCase())));
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const add = (o: ListItem | undefined) => { if (o) onChange([...value, o.id]); setQ(""); setActive(0); };
  // Exactly one option and nothing picked: pick it (once per option set, so removing it sticks).
  const autoFor = useRef("");
  const sig = `${autoKey}|${options.map((o) => o.id).join(",")}`;
  useEffect(() => {
    if (sig === autoFor.current) return;
    autoFor.current = sig;
    if (!value.length && options.length === 1) onChange([options[0].id], true);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={box} className="relative">
      <div className={cn(inputCls, "flex flex-wrap items-center gap-1.5 py-1.5")} onClick={() => box.current?.querySelector("input")?.focus()}>
        {value.map((v) => (
          <span key={v} className="inline-flex max-w-full items-center gap-1 rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-ink">
            <span className="truncate">{nameOf(v)}</span>
            <button type="button" aria-label={`Remove ${nameOf(v)}`} onClick={() => onChange(value.filter((x) => x !== v))} className="-mr-1 rounded-full p-0.5 text-ink-faint hover:text-ink"><X className="h-3 w-3" /></button>
          </span>
        ))}
        <input value={q} aria-label={label} placeholder={value.length ? "" : placeholder} autoComplete="off"
          role="combobox" aria-expanded={open} aria-controls={id}
          onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, shown.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); if (q.trim()) add(shown[active]); }
            else if (e.key === "Backspace" && !q && value.length) onChange(value.slice(0, -1));
            else if (e.key === "Escape" && open) { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setOpen(false); }
          }}
          className="min-w-[6rem] flex-1 bg-transparent py-1 text-base outline-none placeholder:text-ink-faint sm:text-sm" />
      </div>
      {open && (
        <ul id={id} role="listbox" aria-label={`${label} suggestions`} className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-surface-border bg-white p-1 shadow-lg">
          {shown.map((o, i) => (
            <li key={o.id} role="option" aria-selected={i === active}>
              <button type="button" onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => add(o)}
                className={cn("w-full rounded-lg px-3 py-2 text-left text-sm text-ink", i === active && "bg-surface")}>{o.name}</button>
            </li>
          ))}
          {!shown.length && <li className="px-3 py-2 text-sm text-ink-faint">No match. {NOT_IN_LIST_NOTE}</li>}
        </ul>
      )}
    </div>
  );
}

/** locAuto: Location was filled from the project (a later project pick may refill it; a hand pick never is). */
/** Auto flags (kept in the draft): locAuto = Location filled from a project; projAuto = project ids picked automatically;
 *  byAuto = "Visit done by" picked automatically. A group change drops every auto value (see cleanRowForGroup). */
export interface Draft extends SvRowInput { key: string; typeTouched?: boolean; other?: boolean; legacy?: string[]; locAuto?: boolean; projAuto?: string[]; byAuto?: boolean; /** Old imported visit: may keep "Others" and has no km rule. */ imported?: boolean }
/** Picking projects: fill Location from the first picked project's Location when Location is empty
 *  or was filled this way before (never over a hand-picked one). */
export function withProjectLocation(d: Draft, projectIds: string[], o: ListOptions | null): Partial<Draft> {
  const loc = o?.project.find((p) => p.id === projectIds[0])?.locationId ?? null;
  if (loc && (!d.locationId || d.locAuto)) return { projectIds, locationId: loc, locAuto: true };
  return { projectIds };
}
/** The group changed: drop what isn't valid there (projects outside its list, a "done by" who isn't a member) and a
 *  Location that was auto-filled from a dropped project (a hand-picked one stays). Typed fields stay. The pickers then
 *  auto-select the new group's single member / project (and its Location). */
export function cleanRowForGroup(d: Draft, meta: SvMeta, o: ListOptions | null, groupId: string): Draft {
  const g = meta.groups.find((x) => x.id === groupId);
  const allowed = new Set(projectChoices(meta, o, groupId).map((p) => p.id));
  // Auto-picked values always go (even if still valid); hand-picked ones stay when valid in the new group.
  const auto = new Set(d.projAuto ?? []);
  const projectIds = d.projectIds.filter((id) => allowed.has(id) && !auto.has(id));
  const doneById = !d.byAuto && d.doneById && g?.members.some((m) => m.id === d.doneById) ? d.doneById : null;
  let { locationId, locAuto } = d;
  if (locAuto) {
    // An auto Location follows the (hand-picked) project that is left, else it goes.
    locationId = o?.project.find((p) => p.id === projectIds[0])?.locationId ?? null;
    locAuto = !!locationId;
  }
  // Kilometres belong to the group (km groups only): cleared on every switch.
  return { ...d, doneById, doneByName: "", other: false, byAuto: false, projectIds, projAuto: [], locationId, locAuto, km: "", travelledById: null };
}
export const typeIdOf = (o: ListOptions | null, role: string) => o?.visit_type.find((t) => t.role === role)?.id ?? null;
export const blankDraft = (date: string, o: ListOptions | null): Draft => ({
  key: Math.random().toString(36).slice(2), date, doneById: null, doneByName: "", customer: "", mobile: "",
  locationId: null, projectIds: [], sourceId: null, typeId: typeIdOf(o, "first"), remarks: "", km: "", travelledById: null,
});

/** The group's projects (every active one when the group has "all projects"; also when it has none yet).
 *  `keep`: ids already on the visit, so an edit never loses them. */
export function projectChoices(meta: SvMeta, o: ListOptions | null, groupId: string | null | undefined, keep: string[] = []) {
  const g = meta.groups.find((x) => x.id === groupId);
  const all = pickable(o, "project", keep);
  if (!g || g.allProjects || !g.projects.length) return all;
  const ids = new Set([...g.projects.map((p) => p.id), ...keep]);
  return all.filter((a) => ids.has(a.id));
}

const overlap = (a: string[], b: string[]) => (!a.length && !b.length) || a.some((p) => b.includes(p));
/** "Visited before …" and "already entered" notes for one row, from the lookup. */
export function rowNotes(d: Draft, lookup: SvLookup, others: Draft[]) {
  const m = cleanMobile(d.mobile);
  if (!m) return { before: null as string | null, dup: false };
  const hit = lookup[m];
  const prior = hit?.visits.filter((v) => v.id !== d.id) ?? [];
  const last = hit && hit.last.id !== d.id ? hit.last : null;
  const before = last ? `Visited before: ${dayLabel(last.date)} by ${last.doneBy.split(" ")[0]} (${last.group})` : null;
  const dup = prior.some((v) => v.date === d.date && overlap(v.projectIds, d.projectIds))
    || others.some((o) => o.key !== d.key && cleanMobile(o.mobile) === m && o.date === d.date && overlap(o.projectIds, d.projectIds));
  return { before, dup };
}

/** One visit's fields (add rows and the edit popup). Every name comes from Lists. */
export function VisitFields({ d, group, onChange, onRemove, lists, projects, notes, minDate, index }: {
  d: Draft; group: SvGroup; onChange: (patch: Partial<Draft>) => void; onRemove?: () => void;
  lists: ListOptions | null; projects: ListItem[]; notes: { before: string | null; dup: boolean }; minDate?: string; index?: number;
}) {
  const today = todayISO();
  const mobileBad = d.mobile.trim() !== "" && !cleanMobile(d.mobile);
  const label = (s: string) => (index ? `${s}, row ${index}` : s);
  const opts = (k: "location" | "source" | "visit_type", keep: string | null) => pickable(lists, k, [keep]).map((i) => ({ value: i.id, label: i.name }));
  return (
    <div className="space-y-3" data-visit-row={index}>
      {index !== undefined && (
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">Row {index}</p>
          {onRemove && <button type="button" onClick={onRemove} aria-label={`Remove row ${index}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-status-danger"><Trash2 className="h-4 w-4" /></button>}
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <L t="Date"><DatePicker variant="field" value={d.date} min={minDate} max={today} onChange={(v) => onChange({ date: v })} ariaLabel={label("Date")} className="w-full" /></L>
        <L t="Visit done by">
          {/* Only the group's (active) members; no free-typed names. */}
          <Select variant="field" value={d.doneById ?? ""} ariaLabel={label("Visit done by")} placeholder="Choose" className="w-full"
            options={[...group.members.map((m) => ({ value: m.id, label: m.name })),
              // An old visit by someone inactive keeps them (shown as "Others") until changed.
              ...(d.doneById && !group.members.some((m) => m.id === d.doneById) ? [{ value: d.doneById, label: "Others" }] : [])]}
            onChange={(v, auto) => onChange({ doneById: v, doneByName: "", byAuto: !!auto })} />
        </L>
        <L t="Customer name"><input value={d.customer} onChange={(e) => onChange({ customer: e.target.value })} aria-label={label("Customer name")} className={inputCls} autoComplete="off" /></L>
        <L t="Mobile">
          <input value={d.mobile} inputMode="numeric" onChange={(e) => onChange({ mobile: e.target.value })} aria-label={label("Mobile")} aria-invalid={mobileBad} placeholder="10 digits"
            onBlur={() => { const c = cleanMobile(d.mobile); if (c && c !== d.mobile) onChange({ mobile: c }); }}
            className={cn(inputCls, mobileBad && "border-status-danger")} autoComplete="off" />
          {mobileBad && <p className="mt-1 text-xs text-status-danger">Enter a 10-digit number.</p>}
        </L>
        <L t="Location"><Select variant="field" value={d.locationId ?? ""} ariaLabel={label("Location")} placeholder="Choose" className="w-full"
          options={[{ value: "", label: "None" }, ...opts("location", d.locationId)]} onChange={(v) => onChange({ locationId: v || null, locAuto: false })} /></L>
        <div className="sm:col-span-2 lg:col-span-1"><L t="Visited project(s)"><ChipsInput label={label("Visited projects")} value={d.projectIds} onChange={(v, auto) => onChange({ ...withProjectLocation(d, v, lists), projAuto: auto ? v : (d.projAuto ?? []).filter((id) => v.includes(id)) })} options={projects} all={lists?.project} autoKey={group.id} placeholder="Search projects" /></L></div>
        <L t="Source"><Select variant="field" value={d.sourceId ?? ""} ariaLabel={label("Source")} placeholder="Choose" className="w-full"
          options={[{ value: "", label: "None" }, ...opts("source", d.sourceId)]} onChange={(v) => onChange({ sourceId: v || null })} /></L>
        <L t="Visit type"><Select variant="field" value={d.typeId ?? ""} ariaLabel={label("Visit type")} className="w-full" options={opts("visit_type", d.typeId)} onChange={(v) => onChange({ typeId: v, typeTouched: true })} /></L>
        {group.kmEnabled && (
          <L t="Kilometres">
            <input value={d.km ?? ""} inputMode="decimal" aria-label={label("Kilometres")} placeholder="e.g. 12.5" autoComplete="off"
              onChange={(e) => onChange({ km: e.target.value.replace(/[^0-9.]/g, "") })} aria-invalid={!!d.km && kmProblem(d.km) !== null}
              className={cn(inputCls, !!d.km && kmProblem(d.km) && "border-status-danger")} />
            {!!d.km && kmProblem(d.km) && <p className="mt-1 text-xs text-status-danger">{kmProblem(d.km)}</p>}
          </L>
        )}
        {group.kmEnabled && (
          <L t="Travelled by">
            {/* Gets the km and travel allowance; the visit still counts for "Visit done by". Follows it until changed. */}
            <Select variant="field" value={d.travelledById ?? d.doneById ?? ""} ariaLabel={label("Travelled by")} placeholder="Same as Visit done by" className="w-full" autoSingle={false}
              options={[...(group.travellers?.length ? group.travellers : group.members).map((m) => ({ value: m.id, label: m.name })),
                ...(d.travelledById && !(group.travellers ?? group.members).some((m) => m.id === d.travelledById) ? [{ value: d.travelledById, label: "Others" }] : [])]}
              onChange={(v) => onChange({ travelledById: v && v !== d.doneById ? v : null })} />
          </L>
        )}
        <div className={cn("sm:col-span-2", group.kmEnabled ? "lg:col-span-2" : "lg:col-span-4")}><L t="Remarks (optional)"><input value={d.remarks} onChange={(e) => onChange({ remarks: e.target.value })} aria-label={label("Remarks")} className={inputCls} /></L></div>
      </div>
      <p className="text-xs text-ink-faint">{NOT_IN_LIST_NOTE}</p>
      {!!d.legacy?.length && <p className="text-xs text-ink-muted">Old values kept: {d.legacy.join(", ")}<NotInLists /></p>}
      {notes.before && <p className="flex items-center gap-1.5 text-xs font-medium text-brand"><History className="h-3.5 w-3.5 shrink-0" aria-hidden />{notes.before}</p>}
      {notes.dup && <p role="alert" className="flex items-center gap-1.5 text-xs font-medium text-status-warning"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />Duplicate: same date, mobile and project already entered.</p>}
    </div>
  );
}

function L({ t, children }: { t: string; children: React.ReactNode }) {
  return <div><span className="mb-1 block text-xs font-medium text-ink-muted">{t}</span>{children}</div>;
}

export const toInput = (d: Draft): SvRowInput => ({
  id: d.id, date: d.date, doneById: d.doneById, doneByName: d.doneById ? "" : d.doneByName.trim(), customer: d.customer.trim(),
  mobile: cleanMobile(d.mobile) ?? d.mobile, locationId: d.locationId, projectIds: d.projectIds, sourceId: d.sourceId, typeId: d.typeId, remarks: d.remarks.trim(), km: (d.km ?? "").trim(),
  travelledById: d.travelledById ?? d.doneById,
});

/** What's missing on a row, or null. */
/** Kilometres: a number from 0 to 500 (0 is fine, empty is not; one decimal is kept). null = fine. */
export function kmProblem(km: string | null | undefined): string | null {
  const t = (km ?? "").trim();
  if (!t) return "Enter the kilometres.";
  const n = Number(t);
  if (!/^\d+(\.\d+)?$/.test(t) || !Number.isFinite(n)) return "Kilometres must be a number.";
  if (n < 0 || n > 500) return "Kilometres must be from 0 to 500.";
  return null;
}

/** What's missing on a row, or null. kmRequired: the group has "Kilometre input". */
export function rowProblem(d: Draft, minDate?: string, kmRequired?: boolean) {
  if (!d.date) return "pick the date";
  if (d.date > todayISO()) return "the date can't be in the future";
  if (minDate && d.date < minDate) return `the date can't be before ${dayLabel(minDate)} (3 months back)`;
  if (!d.doneById && !d.imported) return "choose who did the visit";
  if (!d.customer.trim()) return "enter the customer name";
  if (!cleanMobile(d.mobile)) return "enter a 10-digit mobile number";
  if (kmRequired && !d.imported && kmProblem(d.km)) return kmProblem(d.km)!.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase());
  return null;
}
