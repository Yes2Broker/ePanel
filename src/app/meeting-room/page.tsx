"use client";
// draft-exempt: no inputs here; answers keep drafts in RoomPersonDetails.

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useRequireSession } from "@/context/session-context";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { GuestRoom } from "@/components/meeting/guest-room";
import { HostRoom } from "@/components/meeting/host-room";

/** Morning Meeting room: its own full page, outside the panel's menu and header. */
export default function MeetingRoomPage() {
  const { user, loading } = useRequireSession();
  const q = useApi(() => (user ? api.meetingState(null, 0) : Promise.resolve(null)), [user?.id]);
  // Admin / a host can also join someone else's meeting as a participant.
  const [asGuest, setAsGuest] = useState(false);
  const s = q.data;
  if (loading || !user || !s) {
    return (
      <div className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-[#17181c] text-sm text-white/70">
        {q.error ? <><p>{q.error}</p><button type="button" onClick={q.reload} className="rounded-full bg-white/10 px-4 py-2 text-white">Try again</button></>
          : <><Loader2 className="h-6 w-6 animate-spin" />Opening the meeting…</>}
      </div>
    );
  }
  return s.me.isHost && !asGuest
    ? <HostRoom initial={s} onJoinAsGuest={() => setAsGuest(true)} />
    : <GuestRoom initial={s} onHost={s.me.isHost ? () => setAsGuest(false) : undefined} />;
}
