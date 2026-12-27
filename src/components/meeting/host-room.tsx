"use client";
// draft-exempt: no data entry here (Start / End, camera and microphone switches); answers are typed in RoomPersonDetails (drafts).

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Hand, Megaphone, Mic, MicOff, PhoneOff, Users, Video, VideoOff, X } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { HOST_VIDEO, HostHub, HostTile, getMedia, newSession } from "@/lib/meeting-rtc";
import { time12 } from "@/lib/report-format";
import { cn } from "@/lib/utils";
import type { MeetingState } from "@/types";
import { VideoBox } from "@/components/meeting/meeting-parts";
import { RoomPersonDetails } from "@/components/meeting/room-details";
import { EmployeeList, FullscreenCtrl, RoomTopBar, ctrlBtn, ctrlOff, ctrlOn, gridCols, room, useRoomFullscreen } from "@/components/meeting/room-shell";

/**
 * The host's room. Left: every employee. Next to it: the picked person's previous day
 * report, previous meeting and today's questions. The rest: the video call.
 */
export function HostRoom({ initial, onJoinAsGuest }: { initial: MeetingState; onJoinAsGuest: () => void }) {
  const toast = useToast();
  const [state, setState] = useState(initial);
  const [started, setStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tiles, setTiles] = useState<HostTile[]>([]);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [person, setPerson] = useState<string | null>(null);
  const [spot, setSpot] = useState<string | null>(null);
  const [showList, setShowList] = useState(true);
  const [showDetails, setShowDetails] = useState(true);
  const fs = useRoomFullscreen();
  const hub = useRef<HostHub | null>(null);
  const hostSession = useRef<string | null>(null);
  const after = useRef(0);
  const inFlight = useRef(new Set<string>());
  const pick = (id: string) => { setPerson(id); setShowDetails(true); };

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const s = await api.meetingState(hostSession.current, after.current);
        if (stop) return;
        setState(s);
        const h = hub.current, hs = hostSession.current;
        if (h && hs) {
          for (const sig of s.signals) {
            after.current = Math.max(after.current, sig.id);
            if (sig.kind === "answer") await h.accept(sig.from, sig.payload.session, sig.payload.sdp).catch(() => {});
          }
          const live = new Map((s.roster ?? []).filter((r) => r.joined && r.session).map((r) => [r.id, r.session as string]));
          h.keepOnly(live);
          // Everyone hears whoever has their mic on (the host passes their voice on).
          void h.setSpeakers((s.roster ?? []).filter((r) => r.joined && r.mic).map((r) => r.id));
          // Offer to everyone in the room we aren't connected to (in parallel; one at a time per person).
          live.forEach((session, id) => {
            if (inFlight.current.has(id)) return;
            inFlight.current.add(id);
            h.ensure(id, session, hs, (to, sess, payload) => api.meetingSignal(to, sess, "offer", payload))
              .catch(() => {}).finally(() => inFlight.current.delete(id));
          });
        }
      } catch { /* a missed poll: try again */ }
      if (!stop) timer = setTimeout(tick, hostSession.current ? 1500 : 5000);
    };
    void tick();
    return () => { stop = true; clearTimeout(timer); };
  }, []);

  useEffect(() => () => {
    hub.current?.closeAll(); hub.current = null;
    if (hostSession.current) void api.meetingLeave().catch(() => {});
    hostSession.current = null;
  }, []);
  useEffect(() => () => { localStream?.getTracks().forEach((t) => t.stop()); }, [localStream]);

  const start = async () => {
    setBusy(true);
    try {
      const m = await getMedia(HOST_VIDEO);
      setLocalStream(m); setMic(m.getAudioTracks().length > 0); setCam(m.getVideoTracks().length > 0);
      hub.current = new HostHub(await api.meetingIce(), m, setTiles);
      hostSession.current = newSession(); after.current = 0;
      setState(await api.meetingStart(hostSession.current));
      setStarted(true);
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      toast(name === "NotAllowedError" ? "Allow the camera and microphone for ePanel in your browser, then try again." : errorMessage(e), "error");
    } finally { setBusy(false); }
  };
  const end = async () => {
    setBusy(true);
    try {
      await api.meetingEnd();
      hub.current?.closeAll(); hub.current = null; hostSession.current = null;
      localStream?.getTracks().forEach((t) => t.stop()); setLocalStream(null); setStarted(false); setSpot(null);
      toast("Meeting ended.");
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  };
  const toggle = (kind: "audio" | "video") => {
    const tracks = kind === "audio" ? localStream?.getAudioTracks() : localStream?.getVideoTracks();
    if (!tracks?.length) return;
    const on = !tracks[0].enabled;
    tracks.forEach((t) => { t.enabled = on; });
    if (kind === "audio") setMic(on); else setCam(on);
  };
  const lowerHand = async (id: string) => {
    try { await api.meetingLowerHand(id); setState((s) => ({ ...s, roster: (s.roster ?? []).map((r) => (r.id === id ? { ...r, handAt: null } : r)) })); }
    catch (e) { toast(errorMessage(e), "error"); }
  };
  const muteAll = async () => {
    try { await api.meetingMuteAll(); toast("Everyone's mic is off."); } catch (e) { toast(errorMessage(e), "error"); }
  };
  const spotlight = async (id: string | null) => {
    try { await hub.current?.spotlight(id); await api.meetingSpotlight(id); setSpot(id); } catch (e) { toast(errorMessage(e), "error"); }
  };

  const roster = state.roster ?? [];
  const nameOf = (id: string) => roster.find((r) => r.id === id)?.name ?? id;
  const other = state.host && state.host.live && state.host.id !== state.me.id ? state.host : null;
  const sorted = [...tiles].sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id)));
  const rowOf = (id: string) => roster.find((r) => r.id === id);
  // Raised hands, first raised first.
  const hands = roster.filter((r) => r.joined && r.handAt).sort((a, b) => (a.handAt ?? "").localeCompare(b.handAt ?? ""));
  const handNo = (id: string) => hands.findIndex((h) => h.id === id) + 1;
  const talking = roster.filter((r) => r.joined && r.mic).length;

  return (
    <div className={cn("fixed inset-0 flex flex-col [color-scheme:dark]", room.bg)} data-stage data-full={fs.full ? "" : undefined}>
      <RoomTopBar state={state} live={started}>
        <button type="button" onClick={() => setShowList(!showList)} aria-pressed={showList} aria-label={showList ? "Hide employees" : "Show employees"} title="Employees"
          className={cn("flex h-10 items-center gap-1.5 rounded-full px-3 text-sm", showList ? "bg-[#8ab4f8]/20 text-white" : "text-white/70 hover:bg-white/10")}>
          <Users className="h-4 w-4" /><span className="hidden sm:inline">Employees</span>
        </button>
      </RoomTopBar>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* 1. Employees */}
        {showList && (
          <aside className={cn("max-h-[40vh] shrink-0 border-b lg:max-h-none lg:w-64 lg:border-b-0 lg:border-r", room.panel, room.line)}>
            <EmployeeList roster={roster} selected={person} onPick={pick} handNo={handNo} />
          </aside>
        )}
        {/* 2. The picked person: previous day report, previous meeting, today's questions */}
        {person && showDetails && (
          <aside className={cn("max-h-[60vh] shrink-0 overflow-y-auto border-b p-3 lg:max-h-none lg:w-[400px] lg:border-b-0 lg:border-r", room.bg, room.line)} data-details>
            <RoomPersonDetails employeeId={person} date={state.today} actions={<>
              <button type="button" onClick={() => setShowDetails(false)} aria-label="Collapse side panel" title="Collapse" className="flex h-9 w-9 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"><ChevronLeft className="h-5 w-5" /></button>
              <button type="button" onClick={() => setPerson(null)} aria-label="Close side panel" title="Close" className="flex h-9 w-9 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"><X className="h-5 w-5" /></button>
            </>} />
          </aside>
        )}
        {person && !showDetails && (
          <button type="button" onClick={() => setShowDetails(true)} aria-label="Open side panel" title={`Open ${nameOf(person)}`} data-sidebar="collapsed"
            className={cn("hidden w-8 shrink-0 items-center justify-center border-r text-white/70 hover:bg-white/5 hover:text-white lg:flex", room.panel, room.line)}>
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
        {/* 3. The call */}
        <main className="relative flex min-h-[50vh] min-w-0 flex-1 flex-col">
          {!started ? (
            <div className="flex flex-1 items-center justify-center p-6" data-host-lobby>
              <div className="w-full max-w-md rounded-3xl bg-[#222328] p-8 text-center text-white">
                <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#8ab4f8]/15"><Video className="h-8 w-8 text-[#8ab4f8]" /></span>
                <h2 className="mt-4 text-2xl font-semibold">Morning meeting · {time12(state.time)}</h2>
                <p className="mt-2 text-sm text-white/60">
                  {other ? `${other.name} has started the meeting.` : state.host?.ended ? "Today's meeting has ended. You can start it again." : "Not started yet. Everyone can join once you start, and gets a notification."}
                </p>
                <div className="mt-6 flex flex-col gap-2">
                  {other && <button type="button" onClick={onJoinAsGuest} className="h-12 rounded-full bg-[#8ab4f8] font-semibold text-[#17181c] hover:bg-[#aecbfa]">Join meeting</button>}
                  <button type="button" onClick={start} disabled={busy}
                    className={cn("h-12 rounded-full font-semibold disabled:opacity-50", other ? "border border-white/20 text-white hover:bg-white/10" : "bg-[#8ab4f8] text-[#17181c] hover:bg-[#aecbfa]")}>
                    {busy ? "Starting…" : other ? "Take over as host" : "Start meeting"}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {hands.length > 0 && (
                <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-white/10 px-3 py-2" data-hands>
                  <span className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[#fdd663]"><Hand className="h-4 w-4" />Raised hands</span>
                  {hands.map((h, i) => (
                    <span key={h.id} className="flex shrink-0 items-center gap-1 rounded-full bg-[#fbbc04]/15 py-1 pl-1 pr-1 text-xs text-white" data-hand={h.name}>
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#fbbc04] text-[10px] font-bold text-[#17181c]">{i + 1}</span>
                      <button type="button" onClick={() => pick(h.id)} className="px-1 font-medium hover:underline">{h.name}</button>
                      <button type="button" onClick={() => lowerHand(h.id)} aria-label={`Lower ${h.name}'s hand`} title="Lower hand" className="flex h-5 w-5 items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"><X className="h-3.5 w-3.5" /></button>
                    </span>
                  ))}
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {!sorted.length ? (
                  <div className="flex h-full items-center justify-center text-center text-sm text-white/55" data-host-empty>No one has joined yet. People appear here as they join.</div>
                ) : (
                  <div className={cn("grid content-center gap-2", gridCols(sorted.length), sorted.length > 1 && "min-h-full")} data-tiles>
                    {sorted.map((t) => (
                      <div key={t.id} className={cn("group relative", spot === t.id && "rounded-2xl ring-4 ring-[#8ab4f8]", person === t.id && spot !== t.id && "rounded-2xl ring-2 ring-white/70")} data-tile={nameOf(t.id)}>
                        <button type="button" onClick={() => pick(t.id)} className="block w-full text-left" aria-label={`Answers for ${nameOf(t.id)}`}>
                          <VideoBox stream={t.stream} label={nameOf(t.id)} className="aspect-video w-full bg-[#3c4043]">
                            {t.state !== "connected" && <span className="absolute inset-0 flex items-center justify-center text-xs text-white/70">{t.state === "failed" ? "Reconnecting…" : "Connecting…"}</span>}
                            <span className="absolute left-2 top-2 flex gap-1">
                              {handNo(t.id) > 0 && <span className="flex h-7 items-center gap-1 rounded-full bg-[#fbbc04] px-2 text-xs font-bold text-[#17181c]" aria-label={`Hand raised, number ${handNo(t.id)}`}><Hand className="h-3.5 w-3.5" />{handNo(t.id)}</span>}
                              <span className={cn("flex h-7 w-7 items-center justify-center rounded-full", rowOf(t.id)?.mic ? "bg-[#34a853] text-white" : "bg-black/55 text-white/80")} aria-label={rowOf(t.id)?.mic ? "Mic on" : "Mic off"}>
                                {rowOf(t.id)?.mic ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
                              </span>
                            </span>
                          </VideoBox>
                        </button>
                        <button type="button" onClick={() => spotlight(spot === t.id ? null : t.id)} aria-label={spot === t.id ? `Stop everyone hearing ${nameOf(t.id)}` : `Let everyone see and hear ${nameOf(t.id)}`}
                          title={spot === t.id ? "Stop" : "Let everyone see and hear"}
                          className={cn("absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full", spot === t.id ? "bg-[#8ab4f8] text-[#17181c]" : "bg-black/50 text-white opacity-80 hover:bg-black/70 group-hover:opacity-100")}>
                          <Megaphone className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <VideoBox stream={localStream} muted mirror label="You (host)" className="absolute bottom-24 right-4 aspect-video w-36 shadow-2xl ring-1 ring-white/20 sm:w-52" />
              <div className="flex shrink-0 flex-wrap items-center justify-center gap-3 px-3 py-4">
                {spot && (
                  <button type="button" onClick={() => spotlight(null)} className="flex h-12 items-center gap-2 rounded-full bg-[#8ab4f8]/20 px-4 text-sm text-white hover:bg-[#8ab4f8]/30">
                    <Megaphone className="h-4 w-4" />Stop: {nameOf(spot)}
                  </button>
                )}
                <button type="button" onClick={() => toggle("audio")} aria-label={mic ? "Mute microphone" : "Unmute microphone"} aria-pressed={!mic} className={cn(ctrlBtn, mic ? ctrlOn : ctrlOff)}>{mic ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}</button>
                <button type="button" onClick={() => toggle("video")} aria-label={cam ? "Turn camera off" : "Turn camera on"} aria-pressed={!cam} className={cn(ctrlBtn, cam ? ctrlOn : ctrlOff)}>{cam ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}</button>
                <button type="button" onClick={muteAll} disabled={!talking} title="Turn everyone's mic off" className="flex h-12 items-center gap-2 rounded-full bg-[#3a3b42] px-4 text-sm font-medium text-white hover:bg-[#4a4b53] disabled:opacity-40">
                  <MicOff className="h-4 w-4" />Mute everyone{talking ? ` (${talking})` : ""}
                </button>
                <FullscreenCtrl full={fs.full} onClick={fs.toggle} />
                <button type="button" onClick={end} disabled={busy} aria-label="End meeting" title="End meeting for everyone" className={cn(ctrlBtn, ctrlOff, "w-20")}><PhoneOff className="h-5 w-5" /></button>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
