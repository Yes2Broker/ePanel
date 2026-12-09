"use client";
// Filters / search here are not drafts; the edit popup below keeps one.

import { useSession } from "@/context/session-context";
import { DraftForm, useDraft } from "@/lib/drafts";
import { useEffect, useMemo, useState } from "react";
import { Download, FileDown, MapPin, Pencil, Search, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { DatePicker, Select } from "@/components/ui/pickers";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorBanner, Skeleton, tableHeadCls } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cleanMobile, dayLabel, showMobile, svMinDate } from "@/lib/site-visits";
import { cn, todayISO } from "@/lib/utils";
import { projectChoices, rowNotes, rowProblem, toInput, VisitFields, type Draft } from "@/components/site-visits/fields";
import { NotInLists } from "@/components/ui/not-in-lists";
import { useListOptions } from "@/lib/lists";
import type { SvLookup, SvMeta, SvVisit } from "@/types";

const all = (label: string, xs: string[]) => [{ value: "", label }, ...xs.map((x) => ({ value: x, label: x }))];
// By the visit type's fixed meaning (Lists), so renames keep their colour.
/** Rs 62.50 -> "₹62.50" (whole rupees without decimals). */
export const rupees = (n: number) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;
const TYPE_CHIP: Record<string, string> = {
  first: "bg-brand-soft text-brand", revisit: "bg-status-warningBg text-status-warning",
  booking: "bg-status-successBg text-status-success", closure: "bg-surface text-ink", rent: "bg-surface text-ink-muted",
};
const chip = (v: SvVisit) => TYPE_CHIP[v.typeRole] ?? "bg-surface text-ink-muted";
/** A value that is old text, not in Lists. */
const old = (v: SvVisit, name: string) => !!name && v.notInLists.includes(name);

