/**
 * Morning Meeting video: browser to browser (WebRTC), host in the middle.
 *
 *   person  --camera + mic-->  host           (small: 320x240, ~150 kbps)
 *   person  <--host camera + mic--  host      (640x360, ~450 kbps)
 *   person  <--"spotlight" person--  host     (the one the host lets everyone see and hear;
 *                                              the host forwards that person's tracks)
 *
 * The host makes one connection per person and sends the offer; each connection has
 * m-lines in a fixed order: 0 host/person video, 1 host/person audio, 2 spotlight video,
 * 3.. speaker audio (up to SPEAKER_SLOTS people whose mic is on: everyone hears them;
 * the host passes their voice on). Mics start off, so usually only one or two are used. Offers and answers go through the database (meeting_signal /
 * meeting_state) with full ICE (no trickle), so one message each way is enough.
 */

export const GUEST_VIDEO: MediaTrackConstraints = { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 15 } };
export const HOST_VIDEO: MediaTrackConstraints = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20, max: 24 } };
const GUEST_BPS = 150_000;
export const SPEAKER_SLOTS = 6;
const HOST_BPS = 450_000;
/** A connection not up by then is started again. */
const CONNECT_TIMEOUT_MS = 20_000;

export const newSession = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}${Math.random()}`).replace(/[^a-z0-9]/gi, "").slice(0, 32);

/** Camera + microphone; falls back to microphone only, then camera only. */
export async function getMedia(video: MediaTrackConstraints): Promise<MediaStream> {
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try { return await navigator.mediaDevices.getUserMedia({ video, audio }); } catch (e) {
    try { return await navigator.mediaDevices.getUserMedia({ audio }); } catch {
      try { return await navigator.mediaDevices.getUserMedia({ video }); } catch { throw e; }
    }
  }
}

/** Waits for ICE gathering to finish (or 4 s), so the description carries every candidate. */
function gathered(pc: RTCPeerConnection, ms = 4000) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => { pc.removeEventListener("icegatheringstatechange", check); clearTimeout(t); resolve(); };
    const check = () => { if (pc.iceGatheringState === "complete") done(); };
    const t = setTimeout(done, ms);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

async function capBitrate(sender: RTCRtpSender | undefined, bps: number) {
  if (!sender) return;
  try {
    const p = sender.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = bps;
    await sender.setParameters(p);
  } catch { /* not supported: fine */ }
}

const indexOf = (pc: RTCPeerConnection, t: RTCRtpTransceiver) => pc.getTransceivers().indexOf(t);

// ---------------------------------------------------------------------------
// Person (guest)
// ---------------------------------------------------------------------------
export interface GuestMedia { host: MediaStream | null; spotlight: MediaStream | null; voices: MediaStream[] }

export class GuestLink {
  pc: RTCPeerConnection | null = null;
  hostSession: string | null = null;
  private startedAt = 0;
  private host = new MediaStream();
  private spot = new MediaStream();
  private voices: MediaStream[] = [];

  constructor(private ice: RTCIceServer[], private local: MediaStream, private onMedia: (m: GuestMedia) => void, private onState: (s: RTCPeerConnectionState | "waiting") => void) {}

  /** An offer from the host for this browser: answer it (replacing any earlier connection). */
  async answer(sdp: string, hostSession: string | undefined, send: (sdp: string) => Promise<void>) {
    this.close();
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    this.pc = pc; this.hostSession = hostSession ?? null; this.startedAt = Date.now();
    this.host = new MediaStream(); this.spot = new MediaStream(); this.voices = [];
    pc.ontrack = (e) => {
      const i = indexOf(pc, e.transceiver);
      if (i >= 3) {   // a speaker's voice (one stream per slot, each played on its own)
        const v = new MediaStream([e.track]);
        this.voices[i - 3] = v;
        this.emit();
        return;
      }
      const target = i <= 1 ? this.host : this.spot;
      target.getTracks().filter((t) => t.kind === e.track.kind).forEach((t) => target.removeTrack(t));
      target.addTrack(e.track);
      this.emit();
    };
    pc.onconnectionstatechange = () => this.onState(pc.connectionState);
    await pc.setRemoteDescription({ type: "offer", sdp });
    const tr = pc.getTransceivers();
    const v = this.local.getVideoTracks()[0] ?? null, a = this.local.getAudioTracks()[0] ?? null;
    if (tr[0]) { await tr[0].sender.replaceTrack(v); tr[0].direction = "sendrecv"; }
    if (tr[1]) { await tr[1].sender.replaceTrack(a); tr[1].direction = "sendrecv"; }
    for (const t of tr.slice(2)) t.direction = "recvonly";
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    await capBitrate(tr[0]?.sender, GUEST_BPS);
    await send(pc.localDescription!.sdp);
    this.emit();
  }

  private emit() {
    // The spotlight m-lines always exist; the page shows them only while the host has someone in the spotlight.
    this.onMedia({ host: this.host.getTracks().length ? this.host : null, spotlight: this.spot.getTracks().length ? this.spot : null, voices: this.voices.filter(Boolean) });
  }

  /** True when the connection should be started again (failed, or never came up). */
  stuck() {
    if (!this.pc) return false;
    const s = this.pc.connectionState;
    return s === "failed" || s === "closed" || (s !== "connected" && Date.now() - this.startedAt > CONNECT_TIMEOUT_MS);
  }

  close() {
    this.pc?.close(); this.pc = null; this.hostSession = null;
    this.onMedia({ host: null, spotlight: null, voices: [] });
  }
}

// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------
interface Peer { id: string; session: string; pc: RTCPeerConnection; remote: MediaStream; startedAt: number }
export interface HostTile { id: string; stream: MediaStream; state: RTCPeerConnectionState }

export class HostHub {
  private peers = new Map<string, Peer>();
  private spotId: string | null = null;
  private speakers: string[] = [];

  constructor(private ice: RTCIceServer[], private local: MediaStream, private onChange: (tiles: HostTile[]) => void) {}

  tiles(): HostTile[] {
    return Array.from(this.peers.values()).map((p) => ({ id: p.id, stream: p.remote, state: p.pc.connectionState }));
  }
  private changed() { this.onChange(this.tiles()); }

  /** Make sure there is a live connection to this person's current browser; offers if not. */
  async ensure(id: string, session: string, hostSession: string, send: (to: string, session: string, payload: { sdp: string; hostSession: string }) => Promise<void>) {
    const cur = this.peers.get(id);
    if (cur && cur.session === session) {
      const s = cur.pc.connectionState;
      const stuck = s === "failed" || s === "closed" || (s !== "connected" && Date.now() - cur.startedAt > CONNECT_TIMEOUT_MS);
      if (!stuck) return;
    }
    if (cur) this.drop(id);
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    const peer: Peer = { id, session, pc, remote: new MediaStream(), startedAt: Date.now() };
    this.peers.set(id, peer);
    const v = this.local.getVideoTracks()[0], a = this.local.getAudioTracks()[0];
    const t0 = v ? pc.addTransceiver(v, { direction: "sendrecv", streams: [this.local] }) : pc.addTransceiver("video", { direction: "recvonly" });
    if (a) pc.addTransceiver(a, { direction: "sendrecv", streams: [this.local] }); else pc.addTransceiver("audio", { direction: "recvonly" });
    pc.addTransceiver("video", { direction: "sendonly" });
    for (let k = 0; k < SPEAKER_SLOTS; k++) pc.addTransceiver("audio", { direction: "sendonly" });
    pc.ontrack = (e) => {
      if (indexOf(pc, e.transceiver) > 1) return;
      peer.remote.getTracks().filter((t) => t.kind === e.track.kind).forEach((t) => peer.remote.removeTrack(t));
      peer.remote.addTrack(e.track);
      // A new person's tracks: pass them on if they're the spotlight or speaking.
      if (this.spotId === id || this.speakers.includes(id)) void this.applySpot();
      this.changed();
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === "connected" && (this.spotId || this.speakers.length)) void this.applySpot(); this.changed(); };
    if (this.spotId || this.speakers.length) await this.forwardTo(peer);
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    await capBitrate(t0.sender, HOST_BPS);
    if (this.peers.get(id) !== peer) return;   // replaced meanwhile
    await send(id, session, { sdp: pc.localDescription!.sdp, hostSession });
    this.changed();
  }

  /** The person's answer to our offer. */
  async accept(from: string, guestSession: string | undefined, sdp: string) {
    const p = this.peers.get(from);
    if (!p || (guestSession && p.session !== guestSession) || p.pc.signalingState !== "have-local-offer") return;
    await p.pc.setRemoteDescription({ type: "answer", sdp });
  }

  /** Drop people who left (or whose browser changed). */
  keepOnly(live: Map<string, string>) {
    for (const [id, p] of Array.from(this.peers)) if (live.get(id) !== p.session) this.drop(id);
  }

  drop(id: string) {
    const p = this.peers.get(id);
    if (!p) return;
    p.pc.close(); this.peers.delete(id);
    if (this.spotId === id) { this.spotId = null; void this.applySpot(); }
    this.changed();
  }

  /** Let everyone see and hear this person (null = nobody). */
  async spotlight(id: string | null) { this.spotId = id; await this.applySpot(); }
  get spotlightId() { return this.spotId; }

  /** People whose mic is on: everyone hears them (first SPEAKER_SLOTS). */
  async setSpeakers(ids: string[]) {
    const next = ids.slice(0, SPEAKER_SLOTS);
    if (next.join() === this.speakers.join()) return;
    this.speakers = next;
    await this.applySpot();
  }

  private async forwardTo(p: Peer) {
    const src = this.spotId ? this.peers.get(this.spotId)?.remote : null;
    const tr = p.pc.getTransceivers();
    const own = p.id === this.spotId;
    await tr[2]?.sender.replaceTrack(!own && src ? src.getVideoTracks()[0] ?? null : null).catch(() => {});
    // Each speaker's voice, except to themselves.
    for (let k = 0; k < SPEAKER_SLOTS; k++) {
      const who = this.speakers[k];
      const track = who && who !== p.id ? this.peers.get(who)?.remote.getAudioTracks()[0] ?? null : null;
      await tr[3 + k]?.sender.replaceTrack(track).catch(() => {});
    }
  }
  private async applySpot() { for (const p of Array.from(this.peers.values())) await this.forwardTo(p); }

  closeAll() { for (const id of Array.from(this.peers.keys())) this.drop(id); }
}
