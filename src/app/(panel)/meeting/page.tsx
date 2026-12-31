"use client";
// draft-exempt: no inputs here; answers and MoM notes keep drafts (meeting-parts.tsx, mom.tsx).

import { useEffect, useState } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Maximize2, Minimize2 } from "lucide-react";
import { ErrorBanner, PageHeader, Skeleton, Tabs } from "@/components/ui/page";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { cn } from "@/lib/utils";
import { LiveTab } from "@/components/meeting/live";
import { MomTab } from "@/components/meeting/mom";
import { MyMeetings } from "@/components/meeting/todos";

type Tab = "meeting" | "mom";
const FOCUS_KEY = "y2b-meeting-focus";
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
  // Focus: hides the panel's header and menus while this page is open (remembered on this device).
  const [focus, setFocus] = useState(false);
  useEffect(() => { try { setFocus(window.localStorage.getItem(FOCUS_KEY) === "1"); } catch { /* off */ } }, []);
  useEffect(() => {
    if (focus) document.documentElement.dataset.focus = "";
    else delete document.documentElement.dataset.focus;
    return () => { delete document.documentElement.dataset.focus; };
  }, [focus]);
  const toggleFocus = () => {
    const next = !focus; setFocus(next);
    try { window.localStorage.setItem(FOCUS_KEY, next ? "1" : "0"); } catch { /* still works for now */ }
  };

  return (
    <div className={cn("space-y-4 md:space-y-5", focus ? "pt-3" : "pt-1 md:pt-4")}>
      <div data-focus-hide><PageHeader title="Meeting MoM" subtitle={s && !s.me.canSee ? "Your To Do list and what was noted for you in the morning meetings." : undefined} /></div>
      <ErrorBanner message={q.error} onRetry={q.reload} />
      {!s ? <Skeleton className="h-72" /> : !s.me.canSee ? <MyMeetings /> : (
        <>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1"><Tabs tabs={TABS} value={tab} onChange={setTab} /></div>
            <button type="button" onClick={toggleFocus} aria-pressed={focus} aria-label={focus ? "Exit focus" : "Focus"} title={focus ? "Show the panel's menus again" : "Hide the panel's header and menus"}
              className={cn("flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-medium shadow-card min-[400px]:px-3.5", focus ? "bg-ink text-white hover:bg-ink/90" : "bg-white text-ink hover:bg-surface")}>
              {focus ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}<span className="hidden min-[400px]:inline">{focus ? "Exit focus" : "Focus"}</span>
            </button>
          </div>
          {tab === "meeting" ? <LiveTab /> : <MomTab today={s.today} />}
        </>
      )}
    </div>
  );
}
