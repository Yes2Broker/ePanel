import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// ICE servers for the Morning Meeting video connections, for signed-in people only.
// Always a public STUN server. A TURN relay (for networks that block direct connections)
// when MEETING_TURN_URLS (comma-separated), MEETING_TURN_USERNAME and MEETING_TURN_CREDENTIAL
// are set on the server. Never logged.
export async function POST(req: NextRequest) {
  const { token } = await req.json().catch(() => ({ token: null }));
  const { error } = await supabase.rpc("meeting_session_ok", { p_token: token ?? null });
  if (error) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const iceServers: { urls: string | string[]; username?: string; credential?: string }[] = [{ urls: "stun:stun.l.google.com:19302" }];
  const urls = (process.env.MEETING_TURN_URLS ?? "").split(",").map((u) => u.trim()).filter(Boolean);
  if (urls.length && process.env.MEETING_TURN_USERNAME && process.env.MEETING_TURN_CREDENTIAL) {
    iceServers.push({ urls, username: process.env.MEETING_TURN_USERNAME, credential: process.env.MEETING_TURN_CREDENTIAL });
  }
  return NextResponse.json({ iceServers }, { headers: { "Cache-Control": "no-store" } });
}
