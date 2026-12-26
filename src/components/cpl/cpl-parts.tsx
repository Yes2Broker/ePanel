"use client";

import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { DatePicker, Select } from "@/components/ui/pickers";
import { Field, Modal, inputCls } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { DraftForm, useDraft, useDraftFields } from "@/lib/drafts";
import { addDays, formatDate } from "@/lib/utils";
import type { CplData, CplProject, CplSubscription, CplSubscriptionInput } from "@/types";

/** "₹ 1,23,456.5" (0 shows as ₹ 0). */
export const rupees = (n: number | null | undefined) => (n == null ? "–" : `₹ ${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);

/** Last day of a subscription: activation + months - 1 day (same as private.cpl_sub_end). */
export function subEnd(activation: string, months: number) {
  if (!activation || !(months > 0)) return "";
  const [y, m, d] = activation.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return addDays(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10), -1);
}

/**
 * Dates a new project would get on this platform, the same way cpl_project_save picks them: the running
 * subscription with a free place (ending first), else the next one to start.
 */
export function projectDates(data: CplData, sourceId: string): { activation: string; termination: string; sub: CplSubscription } | { error: string } | null {
  if (!sourceId) return null;
  const name = data.platforms.find((p) => p.id === sourceId)?.name ?? "this platform";
  const live = data.subscriptions.filter((s) => s.sourceId === sourceId && s.endDate >= data.today);
  const free = live.filter((s) => s.used < s.projects).sort((a, b) => {
    const ra = a.activationDate <= data.today, rb = b.activationDate <= data.today;
    if (ra !== rb) return ra ? -1 : 1;
    return (ra ? a.endDate.localeCompare(b.endDate) : a.activationDate.localeCompare(b.activationDate));
  });
  const sub = free[0];
  if (!sub) return { error: live.length ? `All projects in the ${name} package are used. Add a new subscription first.` : `No running ${name} subscription. Add one under Subscriptions first.` };
  const activation = sub.activationDate > data.today ? sub.activationDate : data.today;
  const end = addDays(activation, sub.validityDays - 1);
  return { activation, termination: end < sub.endDate ? end : sub.endDate, sub };
}

const blankSub = (): CplSubscriptionInput => ({ sourceId: "", cost: "", projects: "", validityDays: "", activationDate: "", validityMonths: "" });
const fromSub = (s: CplSubscription): CplSubscriptionInput => ({
  sourceId: s.sourceId, cost: String(s.cost), projects: String(s.projects), validityDays: String(s.validityDays), activationDate: s.activationDate, validityMonths: String(s.validityMonths),
});

export function SubscriptionForm({ sub, data, onClose, onSaved }: { sub: CplSubscription | null; data: CplData; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<CplSubscriptionInput>(() => (sub ? fromSub(sub) : blankSub()));
  const [saving, setSaving] = useState(false);
  const draft = useDraft(`cpl-subscription:${sub?.id ?? "new"}`, form, setForm, { fresh: () => (sub ? fromSub(sub) : blankSub()) });
  const set = (patch: Partial<CplSubscriptionInput>) => setForm((x) => ({ ...x, ...patch }));
  const num = (k: keyof CplSubscriptionInput, label: string, hint: string, decimal = false) => (
    <Field label={label}>
      <input value={form[k]} inputMode={decimal ? "decimal" : "numeric"} onChange={(e) => set({ [k]: e.target.value.replace(decimal ? /[^\d.]/g : /\D/g, "") })}
        className={inputCls} aria-label={label} placeholder={hint} />
    </Field>
  );
  const end = subEnd(form.activationDate, Number(form.validityMonths));
  const perProject = Number(form.cost) >= 0 && Number(form.projects) > 0 && form.cost !== "" ? Number(form.cost) / Number(form.projects) : null;
  const save = async () => {
    if (!form.sourceId) return toast("Pick the platform.", "error");
    if (form.cost === "") return toast("Enter the subscription cost.", "error");
    if (!(Number(form.projects) > 0)) return toast("Enter the number of projects in the package.", "error");
    if (!(Number(form.validityDays) > 0)) return toast("Enter the validity of a project in days.", "error");
    if (!form.activationDate) return toast("Pick the activation date.", "error");
    if (!(Number(form.validityMonths) > 0)) return toast("Enter the validity period in months.", "error");
    setSaving(true);
    try { await api.cplSubscriptionSave(sub?.id ?? null, form); draft.clear(); toast(sub ? "Subscription saved." : "Subscription added."); onSaved(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={onClose} title={sub ? `Edit subscription · ${sub.platform}` : "Add subscription"} size="lg"
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Cancel</SecondaryButton><PrimaryButton onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</PrimaryButton></div>}>
      <DraftForm draft={draft} className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><span className="mb-1.5 block text-xs font-medium text-ink-muted">Platform</span>
          <Select variant="field" className="w-full" value={form.sourceId} onChange={(v) => set({ sourceId: v })} ariaLabel="Platform" placeholder="Choose"
            disabled={!!sub && sub.used > 0} options={data.platforms.map((p) => ({ value: p.id, label: p.name }))} />
          <span className="mt-1 block text-xs text-ink-faint">Platforms are the Sources in Lists.{sub && sub.used > 0 ? " It has projects, so the platform stays." : ""}</span>
        </div>
        {num("cost", "Subscription cost (₹)", "e.g. 50000", true)}
        {num("projects", "Number of projects in package", "e.g. 5")}
        {num("validityDays", "Validity of project (days)", "e.g. 30")}
        {num("validityMonths", "Validity period (months)", "e.g. 12")}
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Subscription activation date</span>
          <DatePicker variant="field" className="w-full" value={form.activationDate} onChange={(v) => set({ activationDate: v })} ariaLabel="Subscription activation date" /></div>
        <div className="rounded-xl bg-surface px-3.5 py-2.5 text-sm" data-sub-preview>
          <p className="text-ink-muted">Ends: <span className="font-medium text-ink">{end ? formatDate(end) : "–"}</span></p>
          <p className="text-ink-muted">Cost per project: <span className="font-medium text-ink">{perProject == null ? "–" : rupees(Math.round(perProject * 100) / 100)}</span></p>
        </div>
      </DraftForm>
    </Modal>
  );
}

export function ProjectForm({ project, data, onClose, onSaved }: { project: CplProject | null; data: CplData; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(project?.name ?? "");
  const [sourceId, setSourceId] = useState(project?.sourceId ?? "");
  const [saving, setSaving] = useState(false);
  const draft = useDraftFields(`cpl-project:${project?.id ?? "new"}`, { name: [name, setName], sourceId: [sourceId, setSourceId] },
    { fresh: () => ({ name: project?.name ?? "", sourceId: project?.sourceId ?? "" }) });
  const dates = project ? { activation: project.activationDate, termination: project.terminationDate } : projectDates(data, sourceId);
  const suggestions = data.crmProjects[sourceId] ?? [];
  const save = async () => {
    if (!name.trim()) return toast("Enter the project name.", "error");
    if (!project && !sourceId) return toast("Pick the platform.", "error");
    if (dates && "error" in dates) return toast(dates.error, "error");
    setSaving(true);
    try { await api.cplProjectSave(project?.id ?? null, name, project ? null : sourceId); draft.clear(); toast(project ? "Project saved." : "Project added."); onSaved(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={onClose} title={project ? `Edit project · ${project.name}` : "Add project"}
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Cancel</SecondaryButton><PrimaryButton onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</PrimaryButton></div>}>
      <DraftForm draft={draft} className="space-y-3">
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} aria-label="Project name" placeholder="As written in the CRM" list="cpl-crm-projects" />
          <datalist id="cpl-crm-projects">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
        </Field>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Platform</span>
          <Select variant="field" className="w-full" value={sourceId} onChange={setSourceId} ariaLabel="Platform" placeholder="Choose" disabled={!!project}
            options={data.platforms.map((p) => ({ value: p.id, label: p.name }))} />
          {project && <span className="mt-1 block text-xs text-ink-faint">To move it to another platform, remove it and add it again.</span>}
        </div>
        <div className="rounded-xl bg-surface px-3.5 py-2.5 text-sm" data-project-dates>
          {!dates ? <p className="text-ink-faint">Pick the platform: the dates come from its subscription.</p>
            : "error" in dates ? <p className="text-status-danger">{dates.error}</p>
            : <>
                <p className="text-ink-muted">Activation date: <span className="font-medium text-ink" data-activation>{formatDate(dates.activation)}</span></p>
                <p className="text-ink-muted">Termination date: <span className="font-medium text-ink" data-termination>{formatDate(dates.termination)}</span></p>
              </>}
        </div>
      </DraftForm>
    </Modal>
  );
}

/**
 * "Upload CRM data": the master data file is read in a Web Worker (cpl-worker.ts); only
 * (source, project, date, count) rows go to cpl_upload.
 */
export function CplUploadButton({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return toast("Upload the CRM master data as .xlsx or .csv.", "error");
    setBusy("Reading the file…");
    const worker = new Worker(new URL("./cpl-worker.ts", import.meta.url));
    try {
      const buf = await file.arrayBuffer();
      const out = await new Promise<{ ok: boolean; rows?: { source: string; project: string; date: string; count: number }[]; total?: number; dated?: boolean; hasProject?: boolean; error?: string }>((resolve) => {
        worker.onmessage = (e) => resolve(e.data);
        worker.onerror = () => resolve({ ok: false, error: "Couldn't read the file." });
        worker.postMessage({ name: file.name, buf }, [buf]);
      });
      if (!out.ok || !out.rows) throw new Error(out.error);
      if (!out.total) throw new Error("No leads found in the file.");
      setBusy("Saving…");
      await api.cplUpload(out.rows, out.total, !!out.dated);
      const missing = [!out.hasProject && "Project", !out.dated && "Created Date"].filter(Boolean).join(" and ");
      toast(`${out.total.toLocaleString("en-IN")} leads uploaded.${missing ? ` No ${missing} column, so leads aren't split by it.` : ""}`);
      onDone();
    } catch (e) { toast(errorMessage(e), "error"); }
    finally { worker.terminate(); setBusy(null); if (input.current) input.current.value = ""; }
  };
  return (
    <>
      {/* draft-exempt: file picker */}
      <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" aria-label="CRM master data file" onChange={(e) => pick(e.target.files?.[0])} />
      <SecondaryButton onClick={() => input.current?.click()} disabled={!!busy}><Upload className="h-4 w-4" />{busy ?? "Upload CRM data"}</SecondaryButton>
    </>
  );
}
