"use client";
// draft-exempt: switches save the moment they are clicked; the search box is a filter.

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/pickers";
import { Toggle } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { ErrorBanner, Loading, PageHeader } from "@/components/ui/page";
import { inputCls } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { MODULES } from "@/lib/constants";
import { MODULE_FEATURE, isFeatureEnabled } from "@/lib/features";
import { Employee, ModuleKey, Permissions } from "@/types";
import { cn } from "@/lib/utils";
import { SoleSellingProjects } from "@/components/reports/sole-selling-projects";

// A module can't be switched while its feature isn't launched; it is left out here
// and named under "Coming soon" (the saved value stays in the database).
const mod = (k: ModuleKey) => MODULES.find((m) => m.key === k);
function comingSoon(k: ModuleKey) {
  const m = mod(k);
  const feature = MODULE_FEATURE[k];
  return !m || !!m.comingSoon || (!!feature && !isFeatureEnabled(feature));
}

/** One switch, or a view / manage pair shown as Off / View / Manage. */
type Row = { key: ModuleKey; label: string; hint: string; manage?: { key: ModuleKey; label: string } };
const GROUPS: { label: string; rows: Row[] }[] = [
  { label: "Sales", rows: [
    { key: "normalReport", label: "Normal Daily Report", hint: "Fill the Normal daily report." },
    { key: "soleSelling", label: "Sole Selling Daily Report", hint: "Fill the Sole Selling report for the projects picked below." },
    { key: "closuresView", label: "Closures", hint: "View: see closed deals. Add & edit: also add and change them.", manage: { key: "closuresEdit", label: "Add & edit" } },
    { key: "builderData", label: "Builder Data", hint: "View: see builder projects and prices. Manage: also add and change them.", manage: { key: "builderManage", label: "Manage" } },
    { key: "cpl", label: "Cost Per Lead", hint: "See what each lead costs." },
  ] },
  { label: "Team", rows: [
    { key: "attendance", label: "Attendance", hint: "See their attendance and travel allowance." },
    { key: "leave", label: "Leave", hint: "Apply for leave." },
    { key: "meetingHost", label: "Morning Meeting host", hint: "Run the morning meeting and write the MoM." },
    { key: "meetingShort", label: "Meeting: short form", hint: "No daily report in the meeting: only Remarks, To Do and the previous meeting (e.g. owner, tech)." },
    { key: "leaderboard", label: "Leaderboard", hint: "See the leaderboard page." },
  ] },
  { label: "Tools", rows: [
    { key: "assist", label: "Y2B Assist", hint: "Ask the panel assistant questions." },
    { key: "analytics", label: "Analytics", hint: "Open the Analytics site." },
    { key: "lists", label: "Lists", hint: "Edit the project, location and source lists." },
  ] },
];

export default function AdminPermissionsPage() {
  const { user, refresh } = useSession();
  const toast = useToast();
  const employees = useApi(() => api.listEmployees());
  // By Employee Code in number order (EMP002, EMP003 … EMP010 … EMP100), like the Employees page.
  const active = (employees.data ?? []).filter((e) => e.status === "Active").sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const q = find.trim().toLowerCase();
  const shown = active.filter((e) => !q || e.name.toLowerCase().includes(q) || e.id.toLowerCase().includes(q) || e.department.toLowerCase().includes(q));

  useEffect(() => {
    if (!selectedId && active.length) setSelectedId(active[0].id);
  }, [active, selectedId]);

  // Tagged with the person, so the previous person's switches never show (or save) under a new name.
  const permissions = useApi(() => (selectedId ? api.getPermissions(selectedId).then((p) => ({ id: selectedId, p })) : Promise.resolve(null)), [selectedId]);
  const employee = active.find((e) => e.id === selectedId);
  const current = permissions.data && permissions.data.id === selectedId ? permissions.data.p : null;

  const save = async (changes: Partial<Record<ModuleKey, boolean>>) => {
    if (!selectedId || !current) return;
    const before = current;
    const id = selectedId;
    permissions.setData({ id, p: { ...before, ...changes } });
    try {
      for (const [k, v] of Object.entries(changes)) {
        if (before[k as ModuleKey] !== v) await api.setPermission(id, k as ModuleKey, !!v);
      }
      if (selectedId === user?.id) refresh(); // your own sidebar should update straight away
    } catch (err) {
      permissions.setData({ id, p: before });
      toast(errorMessage(err), "error");
    }
  };

  return (
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4">
      <PageHeader title="Permissions" subtitle="Pick a person, then switch on what they can use. Saved straight away." />
      <ErrorBanner message={employees.error} onRetry={employees.reload} />

      {/* Phones and tablets: pick the person from a list that keeps the name visible. */}
      <div className="block lg:hidden">
        <Select variant="field" className="w-full" ariaLabel="Employee" value={selectedId ?? ""} onChange={setSelectedId} disabled={!active.length}
          options={active.map((e) => ({ value: e.id, label: `${e.name} · ${e.department}` }))} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="hidden p-2 lg:col-span-1 lg:block">
          <label className="relative mb-1 block p-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search people" aria-label="Search people" className={cn(inputCls, "pl-9")} />
          </label>
          {employees.loading && !employees.data ? <Loading /> : (
            <ul className="max-h-[560px] space-y-0.5 overflow-y-auto">
              {shown.map((e) => (
                <li key={e.id}>
                  <button onClick={() => setSelectedId(e.id)}
                    className={cn("flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm", selectedId === e.id ? "bg-ink text-white" : "text-ink hover:bg-surface")}>
                    <Avatar name={e.name} id={e.id} className={cn("h-7 w-7 text-xs", selectedId === e.id ? "bg-white text-ink" : "bg-status-neutralBg text-ink-muted")} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{e.name}</p>
                      <p className={cn("truncate text-xs", selectedId === e.id ? "text-white/70" : "text-ink-faint")}>{e.department} · {e.role}</p>
                    </div>
                  </button>
                </li>
              ))}
              {!shown.length && <li className="px-3 py-2 text-sm text-ink-faint">No one matches.</li>}
            </ul>
          )}
        </Card>

        <div className="space-y-3 lg:col-span-2">
          {employee && (
            <Card className="hidden items-center gap-3 p-4 lg:flex">
              <Avatar name={employee.name} id={employee.id} className="h-10 w-10 text-sm" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">{employee.name}</p>
                <p className="text-xs text-ink-faint">{employee.id} · {employee.department} · {employee.role}</p>
              </div>
              {employee.role !== "Employee" && (
                <p className="ml-auto hidden max-w-[16rem] text-right text-xs text-ink-faint sm:block">
                  {employee.role === "Admin" ? "Admin always has the Employees, Permissions and Closures pages." : "HR always has the Employees and Permissions pages, and sees Closures."}
                </p>
              )}
            </Card>
          )}
          <ErrorBanner message={permissions.error} onRetry={permissions.reload} />
          {employee && (!current ? !permissions.error && <Loading /> : (
            <PermissionGroups employee={employee} p={current} busy={permissions.loading} onSave={save} />
          ))}
        </div>
      </div>
    </div>
  );
}

