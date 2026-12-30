"use client";

import { Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, FileText, Settings2, Upload } from "lucide-react";
import { SecondaryButton } from "@/components/ui/button";
import { EmptyState, Loading, PageHeader, Tabs } from "@/components/ui/page";
import { OverflowMenu } from "@/components/ui/overflow-menu";
import { ReportSummaryById } from "@/components/reports/report-summary";
import { ReportsTable, NewReportButton } from "@/components/reports/reports-table";
import { HotClientsTab } from "@/components/reports/hot-clients";
import { ReportVisitsTab } from "@/components/reports/report-visits";
import { TeamSummary } from "@/components/reports/team-reports";
import { ProjectsPanel } from "@/components/reports/projects-panel";
import { EmailSettings } from "@/components/reports/email-settings";
import { WhatsAppSettings } from "@/components/reports/whatsapp-settings";
import { useSession } from "@/context/session-context";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";

type Tab = "reports" | "summary" | "hot" | "visits" | "projects" | "email" | "whatsapp";

function ReportsInner() {
  const { user, isManager } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const q = useSearchParams();
  const isAdmin = user?.role === "Admin";
  const options = useApi(() => api.reportOptions());

  const canFileAny = (options.data?.length ?? 0) > 0;
  // Daily work in the tabs; setup (Projects, Email, WhatsApp) behind the Setup button.
  const setupTabs: { value: Tab; label: string }[] = isManager ? [
    { value: "projects", label: "Projects" },
    ...(isAdmin ? [{ value: "email" as Tab, label: "Email" }, { value: "whatsapp" as Tab, label: "WhatsApp" }] : []),
  ] : [];
  const tabs: { value: Tab; label: string }[] = isManager ? [
    { value: "summary", label: "Summary" },
    { value: "reports", label: "Reports" },
    { value: "hot", label: "Hot & warm clients" },
    { value: "visits", label: "Site visits" },
  ] : canFileAny ? [
    { value: "reports", label: "Reports" },
    { value: "hot", label: "Hot & warm clients" },
    { value: "visits", label: "Site visits" },
  ] : [];
  const requested = q.get("tab") as Tab | null;
  // HR/Admin open on the Summary; employees only have their reports.
  const tab: Tab = requested && [...tabs, ...setupTabs].some((t) => t.value === requested) ? requested : isManager ? "summary" : "reports";
  const inSetup = setupTabs.some((t) => t.value === tab);
  const setTab = (t: Tab) => router.replace(`${pathname}?tab=${t}`);
  const openId = q.get("open");
  const canFile = (options.data?.length ?? 0) > 0;

  const subtitle = {
    reports: isManager ? "Everyone's reports. View, edit or check the history of any report." : "Your daily reports. You can edit a report for 24 hours after sending it.",
    summary: "Today and month-to-date totals per person and report.",
    hot: isManager ? "Everyone's customers expected to close soon." : "Customers you expect to close soon. Changes show in that day's report.",
    visits: isManager ? "Everyone's site visits marked done in the daily reports, and Sole Selling walk-ins." : "Your site visits marked done in your daily reports, and walk-ins.",
    projects: "Sole selling projects.",
    email: "Who gets the daily report email, and when.",
    whatsapp: "The daily and fortnight reports on WhatsApp, after the 10 PM email.",
  }[tab];

  return (
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4">
      <PageHeader
        title={inSetup ? "Daily Reports setup" : "Daily Reports"}
        subtitle={subtitle}
        actions={inSetup ? (
          <SecondaryButton onClick={() => setTab(isManager ? "summary" : "reports")}><ArrowLeft className="h-4 w-4" />Back to reports</SecondaryButton>
        ) : (canFile || isAdmin || setupTabs.length > 0) && (
          <>
            {setupTabs.length > 0 && <SecondaryButton onClick={() => setTab("projects")}><Settings2 className="h-4 w-4" />Setup</SecondaryButton>}
            {canFile && <NewReportButton options={options.data!} />}
            {isAdmin && <OverflowMenu items={[{ href: "/reports/import", label: "Import old data", icon: Upload }]} />}
          </>
        )}
      />
      {inSetup ? (setupTabs.length > 1 && <Tabs tabs={setupTabs} value={tab} onChange={setTab} />) : tabs.length > 0 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
      {tab === "reports" && (!isManager && options.data && !canFile ? (
        <EmptyState icon={FileText} title="No daily reports assigned to you" text="Ask HR or Admin to give you access to the Normal or Sole Selling report." />
      ) : <ReportsTable manager={isManager} />)}
      {tab === "summary" && isManager && <TeamSummary />}
      {tab === "hot" && <HotClientsTab isManager={isManager} />}
      {tab === "visits" && <ReportVisitsTab isManager={isManager} onOpenReport={(id) => router.replace(`${pathname}?tab=visits&open=${id}`)} />}
      {tab === "projects" && isManager && <ProjectsPanel />}
      {tab === "email" && isAdmin && <EmailSettings />}
      {tab === "whatsapp" && isAdmin && <WhatsAppSettings />}
      {openId && <ReportSummaryById reportId={openId} onClose={() => router.replace(`${pathname}${requested ? `?tab=${requested}` : ""}`)} />}
    </div>
  );
}

export default function ReportsPage() {
  return <Suspense fallback={<Loading />}><ReportsInner /></Suspense>;
}
