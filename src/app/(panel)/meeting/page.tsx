"use client";
// draft-exempt: no inputs here; answers and MoM notes keep drafts (meeting-parts.tsx, mom.tsx).

import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { ErrorBanner, PageHeader, Skeleton, Tabs } from "@/components/ui/page";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { LiveTab } from "@/components/meeting/live";
import { MomTab } from "@/components/meeting/mom";

type Tab = "meeting" | "mom";
const TABS = [{ value: "meeting" as Tab, label: "Meeting" }, { value: "mom" as Tab, label: "MoM" }];

/**
 * Morning Meeting (host + Admin). The call runs in Google Meet; keep this page in a narrow
 * window beside it: "Meeting" = one person at a time, "MoM" = the day's notes and answers.
 */
export default function MeetingPage() {
  const q = useApi(() => api.meetingState(), []);
  const params = useSearchParams(), router = useRouter(), pathname = usePathname();
  const s = q.data;
  const tab: Tab = params.get("tab") === "mom" ? "mom" : "meeting";
  const setTab = (t: Tab) => router.replace(`${pathname}?tab=${t}`);

  return (
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4">
      <PageHeader title="Meeting MoM" />
      <ErrorBanner message={q.error} onRetry={q.reload} />
      {!s ? <Skeleton className="h-72" /> : !s.me.canSee ? (
        <p className="text-sm text-ink-muted">Only the meeting host and Admin can open this page.</p>
      ) : (
        <>
          <Tabs tabs={TABS} value={tab} onChange={setTab} />
          {tab === "meeting" ? <LiveTab /> : <MomTab today={s.today} />}
        </>
      )}
    </div>
  );
}
