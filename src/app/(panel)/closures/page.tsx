"use client";
// Filters / search on this page are not drafts; the add / edit form below keeps one.

import { AnalyticsExportButton } from "@/components/ui/analytics-export";
import { useMemo, useState } from "react";
import { Download, Handshake, Pencil, Plus, Search } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { DatePicker, MonthField, Select } from "@/components/ui/pickers";
import { Field, Modal, inputCls } from "@/components/ui/modal";
import { EmptyState, ErrorBanner, PageHeader, Skeleton, tableHeadCls } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { DraftForm, useDraft } from "@/lib/drafts";
import { NOT_IN_LIST_NOTE, pickable, useListOptions } from "@/lib/lists";
import { cleanMobile, dayLabel, showMobile } from "@/lib/site-visits";
import { todayISO } from "@/lib/utils";
import { PROPERTY_KINDS, type Closure, type ClosureList } from "@/types";

const monthRange = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return { from: `${m}-01`, to: new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10) };
};
const all = (label: string, xs: string[]) => [{ value: "", label }, ...Array.from(new Set(xs.filter(Boolean))).sort().map((x) => ({ value: x, label: x }))];
const fullName = (c: Closure) => c.fullName;
/** "Export for Analytics" columns (rows come from closures_export_analytics, Admin only). */
const CONVERSIONS_HEAD = ["FirstName", "LastName", "Country ISD Code", "Mobile No.", "Email Id", "Project Name", "Property For", "Property", "Property Type",
  "Property Location", "Status Name", "Converted Date", "Source Name", "Owner Name", "Created Date", "Next Reminder Date", "Latest Site Visit Done Date",
  "Total Visited Projects Name", "Site Visit Done Count", "IsSiteVisitDone", "Make Call Count"];

