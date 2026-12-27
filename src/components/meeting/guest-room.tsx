"use client";
// draft-exempt: no data entry here (Join, raise hand, camera and microphone switches).

import { useEffect, useRef, useState } from "react";
import { Clock, FileText, Hand, Mic, MicOff, PhoneOff, Video, VideoOff } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { GUEST_VIDEO, GuestLink, GuestMedia, getMedia, newSession } from "@/lib/meeting-rtc";
import { time12 } from "@/lib/report-format";
import { cn } from "@/lib/utils";
import type { MeetingState } from "@/types";
import { VideoBox } from "@/components/meeting/meeting-parts";
import { MyPrevDayBox } from "@/components/meeting/room-details";
import { FullscreenCtrl, RoomTopBar, ctrlBtn, ctrlOff, ctrlOn, room, useRoomFullscreen } from "@/components/meeting/room-shell";

/** Plays one person's voice (each speaker on their own element). */
function Voice({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const a = ref.current;
    if (a && a.srcObject !== stream) { a.srcObject = stream; a.play().catch(() => {}); }
  }, [stream]);
  return <audio ref={ref} autoPlay data-voice />;
}

/**
 * Everyone who isn't the host. Mic starts off: raise your hand, and when the host says
 * yes, turn your mic on (that lowers the hand). Everyone hears whoever has their mic on.
 */
