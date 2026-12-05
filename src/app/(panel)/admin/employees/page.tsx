"use client";
// draft-exempt: search and filters only; the employee form (employee-form-dialog.tsx) keeps drafts.

import { useMemo, useState } from "react";
import { Search, Plus, Eye, Pencil, KeyRound, Copy } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/pickers";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/pills";
import { Modal } from "@/components/ui/modal";
import { Avatar } from "@/components/ui/avatar";
import { ErrorBanner, Loading, PageHeader, tableHeadCls } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { EmployeeFormDialog, EmployeeFormValues, employeeDraftKey } from "@/components/employees/employee-form-dialog";
import { ResetPasswordDialog } from "@/components/employees/reset-password-dialog";
import { copyLoginDetails } from "@/lib/login-details";
import { useSession } from "@/context/session-context";
import { ROLES, weekOffLabel } from "@/lib/constants";
import { useListOptions } from "@/lib/lists";
import { dropDraft } from "@/lib/drafts";
import { NotInLists } from "@/components/ui/not-in-lists";
import { Employee } from "@/types";
import { formatINR, formatDate } from "@/lib/utils";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { uploadPhoto } from "@/lib/avatars";
import { BulkPhotos, RemoveOwnPhoto } from "@/components/employees/default-photo";

export default function AdminEmployeesPage() {
  const { user } = useSession();
  const lists = useListOptions();
  const toast = useToast();
  const { data, loading, error: loadError, reload } = useApi(() => api.listEmployees());
  const employees = data ?? [];
  const [saving, setSaving] = useState(false);
  const isAdmin = user?.role === "Admin";

  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("All");
  const [roleFilter, setRoleFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("Active");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [viewing, setViewing] = useState<Employee | null>(null);
  const viewingAssets = useApi(() => (viewing ? api.employeeAssets(viewing.id) : Promise.resolve(null)), [viewing?.id]);
  const [resetTarget, setResetTarget] = useState<Employee | null>(null);

  const filtered = useMemo(() => employees.filter((e) => {
    const q = search.toLowerCase();
    const matchesSearch = e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q) || e.id.toLowerCase().includes(q);
    const matchesDept = deptFilter === "All" || e.department === deptFilter;
    const matchesRole = roleFilter === "All" || e.role === roleFilter;
    const matchesStatus = statusFilter === "All" || e.status === statusFilter;
    return matchesSearch && matchesDept && matchesRole && matchesStatus;
  // By Employee Code in number order (EMP002, EMP003 … EMP010 … EMP100).
  }).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })), [employees, search, deptFilter, roleFilter, statusFilter]);

  // HR can manage everyone except Admin accounts (the database enforces this too).
  const canManage = (e: Employee) => isAdmin || e.role !== "Admin";

  const save = async ({ password, photo, kmRateInput, ...data }: EmployeeFormValues) => {
    setSaving(true);
    try {
      if (editing) {
        await api.updateEmployee(editing.id, data);
        if (isAdmin && kmRateInput !== undefined && kmRateInput !== (editing.kmRate ?? 5)) await api.employeeKmRateSet(editing.id, kmRateInput);
        toast(`Saved changes for ${data.name}.`);
      } else {
        // A company SIM / email picked in the form is assigned in the same save.
        await api.createEmployee(data, password || "");
        if (isAdmin && kmRateInput !== undefined && kmRateInput !== 5) await api.employeeKmRateSet(data.id, kmRateInput);
        toast(`${data.name} added. Share their password with them directly.`);
        if (photo) await uploadPhoto(data.id, "default", photo).catch((e) => toast(`Saved, but the photo didn't upload: ${errorMessage(e)}`, "error"));
      }
      dropDraft(user?.id, employeeDraftKey(editing?.id));
      setDialogOpen(false);
      setEditing(null);
      reload();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  };

  // Stays open after saving so HR can "Copy login details" with the new password.
  const savePassword = async (newPassword: string) => {
    if (!resetTarget) return false;
    setSaving(true);
    try {
      await api.resetPassword(resetTarget.id, newPassword);
      toast(`Password updated for ${resetTarget.name}.`);
      return true;
    } catch (err) {
      toast(errorMessage(err), "error");
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 pt-2 md:space-y-5 md:pt-4">
      <PageHeader
        title="Employees"
        subtitle={loading && !data ? "Loading…" : `${filtered.length} of ${employees.length} employees`}
        actions={<>
          <BulkPhotos employees={data ?? []} />
          <PrimaryButton onClick={() => { setEditing(null); setDialogOpen(true); }}><Plus className="h-4 w-4" /> Add Employee</PrimaryButton>
        </>}
      />

      <ErrorBanner message={loadError && `Couldn't load employees: ${loadError}`} onRetry={reload} />

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
        <div className="relative col-span-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or ID…" aria-label="Search employees by name, email or ID"
            className="min-h-11 w-full rounded-pill border border-surface-border bg-white py-2 pl-8 pr-3 text-base focus:outline-none focus:ring-2 focus:ring-brand sm:min-h-10 sm:w-60 sm:text-sm" />
        </div>
        <Select ariaLabel="Department" value={deptFilter} onChange={setDeptFilter} className="col-span-2 sm:col-auto"
          options={[{ value: "All", label: "All departments" }, ...Array.from(new Set([...(lists?.department ?? []).map((d) => d.name), ...(data ?? []).map((e) => e.department)])).sort().map((d) => ({ value: d, label: d }))]} />
        <Select ariaLabel="Role" value={roleFilter} onChange={setRoleFilter}
          options={[{ value: "All", label: "All roles" }, ...ROLES.map((r) => ({ value: r, label: r }))]} />
        <Select ariaLabel="Status" value={statusFilter} onChange={setStatusFilter}
          options={[{ value: "Active", label: "Active" }, { value: "Inactive", label: "Inactive" }, { value: "All", label: "All statuses" }]} />
      </div>

      {/* Phones and tablets: one card per person, actions as big buttons. */}
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:hidden">
        {loading && !data && <li><Card className="px-4"><Loading /></Card></li>}
        {filtered.map((e) => (
          <li key={e.id}>
            <Card className="h-full p-3">
              <button onClick={() => setViewing(e)} className="flex w-full items-center gap-3 text-left" aria-label={`View ${e.name}`}>
                <Avatar name={e.name} id={e.id} />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium text-ink">{e.name}</p>
                  <p className="break-words text-xs text-ink-faint">{e.id} · {e.department}{e.departmentId === null && <NotInLists />}</p>
                  <p className="text-xs text-ink-faint">{e.role}{e.designation ? ` · ${e.designation}` : ""}</p>
                </div>
                <StatusPill status={e.status} />
              </button>
              {canManage(e) && (
                <div className="mt-2 grid grid-cols-2 gap-2 border-t border-surface-border pt-2">
                  <button onClick={() => { setEditing(e); setDialogOpen(true); }} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-surface text-sm font-medium text-ink" aria-label={`Edit ${e.name}`}>
                    <Pencil className="h-4 w-4" /> Edit
                  </button>
                  <button onClick={() => setResetTarget(e)} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-surface text-sm font-medium text-ink" aria-label={`Reset password for ${e.name}`}>
                    <KeyRound className="h-4 w-4" /> Password
                  </button>
                </div>
              )}
            </Card>
          </li>
        ))}
        {!loading && filtered.length === 0 && <li className="py-10 text-center text-sm text-ink-faint">No employees match your filters.</li>}
      </ul>

      <Card className="hidden overflow-hidden p-5 lg:block">
        {loading && !data && <Loading />}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className={tableHeadCls}>
                <th className="px-2 py-2.5">Employee</th>
                <th className="px-2 py-2.5">Department</th>
                <th className="px-2 py-2.5">Role</th>
                <th className="hidden px-2 py-2.5 xl:table-cell">Designation</th>
                <th className="px-2 py-2.5">Status</th>
                <th className="px-2 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id} className="border-b border-surface-border last:border-0 hover:bg-surface">
                  <td className="px-2 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={e.name} id={e.id} />
                      <div className="min-w-0">
                        <p className="font-medium text-ink">{e.name}</p>
                        <p className="max-w-[16rem] truncate text-xs text-ink-faint" title={e.email || undefined}>{e.id}{e.email && ` · ${e.email}`}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-2 py-2.5 text-ink-muted">{e.department}{e.departmentId === null && <NotInLists />}</td>
                  <td className="px-2 py-2.5 text-ink-muted">{e.role}</td>
                  <td className="hidden px-2 py-2.5 text-ink-muted xl:table-cell">{e.designation}{e.designation && e.designationId === null && <NotInLists />}</td>
                  <td className="px-2 py-2.5"><StatusPill status={e.status} /></td>
                  <td className="px-2 py-2.5">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => setViewing(e)} className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-faint hover:bg-white hover:text-ink-muted" title="View" aria-label={`View ${e.name}`}><Eye className="h-3.5 w-3.5" /></button>
                      {canManage(e) && (
                        <>
                          <button onClick={() => { setEditing(e); setDialogOpen(true); }} className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-faint hover:bg-white hover:text-ink-muted" title="Edit" aria-label={`Edit ${e.name}`}><Pencil className="h-3.5 w-3.5" /></button>
                          <button onClick={() => setResetTarget(e)} className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-faint hover:bg-white hover:text-ink-muted" title="Reset password" aria-label={`Reset password for ${e.name}`}><KeyRound className="h-3.5 w-3.5" /></button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr><td colSpan={6} className="px-2 py-10 text-center text-sm text-ink-faint">No employees match your filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <EmployeeFormDialog open={dialogOpen} onClose={() => { setDialogOpen(false); setEditing(null); }} onSave={save} initial={editing} saving={saving} canAssignAdmin={isAdmin} employees={data ?? []} />
      <ResetPasswordDialog open={!!resetTarget} onClose={() => setResetTarget(null)} onSave={savePassword} employee={resetTarget} saving={saving} />

      <Modal open={!!viewing} onClose={() => setViewing(null)} title="Employee Details" wide
        footer={viewing && (
          <div className="flex justify-end">
            <SecondaryButton onClick={() => copyLoginDetails(viewing, "(HR will share separately)").then(() => toast("Copied"), () => toast("Couldn't copy. Allow clipboard access.", "error"))}>
              <Copy className="h-4 w-4" /> Copy login details
            </SecondaryButton>
          </div>
        )}>
        {viewing && (
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Avatar name={viewing.name} id={viewing.id} className="h-16 w-16 text-lg" />
            <RemoveOwnPhoto employee={viewing} />
          </div>
        )}
        {viewing && (
          <div className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            {[["Full Name", viewing.name], ["Employee ID", viewing.id], ["Email", viewing.email], ["Mobile", viewing.mobile],
              ["Department", viewing.department], ["Role", viewing.role], ["Designation", viewing.designation],
              ["Salary", formatINR(viewing.salary)], ["Date of Joining", viewing.joiningDate ? formatDate(viewing.joiningDate) : ""],
              ["Reporting Manager", viewing.manager], ["Weekly Off", weekOffLabel(viewing.weekOff)], ["Status", viewing.status],
              ["Company SIM", viewingAssets.data?.sims.join(", ")], ["Company email", viewingAssets.data?.emails.join(", ")]].map(([label, value]) => (
              <div key={label}>
                <p className="text-xs text-ink-faint">{label}</p>
                <p className="mt-0.5 break-words font-medium text-ink">{value || "—"}</p>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
