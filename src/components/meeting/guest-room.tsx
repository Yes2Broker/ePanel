"use client";
// draft-exempt: no data entry here (Join, camera and microphone switches).

import { useEffect, useRef, useState } from "react";
import { Clock, Mic, MicOff, PhoneOff, Video, VideoOff } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { GUEST_VIDEO, GuestLink, GuestMedia, getMedia, newSession } from "@/lib/meeting-rtc";
import { time12 } from "@/lib/report-format";
import { cn } from "@/lib/utils";
import type { MeetingState } from "@/types";
import { FullscreenButton, VideoBox, useFullscreen } from "@/components/meeting/meeting-parts";

export const roundBtn = "flex h-12 w-12 items-center justify-center rounded-full transition-colors disabled:opacity-40";

/** Everyone who isn't the host: join, see and hear the host (and whoever the host lets speak). */
export function GuestRoom({ initial, onHost }: { initial: MeetingState; onHost?: () => void }) {
  const toast = useToast();
  const [state, setState] = useState(initial);
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [media, setMedia] = useState<GuestMedia>({ host: null, spotlight: null });
  const [conn, setConn] = useState<string>("waiting");
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const link = useRef<GuestLink | null>(null);
  const session = useRef<string | null>(null);
  const after = useRef(0);
  const fs = useFullscreen();

  // Poll: every 2 s while joined (offers, host changes), every 5 s while only looking.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const s = await api.meetingState(session.current, after.current);
        if (stop) return;
        setState(s);
        const l = link.current, mine = session.current;
        if (l && mine) {
          for (const sig of s.signals) {
            after.current = Math.max(after.current, sig.id);
            if (sig.kind === "offer") {
              const hostSession = sig.payload.hostSession ?? "";
              await l.answer(sig.payload.sdp, hostSession, (sdp) => api.meetingSignal(sig.from, hostSession, "answer", { sdp, session: mine }));
            }
          }
          if (s.host?.ended || !s.host) void leaveRef.current();
          else if (l.pc && (!s.host.live || l.hostSession !== s.host.session)) l.close();
          else if (l.stuck()) {
            l.close(); session.current = newSession(); after.current = 0;
            await api.meetingJoin(session.current);
          }
        }
      } catch { /* a missed poll: try again */ }
      if (!stop) timer = setTimeout(tick, session.current ? 2000 : 5000);
    };
    void tick();
    return () => { stop = true; clearTimeout(timer); };
  }, []);

  const stopLocal = () => { localStream?.getTracks().forEach((t) => t.stop()); };
  // Leaving the page leaves the meeting.
  useEffect(() => () => {
    if (session.current) { link.current?.close(); void api.meetingLeave().catch(() => {}); }
    link.current = null; session.current = null;
  }, []);
  useEffect(() => () => { localStream?.getTracks().forEach((t) => t.stop()); }, [localStream]);

  const join = async () => {
    setJoining(true);
    try {
      const m = await getMedia(GUEST_VIDEO);
      setLocalStream(m); setMic(m.getAudioTracks().length > 0); setCam(m.getVideoTracks().length > 0);
      const ice = await api.meetingIce();
      link.current = new GuestLink(ice, m, setMedia, setConn);
      session.current = newSession(); after.current = 0;
      setState(await api.meetingJoin(session.current));
      setJoined(true);
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      toast(name === "NotAllowedError" ? "Allow the camera and microphone for ePanel in your browser, then try again."
        : name === "NotFoundError" ? "No camera or microphone found on this device." : "Couldn't join. Try again.", "error");
    } finally { setJoining(false); }
  };
  const leaveRef = useRef<() => Promise<void>>(async () => {});
  const leave = async () => {
    link.current?.close(); link.current = null; session.current = null;
    stopLocal(); setLocalStream(null); setJoined(false); setConn("waiting");
    await api.meetingLeave().catch(() => {});
  };
  leaveRef.current = async () => { if (session.current) { await leave(); toast("The host ended the meeting."); } };
  const toggle = (kind: "audio" | "video") => {
    const tracks = kind === "audio" ? localStream?.getAudioTracks() : localStream?.getVideoTracks();
    if (!tracks?.length) return;
    const on = !tracks[0].enabled;
    tracks.forEach((t) => { t.enabled = on; });
    if (kind === "audio") setMic(on); else setCam(on);
  };

  const host = state.host;
  const ended = !!host?.ended;
  const status = ended ? "Today's meeting has ended." : !host?.live ? `Waiting for ${host?.name ?? "the host"} to reconnect…`
    : !media.host || conn !== "connected" ? `Connecting to ${host.name}…` : null;
  const spot = state.spotlight;

  if (!joined) {
    const live = !!host?.live && !ended;
    return (
      <Card className="mx-auto max-w-lg p-6 text-center" data-guest-lobby>
        {live ? <Video className="mx-auto h-10 w-10 text-brand" /> : <Clock className="mx-auto h-10 w-10 text-ink-faint" />}
        <h2 className="mt-3 text-xl font-semibold text-ink">Morning meeting · {time12(state.time)}</h2>
        <p className="mt-1 text-sm text-ink-muted" data-host-status>
          {ended ? "Today's meeting has ended." : live ? `${host!.name} has started the meeting · ${state.joinedCount} in the meeting` : "Waiting for Admin to start the meeting. You can join once it starts."}
        </p>
        <PrimaryButton onClick={join} disabled={joining || !live} className="mt-5 w-full justify-center py-3">
          {joining ? "Turning on camera…" : live ? "Join with camera and microphone" : "Join (opens when the meeting starts)"}
        </PrimaryButton>
        {onHost && !live && <SecondaryButton onClick={onHost} className="mt-2 w-full justify-center">Start the meeting yourself</SecondaryButton>}
        <p className="mt-2 text-xs text-ink-faint">{live ? "Your browser asks for camera and microphone access the first time." : "You'll get a notification when it starts. This page updates by itself."}</p>
      </Card>
    );
  }

  return (
    <div ref={fs.ref} className={cn("space-y-3", fs.cls, fs.full && "flex flex-col")} data-guest-room data-full={fs.full ? "" : undefined}>
      <div className="relative">
        <VideoBox stream={host?.live ? media.host : null} label={host?.live ? host.name : undefined} className={cn("aspect-video w-full", fs.full && "aspect-auto h-[calc(100vh-7rem)]")}>
          {status && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white/80" data-guest-status>{status}</div>}
        </VideoBox>
        {spot && spot.id !== state.me.id && media.spotlight && (
          <VideoBox stream={media.spotlight} label={`Speaking: ${spot.name}`} className="absolute right-3 top-3 aspect-video w-36 shadow-lg sm:w-56" />
        )}
        <VideoBox stream={localStream} muted mirror label="You" className="absolute bottom-3 right-3 aspect-[4/3] w-24 shadow-lg ring-2 ring-white/70 sm:w-36" />
      </div>
      {spot?.id === state.me.id && (
        <p className="rounded-xl bg-brand-soft px-3 py-2 text-center text-sm font-medium text-ink" data-you-speak>Everyone can see and hear you now.</p>
      )}
      <div className="flex items-center justify-center gap-3">
        <button type="button" onClick={() => toggle("audio")} aria-label={mic ? "Mute microphone" : "Unmute microphone"} aria-pressed={!mic}
          className={cn(roundBtn, mic ? "bg-white text-ink shadow-card" : "bg-status-danger text-white")}>{mic ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}</button>
        <button type="button" onClick={() => toggle("video")} aria-label={cam ? "Turn camera off" : "Turn camera on"} aria-pressed={!cam}
          className={cn(roundBtn, cam ? "bg-white text-ink shadow-card" : "bg-status-danger text-white")}>{cam ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}</button>
        <FullscreenButton full={fs.full} onClick={fs.toggle} />
        <button type="button" onClick={leave} aria-label="Leave meeting" className={cn(roundBtn, "w-16 bg-status-danger text-white")}><PhoneOff className="h-5 w-5" /></button>
      </div>
    </div>
  );
}
