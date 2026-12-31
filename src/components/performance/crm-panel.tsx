"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Settings2, Trash2 } from "lucide-react";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { Modal, inputCls } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { DraftForm, useDraft } from "@/lib/drafts";
import type { CrmMatch, CrmSettings } from "@/types";

/** "15 Dec 2026, 4:05 pm" (India time). */
export const crmWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

export function CrmResult({ result, note, onClose }: { result: CrmMatch; note?: string | null; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title="CRM data uploaded" footer={<div className="flex justify-end"><PrimaryButton onClick={onClose}>Done</PrimaryButton></div>}>
      <div className="space-y-4 text-sm" data-crm-result>
        <p className="text-ink-muted">Performance: {result.total.toLocaleString("en-IN")} leads · {crmWhen(result.asOf)}</p>
        {note && <p className="text-ink-muted" data-cpl-note>{note}</p>}
        <div>
          <p className="mb-1 font-semibold text-ink">Matched ({result.matched.length})</p>
          {result.matched.length ? <ul className="divide-y divide-surface-border rounded-lg border border-surface-border">
            {result.matched.map((m) => (
              <li key={m.employeeId} className="flex justify-between gap-3 px-3 py-2" data-matched={m.employeeId}>
                <span className="min-w-0"><span className="font-medium text-ink">{m.name}</span> <span className="text-xs text-ink-faint">({m.owners})</span></span>
                <span className="tabular-nums">{m.leads}</span>
              </li>))}
          </ul> : <p className="text-ink-faint">No owner matched a Sales employee.</p>}
        </div>
        {result.unmatched.length > 0 && <div>
          <p className="mb-1 font-semibold text-ink">Not matched, left out ({result.unmatched.length})</p>
          <p className="mb-1 text-xs text-ink-faint">Not Sales employees, or names to add under CRM settings &gt; Aliases.</p>
          <ul className="divide-y divide-surface-border rounded-lg border border-surface-border">
            {result.unmatched.map((u) => <li key={u.owner} className="flex justify-between px-3 py-2 capitalize" data-unmatched={u.owner}><span>{u.owner}</span><span className="tabular-nums">{u.leads}</span></li>)}
          </ul>
        </div>}
      </div>
    </Modal>
  );
}

type SettingsForm = { inactive: string; aliases: { alias: string; employeeId: string }[] };

/** Admin: the CRM name aliases and the statuses that don't count as Active Leads. */
export function CrmSettingsButton({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SecondaryButton onClick={() => setOpen(true)}><Settings2 className="h-4 w-4" />CRM settings</SecondaryButton>
      {open && <CrmSettingsModal onClose={() => setOpen(false)} onSaved={onSaved} />}
    </>
  );
}

function CrmSettingsModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<CrmSettings | null>(null);
  const [form, setForm] = useState<SettingsForm>({ inactive: "", aliases: [] });
  const fresh = useRef<SettingsForm>({ inactive: "", aliases: [] });
  useEffect(() => {
    api.crmSettingsGet().then((d) => {
      fresh.current = { inactive: d.inactive.join(", "), aliases: d.aliases };
      setData(d); setForm(fresh.current);
    }).catch((e) => { toast(errorMessage(e), "error"); onClose(); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Drafts: after the settings load, so a saved draft wins.
  const draft = useDraft(data ? "crm-settings" : null, form, setForm, { fresh: () => fresh.current });
  const [saving, setSaving] = useState(false);
  const setAlias = (i: number, p: Partial<SettingsForm["aliases"][number]>) =>
    setForm((f) => ({ ...f, aliases: f.aliases.map((a, k) => (k === i ? { ...a, ...p } : a)) }));
  const save = async () => {
    setSaving(true);
    try {
      await api.crmSettingsSave(form.inactive.split(",").map((s) => s.trim()).filter(Boolean),
        form.aliases.filter((a) => a.alias.trim() && a.employeeId));
      draft.clear(); toast("CRM settings saved."); onSaved(); onClose();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  const people = (data?.people ?? []).map((p) => ({ value: p.id, label: p.name }));
  return (
    <Modal open onClose={onClose} title="CRM settings"
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton onClick={save} disabled={!data || saving}>{saving ? "Saving…" : "Save"}</PrimaryButton></div>}>
      {!data ? <Skeleton className="h-40" /> : (
        <DraftForm draft={draft} className="space-y-5 text-sm">
          <div>
            <label htmlFor="crm-inactive" className="block text-xs font-medium text-ink-muted">Statuses that are NOT active (comma separated)</label>
            <input id="crm-inactive" className={inputCls} value={form.inactive} onChange={(e) => setForm((f) => ({ ...f, inactive: e.target.value }))} />
            <p className="mt-1 text-xs text-ink-faint">Active Leads = every other status. Case doesn&apos;t matter.</p>
          </div>
          <div>
            <p className="text-xs font-medium text-ink-muted">Aliases: a CRM owner name that means a Sales employee</p>
            <p className="mb-2 text-xs text-ink-faint">Full names and first names match on their own.</p>
            <div className="space-y-2">
              {form.aliases.map((a, i) => (
                <div key={i} className="flex items-center gap-2" data-alias-row>
                  <input aria-label="CRM owner name" className={inputCls} value={a.alias} placeholder="CRM name" onChange={(e) => setAlias(i, { alias: e.target.value })} />
                  <Select value={a.employeeId} onChange={(v) => setAlias(i, { employeeId: v })} options={people} ariaLabel="Employee" placeholder="Employee" />
                  <button type="button" aria-label="Remove alias" className="rounded p-1.5 text-ink-faint hover:text-danger"
                    onClick={() => setForm((f) => ({ ...f, aliases: f.aliases.filter((_, k) => k !== i) }))}><Trash2 className="h-4 w-4" /></button>
                </div>
              ))}
              <SecondaryButton onClick={() => setForm((f) => ({ ...f, aliases: [...f.aliases, { alias: "", employeeId: "" }] }))}><Plus className="h-4 w-4" />Add alias</SecondaryButton>
            </div>
          </div>
        </DraftForm>
      )}
    </Modal>
  );
}
