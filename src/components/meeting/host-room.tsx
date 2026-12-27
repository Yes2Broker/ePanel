"use client";
// draft-exempt: no data entry here (Start / End, camera and microphone switches); answers are typed in PersonPanel (drafts).

import { useEffect, useRef, useState } from "react";
import { Megaphone, Mic, MicOff, PhoneOff, Video, VideoOff } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { HOST_VIDEO, HostHub, HostTile, getMedia, newSession } from "@/lib/meeting-rtc";
import { time12 } from "@/lib/report-format";
import { cn } from "@/lib/utils";
import type { MeetingState } from "@/types";
import { PersonPanel, RosterWindow, VideoBox } from "@/components/meeting/meeting-parts";
import { roundBtn } from "@/components/meeting/guest-room";

/** The host: every camera, who joined / didn't (by group), and each person's answers. */
export function HostRoom({ initial }: { initial: MeetingState }) {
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
  const hub = useRef<HostHub | null>(null);
  const hostSession = useRef<string | null>(null);
  const after = useRef(0);
  const inFlight = useRef(new Set<string>());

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
  const spotlight = async (id: string | null) => {
    try { await hub.current?.spotlight(id); await api.meetingSpotlight(id); setSpot(id); } catch (e) { toast(errorMessage(e), "error"); }
  };

  const roster = state.roster ?? [];
  const nameOf = (id: string) => roster.find((r) => r.id === id)?.name ?? id;
  const other = state.host && state.host.live && state.host.id !== state.me.id ? state.host : null;
  const sorted = [...tiles].sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id)));

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-3">
        {!started ? (
          <Card className="p-6 text-center" data-host-lobby>
            <Video className="mx-auto h-10 w-10 text-brand" />
            <h2 className="mt-3 text-xl font-semibold text-ink">Morning meeting · {time12(state.time)}</h2>
            <p className="mt-1 text-sm text-ink-muted">
              {other ? `${other.name} is hosting right now. Starting here takes over.` : state.host?.ended ? "Today's meeting has ended. You can start it again." : `${state.joinedCount} waiting. Starting notifies everyone who hasn't been notified today.`}
            </p>
            <PrimaryButton onClick={start} disabled={busy} className="mt-5 w-full justify-center py-3 sm:w-auto sm:px-8">{busy ? "Starting…" : other ? "Take over as host" : "Start meeting"}</PrimaryButton>
          </Card>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <VideoBox stream={localStream} muted mirror label="You (host)" className="aspect-video w-40" />
              <div className="flex flex-1 items-center justify-end gap-2">
                {spot && <SecondaryButton onClick={() => spotlight(null)} className="text-sm"><Megaphone className="h-4 w-4" />Stop: {nameOf(spot)}</SecondaryButton>}
                <button type="button" onClick={() => toggle("audio")} aria-label={mic ? "Mute microphone" : "Unmute microphone"} aria-pressed={!mic}
                  className={cn(roundBtn, mic ? "bg-white text-ink shadow-card" : "bg-status-danger text-white")}>{mic ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}</button>
                <button type="button" onClick={() => toggle("video")} aria-label={cam ? "Turn camera off" : "Turn camera on"} aria-pressed={!cam}
                  className={cn(roundBtn, cam ? "bg-white text-ink shadow-card" : "bg-status-danger text-white")}>{cam ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}</button>
                <button type="button" onClick={end} disabled={busy} aria-label="End meeting" className={cn(roundBtn, "w-16 bg-status-danger text-white")}><PhoneOff className="h-5 w-5" /></button>
              </div>
            </div>
            {!sorted.length ? (
              <Card className="p-8 text-center text-sm text-ink-muted" data-host-empty>No one has joined yet. People appear here as they join.</Card>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4" data-tiles>
                {sorted.map((t) => (
                  <div key={t.id} className={cn("group relative", spot === t.id && "rounded-2xl ring-4 ring-brand")} data-tile={nameOf(t.id)}>
                    <button type="button" onClick={() => setPerson(t.id)} className="block w-full text-left" aria-label={`Answers for ${nameOf(t.id)}`}>
                      <VideoBox stream={t.stream} label={nameOf(t.id)} className="aspect-[4/3] w-full">
                        {t.state !== "connected" && <span className="absolute inset-0 flex items-center justify-center text-xs text-white/70">{t.state === "failed" ? "Reconnecting…" : "Connecting…"}</span>}
                      </VideoBox>
                    </button>
                    <button type="button" onClick={() => spotlight(spot === t.id ? null : t.id)} aria-label={spot === t.id ? `Stop everyone hearing ${nameOf(t.id)}` : `Let everyone see and hear ${nameOf(t.id)}`}
                      title={spot === t.id ? "Stop" : "Let everyone see and hear"}
                      className={cn("absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full", spot === t.id ? "bg-brand text-white" : "bg-black/50 text-white hover:bg-black/70")}>
                      <Megaphone className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <aside>
        <RosterWindow roster={roster} onPick={setPerson} selected={person} />
      </aside>
      {person && <PersonPanel employeeId={person} date={state.today} onClose={() => setPerson(null)} />}
    </div>
  );
}
