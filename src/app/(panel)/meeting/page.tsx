"use client";
// The settings pickers save on pick; the Meet link, answers and MoM notes keep drafts.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { Video } from "lucide-react";
import { inputCls } from "@/components/ui/modal";
import { PrimaryButton } from "@/components/ui/button";
import { DraftForm, useDraftFields } from "@/lib/drafts";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/pickers";
import { ErrorBanner, PageHeader, Skeleton, Tabs } from "@/components/ui/page";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { time12 } from "@/lib/report-format";
import { MomTab } from "@/components/meeting/mom";

type Tab = "mom" | "settings";
const TIMES = Array.from({ length: 2 * 15 }, (_, i) => { const h = 6 + Math.floor(i / 2); return `${String(h).padStart(2, "0")}:${i % 2 ? "30" : "00"}`; });

/** Meeting MoM (host + Admin) and the meeting settings (Admin). The meeting itself is /meeting-room. */
export default function MeetingPage() {
  const { user } = useSession();
  const q = useApi(() => api.meetingState(null, 0), []);
  const params = useSearchParams(), router = useRouter(), pathname = usePathname();
  const s = q.data;
  const isAdmin = user?.role === "Admin";
  // Everyone else only joins: straight to the meeting room.
  useEffect(() => { if (s && !s.me.canSee) router.replace("/meeting-room"); }, [s, router]);
  const tabs = [{ value: "mom" as Tab, label: "MoM" }, ...(isAdmin ? [{ value: "settings" as Tab, label: "Settings" }] : [])];
  const tab: Tab = params.get("tab") === "settings" && isAdmin ? "settings" : "mom";
  const setTab = (t: Tab) => router.replace(`${pathname}?tab=${t}`);

  return (
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4">
      <PageHeader title="Meeting MoM" subtitle={s ? `Morning meeting every day at ${time12(s.time)}.` : undefined}
        actions={<Link href="/meeting-room" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-ink px-4 text-sm font-medium text-white hover:bg-ink/90"><Video className="h-4 w-4" />Open meeting room</Link>} />
      <ErrorBanner message={q.error} onRetry={q.reload} />
      {!s || !s.me.canSee ? <Skeleton className="h-72" /> : (
        <>
          {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}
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
  const [link, setLink] = useState("");
  const loaded = q.data?.link;
  useEffect(() => { if (loaded !== undefined) setLink(loaded); }, [loaded]);
  const draft = useDraftFields(q.data ? "meeting-settings:link" : null, { link: [link, setLink] });
  const save = async (time: string, on: boolean, newLink: string | null = null) => {
    setSaving(true);
    try {
      await api.meetingSettingsSave(time, on, newLink);
      if (newLink !== null) draft.clear();
      toast("Meeting settings saved."); q.reload();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  if (!q.data) return <Skeleton className="h-40" />;
  const { time, on } = q.data;
  return (
    <Card className="max-w-lg space-y-4 p-5">
      <div className="flex items-start gap-3"><Video className="mt-0.5 h-5 w-5 text-brand" />
        <p className="text-sm text-ink-muted">The call runs in Google Meet. At the meeting time everyone working that day (not on weekly off or leave) gets a notification to join. The host can also start earlier: that notifies everyone at once.</p></div>
      <DraftForm draft={draft}>
        <form onSubmit={(e) => { e.preventDefault(); void save(time, on, link.trim()); }} className="space-y-2">
          <label htmlFor="meet-link" className="block text-xs font-medium text-ink-muted">Google Meet link</label>
          <div className="flex gap-2">
            <input id="meet-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://meet.google.com/abc-defg-hij" inputMode="url" className={inputCls} />
            <PrimaryButton type="submit" disabled={saving || link.trim() === (q.data.link ?? "")}>Save</PrimaryButton>
          </div>
          <p className="text-xs text-ink-faint">Use the same link every day: in Google Meet, New meeting, then &quot;Create a meeting for later&quot;. Free Google accounts end group calls after 60 minutes.</p>
        </form>
      </DraftForm>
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
