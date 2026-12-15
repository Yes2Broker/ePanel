import { NextRequest, NextResponse } from "next/server";
import { runScheduled } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Called at 10:05 PM IST by Supabase's scheduler (supabase/whatsapp_schedule.sql) with
// "Authorization: Bearer <CRON_SECRET>". Sends the fortnight report on the 15th and the month's
// last day, and the daily report if the email job's call missed it. Each goes once per date.
async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const fortnight = await runScheduled("fortnight", secret);
  const daily = await runScheduled("daily", secret);
  return NextResponse.json({ fortnight, daily });
}

export const GET = handle;
export const POST = handle;
