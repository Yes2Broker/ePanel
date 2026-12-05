"use client";
// draft-exempt: switches save the moment they are clicked; the search box is a filter.

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/pickers";
import { Toggle } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { ErrorBanner, Loading, PageHeader } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { MODULES } from "@/lib/constants";
import { MODULE_FEATURE, isFeatureEnabled } from "@/lib/features";
import { ComingSoonBadge } from "@/components/feature/coming-soon";
import { ModuleKey } from "@/types";
import { cn } from "@/lib/utils";
import { SoleSellingProjects } from "@/components/reports/sole-selling-projects";

// A module can't be switched while its feature isn't launched. It shows as
// off (so nobody thinks it's on); the saved value is kept in the database.
function isComingSoon(m: (typeof MODULES)[number]) {
  const feature = MODULE_FEATURE[m.key];
  return !!m.comingSoon || (!!feature && !isFeatureEnabled(feature));
}

export default function AdminPermissionsPage() {
  const { user, refresh } = useSession();
  const toast = useToast();
  const employees = useApi(() => api.listEmployees());
  // By Employee Code in number order (EMP002, EMP003 … EMP010 … EMP100), like the Employees page.
  const active = (employees.data ?? []).filter((e) => e.status === "Active").sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId && active.length) setSelectedId(active[0].id);
  }, [active, selectedId]);

  const permissions = useApi(
    () => (selectedId ? api.getPermissions(selectedId) : Promise.resolve(null)),
    [selectedId]
  );
  const employee = active.find((e) => e.id === selectedId);

  const toggle = async (moduleKey: ModuleKey, value: boolean) => {
    if (!selectedId || !permissions.data) return;
    const before = permissions.data;
    permissions.setData({ ...before, [moduleKey]: value });
    try {
      await api.setPermission(selectedId, moduleKey, value);
      if (selectedId === user?.id) refresh(); // your own sidebar should update straight away
    } catch (err) {
      permissions.setData(before);
      toast(errorMessage(err), "error");
    }
  };

  return (
    <div className="space-y-4 pt-2 md:space-y-5 md:pt-4">
      <PageHeader title="Permissions" subtitle="Choose which modules an employee can access. Changes apply on their next page load." />
      <ErrorBanner message={employees.error} onRetry={employees.reload} />

      {/* Phones and tablets: pick the person from a list that keeps the name visible. */}
      <div className="block lg:hidden">
        <span className="mb-1.5 block text-xs font-medium text-ink-muted">Employee</span>
        <Select variant="field" ariaLabel="Employee" value={selectedId ?? ""} onChange={setSelectedId} disabled={!active.length}
          options={active.map((e) => ({ value: e.id, label: e.name }))} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="hidden p-2 lg:col-span-1 lg:block">
          {employees.loading && !employees.data ? <Loading /> : (
            <ul className="max-h-[520px] space-y-0.5 overflow-y-auto">
              {active.map((e) => (
                <li key={e.id}>
                  <button
                    onClick={() => setSelectedId(e.id)}
                    className={cn("flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm", selectedId === e.id ? "bg-ink text-white" : "text-ink hover:bg-surface")}
                  >
                    <Avatar name={e.name} id={e.id} className={cn("h-7 w-7 text-xs", selectedId === e.id ? "bg-white text-ink" : "bg-status-neutralBg text-ink-muted")} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{e.name}</p>
                      <p className={cn("truncate text-xs", selectedId === e.id ? "text-white/70" : "text-ink-faint")}>{e.department} · {e.role}</p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4 sm:p-5 lg:col-span-2">
          {employee && (
            <>
              <div className="mb-5 flex items-center gap-3 border-b border-surface-border pb-4">
                <Avatar name={employee.name} id={employee.id} className="h-10 w-10 text-sm" />
                <div>
                  <p className="text-sm font-semibold text-ink">{employee.name}</p>
                  <p className="text-xs text-ink-faint">{employee.department} · {employee.role}</p>
                </div>
              </div>
              <p className="mb-3 text-xs font-medium uppercase tracking-wide text-ink-faint">Module Access</p>
              <ErrorBanner message={permissions.error} onRetry={permissions.reload} />
              {permissions.loading && !permissions.data ? <Loading /> : permissions.data && (
                <div className="space-y-1">
                  {MODULES.map((m) => {
                    const adminOnly = !!m.adminOnly && employee.role !== "Admin";
                    const managerOnly = !!m.managerOnly && employee.role === "Employee";
                    const forced = !!m.forcedFor?.includes(employee.role);
                    return (
                    <div key={m.key}>
                      <div className="flex min-h-12 items-center justify-between gap-3 rounded-xl px-3 py-2.5 hover:bg-surface">
                        <span className="min-w-0 text-sm text-ink">
                          {m.label}
                          {isComingSoon(m) && <span className="ml-2"><ComingSoonBadge /></span>}
                          {adminOnly && <span className="ml-2 text-xs text-ink-faint">Admin only</span>}
                          {managerOnly && <span className="ml-2 text-xs text-ink-faint">HR / Admin only</span>}
                          {forced && <span className="ml-2 text-xs text-ink-faint">Always on for {employee.role}</span>}
                        </span>
                        <Toggle checked={!isComingSoon(m) && !managerOnly && (forced || !!permissions.data?.[m.key])} disabled={permissions.loading || isComingSoon(m) || adminOnly || managerOnly || forced} onChange={(v) => toggle(m.key, v)} label={m.label} />
                      </div>
                      {m.key === "soleSelling" && !isComingSoon(m) && permissions.data?.soleSelling && selectedId && (
                        <SoleSellingProjects employeeId={selectedId} />
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
