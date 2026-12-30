"use client";
// draft-exempt: group switcher only; the visit forms keep drafts.

import { useState } from "react";
import { MapPin } from "lucide-react";
import { EmptyState, ErrorBanner, PageHeader, Skeleton, Tabs } from "@/components/ui/page";
import { Select } from "@/components/ui/pickers";
import { useSession } from "@/context/session-context";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { VisitsList } from "@/components/site-visits/visits-list";
import { AddVisits } from "@/components/site-visits/add-visits";
import { BulkUpload } from "@/components/site-visits/bulk-upload";
import { Groups } from "@/components/site-visits/groups";

type Tab = "visits" | "add" | "bulk" | "groups";

/** Site Visits register (separate from Daily Reports). Who sees what is decided in SQL. */
export default function SiteVisitsPage() {
  const { permissions } = useSession();
  const allowed = !!permissions?.siteVisits;
  const meta = useApi(() => (allowed ? api.svMeta() : Promise.resolve(null)), [allowed]);
  const list = useApi(() => (allowed ? api.svList(null, null) : Promise.resolve(null)), [allowed]);
  const [tab, setTab] = useState<Tab>("visits");
  const m = meta.data;
  // People in several groups switch between them. They add visits only in groups they lead;
  // elsewhere they only see the visits they did. Admin sees every group (filters on the list).
  const [picked, setPicked] = useState<string | null>(null);
  const current = m && !m.manager ? (picked && m.groups.some((g) => g.id === picked) ? picked : m.leaderOf ?? m.myGroupId) : null;
  const leads = !!m && !!current && (m.leaderOfIds ?? (m.leaderOf ? [m.leaderOf] : [])).includes(current);
  const canAdd = !!m && (m.manager || leads);
  const tabs = [
    { value: "visits" as const, label: "Visits" },
    ...(canAdd ? [{ value: "add" as const, label: "Add visits", short: "Add" }, { value: "bulk" as const, label: "Bulk upload", short: "Upload" }] : []),
    ...(m?.manager ? [{ value: "groups" as const, label: "Groups" }] : []),
  ];
  const reloadAll = () => { meta.reload(); list.reload(); };
  const group = m?.groups.find((g) => g.id === current);
  const switchTo = (id: string) => { setPicked(id); if (!(m?.leaderOfIds ?? []).includes(id)) setTab("visits"); };

  if (!allowed) return <EmptyState icon={MapPin} title="Site Visits are for group members and Admin" />;
  return (
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4">
      <PageHeader title="Site Visits" subtitle={m ? (m.manager ? "All groups" : group ? `${group.name}${leads ? " · you lead this group" : " · view only"}` : undefined) : undefined} />
      {meta.error ? <ErrorBanner message={meta.error} onRetry={meta.reload} /> : !m ? <Skeleton className="h-64" /> : (
        <>
          {!m.manager && m.groups.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-ink-muted">Group</span>
              <Select value={current ?? ""} onChange={switchTo} ariaLabel="Switch group"
                options={m.groups.map((g) => ({ value: g.id, label: g.name, hint: (m.leaderOfIds ?? []).includes(g.id) ? "You lead" : "View only" }))} />
            </div>
          )}
          {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
          {tab === "visits" && <VisitsList meta={m} visits={current && list.data ? list.data.filter((v) => v.groupId === current) : list.data} loading={list.loading} error={list.error} reload={list.reload} />}
          {tab === "add" && canAdd && <AddVisits key={current ?? "all"} meta={m} groupId={current} onSaved={() => { list.reload(); setTab("visits"); }} />}
          {tab === "bulk" && canAdd && <BulkUpload key={current ?? "all"} meta={m} groupId={current} onSaved={list.reload} />}
          {tab === "groups" && m.manager && <Groups meta={m} onChanged={reloadAll} />}
        </>
      )}
    </div>
  );
}
