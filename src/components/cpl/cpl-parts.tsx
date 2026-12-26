"use client";

import { useRef, useState } from "react";
import { Trash2, Upload } from "lucide-react";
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

/** Termination date of a project starting on `activation` (same as private.cpl_project_end). */
export function projectEnd(sub: CplSubscription, activation: string) {
  const end = addDays(activation, sub.validityDays);
  return end < sub.endDate ? end : sub.endDate;
}

/** "Housing · 1 Dec 2026 to 30 Nov 2027 · 2 of 5 used" */
export const subLabel = (s: CplSubscription) => `${s.platform} · ${formatDate(s.activationDate)} to ${formatDate(s.endDate)} · ${s.used} of ${s.projects} used`;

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
  const fresh = () => ({ name: project?.name ?? "", subscriptionId: project?.subscriptionId ?? "", activation: project?.activationDate ?? data.today, end: project?.fixedEnd ? project.terminationDate : "" });
  const [name, setName] = useState(fresh().name);
  const [subscriptionId, setSubscriptionId] = useState(fresh().subscriptionId);
  const [activation, setActivation] = useState(fresh().activation);
  const [end, setEnd] = useState(fresh().end);   // empty = the subscription rule
  const [saving, setSaving] = useState(false);
  const draft = useDraftFields(`cpl-project:${project?.id ?? "new"}`,
    { name: [name, setName], subscriptionId: [subscriptionId, setSubscriptionId], activation: [activation, setActivation], end: [end, setEnd] }, { fresh });
  // Subscriptions with a free place (plus this project's own); expired ones too, for past listings.
  const subs = data.subscriptions.filter((s) => s.id === project?.subscriptionId || s.used < s.projects);
  const sub = data.subscriptions.find((s) => s.id === subscriptionId);
  // Picking a subscription: keep the date if it fits, else its first day.
  const pickSub = (id: string) => {
    setSubscriptionId(id);
    const s = data.subscriptions.find((x) => x.id === id);
    if (s && (activation < s.activationDate || activation > s.endDate)) setActivation(s.activationDate > data.today ? s.activationDate : data.today < s.endDate ? data.today : s.activationDate);
  };
  const names = Array.from(new Set([...data.crmProjects, ...(project && !data.crmProjects.includes(project.name) ? [project.name] : [])]));
  const outside = !!sub && !!activation && (activation < sub.activationDate || activation > sub.endDate);
  const save = async () => {
    if (!name) return toast("Pick the project.", "error");
    if (!sub) return toast("Pick the subscription.", "error");
    if (!activation) return toast("Pick the activation date.", "error");
    if (outside) return toast(`The activation date must be within the subscription (${formatDate(sub.activationDate)} to ${formatDate(sub.endDate)}).`, "error");
    if (end && end < activation) return toast("The end date can't be before the activation date.", "error");
    setSaving(true);
    try { await api.cplProjectSave(project?.id ?? null, name, sub.id, activation, end || null); draft.clear(); toast(project ? "Project saved." : "Project added."); onSaved(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={onClose} title={project ? `Edit project · ${project.name}` : "Add project"}
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Cancel</SecondaryButton><PrimaryButton onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</PrimaryButton></div>}>
      <DraftForm draft={draft} className="space-y-3">
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Project</span>
          <Select variant="field" className="w-full" value={name} onChange={setName} ariaLabel="Project name" placeholder={names.length ? "Choose" : "Upload CRM data first"}
            options={names.map((n) => ({ value: n, label: n }))} />
          <span className="mt-1 block text-xs text-ink-faint">{names.length ? "Projects from the last CRM data upload." : "The list comes from Upload CRM data."}</span>
        </div>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Subscription</span>
          <Select variant="field" className="w-full" value={subscriptionId} onChange={pickSub} ariaLabel="Subscription" placeholder={subs.length ? "Choose" : "Add a subscription first"}
            options={subs.map((s) => ({ value: s.id, label: subLabel(s) }))} />
        </div>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Activation date</span>
          <DatePicker variant="field" className="w-full" value={activation} onChange={setActivation} ariaLabel="Activation date" invalid={outside}
            min={sub?.activationDate} max={sub?.endDate} /></div>
        <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">End date (optional)</span>
          <DatePicker variant="field" className="w-full" value={end} onChange={setEnd} ariaLabel="End date" placeholder="From the subscription" min={activation || undefined} />
          {end && <button type="button" className="mt-1 text-xs text-ink-muted underline" onClick={() => setEnd("")}>Use the subscription rule</button>}</div>
        <div className="rounded-xl bg-surface px-3.5 py-2.5 text-sm" data-project-dates>
          {!sub ? <p className="text-ink-faint">Pick the subscription: the termination date comes from it.</p>
            : outside ? <p className="text-status-danger">The activation date must be within the subscription ({formatDate(sub.activationDate)} to {formatDate(sub.endDate)}).</p>
            : <p className="text-ink-muted">Termination date: <span className="font-medium text-ink" data-termination>{end ? formatDate(end) : activation ? formatDate(projectEnd(sub, activation)) : "–"}</span>
                <span className="block text-xs text-ink-faint">{end ? "The end date you picked." : `${sub.validityDays} days from activation, not after the subscription ends.`}</span></p>}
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

/**
 * "Same project, other CRM spelling": leads under the CRM name count for the listed project.
 */
export function ProjectAliases({ data, onDone }: { data: CplData; onDone: () => void }) {
  const toast = useToast();
  const [crm, setCrm] = useState("");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const taken = new Set(data.projectAliases.map((a) => a.crmName.toLowerCase()));
  const listed = Array.from(new Set(data.projects.map((p) => p.name))).sort((a, b) => a.localeCompare(b));
  const save = async (name: string, to: string | null) => {
    setBusy(true);
    try { await api.cplProjectAliasSave(name, to); toast(to ? "Matched." : "Match removed."); setCrm(""); setTarget(""); onDone(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-2xl border border-line bg-white p-4" data-project-aliases>
      <p className="font-medium text-ink">Same project, other CRM spelling</p>
      <p className="mt-0.5 text-xs text-ink-muted">Leads under the CRM name count for the listed project (e.g. Anaya The Attraction = The Attraction).</p>
      {data.projectAliases.length > 0 && (
        <ul className="mt-3 divide-y divide-line text-sm">
          {data.projectAliases.map((a) => (
            <li key={a.crmName} className="flex items-center justify-between gap-2 py-1.5" data-alias={a.crmName}>
              <span>{a.crmName} <span className="text-ink-faint">counts as</span> <span className="font-medium">{a.target}</span></span>
              <button type="button" aria-label={`Remove match ${a.crmName}`} disabled={busy} onClick={() => save(a.crmName, null)}
                className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint hover:bg-surface hover:text-status-danger"><Trash2 className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
      {/* draft-exempt: two pickers and a button that saves at once */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Select value={crm} onChange={setCrm} ariaLabel="CRM spelling" placeholder="CRM spelling" autoSingle={false}
          options={data.crmProjects.filter((n) => !taken.has(n.toLowerCase()) && !listed.includes(n)).map((n) => ({ value: n, label: n }))} />
        <span className="text-sm text-ink-muted">counts as</span>
        <Select value={target} onChange={setTarget} ariaLabel="Counts as project" placeholder="Listed project" autoSingle={false}
          options={listed.map((n) => ({ value: n, label: n }))} />
        <PrimaryButton disabled={busy || !crm || !target} onClick={() => save(crm, target)}>Match</PrimaryButton>
      </div>
    </div>
  );
}
