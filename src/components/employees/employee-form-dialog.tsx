"use client";

import { DraftForm, useDraft } from "@/lib/drafts";
import { useEffect, useState } from "react";
import { Modal, Field, inputCls } from "@/components/ui/modal";
import { DatePicker, Select } from "@/components/ui/pickers";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Asset, Employee, Department, Role, EmploymentStatus } from "@/types";
import { ROLES, WEEKDAYS } from "@/lib/constants";
import { NOT_IN_LIST_NOTE, pickable, useListOptions } from "@/lib/lists";
import { api } from "@/lib/api";
import { SuggestInput } from "@/components/employees/suggest-input";
import { cn } from "@/lib/utils";
import { DefaultPhotoField } from "@/components/employees/default-photo";

export interface EmployeeFormValues {
  id: string; name: string; email: string; mobile: string; salary: number | "";
  joiningDate: string; department: Department; designation: string; role: Role;
  /** From Lists (the names follow the ids). */ departmentId?: string | null; designationId?: string | null;
  manager: string; status: EmploymentStatus; weekOff: number | null; password?: string;
  /** The idle company SIM / email picked in Mobile / Email: assigned in the same save (SIMs & Emails). */
  simId?: string; emailId?: string;
  /** Admin only: rate per km for the travel allowance (saved separately, never in a draft). */ kmRateInput?: number;
  /** Add Employee: a cropped default photo to upload once the employee exists. */
  photo?: Blob | null;
}

type FormState = Omit<EmployeeFormValues, "salary"> & { salary: string };

const EMPTY: FormState = {
  id: "", name: "", email: "", mobile: "", salary: "", joiningDate: "",
  department: "", departmentId: null, designation: "", designationId: null, role: "Employee", manager: "", status: "Active", weekOff: 7, password: "", simId: "", emailId: "",
};

export const employeeDraftKey = (id?: string | null) => `employee:${id ?? "new"}`;