export function GuestRoom({ initial, onHost }: { initial: MeetingState; onHost?: () => void }) {
  const toast = useToast();
  const [state, setState] = useState(initial);
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [media, setMedia] = useState<GuestMedia>({ host: null, spotlight: null, voices: [] });
  const [conn, setConn] = useState<string>("waiting");
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [mic, setMic] = useState(false);
  const [cam, setCam] = useState(true);
  const [hand, setHand] = useState(false);
  const link = useRef<GuestLink | null>(null);
  const session = useRef<string | null>(null);
  const after = useRef(0);
  const status = useRef({ mic: false, hand: false });
  const muteSeen = useRef<string | null>(initial.muteAllAt);
  const fs = useRoomFullscreen();
  // Their own previous day report and meeting: open on big screens, a tap away on phones.
  const [showMine, setShowMine] = useState(() => typeof window !== "undefined" && window.innerWidth >= 1024);

  const setMicOn = (on: boolean) => {
    localStream?.getAudioTracks().forEach((t) => { t.enabled = on; });
    setMic(on);
  };
  const sendStatus = (next: { mic: boolean; hand: boolean }) => {
    status.current = next;
    void api.meetingStatus(next.mic, next.hand).catch(() => {});
  };
  const muteRef = useRef(setMicOn); muteRef.current = setMicOn;
  const toastRef = useRef(toast); toastRef.current = toast;

  // Poll: every 2 s while joined (offers, host changes, hands), every 5 s while only looking.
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
          // The host lowered my hand.
          if (status.current.hand && !s.me.handAt) { status.current = { ...status.current, hand: false }; setHand(false); }
          // The host muted everyone.
          if (s.muteAllAt && s.muteAllAt !== muteSeen.current) {
            muteSeen.current = s.muteAllAt;
            if (status.current.mic) { muteRef.current(false); status.current = { ...status.current, mic: false }; toastRef.current("The host muted everyone."); }
          }
          if (s.host?.ended || !s.host) void leaveRef.current();
          else if (l.pc && (!s.host.live || l.hostSession !== s.host.session)) l.close();
          else if (l.stuck()) {
            l.close(); session.current = newSession(); after.current = 0;
            await api.meetingJoin(session.current);
            await api.meetingStatus(status.current.mic, status.current.hand).catch(() => {});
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
      // Mic starts off; camera on.
      m.getAudioTracks().forEach((t) => { t.enabled = false; });
      setLocalStream(m); setMic(false); setCam(m.getVideoTracks().length > 0); setHand(false);
      status.current = { mic: false, hand: false };
      const ice = await api.meetingIce();
      link.current = new GuestLink(ice, m, setMedia, setConn);
      session.current = newSession(); after.current = 0;
      const s = await api.meetingJoin(session.current);
      muteSeen.current = s.muteAllAt;
      setState(s);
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
    stopLocal(); setLocalStream(null); setJoined(false); setConn("waiting"); setHand(false); setMic(false);
    status.current = { mic: false, hand: false };
    await api.meetingLeave().catch(() => {});
  };
  leaveRef.current = async () => { if (session.current) { await leave(); toast("The host ended the meeting."); } };

  const toggleMic = () => {
    if (!localStream?.getAudioTracks().length) return;
    const on = !mic;
    setMicOn(on);
    if (on) setHand(false);   // the host said yes
    sendStatus({ mic: on, hand: on ? false : status.current.hand });
  };
  const toggleHand = () => {
    const up = !hand;
    setHand(up);
    sendStatus({ mic: status.current.mic, hand: up });
  };
  const toggleCam = () => {
    const tracks = localStream?.getVideoTracks();
    if (!tracks?.length) return;
    const on = !tracks[0].enabled;
    tracks.forEach((t) => { t.enabled = on; });
    setCam(on);
  };

  const host = state.host;
  const ended = !!host?.ended;
  const line = ended ? "Today's meeting has ended." : !host?.live ? `Waiting for ${host?.name ?? "the host"} to reconnect…`
    : !media.host || conn !== "connected" ? `Connecting to ${host.name}…` : null;
  const spot = state.spotlight;
  const live = !!host?.live && !ended;

  return (
    <div className={cn("fixed inset-0 flex flex-col [color-scheme:dark]", room.bg)} data-guest-room={joined ? "" : undefined} data-full={fs.full ? "" : undefined}>
      <RoomTopBar state={state} live={live}>
        <button type="button" onClick={() => setShowMine(!showMine)} aria-pressed={showMine} aria-label={showMine ? "Hide my previous day" : "Show my previous day"} title="My previous day report and meeting"
          className={cn("flex h-10 items-center gap-1.5 rounded-full px-3 text-sm", showMine ? "bg-[#8ab4f8]/20 text-white" : "text-white/70 hover:bg-white/10")}>
          <FileText className="h-4 w-4" /><span className="hidden sm:inline">My previous day</span>
        </button>
      </RoomTopBar>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {showMine && (
          <aside className={cn("max-h-[45vh] shrink-0 overflow-y-auto border-b p-3 lg:max-h-none lg:w-[380px] lg:border-b-0 lg:border-r", room.panel, room.line)} data-my-prev aria-label="My previous day">
            <MyPrevDayBox employeeId={state.me.id} date={state.today} />
          </aside>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!joined ? (
            <div className="flex flex-1 items-center justify-center p-6" data-guest-lobby>
              <div className="w-full max-w-md rounded-3xl bg-[#222328] p-8 text-center text-white">
                <span className={cn("mx-auto flex h-16 w-16 items-center justify-center rounded-full", live ? "bg-[#8ab4f8]/15" : "bg-white/5")}>
                  {live ? <Video className="h-8 w-8 text-[#8ab4f8]" /> : <Clock className="h-8 w-8 text-white/50" />}
                </span>
                <h2 className="mt-4 text-2xl font-semibold">Morning meeting · {time12(state.time)}</h2>
                <p className="mt-2 text-sm text-white/60" data-host-status>
                  {ended ? "Today's meeting has ended." : live ? `${host!.name} has started the meeting · ${state.joinedCount} in the meeting` : "Waiting for Admin to start the meeting. You can join once it starts."}
                </p>
                <button type="button" onClick={join} disabled={joining || !live}
                  className="mt-6 h-12 w-full rounded-full bg-[#8ab4f8] font-semibold text-[#17181c] hover:bg-[#aecbfa] disabled:bg-white/10 disabled:text-white/40">
                  {joining ? "Turning on camera…" : live ? "Join meeting" : "Join (opens when the meeting starts)"}
                </button>
                {onHost && !live && <button type="button" onClick={onHost} className="mt-2 h-12 w-full rounded-full border border-white/20 font-semibold text-white hover:bg-white/10">Start the meeting yourself</button>}
                <p className="mt-3 text-xs text-white/40">{live ? "You join with your camera on and your mic off. Raise your hand to talk." : "You'll get a notification when it starts. This page updates by itself."}</p>
              </div>
            </div>
          ) : (
            <>
              <main className="relative min-h-0 flex-1 p-3">
                <VideoBox stream={host?.live ? media.host : null} label={host?.live ? host.name : undefined} className="h-full w-full bg-[#202124] [&_video]:object-contain">
                  {line && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-white/70" data-guest-status>{line}</div>}
                </VideoBox>
                {spot && spot.id !== state.me.id && media.spotlight && (
                  <div className="absolute right-6 top-6 w-40 sm:w-72" data-spotlight={spot.name}>
                    <VideoBox stream={media.spotlight} label={spot.name} className="aspect-video w-full shadow-2xl ring-2 ring-[#8ab4f8]" />
                  </div>
                )}
                <VideoBox stream={localStream} muted mirror label="You" className="absolute bottom-6 right-6 aspect-video w-32 shadow-2xl ring-1 ring-white/20 sm:w-52">
                  {!mic && <span className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-[#ea4335] text-white" aria-label="Your mic is off"><MicOff className="h-3.5 w-3.5" /></span>}
                </VideoBox>
                <div className="pointer-events-none absolute left-1/2 top-6 flex -translate-x-1/2 flex-col items-center gap-2">
                  {spot?.id === state.me.id && <p className="rounded-full bg-[#8ab4f8] px-4 py-2 text-sm font-semibold text-[#17181c] shadow-lg" data-you-speak>Everyone can see you now{mic ? "" : ". Turn on your mic to talk"}</p>}
                  {hand && <p className="flex items-center gap-1.5 rounded-full bg-[#fbbc04] px-4 py-2 text-sm font-semibold text-[#17181c] shadow-lg" data-hand-up><Hand className="h-4 w-4" />Hand raised. Turn on your mic when {host?.name ?? "the host"} says yes.</p>}
                </div>
                {media.voices.map((v, i) => <Voice key={i} stream={v} />)}
              </main>
              <div className="flex shrink-0 items-center justify-center gap-3 px-3 py-4">
                <button type="button" onClick={toggleMic} aria-label={mic ? "Turn mic off" : "Turn mic on"} aria-pressed={mic} title={mic ? "Mic is on: everyone hears you" : "Mic is off"} className={cn(ctrlBtn, mic ? ctrlOn : ctrlOff)}>{mic ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}</button>
                <button type="button" onClick={toggleCam} aria-label={cam ? "Turn camera off" : "Turn camera on"} aria-pressed={!cam} className={cn(ctrlBtn, cam ? ctrlOn : ctrlOff)}>{cam ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}</button>
                <button type="button" onClick={toggleHand} aria-label={hand ? "Lower hand" : "Raise hand"} aria-pressed={hand} title={hand ? "Lower hand" : "Raise hand to talk"}
                  className={cn(ctrlBtn, hand ? "bg-[#fbbc04] text-[#17181c] hover:bg-[#fcc934]" : ctrlOn)}><Hand className="h-5 w-5" /></button>
                <FullscreenCtrl full={fs.full} onClick={fs.toggle} />
                <button type="button" onClick={leave} aria-label="Leave meeting" className={cn(ctrlBtn, ctrlOff, "w-20")}><PhoneOff className="h-5 w-5" /></button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
