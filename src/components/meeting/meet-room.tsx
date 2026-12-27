"use client";
// draft-exempt: no data entry here (Start / Join / End buttons); answers keep drafts in RoomPersonDetails.

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock, ExternalLink, FileText, PhoneOff, Users, Video } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { time12 } from "@/lib/report-format";
import { cn } from "@/lib/utils";
import type { MeetingState } from "@/types";
import { MyPrevDayBox, RoomPersonDetails } from "@/components/meeting/room-details";
import { EmployeeList, RoomTopBar, room } from "@/components/meeting/room-shell";

const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/[^a-z0-9-]/gi, "").slice(0, 40).padEnd(8, "0");

/**
 * Morning Meeting. The video call is Google Meet (its own tab: Google doesn't allow it inside
 * other sites). This page: start / join (opens Meet, marks you joined), who joined, and for
 * the host / Admin each person's previous day and today's questions.
 */
export function MeetRoom({ initial }: { initial: MeetingState }) {
  const toast = useToast();
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const [showList, setShowList] = useState(true);

  // Keep the page fresh: who joined, started / ended.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try { const s = await api.meetingState(null, 0); if (!stop) setState(s); } catch { /* try again */ }
      if (!stop) timer = setTimeout(tick, 5000);
    };
    timer = setTimeout(tick, 5000);
    return () => { stop = true; clearTimeout(timer); };
  }, []);

  const { me, host, link } = state;
  const started = !!host && !host.ended;
  const ended = !!host?.ended;
  const canStart = me.isHost && !started;
  const canJoin = started && !!link;

  // Open Meet straight from the click (so the browser doesn't block the new tab), then record it.
  const go = async () => {
    if (!link) return;
    window.open(link, "_blank", "noopener");
    setBusy(true);
    try { setState(canStart ? await api.meetingStart(newId()) : await api.meetingJoin(newId())); }
    catch (e) { toast(errorMessage(e), "error"); }
    finally { setBusy(false); }
  };
  const end = async () => {
    if (!window.confirm("End today's meeting? Attendance stays saved. End the call in Google Meet too.")) return;
    setBusy(true);
    try { await api.meetingEnd(); setState(await api.meetingState(null, 0)); toast("Meeting ended."); }
    catch (e) { toast(errorMessage(e), "error"); }
    finally { setBusy(false); }
  };

  const status = ended ? "Today's meeting has ended."
    : started ? `${host!.name} started the meeting · ${state.joinedCount} joined`
    : me.isHost ? "Not started yet. Starting it notifies everyone." : "Waiting for the host to start the meeting. You can join once it starts.";

  const joinCard = (
    <section className={cn("rounded-2xl p-4 text-white sm:p-5", room.panel)} data-join-card>
      <div className="flex flex-wrap items-center gap-4">
        <span className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-full", started ? "bg-[#8ab4f8]/15" : "bg-white/5")}>
          {started ? <Video className="h-6 w-6 text-[#8ab4f8]" /> : <Clock className="h-6 w-6 text-white/50" />}
        </span>
        <div className="min-w-[200px] flex-1">
          <h2 className="whitespace-nowrap text-lg font-semibold">Morning meeting · {time12(state.time)}</h2>
          <p className="text-sm text-white/60" data-host-status>{status}</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {me.joined && started && <span className="flex items-center gap-1.5 text-sm text-[#81c995]" data-me-joined><CheckCircle2 className="h-4 w-4" />You joined</span>}
          {link && (canStart || started) && (
            <button type="button" onClick={go} disabled={busy || (!canStart && !canJoin)}
              className="flex h-11 items-center gap-2 rounded-full bg-[#8ab4f8] px-5 text-sm font-semibold text-[#17181c] hover:bg-[#aecbfa] disabled:opacity-50">
              <ExternalLink className="h-4 w-4" />{canStart ? "Start and open Google Meet" : me.joined ? "Open Google Meet again" : "Join Google Meet"}
            </button>
          )}
          {link && !started && !me.isHost && (
            <button type="button" disabled className="h-11 rounded-full bg-white/10 px-5 text-sm font-semibold text-white/40">Join (opens when the meeting starts)</button>
          )}
          {started && me.isHost && (
            <button type="button" onClick={end} disabled={busy} className="flex h-11 items-center gap-2 rounded-full bg-[#ea4335] px-4 text-sm font-semibold text-white hover:bg-[#d93025] disabled:opacity-50">
              <PhoneOff className="h-4 w-4" />End meeting
            </button>
          )}
        </div>
      </div>
      {!link && (
        <p className="mt-3 rounded-xl bg-[#fbbc04]/10 px-3 py-2 text-sm text-[#fdd663]" data-no-link>
          The Google Meet link isn&apos;t set yet.{" "}
          {me.canSee ? <Link href="/meeting?tab=settings" className="font-semibold underline">Add it in Meeting MoM, Settings</Link> : "Ask Admin to add it."}
        </p>
      )}
      {started && <p className="mt-3 text-xs text-white/40">Google Meet opens in a new tab. Camera, mic, raise hand and screen sharing are in Meet.{me.canSee ? " Put Meet on one half of the screen and this page on the other." : ""}</p>}
    </section>
  );

  // Employees: the join card and their own previous day.
  if (!me.canSee) {
    return (
      <div className={cn("fixed inset-0 flex flex-col [color-scheme:dark]", room.bg)}>
        <RoomTopBar state={state} live={started} />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-2xl space-y-4 p-3 sm:p-5">
            {joinCard}
            <div data-my-prev aria-label="My previous day"><MyPrevDayBox employeeId={me.id} date={state.today} /></div>
          </div>
        </div>
      </div>
    );
  }

  // Host / Admin: who joined on the left, the person's previous day and today's questions.
  const roster = state.roster ?? [];
  return (
    <div className={cn("fixed inset-0 flex flex-col [color-scheme:dark]", room.bg)}>
      <RoomTopBar state={state} live={started}>
        <button type="button" onClick={() => setShowList(!showList)} aria-pressed={showList} aria-label={showList ? "Hide employees" : "Show employees"}
          className={cn("flex h-10 items-center gap-1.5 rounded-full px-3 text-sm", showList ? "bg-[#8ab4f8]/20 text-white" : "text-white/70 hover:bg-white/10")}>
          <Users className="h-4 w-4" /><span className="hidden sm:inline">Employees</span>
        </button>
      </RoomTopBar>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {showList && (
          <aside className={cn("max-h-[40vh] shrink-0 border-b lg:max-h-none lg:w-[280px] lg:border-b-0 lg:border-r", room.panel, room.line)}>
            <EmployeeList roster={roster} selected={person} onPick={setPerson} />
          </aside>
        )}
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl space-y-4 p-3 sm:p-5">
            {joinCard}
            {person ? (
              <div data-details>
                <RoomPersonDetails key={person} employeeId={person} date={state.today} actions={
                  <button type="button" onClick={() => setPerson(null)} aria-label="Close" title="Close" className="flex h-9 w-9 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white">
                    <span aria-hidden className="text-lg leading-none">&times;</span>
                  </button>} />
              </div>
            ) : (
              <div className={cn("flex flex-col items-center gap-2 rounded-2xl p-8 text-center text-sm text-white/55", room.panel)} data-pick-hint>
                <FileText className="h-6 w-6 text-white/40" />
                Pick a name on the left to see their previous day report and meeting, and fill today&apos;s questions.
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
