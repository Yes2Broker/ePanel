"use client";
// The month picker and employee filter are filters; the Add KM form keeps a draft (useDraft).

import { useState } from "react";
import { Car, Download, Pencil, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { DatePicker, MonthField, Select } from "@/components/ui/pickers";
import { EmptyState, ErrorBanner, Skeleton, tableHeadCls } from "@/components/ui/page";
import { Field, Modal, inputCls } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { DraftForm, useDraft } from "@/lib/drafts";
import { api, errorMessage } from "@/lib/api";
import type { TaExtra, TaExtraInput, TaMonth } from "@/types";
import { useApi } from "@/lib/use-api";
import { dayLabel } from "@/lib/site-visits";
import { rupees } from "@/components/site-visits/visits-list";
import { cn, todayISO } from "@/lib/utils";

const ExtraChip = () => <span className="ml-1.5 inline-block whitespace-nowrap rounded-full bg-brand-soft px-2 py-0.5 align-middle text-[11px] font-semibold text-brand">Extra KM</span>;

/**
 * Attendance > Travel allowance: one row per Site Visit with kilometres (km x the visit's saved rate),
 * plus extra kilometres Admin / HR add (builder meeting etc.; "Extra KM").
 * Admin sees everyone (with an employee filter); everyone else, HR included, only their own (the
 * database decides: supabase/travel_allowance.sql).
 */
export function TravelAllowance() {
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [emp, setEmp] = useState("");
  const ta = useApi(() => api.travelAllowance(month, emp || null), [month, emp]);
  const d = ta.data;
  const toast = useToast();
  const [form, setForm] = useState<TaExtraInput | null>(null);
  const draft = useDraft(form ? `ta-extra:${form.id ?? "new"}` : null, form, setForm);
  const [deleting, setDeleting] = useState<TaExtra | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!form) return;
    setBusy(true);
    try {
      await api.taExtraSave(form);
      draft.clear(); toast(form.id ? "Kilometres updated." : "Kilometres added."); setForm(null); ta.reload();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try { await api.taExtraDelete(deleting.id); toast("Entry deleted."); setDeleting(null); ta.reload(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  const blank = (): TaExtraInput => ({ date: todayISO(), employeeId: d?.admin && emp ? emp : "", projectId: "", km: "", reason: "" });
  const totalKm = (d?.rows ?? []).reduce((s, r) => s + Number(r.km), 0);
  const extraCount = (d?.rows ?? []).filter((r) => r.kind === "Extra").length;
  const visitCount = (d?.rows.length ?? 0) - extraCount;
  const exportXlsx = async () => {
    if (!d) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    const rows = d.rows.map((r) => ({ Date: r.date, ...(d.admin ? { Employee: r.employee } : {}), Type: r.kind === "Extra" ? "Extra KM" : "Site visit", "Customer / reason": r.customer, "Project(s)": r.projects.join(", "), Km: Number(r.km), "Rate (Rs/km)": Number(r.rate), "Amount (Rs)": Number(r.amount) }));
    rows.push({ Date: "Total", ...(d.admin ? { Employee: "" } : {}), Type: "", "Customer / reason": "", "Project(s)": "", Km: Math.round(totalKm * 10) / 10, "Rate (Rs/km)": "" as unknown as number, "Amount (Rs)": Number(d.total) });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Travel allowance");
    XLSX.writeFile(wb, `Y2B_Travel_Allowance_${month}.xlsx`);
  };
  return (
    <section className="space-y-3" aria-label="Travel allowance">
      <div className="flex flex-wrap items-center gap-2">
        <MonthField ariaLabel="Month" value={month} max={todayISO().slice(0, 7)} onChange={setMonth} />
        {d?.admin && (
          <Select value={emp} onChange={setEmp} ariaLabel="Employee" placeholder="All employees" autoSingle={false}
            options={[{ value: "", label: "All employees" }, ...d.employees.map((e) => ({ value: e.id, label: e.name }))]} />
        )}
        <div className="ml-auto flex gap-2">
          <SecondaryButton onClick={exportXlsx} disabled={!d?.rows.length}><Download className="h-4 w-4" />Excel</SecondaryButton>
          {d?.canAddKm && <PrimaryButton onClick={() => setForm(blank())}><Plus className="h-4 w-4" />Add KM</PrimaryButton>}
        </div>
      </div>
      <Card className="flex flex-wrap items-baseline gap-x-6 gap-y-1 p-4">
        <p className="text-sm text-ink-muted">Month total</p>
        <p className="text-2xl font-semibold tabular-nums text-ink" aria-label="Month total" data-ta-total>{rupees(Number(d?.total ?? 0))}</p>
        <p className="text-sm tabular-nums text-ink-faint">{visitCount} visit{visitCount === 1 ? "" : "s"}{extraCount ? ` · ${extraCount} extra` : ""} · {Math.round(totalKm * 10) / 10} km</p>
      </Card>
      {ta.error ? <ErrorBanner message={ta.error} onRetry={ta.reload} /> : !d ? <Skeleton className="h-40" /> : !d.rows.length ? (
        <EmptyState icon={Car} title="No travel allowance this month" text="Site visits with kilometres and extra kilometres show here." />
      ) : (
        <>
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm" aria-label="Travel allowance rows">
              <thead className={tableHeadCls}><tr>{["Date", ...(d.admin ? ["Employee"] : []), "Customer / reason", "Project", "Km", "Rate", "Amount"].map((h) => <th key={h} className={`px-3 py-2.5 ${["Km", "Rate", "Amount"].includes(h) ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={`${r.kind}:${r.id}`} className="border-b border-surface-border last:border-0" data-ta-row={r.kind}>
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-muted">{dayLabel(r.date)}</td>
                    {d.admin && <td className="px-3 py-2.5">{r.employee}</td>}
                    <td className="px-3 py-2.5 text-ink">{r.customer}{r.kind === "Extra" && <ExtraChip />}{r.doneBy && r.doneBy !== r.employee && <span className="block text-xs text-ink-faint" data-visit-by>Visit by {r.doneBy}</span>}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{r.projects.join(", ")}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{Number(r.km)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-muted">{rupees(Number(r.rate))}</td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums">{rupees(Number(r.amount))}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="border-t border-surface-border font-semibold"><td className="px-3 py-2.5" colSpan={d.admin ? 4 : 3}>Total</td><td className="px-3 py-2.5 text-right tabular-nums">{Math.round(totalKm * 10) / 10}</td><td /><td className="px-3 py-2.5 text-right tabular-nums">{rupees(Number(d.total))}</td></tr></tfoot>
            </table>
          </Card>
          <ul className="space-y-2 md:hidden" aria-label="Travel allowance list">
            {d.rows.map((r) => (
              <li key={`${r.kind}:${r.id}`}><Card className="p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-words font-medium text-ink">{r.customer}{r.kind === "Extra" && <ExtraChip />}</p>
                    {r.doneBy && r.doneBy !== r.employee && <p className="text-xs text-ink-faint">Visit by {r.doneBy}</p>}
                    <p className="text-xs text-ink-faint">{dayLabel(r.date)}{d.admin ? ` · ${r.employee}` : ""}</p>
                  </div>
                  <p className="shrink-0 font-semibold tabular-nums text-ink">{rupees(Number(r.amount))}</p>
                </div>
                <p className="mt-1 text-sm tabular-nums text-ink-muted">{Number(r.km)} km × {rupees(Number(r.rate))}{r.projects.length ? ` · ${r.projects.join(", ")}` : ""}</p>
              </Card></li>
            ))}
          </ul>
        </>
      )}

      {d?.canAddKm && <ExtraList d={d} onEdit={(x) => setForm({ id: x.id, date: x.date, employeeId: x.employeeId, projectId: x.projectId, km: String(x.km), reason: x.reason })} onDelete={setDeleting} />}
      {form && d && <ExtraForm form={form} setForm={setForm} d={d} busy={busy} onSave={save} draft={draft} />}
      {deleting && (
        <Modal open onClose={() => setDeleting(null)} title="Delete these kilometres?" size="sm"
          footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={() => setDeleting(null)}>Cancel</SecondaryButton>
            <PrimaryButton onClick={remove} disabled={busy} className="bg-status-danger hover:bg-status-danger/90">Delete</PrimaryButton></div>}>
          <p className="text-sm text-ink">{deleting.employee} · {dayLabel(deleting.date)} · {Number(deleting.km)} km · {deleting.reason}. It stops counting in the travel allowance.</p>
        </Modal>
      )}
    </section>
  );
}

/** Admin / HR: every extra kilometre entry this month (all employees), to edit or delete. */
function ExtraList({ d, onEdit, onDelete }: { d: TaMonth; onEdit: (x: TaExtra) => void; onDelete: (x: TaExtra) => void }) {
  const list = d.extras ?? [];
  return (
    <section className="space-y-2 pt-2" aria-label="Extra kilometres">
      <div>
        <h2 className="text-sm font-semibold text-ink">Extra kilometres</h2>
        <p className="text-xs text-ink-muted">Kilometres other than site visits (builder meeting etc.), added by Admin or HR. Paid at the employee&apos;s rate per km.</p>
      </div>
      {!list.length ? <p className="rounded-2xl bg-white px-4 py-3 text-sm text-ink-faint shadow-card">None this month. Use Add KM.</p> : (
        <Card className="overflow-hidden p-0">
          <ul className="divide-y divide-surface-border">
            {list.map((x) => (
              <li key={x.id} className="flex items-start gap-3 px-4 py-3" data-extra={x.reason}>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">{x.employee} <span className="font-normal text-ink-muted">· {Number(x.km)} km{x.amount != null ? ` · ${rupees(Number(x.amount))}` : ""}</span></p>
                  <p className="break-words text-sm text-ink-muted">{x.reason}</p>
                  <p className="text-xs text-ink-faint">{dayLabel(x.date)} · {x.project}{x.addedBy ? ` · by ${x.addedBy}` : ""}</p>
                </div>
                <button type="button" aria-label={`Edit ${x.reason}`} onClick={() => onEdit(x)} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface hover:text-ink"><Pencil className="h-4 w-4" /></button>
                <button type="button" aria-label={`Delete ${x.reason}`} onClick={() => onDelete(x)} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-status-dangerBg hover:text-status-danger"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

function ExtraForm({ form, setForm, d, busy, onSave, draft }: {
  form: TaExtraInput; setForm: (f: TaExtraInput | null) => void; d: TaMonth; busy: boolean; onSave: () => void; draft: ReturnType<typeof useDraft<TaExtraInput | null>>;
}) {
  const set = (patch: Partial<TaExtraInput>) => setForm({ ...form, ...patch });
  const km = Number(form.km);
  const ready = form.date && form.employeeId && form.projectId && form.km.trim() && km >= 0.1 && km <= 500 && form.reason.trim();
  return (
    <Modal open onClose={() => setForm(null)} title={form.id ? "Edit kilometres" : "Add kilometres"} subtitle="For travel other than a site visit, e.g. a builder meeting." size="md"
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={() => setForm(null)}>Cancel</SecondaryButton>
        <PrimaryButton onClick={onSave} disabled={busy || !ready}>{busy ? "Saving…" : "Save"}</PrimaryButton></div>}>
      <DraftForm draft={draft} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><DatePicker variant="field" value={form.date} max={todayISO()} onChange={(v) => set({ date: v })} ariaLabel="Date" /></Field>
          <Field label="KM">
            <input type="number" inputMode="decimal" min={0.1} max={500} step={0.1} value={form.km} onChange={(e) => set({ km: e.target.value })} aria-label="KM" placeholder="e.g. 18" className={inputCls} />
          </Field>
        </div>
        <Field label="Employee">
          <Select variant="field" className="w-full" ariaLabel="Employee" value={form.employeeId} onChange={(v) => set({ employeeId: v })} placeholder="Pick the employee"
            options={d.employees.map((e) => ({ value: e.id, label: e.name }))} />
        </Field>
        <Field label="Project">
          <Select variant="field" className="w-full" ariaLabel="Project" value={form.projectId} onChange={(v) => set({ projectId: v })} placeholder="Pick the project"
            options={(d.projects ?? []).map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
        <Field label="Reason">
          <textarea value={form.reason} onChange={(e) => set({ reason: e.target.value })} aria-label="Reason" maxLength={500} rows={2} placeholder="e.g. Builder meeting at the site office" className={cn(inputCls, "min-h-[4.5rem] py-2")} />
        </Field>
        <p className="text-xs text-ink-muted">Amount = KM × the employee&apos;s rate per km, the same as site visits.</p>
      </DraftForm>
    </Modal>
  );
}
