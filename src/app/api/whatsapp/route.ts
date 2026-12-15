import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { runTest, waMissing } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Admin only (the database checks the session token):
//   { token, action: "status" }                         -> { configured, missing: [env var names] }
//   { token, action: "test", report: "daily"|"fortnight" } -> sends to the Admin's own mobile
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as { token?: string; action?: string; report?: string } | null;
  const token = body?.token ?? "";
  if (body?.action === "test") {
    if (body.report !== "daily" && body.report !== "fortnight") return NextResponse.json({ error: "Unknown report." }, { status: 400 });
    const { code, body: out } = await runTest(body.report, token);
    return NextResponse.json(out, { status: code });
  }
  if (body?.action === "status") {
    const { error } = await supabase.rpc("wa_settings_get", { p_token: token });
    if (error) return NextResponse.json({ error: error.message }, { status: 403 });
    const missing = waMissing();
    return NextResponse.json({ configured: missing.length === 0, missing });
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