/** Closures: closed deals. "Closures - view" to see, "Closures - add/edit" to change (checked in SQL: closures.sql). */
export default function ClosuresPage() {
  const { permissions, user } = useSession();
  const allowed = !!permissions?.closuresView;
  // Period: Lifetime (every closure, no date limit) by default on every visit; Monthly is one month at a time.
  // Not remembered, so a new visit always opens on Lifetime.
  const [period, setPeriod] = useState<"lifetime" | "monthly">("lifetime");
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const range = period === "monthly" ? monthRange(month) : { from: null, to: null };
  const list = useApi(() => (allowed ? api.closuresList(range.from, range.to) : Promise.resolve(null)), [allowed, period, month]);
  const [f, setF] = useState({ owner: "", project: "", source: "", q: "" });
  const [editing, setEditing] = useState<Closure | "new" | null>(null);
  // Newest closure date first, then the newest entry: closures_list sends exactly that order
  // (closure_date desc, created_at desc); the stable sort here keeps it.
  const rows = useMemo(() => [...(list.data?.rows ?? [])].sort((x, y) => y.closureDate.localeCompare(x.closureDate)), [list.data]);
  const shown = useMemo(() => {
    const q = f.q.trim().toLowerCase(), qd = q.replace(/\D/g, "");
    return rows.filter((c) => (!f.owner || c.owner === f.owner) && (!f.project || c.project === f.project) && (!f.source || c.source === f.source)
      && (!q || fullName(c).toLowerCase().includes(q) || (qd.length >= 3 && c.mobile.includes(qd))));
  }, [rows, f]);

  const exportXlsx = async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shown.map((c) => ({
      "Closure date": c.closureDate, "Full name": c.fullName, Mobile: c.mobile,
      Project: c.project, "Property for": c.propertyFor, Property: c.property, "Property type": c.propertyType, Location: c.location,
      Source: c.source, Owner: c.owner, "Lead creation date": c.createdDate, "Visited projects": c.visitedProjectsText, Remarks: c.remarks,
    }))), "Closures");
    XLSX.writeFile(wb, `Y2B_Closures_${period === "monthly" ? month : "lifetime"}.xlsx`);
  };

  if (!allowed) return <EmptyState icon={Handshake} title="Closures aren't turned on for you" text="Ask Admin to switch on Closures – view." />;
  return (
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4 pb-20">
      <PageHeader title="Closures" subtitle={period === "monthly" ? "Closed deals in the chosen month, newest first." : "All closed deals, newest first."} actions={list.data?.canEdit ? <PrimaryButton onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Add closure</PrimaryButton> : undefined} />
      <div className="flex flex-wrap items-center gap-2">
        <Select value={period} onChange={(v) => setPeriod(v as "lifetime" | "monthly")} ariaLabel="Period" options={[{ value: "lifetime", label: "Lifetime" }, { value: "monthly", label: "Monthly" }]} />
        {period === "monthly" && <MonthField ariaLabel="Month" value={month} max={todayISO().slice(0, 7)} onChange={setMonth} />}
        <label className="relative min-w-0 flex-1 basis-full sm:basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Search name or mobile" aria-label="Search closures"
            className="min-h-10 w-full rounded-pill border border-surface-border bg-white py-2 pl-9 pr-3 text-base focus:outline-none focus:ring-2 focus:ring-brand sm:text-sm" />
        </label>
        <Select value={f.owner} onChange={(v) => setF({ ...f, owner: v })} ariaLabel="Filter by owner" options={all("All owners", rows.map((c) => c.owner))} />
        <Select value={f.project} onChange={(v) => setF({ ...f, project: v })} ariaLabel="Filter by project" options={all("All projects", rows.map((c) => c.project))} />
        <Select value={f.source} onChange={(v) => setF({ ...f, source: v })} ariaLabel="Filter by source" options={all("All sources", rows.map((c) => c.source))} />
        <SecondaryButton onClick={exportXlsx} disabled={!shown.length} className="ml-auto"><Download className="h-4 w-4" />Excel</SecondaryButton>
        {user?.role === "Admin" && <AnalyticsExportButton filterLabel="Owners" filePrefix="conversions" head={CONVERSIONS_HEAD} load={api.closuresExportAnalytics} />}
      </div>
      <p className="text-sm text-ink-muted" aria-label={`Closures: ${shown.length}`}>{shown.length} closure{shown.length === 1 ? "" : "s"}</p>

      {list.error ? <ErrorBanner message={list.error} onRetry={list.reload} /> : !list.data ? <Skeleton className="h-48" /> : !shown.length ? (
        <EmptyState icon={Handshake} title={rows.length ? "No closures match" : period === "monthly" ? "No closures this month" : "No closures yet"} />
      ) : (
        <>
          <Card className="hidden overflow-x-auto lg:block">
            <table className="w-full text-left text-sm" aria-label="Closures">
              <thead className={tableHeadCls}><tr>{["Date", "Customer", "Mobile", "Project", "Property", "Location", "Source", "Owner", "Lead created", ""].map((h) => <th key={h} className="px-3 py-2.5">{h}</th>)}</tr></thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id} className="border-b border-surface-border align-top last:border-0">
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-muted">{dayLabel(c.closureDate)}</td>
                    <td className="px-3 py-2.5 font-medium text-ink">{fullName(c)}{c.remarks && <span className="block text-xs font-normal text-ink-faint">{c.remarks}</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{showMobile(c.mobile)}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{c.project}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{[c.propertyFor, c.property, c.propertyType].filter(Boolean).join(" · ")}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{c.location}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{c.source}</td>
                    <td className="px-3 py-2.5" data-owner>{c.owner}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-muted" data-created>{c.createdDate ? dayLabel(c.createdDate) : ""}</td>
                    <td className="px-2 py-1.5">{list.data!.canEdit && <button type="button" onClick={() => setEditing(c)} aria-label={`Edit closure of ${fullName(c)}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-ink"><Pencil className="h-4 w-4" /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <ul className="space-y-2 lg:hidden" aria-label="Closures list">
            {shown.map((c) => (
              <li key={c.id}><Card className="p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-ink">{fullName(c)}</p>
                    <p className="text-xs text-ink-faint">{dayLabel(c.closureDate)} · {c.owner}{c.createdDate ? ` · lead ${dayLabel(c.createdDate)}` : ""}</p>
                  </div>
                  {list.data!.canEdit && <button type="button" onClick={() => setEditing(c)} aria-label={`Edit closure of ${fullName(c)}`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-ink"><Pencil className="h-4 w-4" /></button>}
                </div>
                <p className="mt-1.5 text-sm tabular-nums text-ink">{showMobile(c.mobile)}</p>
                <p className="mt-1 break-words text-sm text-ink-muted">{[c.project, [c.propertyFor, c.property, c.propertyType].filter(Boolean).join(" "), c.location].filter(Boolean).join(" · ")}</p>
                {c.remarks && <p className="mt-1 break-words text-xs text-ink-faint">{c.remarks}</p>}
              </Card></li>
            ))}
          </ul>
        </>
      )}
      {editing && list.data && <ClosureForm closure={editing === "new" ? null : editing} data={list.data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload(); }} />}
    </div>
  );
}

type Form = {
  fullName: string; mobile: string; projectId: string; propertyFor: string; property: string; propertyType: string;
  locationId: string; closureDate: string; sourceId: string; ownerId: string; createdDate: string; visitedProjectsText: string; remarks: string;
};
const blank = (): Form => ({
  fullName: "", mobile: "", projectId: "", propertyFor: "Buy", property: "", propertyType: "",
  locationId: "", closureDate: todayISO(), sourceId: "", ownerId: "", createdDate: todayISO(), visitedProjectsText: "", remarks: "",
});
const fromClosure = (c: Closure): Form => ({
  fullName: c.fullName, mobile: c.mobile, projectId: c.projectId ?? "", propertyFor: c.propertyFor,
  property: c.property, propertyType: c.propertyType, locationId: c.locationId ?? "", closureDate: c.closureDate, sourceId: c.sourceId ?? "", ownerId: c.ownerId ?? "",
  createdDate: c.createdDate ?? "", visitedProjectsText: c.visitedProjectsText, remarks: c.remarks,
});

function ClosureForm({ closure, data, onClose, onSaved }: { closure: Closure | null; data: ClosureList; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const lists = useListOptions();
  const [form, setForm] = useState<Form>(() => (closure ? fromClosure(closure) : blank()));
  const [saving, setSaving] = useState(false);
  // Drafts: kept until saved, Clear, or Ctrl+Shift+R. Clear = a fresh form (or the saved closure).
  const draft = useDraft(`closure:${closure?.id ?? "new"}`, form, setForm, { fresh: () => (closure ? fromClosure(closure) : blank()) });
  const set = (patch: Partial<Form>) => setForm((x) => ({ ...x, ...patch }));
  // An inactive owner stays on an old closure (shown as "Others"); new picks are active people only.
  const owners = [...data.owners, ...(closure?.ownerId && !data.owners.some((o) => o.id === closure.ownerId) ? [{ id: closure.ownerId, name: closure.owner }] : [])];
  const mobileBad = form.mobile.trim() !== "" && !cleanMobile(form.mobile);
  const save = async () => {
    if (!form.fullName.trim()) return toast("Enter the full name.", "error");
    if (!cleanMobile(form.mobile)) return toast("Enter a 10-digit mobile number.", "error");
    if (!form.closureDate) return toast("Pick the closure date.", "error");
    setSaving(true);
    try {
      await api.closureSave({ ...form, id: closure?.id, mobile: cleanMobile(form.mobile), projectId: form.projectId || null, locationId: form.locationId || null,
        sourceId: form.sourceId || null, ownerId: form.ownerId || null });
      draft.clear(); toast(closure ? "Closure saved." : "Closure added."); onSaved();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  const opt = (k: "location" | "source", keep: string) => [{ value: "", label: "None" }, ...pickable(lists, k, [keep]).map((i) => ({ value: i.id, label: i.name }))];
  return (
    <Modal open onClose={onClose} title={closure ? `Edit closure · ${fullName(closure)}` : "Add closure"} size="lg"
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Cancel</SecondaryButton><PrimaryButton onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</PrimaryButton></div>}>
      <DraftForm draft={draft} className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name"><input value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} className={inputCls} aria-label="Full name" /></Field>
        <Field label="Mobile">
          <input value={form.mobile} inputMode="numeric" onChange={(e) => set({ mobile: e.target.value })} onBlur={() => { const c = cleanMobile(form.mobile); if (c) set({ mobile: c }); }}
            className={inputCls} aria-label="Mobile" aria-invalid={mobileBad} placeholder="10 digits" />
        </Field>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Project</span>
          <Select variant="field" className="w-full" value={form.projectId} onChange={(v) => {
            const loc = lists?.project.find((p) => p.id === v)?.locationId;
            set({ projectId: v, ...(loc && !form.locationId ? { locationId: loc } : {}) });
          }} ariaLabel="Project" options={[{ value: "", label: closure?.projectText && !closure.projectId ? `${closure.projectText} (not in Lists)` : "None" }, ...pickable(lists, "project", [form.projectId]).map((p) => ({ value: p.id, label: p.name }))]} />
          <span className="mt-1 block text-xs text-ink-faint">{NOT_IN_LIST_NOTE}</span>
        </div>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Location</span>
          <Select variant="field" className="w-full" value={form.locationId} onChange={(v) => set({ locationId: v })} ariaLabel="Location" options={opt("location", form.locationId)} /></div>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Property for</span>
          <Select variant="field" className="w-full" value={form.propertyFor} onChange={(v) => set({ propertyFor: v })} ariaLabel="Property for" options={[{ value: "Buy", label: "Buy" }, { value: "Rent", label: "Rent" }]} /></div>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Property</span>
          <Select variant="field" className="w-full" value={form.property} onChange={(v) => set({ property: v })} ariaLabel="Property" placeholder="Choose"
            options={[{ value: "", label: "None" }, ...PROPERTY_KINDS.map((p) => ({ value: p, label: p })), ...(form.property && !(PROPERTY_KINDS as readonly string[]).includes(form.property) ? [{ value: form.property, label: form.property }] : [])]} /></div>
        <Field label="Property type"><input value={form.propertyType} onChange={(e) => set({ propertyType: e.target.value })} className={inputCls} aria-label="Property type" placeholder="e.g. 3 BHK" /></Field>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Closure date</span>
          <DatePicker variant="field" className="w-full" value={form.closureDate} max={todayISO()} onChange={(v) => set({ closureDate: v })} ariaLabel="Closure date" /></div>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Source</span>
          <Select variant="field" className="w-full" value={form.sourceId} onChange={(v) => set({ sourceId: v })} ariaLabel="Source" options={opt("source", form.sourceId)} /></div>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Owner</span>
          <Select variant="field" className="w-full" value={form.ownerId} onChange={(v) => set({ ownerId: v })} ariaLabel="Owner"
            options={[{ value: "", label: "None" }, ...owners.map((o) => ({ value: o.id, label: o.name }))]} /></div>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Lead creation date</span>
          <DatePicker variant="field" className="w-full" value={form.createdDate} max={todayISO()} onChange={(v) => set({ createdDate: v })} ariaLabel="Lead creation date" /></div>
        <div className="sm:col-span-2"><Field label="Visited projects"><input value={form.visitedProjectsText} onChange={(e) => set({ visitedProjectsText: e.target.value })} className={inputCls} aria-label="Visited projects" /></Field></div>
        <div className="sm:col-span-2"><Field label="Remarks"><textarea rows={2} value={form.remarks} onChange={(e) => set({ remarks: e.target.value })} className={inputCls} aria-label="Remarks" /></Field></div>
      </DraftForm>
    </Modal>
  );
}