function PermissionGroups({ employee, p, busy, onSave }: { employee: Employee; p: Permissions; busy: boolean; onSave: (c: Partial<Record<ModuleKey, boolean>>) => void }) {
  // Hidden: not launched yet, Admin-only switches on someone else, HR / Admin-only ones on an employee.
  const usable = (k: ModuleKey) => {
    const m = mod(k);
    return !!m && !comingSoon(k) && !(m.adminOnly && employee.role !== "Admin") && !(m.managerOnly && employee.role === "Employee");
  };
  const forced = (k: ModuleKey) => !!mod(k)?.forcedFor?.includes(employee.role);
  const on = (k: ModuleKey) => forced(k) || !!p[k];
  const soon = GROUPS.flatMap((g) => g.rows).filter((r) => comingSoon(r.key)).map((r) => r.label);

  return (
    <>
      {GROUPS.map((g) => {
        const rows = g.rows.filter((r) => usable(r.key));
        if (!rows.length) return null;
        return (
          <Card key={g.label} className="p-2" aria-label={g.label}>
            <p className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wider text-ink-faint">{g.label}</p>
            <ul className="divide-y divide-surface-border">
              {rows.map((r) => {
                const manage = r.manage && usable(r.manage.key) ? r.manage : undefined;
                const level = manage && on(manage.key) ? "manage" : on(r.key) ? "view" : "off";
                return (
                  <li key={r.key} className="px-3 py-3" data-perm={r.key}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">{r.label}</p>
                        <p className="text-xs text-ink-faint">{r.hint}</p>
                      </div>
                      {manage ? (
                        <div className="flex shrink-0 rounded-pill bg-surface p-0.5" role="radiogroup" aria-label={r.label}>
                          {(["off", "view", "manage"] as const).map((lv) => {
                            const locked = (lv === "off" && forced(r.key)) || (lv !== "manage" && forced(manage.key));
                            return (
                              <button key={lv} type="button" role="radio" aria-checked={level === lv} disabled={busy || locked}
                                onClick={() => onSave({ [r.key]: lv !== "off", [manage.key]: lv === "manage" })}
                                className={cn("min-h-9 rounded-pill px-3 text-xs font-medium sm:text-sm", level === lv ? "bg-ink text-white" : "text-ink-muted hover:text-ink", locked && level !== lv && "opacity-40")}>
                                {lv === "off" ? "Off" : lv === "view" ? "View" : manage.label}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <Toggle checked={on(r.key)} disabled={busy || forced(r.key)} onChange={(v) => onSave({ [r.key]: v })} label={r.label} />
                      )}
                    </div>
                    {r.key === "soleSelling" && p.soleSelling && <div className="mt-2"><SoleSellingProjects employeeId={employee.id} /></div>}
                  </li>
                );
              })}
            </ul>
          </Card>
        );
      })}
      {soon.length > 0 && <p className="px-1 text-xs text-ink-faint">Coming soon: {soon.join(", ")}.</p>}
    </>
  );
}
