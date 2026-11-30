"use client";

import { useState } from "react";
import { MapPin } from "lucide-react";
import { EmptyState, ErrorBanner, PageHeader, Skeleton, Tabs } from "@/components/ui/page";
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
  const canAdd = !!m && (m.manager || !!m.leaderOf);
  const tabs = [
    { value: "visits" as const, label: "Visits" },
    ...(canAdd ? [{ value: "add" as const, label: "Add visits", short: "Add" }, { value: "bulk" as const, label: "Bulk upload", short: "Upload" }] : []),
    ...(m?.manager ? [{ value: "groups" as const, label: "Groups" }] : []),
  ];
  const reloadAll = () => { meta.reload(); list.reload(); };
  const group = m?.groups.find((g) => g.id === (m.leaderOf ?? m.myGroupId));

  if (!allowed) return <EmptyState icon={MapPin} title="Site Visits are for group members, HR and Admin" />;
  return (
    <div className="space-y-4">
      <PageHeader title="Site Visits" subtitle={m ? (m.manager ? "All groups" : group ? `${group.name}${m.leaderOf ? " · you lead this group" : ""}` : undefined) : undefined} />
      {meta.error ? <ErrorBanner message={meta.error} onRetry={meta.reload} /> : !m ? <Skeleton className="h-64" /> : (
        <>
          {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
          {tab === "visits" && <VisitsList meta={m} visits={list.data} loading={list.loading} error={list.error} reload={list.reload} />}
          {tab === "add" && canAdd && <AddVisits meta={m} onSaved={() => { list.reload(); setTab("visits"); }} />}
          {tab === "bulk" && canAdd && <BulkUpload meta={m} onSaved={list.reload} />}
          {tab === "groups" && m.manager && <Groups meta={m} onChanged={reloadAll} />}
        </>
      )}
    </div>
  );
}