export function VisitsList({ meta, visits, loading, error, reload }: { meta: SvMeta; visits: SvVisit[] | null; loading: boolean; error: string; reload: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ group: "", person: "", project: "", source: "", type: "", from: "", to: "", q: "" });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const [history, setHistory] = useState<SvVisit | null>(null);
  // Admin only (full phone numbers; the database checks it too).
  const isAdmin = useSession().user?.role === "Admin";
  const [analytics, setAnalytics] = useState(false);
  const [editing, setEditing] = useState<SvVisit | null>(null);
  const [deleting, setDeleting] = useState<SvVisit | null>(null);
  const rows = useMemo(() => visits ?? [], [visits]);
  const uniq = (xs: string[]) => Array.from(new Set(xs.filter(Boolean))).sort((a, b) => a.localeCompare(b));

  const shown = useMemo(() => {
    const q = f.q.trim().toLowerCase(), qd = q.replace(/\D/g, "");
    return rows.filter((v) => (!f.group || v.group === f.group) && (!f.person || v.doneBy === f.person)
      && (!f.project || v.projects.includes(f.project)) && (!f.source || v.source === f.source) && (!f.type || v.type === f.type)
      && (!f.from || v.date >= f.from) && (!f.to || v.date <= f.to)
      && (!q || v.customer.toLowerCase().includes(q) || (qd.length >= 3 && v.phoneVisible && v.mobile.includes(qd))));
  }, [rows, f]);
  const month = todayISO().slice(0, 7);
  const counts = [
    ["Total", shown.length], ["First visits", shown.filter((v) => v.typeRole === "first").length],
    ["Revisits", shown.filter((v) => v.typeRole === "revisit").length], ["Bookings this month", shown.filter((v) => v.typeRole === "booking" && v.date.startsWith(month)).length],
  ] as const;

  const exportXlsx = async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shown.map((v) => ({
      Date: v.date, Group: v.group, "Done by": v.doneBy, Customer: v.customer, Mobile: v.mobile, // already masked by the server when not visible
      Location: v.locality, "Project(s)": v.projects.join(", "), Source: v.source, Type: v.type, Km: v.km ?? "", "Amount (Rs)": v.amount ?? "", Remarks: v.remarks,
    }))), "Site Visits");
    XLSX.writeFile(wb, `Y2B_Site_Visits_${todayISO()}.xlsx`);
  };
  const del = async () => {
    if (!deleting) return;
    try { await api.svDelete(deleting.id); toast("Visit deleted."); setDeleting(null); reload(); } catch (e) { toast(errorMessage(e), "error"); }
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {counts.map(([l, n]) => (
          <Card key={l} className="p-3"><p className="text-xs text-ink-faint">{l}</p><p className="text-xl font-semibold text-ink" aria-label={`${l}: ${n}`}>{n}</p></Card>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-full sm:basis-56">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Search name or mobile" aria-label="Search visits"
            className="min-h-10 w-full rounded-pill border border-surface-border bg-white py-2 pl-9 pr-3 text-base focus:outline-none focus:ring-2 focus:ring-brand sm:text-sm" />
        </label>
        {meta.manager && <Select value={f.group} onChange={(v) => set({ group: v })} ariaLabel="Filter by group" options={all("All groups", uniq(rows.map((v) => v.group)))} />}
        <Select value={f.person} onChange={(v) => set({ person: v })} ariaLabel="Filter by person" options={all("Everyone", uniq(rows.map((v) => v.doneBy)))} />
        <Select value={f.project} onChange={(v) => set({ project: v })} ariaLabel="Filter by project" options={all("All projects", uniq(rows.flatMap((v) => v.projects)))} />
        <Select value={f.source} onChange={(v) => set({ source: v })} ariaLabel="Filter by source" options={all("All sources", uniq(rows.map((v) => v.source)))} />
        <Select value={f.type} onChange={(v) => set({ type: v })} ariaLabel="Filter by type" options={all("All types", uniq(rows.map((v) => v.type)))} />
        <DatePicker value={f.from} onChange={(v) => set({ from: v })} max={f.to || undefined} ariaLabel="From date" placeholder="From" />
        <DatePicker value={f.to} onChange={(v) => set({ to: v })} min={f.from || undefined} ariaLabel="To date" placeholder="To" />
        {Object.values(f).some(Boolean) && <button type="button" onClick={() => setF({ group: "", person: "", project: "", source: "", type: "", from: "", to: "", q: "" })} className="min-h-10 px-2 text-sm font-medium text-brand">Clear</button>}
        <SecondaryButton onClick={exportXlsx} disabled={!shown.length} className="ml-auto"><Download className="h-4 w-4" />Excel</SecondaryButton>
        {isAdmin && <SecondaryButton onClick={() => setAnalytics(true)}><FileDown className="h-4 w-4" />Export for Analytics</SecondaryButton>}
      </div>

      {error ? <ErrorBanner message={error} onRetry={reload} /> : loading && !visits ? <Skeleton className="h-48" /> : !shown.length ? (
        <EmptyState icon={MapPin} title={rows.length ? "No visits match" : "No site visits yet"} text={rows.length ? "Try other filters." : undefined} />
      ) : (
        <>
          <Card className="hidden overflow-x-auto lg:block">
            <table className="w-full text-left text-sm" aria-label="Site visits">
              <thead className={tableHeadCls}><tr>{["Date", "Done by", "Customer", "Mobile", "Location", "Project(s)", "Source", "Type", "Km", "Amount", "Remarks", ""].map((h) => <th key={h} className="px-3 py-2.5">{h}</th>)}</tr></thead>
              <tbody>
                {shown.map((v) => (
                  <tr key={v.id} className="border-b border-surface-border last:border-0 align-top">
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-muted">{dayLabel(v.date)}</td>
                    <td className="px-3 py-2.5">{v.doneBy}{meta.manager && <span className="block text-xs text-ink-faint">{v.group}</span>}</td>
                    <td className="px-3 py-2.5"><button type="button" onClick={() => setHistory(v)} className="text-left font-medium text-ink underline-offset-2 hover:underline">{v.customer}</button></td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums" data-mobile>{showMobile(v.mobile)}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{v.locality}{old(v, v.locality) && <NotInLists />}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{v.projects.map((p, i) => <span key={p}>{i > 0 && ", "}{p}{old(v, p) && <NotInLists />}</span>)}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{v.source}{old(v, v.source) && <NotInLists />}</td>
                    <td className="px-3 py-2.5"><span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", chip(v))}>{v.type}</span>{old(v, v.type) && <NotInLists />}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-muted" data-km>{v.km ?? ""}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink" data-amount>{v.amount != null ? rupees(v.amount) : ""}</td>
                    <td className="max-w-[14rem] px-3 py-2.5 text-ink-muted">{v.remarks}</td>
                    <td className="whitespace-nowrap px-2 py-1.5"><Actions v={v} onEdit={setEditing} onDelete={setDeleting} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <ul className="space-y-2 lg:hidden" aria-label="Site visits list">
            {shown.map((v) => (
              <li key={v.id}><Card className="p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button type="button" onClick={() => setHistory(v)} className="break-words text-left font-semibold text-ink">{v.customer}</button>
                    <p className="text-xs text-ink-faint">{dayLabel(v.date)} · {v.doneBy}{meta.manager ? ` · ${v.group}` : ""}</p>
                  </div>
                  <Actions v={v} onEdit={setEditing} onDelete={setDeleting} />
                </div>
                <p className="mt-1.5 text-sm tabular-nums text-ink" data-mobile>{showMobile(v.mobile)}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className={cn("rounded-full px-2 py-0.5 font-medium", chip(v))}>{v.type}</span>
                  {v.notInLists.length > 0 && <NotInLists />}
                  {v.source && <span className="rounded-full bg-surface px-2 py-0.5 text-ink-muted">{v.source}</span>}
                </div>
                {(v.projects.length > 0 || v.locality) && <p className="mt-1.5 break-words text-sm text-ink-muted">{[v.projects.join(", "), v.locality].filter(Boolean).join(" · ")}</p>}
                {v.km != null && <p className="mt-1 text-sm tabular-nums text-ink-muted">{v.km} km{v.amount != null ? ` · ${rupees(v.amount)}` : ""}</p>}
                {v.remarks && <p className="mt-1 break-words text-xs text-ink-faint">{v.remarks}</p>}
              </Card></li>
            ))}
          </ul>
        </>
      )}

      <HistoryModal visit={history} onClose={() => setHistory(null)} />
      {analytics && <AnalyticsExport meta={meta} onClose={() => setAnalytics(false)} />}
      {editing && <EditModal meta={meta} visit={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title="Delete this visit?" size="sm"
        footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={() => setDeleting(null)}>Cancel</SecondaryButton><PrimaryButton onClick={del} className="bg-status-danger hover:bg-status-danger/90">Delete</PrimaryButton></div>}>
        <p className="text-sm text-ink-muted">{deleting && `${deleting.customer}, ${dayLabel(deleting.date)}, by ${deleting.doneBy}. This can't be undone.`}</p>
      </Modal>
    </div>
  );
}

function Actions({ v, onEdit, onDelete }: { v: SvVisit; onEdit: (v: SvVisit) => void; onDelete: (v: SvVisit) => void }) {
  if (!v.canEdit) return null;
  return (
    <span className="flex shrink-0">
      {v.groupId && <button type="button" onClick={() => onEdit(v)} aria-label={`Edit visit of ${v.customer}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-ink"><Pencil className="h-4 w-4" /></button>}
      <button type="button" onClick={() => onDelete(v)} aria-label={`Delete visit of ${v.customer}`} className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-status-danger"><Trash2 className="h-4 w-4" /></button>
    </span>
  );
}

function HistoryModal({ visit, onClose }: { visit: SvVisit | null; onClose: () => void }) {
  const [list, setList] = useState<SvVisit[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    setList(null); setErr("");
    if (visit) api.svHistory(visit.id).then(setList).catch((e) => setErr(errorMessage(e)));
  }, [visit]);
  return (
    <Modal open={!!visit} onClose={onClose} title={visit ? `${visit.customer}: visit history` : ""} subtitle={visit ? showMobile(visit.mobile) : undefined}>
      {err ? <p className="text-sm text-status-danger">{err}</p> : !list ? <Skeleton className="h-24" /> : (
        <ol className="space-y-2" aria-label="Visit history">
          {list.map((h) => (
            <li key={h.id} className="rounded-xl border border-surface-border p-3 text-sm">
              <p className="font-medium text-ink">{dayLabel(h.date)} · {h.type}</p>
              <p className="text-ink-muted">{h.doneBy} ({h.group}) · <span className="tabular-nums" data-mobile>{showMobile(h.mobile)}</span>{h.projects.length ? ` · ${h.projects.join(", ")}` : ""}</p>
              {h.remarks && <p className="text-xs text-ink-faint">{h.remarks}</p>}
            </li>
          ))}
        </ol>
      )}
    </Modal>
  );
}

function EditModal({ meta, visit, onClose, onSaved }: { meta: SvMeta; visit: SvVisit; onClose: () => void; onSaved: () => void }) {
  // Leaders: the date stays within 3 months back (Admin: no limit).
  const minDate = meta.manager ? undefined : svMinDate(todayISO());
  const toast = useToast();
  const group = meta.groups.find((g) => g.id === visit.groupId);
  const lists = useListOptions();
  const [d, setD] = useState<Draft>({
    key: visit.id, id: visit.id, date: visit.date, doneById: visit.doneById, doneByName: visit.doneById ? "" : visit.doneBy, other: !visit.doneById,
    customer: visit.customer, mobile: visit.mobile, locationId: visit.locationId, projectIds: visit.projectIds, sourceId: visit.sourceId, typeId: visit.typeId, km: visit.km != null ? String(visit.km) : "",
    remarks: visit.remarks, typeTouched: true, legacy: visit.notInLists, imported: visit.imported,
  });
  // Drafts: kept until saved, Clear, or Ctrl+Shift+R.
  const draft = useDraft(`sv-edit:${visit.id}`, d, setD);
  const [lookup, setLookup] = useState<SvLookup>({});
  const m = cleanMobile(d.mobile);
  useEffect(() => { if (m) api.svLookup([m]).then(setLookup).catch(() => undefined); }, [m]);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!group) return;
    const p = rowProblem(d, minDate, group.kmEnabled);
    if (p) return toast(`${p[0].toUpperCase()}${p.slice(1)}.`, "error");
    setSaving(true);
    try { await api.svSave(group.id, [toInput(d)], false); draft.clear(); toast("Visit updated."); onSaved(); } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  if (!group) return null;
  const notes = rowNotes(d, lookup, []);
  return (
    <Modal open onClose={onClose} title="Edit visit" subtitle={group.name} size="lg"
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Cancel</SecondaryButton><PrimaryButton onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</PrimaryButton></div>}>
      <DraftForm draft={draft}>
        <VisitFields d={d} group={group} minDate={minDate} lists={lists} projects={projectChoices(meta, lists, group.id, d.projectIds)} notes={{ before: null, dup: notes.dup }} onChange={(p) => setD((x) => ({ ...x, ...p }))} />
      </DraftForm>
    </Modal>
  );
}

/** "Export for Analytics" (Admin): every visit of one group or all groups as a CSV for the analytics tool. */
const CSV_HEAD = ["Date", "Visit Done By", "CustomerName", "Mobile No.", "Location", "Visited Project", "Source"];
const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
function AnalyticsExport({ meta, onClose }: { meta: SvMeta; onClose: () => void }) {
  const toast = useToast();
  const [group, setGroup] = useState("");
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const rows = await api.svExportAnalytics(group || null);
      const lines = [CSV_HEAD.join(","), ...rows.map(([date, by, customer, mobile, loc, projects, source]) => {
        const [y, m, d] = String(date).split("-");
        return [`${d}/${m}/${y}`, by, customer, mobile, loc, projects, source].map((x) => csvCell(String(x ?? ""))).join(",");
      })];
      const name = group ? (meta.groups.find((g) => g.id === group)?.name ?? "group").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "") : "all";
      const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `site_visits_${name}_${todayISO()}.csv`; a.click(); URL.revokeObjectURL(a.href);
      toast(`${rows.length} visit${rows.length === 1 ? "" : "s"} exported.`); onClose();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Export for Analytics" size="sm"
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Cancel</SecondaryButton><PrimaryButton onClick={download} disabled={busy}><Download className="h-4 w-4" />{busy ? "Preparing…" : "Download CSV"}</PrimaryButton></div>}>
      <div className="space-y-3">
        <span className="block text-xs font-medium text-ink-muted">Group</span>
        <Select variant="field" className="w-full" value={group} onChange={setGroup} ariaLabel="Export group" autoSingle={false}
          options={[{ value: "", label: "All groups" }, ...meta.groups.map((g) => ({ value: g.id, label: g.name }))]} />
        <p className="text-xs text-ink-faint">Every visit (all dates, oldest first) with full mobile numbers. Columns: {CSV_HEAD.join(", ")}.</p>
      </div>
    </Modal>
  );
}