export function EmployeeFormDialog({
  open, onClose, onSave, initial, saving, canAssignAdmin, employees,
}: { open: boolean; onClose: () => void; onSave: (data: EmployeeFormValues) => void; initial: Employee | null; saving?: boolean; canAssignAdmin: boolean;
  /** For the Reporting Manager suggestions. */ employees?: Employee[] }) {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const lists = useListOptions();
  // Admin only (travel allowance). Like salary, never kept in a draft.
  const [kmRate, setKmRate] = useState("5");
  useEffect(() => { if (open) setKmRate(String(initial?.kmRate ?? 5)); }, [open, initial]);
  // A new person starts in Sales (by its fixed meaning, whatever it is called now).
  useEffect(() => {
    const sales = lists?.department.find((d) => d.role === "sales" && d.active);
    if (open && !initial && sales) setForm((f) => (f.departmentId ? f : { ...f, departmentId: sales.id, department: sales.name }));
  }, [open, initial, lists]);
  useEffect(() => { if (open) setPhoto(null); }, [open]);

  useEffect(() => {
    const sales = lists?.department.find((d) => d.role === "sales" && d.active);
    setForm(initial ? { ...initial, salary: initial.salary ? String(initial.salary) : "", password: "" } : { ...EMPTY, departmentId: sales?.id ?? null, department: sales?.name ?? "" });
    // New employee: suggest the next ID from the database (highest EMP number ever used + 1).
    if (!initial && open) api.nextEmployeeId().then((id) => setForm((f) => (f.id ? f : { ...f, id }))).catch(() => {});
    // Company SIMs / emails to suggest: every Idle one; on edit, someone who already has one
    // only sees theirs (one company SIM and one company email per person).
    const pickable = (list: Asset[]) => {
      const theirs = initial ? list.filter((x) => x.employee?.id === initial.id) : [];
      return theirs.length ? theirs : list.filter((x) => x.status === "Idle");
    };
    if (open) api.assetsList().then((a) => setIdle({ sims: pickable(a.sims), emails: pickable(a.emails) })).catch(() => setIdle(null));
  }, [initial, open]);
  // Drafts (never the password or salary): kept until saved, Clear, or Ctrl+Shift+R.
  const draft = useDraft(open ? employeeDraftKey(initial?.id) : null, form, setForm, {
    omit: ["password", "salary", "simId", "emailId"],
    // "Clear": the record as saved (edit) or a fresh form starting in Sales (new).
    fresh: () => {
      if (initial) return { ...initial, salary: initial.salary ? String(initial.salary) : "", password: "" };
      const sales = lists?.department.find((d) => d.role === "sales" && d.active);
      return { ...EMPTY, departmentId: sales?.id ?? null, department: sales?.name ?? "" };
    },
  });
  const [idle, setIdle] = useState<{ sims: Asset[]; emails: Asset[] } | null>(null);
  // The listed item the field now holds (typed values that aren't listed are just text).
  const digits = form.mobile.replace(/\D/g, "");
  const pickedSim = digits.length >= 10 ? idle?.sims.find((x) => x.label === digits.slice(-10)) : undefined;
  const pickedEmail = idle?.emails.find((x) => x.label === form.email.trim().toLowerCase());
  const idValid = /^EMP\d{3,}$/.test(form.id.trim().toUpperCase());

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <Modal open={open} onClose={onClose} title={initial ? "Edit Employee" : "Add Employee"} wide>
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (!initial && !idValid) return;
          onSave({ ...form, id: form.id.trim().toUpperCase(), salary: form.salary.trim() === "" ? "" : Number(form.salary), simId: pickedSim?.id ?? "", emailId: pickedEmail?.id ?? "", photo, kmRateInput: canAssignAdmin && kmRate.trim() !== "" ? Number(kmRate) : undefined });
        }}
        className="space-y-4"
      >
        <DraftForm draft={draft}>
        <DefaultPhotoField employee={initial ? { id: initial.id, name: initial.name } : null} name={form.name} pending={photo} onPending={setPhoto} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Full Name"><input required value={form.name} onChange={(e) => set("name", e.target.value)} className={inputCls} /></Field>
          <Field label="Employee ID">
            <input required disabled={!!initial} autoCapitalize="characters" value={form.id} onChange={(e) => set("id", e.target.value)} placeholder="EMP022" className={inputCls} aria-invalid={!initial && !!form.id && !idValid} />
            {!initial && (form.id && !idValid
              ? <span className="mt-1 block text-xs text-status-danger">Use the format EMP followed by the number, e.g. EMP022.</span>
              : <span className="mt-1 block text-xs text-ink-muted">Use the same number in the eTimeOffice machine ({form.id.trim().toUpperCase() || "EMP022"} = {(form.id.match(/\d+/)?.[0] ?? "022").padStart(4, "0")}).</span>)}
          </Field>
          <Field label="Email (optional)">
            <SuggestInput label="Email" type="email" inputMode="email" value={form.email} onChange={(v) => set("email", v)} placeholder="Pick a company email or type any"
              suggestions={(idle?.emails ?? []).map((x) => ({ value: x.label, note: `${x.type} · ${x.status === "Idle" ? "Idle" : "Theirs"}` }))} empty="No idle emails. Add them in SIMs & Emails." />
            <AssetHint kind="emails" list={idle?.emails} picked={!!pickedEmail} />
          </Field>
          <Field label="Mobile Number">
            <SuggestInput label="Mobile Number" type="tel" inputMode="tel" value={form.mobile} onChange={(v) => set("mobile", v)} placeholder="Pick a company SIM or type a personal number"
              suggestions={(idle?.sims ?? []).map((x) => ({ value: x.label, note: `${x.type} · ${x.status === "Idle" ? "Idle" : "Theirs"}` }))} empty="No idle SIMs. Add them in SIMs & Emails." />
            <AssetHint kind="SIMs" list={idle?.sims} picked={!!pickedSim} />
          </Field>
          <Field label="Salary"><input type="number" inputMode="numeric" min={0} value={form.salary} onChange={(e) => set("salary", e.target.value)} className={inputCls} /></Field>
          {canAssignAdmin && (
            <Field label="Rate per km (₹)"><input type="number" inputMode="decimal" min={0} max={1000} step="0.5" value={kmRate} onChange={(e) => setKmRate(e.target.value)} aria-label="Rate per km" className={inputCls} /></Field>
          )}
          <Field label="Date of Joining"><DatePicker variant="field" ariaLabel="Date of Joining" value={form.joiningDate} onChange={(v) => set("joiningDate", v)} /></Field>
          <Field label="Department">
            <Select variant="field" ariaLabel="Department" value={form.departmentId ?? ""} placeholder={form.department ? `${form.department} (not in Lists)` : "Choose"}
              onChange={(v) => setForm((f) => ({ ...f, departmentId: v, department: lists?.department.find((d) => d.id === v)?.name ?? f.department }))}
              options={pickable(lists, "department", [form.departmentId]).map((d) => ({ value: d.id, label: d.name }))} />
            <span className="mt-1 block text-xs text-ink-faint">{NOT_IN_LIST_NOTE}</span>
          </Field>
          <Field label="Designation">
            <Select variant="field" ariaLabel="Designation" value={form.designationId ?? ""} placeholder={form.designation ? `${form.designation} (not in Lists)` : "None"}
              onChange={(v) => setForm((f) => ({ ...f, designationId: v || null, designation: lists?.designation.find((d) => d.id === v)?.name ?? "" }))}
              options={[{ value: "", label: "None" }, ...pickable(lists, "designation", [form.designationId]).map((d) => ({ value: d.id, label: d.name }))]} />
          </Field>
          <Field label="Role">
            <Select variant="field" ariaLabel="Role" value={form.role} onChange={(v) => set("role", v as Role)}
              options={ROLES.filter((r) => canAssignAdmin || r !== "Admin").map((r) => ({ value: r, label: r }))} />
          </Field>
          <Field label="Reporting Manager">
            {/* Pick an active employee or type any other name; saved as text. */}
            <SuggestInput label="Reporting Manager" value={form.manager} onChange={(v) => set("manager", v)} placeholder="Pick or type a name"
              suggestions={(employees ?? []).filter((e) => e.status === "Active" && e.id !== initial?.id)
                .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
                .map((e) => ({ value: e.name, note: `${e.id} · ${e.department}` }))}
              empty="No active employees." />
          </Field>
          <Field label="Weekly Off">
            <Select variant="field" ariaLabel="Weekly Off" value={form.weekOff == null ? "" : String(form.weekOff)} onChange={(v) => set("weekOff", v ? Number(v) : null)}
              options={[...WEEKDAYS.map((d, i) => ({ value: String(i + 1), label: d })), { value: "", label: "No weekly off" }]} />
          </Field>
          <Field label="Employment Status">
            <Select variant="field" ariaLabel="Employment Status" value={form.status} onChange={(v) => set("status", v as EmploymentStatus)}
              options={[{ value: "Active", label: "Active" }, { value: "Inactive", label: "Inactive" }]} />
          </Field>
          {!initial && (
            <Field label="Initial Password">
              <input required minLength={8} type="text" autoCapitalize="none" autoComplete="new-password" value={form.password} onChange={(e) => set("password", e.target.value)} placeholder="At least 8 characters" className={inputCls} />
            </Field>
          )}
        </div>
        {!initial && (
          <p className="text-xs text-ink-faint">Share this password with the employee directly. They can change it later from their Profile.</p>
        )}
        <div className="grid grid-cols-2 gap-2 pt-1 sm:flex sm:justify-end">
          <SecondaryButton type="button" onClick={onClose} className="justify-center">Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={saving} className="justify-center">
            {saving ? "Saving…" : initial ? "Save changes" : "Add employee"}
          </PrimaryButton>
        </div>
        </DraftForm>
      </form>
    </Modal>
  );
}

/** Under Mobile / Email: what picking from the list does, or that there's nothing idle. */
function AssetHint({ kind, list, picked }: { kind: "SIMs" | "emails"; list: Asset[] | undefined; picked: boolean }) {
  if (!list) return null;
  if (!list.length) return <span className="mt-1 block text-xs text-ink-faint">No idle {kind}. Add them in SIMs &amp; Emails.</span>;
  return (
    <span className={cn("mt-1 block text-xs", picked ? "text-status-success" : "text-ink-faint")}>
      {picked ? `Company ${kind === "SIMs" ? "SIM" : "email"}: assigned to this employee when you save.` : `${list.length} company ${list.length === 1 ? kind.replace(/s$/, "") : kind} to pick, or type any.`}
    </span>
  );
}
