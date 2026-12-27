"use client";
// draft-exempt: the settings pickers save on pick; answers and MoM notes keep drafts (meeting-parts.tsx, mom.tsx).

import { useState } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Video } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/pickers";
import { ErrorBanner, PageHeader, Skeleton, Tabs } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { time12 } from "@/lib/report-format";
import { GuestRoom } from "@/components/meeting/guest-room";
import { HostRoom } from "@/components/meeting/host-room";
import { MomTab } from "@/components/meeting/mom";

type Tab = "meeting" | "mom" | "settings";
const TIMES = Array.from({ length: 2 * 15 }, (_, i) => { const h = 6 + Math.floor(i / 2); return `${String(h).padStart(2, "0")}:${i % 2 ? "30" : "00"}`; });

/** Morning Meeting: everyone joins; the host runs it; host + Admin keep the MoM; Admin sets the time. */
export default function MeetingPage() {
  const { user } = useSession();
  const q = useApi(() => api.meetingState(null, 0), []);
  const params = useSearchParams(), router = useRouter(), pathname = usePathname();
  const s = q.data;
  // Admin / a host can also join someone else's meeting as a participant.
  const [asGuest, setAsGuest] = useState(false);
  const isAdmin = user?.role === "Admin";
  const tabs = [
    { value: "meeting" as Tab, label: "Meeting" },
    ...(s?.me.canSee ? [{ value: "mom" as Tab, label: "MoM" }] : []),
    ...(isAdmin ? [{ value: "settings" as Tab, label: "Settings" }] : []),
  ];
  const asked = params.get("tab") as Tab | null;
  const tab: Tab = asked && tabs.some((t) => t.value === asked) ? asked : "meeting";
  const setTab = (t: Tab) => router.replace(`${pathname}?tab=${t}`);

  return (
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4">
      <PageHeader title="Morning Meeting" subtitle={s ? `Every day at ${time12(s.time)}. ${s.me.isHost ? "You host it." : "Join with camera and microphone."}` : undefined} />
      <ErrorBanner message={q.error} onRetry={q.reload} />
      {!s ? <Skeleton className="h-72" /> : (
        <>
          {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
          {/* Stays mounted on the other tabs, so the meeting keeps running while the host checks the MoM. */}
          <div hidden={tab !== "meeting"}>
            {s.me.isHost && !asGuest ? <HostRoom initial={s} onJoinAsGuest={() => setAsGuest(true)} />
              : <GuestRoom initial={s} onHost={s.me.isHost ? () => setAsGuest(false) : undefined} />}
          </div>
          {tab === "mom" && <MomTab today={s.today} />}
          {tab === "settings" && isAdmin && <SettingsTab />}
        </>
      )}
    </div>
  );
}

function SettingsTab() {
  const toast = useToast();
  const q = useApi(() => api.meetingSettingsGet(), []);
  const [saving, setSaving] = useState(false);
  const save = async (time: string, on: boolean) => {
    setSaving(true);
    try { await api.meetingSettingsSave(time, on); toast("Meeting settings saved."); q.reload(); } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  if (!q.data) return <Skeleton className="h-40" />;
  const { time, on } = q.data;
  return (
    <Card className="max-w-lg space-y-4 p-5">
      <div className="flex items-start gap-3"><Video className="mt-0.5 h-5 w-5 text-brand" />
        <p className="text-sm text-ink-muted">At this time everyone working that day (not on weekly off or leave) gets a notification to join. The host can also start earlier: that notifies everyone at once.</p></div>
      <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Meeting time</span>
        <Select variant="field" className="w-full" ariaLabel="Meeting time" value={time} disabled={saving} onChange={(v) => save(v, on)}
          options={TIMES.map((t) => ({ value: t, label: time12(t) }))} /></div>
      <div><span className="mb-1.5 block text-xs font-medium text-ink-muted">Daily notification</span>
        <Select variant="field" className="w-full" ariaLabel="Daily notification" value={on ? "on" : "off"} disabled={saving} onChange={(v) => save(time, v === "on")}
          options={[{ value: "on", label: "On: notify everyone at the meeting time" }, { value: "off", label: "Off: only when the host starts" }]} /></div>
      <p className="text-xs text-ink-faint">Who hosts: Permissions, &quot;Morning Meeting – host&quot;.</p>
    </Card>
  );
}
