import { randomUUID } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { dailyImage, fortnightImage, type DailyGroup, type FortnightData } from "@/lib/whatsapp-images";

/**
 * WhatsApp reports through the WABA provider (AT Social API). Server only.
 * Keys come from env only (WABA_API_KEY, WABA_USER_ID, WABA_NUMBER) and are never logged or sent to
 * the browser. Without WABA_API_KEY or WABA_USER_ID everything runs as a dry run: it logs what
 * would be sent and the settings page shows "WhatsApp not configured".
 */
const API_URL = "https://waba.atsocialapi.com/WAApi/send";
const BUCKET = "wa-reports";
const BATCH = 100;
const KEEP_DAYS = 30;

export const BODIES = {
  daily: (v: string[]) => `Hello team, here is the Yes2Broker daily report for ${v[0]}. Thank you for your effort today.`,
  fortnight: (v: string[]) => `Yes2Broker fortnight performance for ${v[0]}. Top performer: ${v[1]} with ${v[2]} site visits. Great work, team, keep it up!`,
};
type Report = keyof typeof BODIES;

export interface WaPayload { id: string; report: Report; template: string; numbers: string[]; vars: string[]; data: unknown; date: string }

/** Which env vars are missing (names only). Empty = configured. */
export function waMissing() {
  return ["WABA_API_KEY", "WABA_USER_ID"].filter((k) => !process.env[k]);
}

function store() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return { url, bucket: createClient(url, key, { auth: { persistSession: false } }).storage.from(BUCKET) };
}

/** Renders the report image and uploads it under a random name; returns its public URL. Also drops files older than 30 days. */
async function imageUrl(p: WaPayload) {
  const buf = p.report === "daily" ? await dailyImage(p.data as DailyGroup | null, p.date) : await fortnightImage(p.data as FortnightData);
  const s = store();
  if (!s) throw new Error("Images need SUPABASE_SERVICE_ROLE_KEY.");
  const name = `${randomUUID()}.png`;
  const { error } = await s.bucket.upload(name, buf, { contentType: "image/png", upsert: false });
  if (error) throw new Error(`Image upload failed: ${error.message}`);
  cleanup(s.bucket).catch((e) => console.error("whatsapp: cleanup failed:", e instanceof Error ? e.message : e));
  return `${s.url}/storage/v1/object/public/${BUCKET}/${name}`;
}

type Bucket = ReturnType<ReturnType<typeof createClient>["storage"]["from"]>;
async function cleanup(bucket: Bucket) {
  const { data, error } = await bucket.list("", { limit: 1000, sortBy: { column: "created_at", order: "asc" } });
  if (error || !data) return;
  const cutoff = Date.now() - KEEP_DAYS * 86_400_000;
  const old = data.filter((f) => f.created_at && new Date(f.created_at).getTime() < cutoff).map((f) => f.name);
  if (old.length) await bucket.remove(old);
}

const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** One provider call; retried once on a network error (not on an HTTP error answer). */
async function post(form: FormData, key: string) {
  const url = process.env.WABA_API_URL || API_URL;   // WABA_API_URL: tests only (a mock provider)
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { apikey: key }, body: form, signal: AbortSignal.timeout(30_000) });
      const text = (await res.text()).slice(0, 300);
      let ok = res.ok;
      try {
        const j = JSON.parse(text);
        if (j && (j.status === false || /^(error|fail|failed)$/i.test(String(j.status ?? "")))) ok = false;
      } catch { /* not JSON: keep the HTTP status */ }
      return { ok, text: `${res.status} ${text}` };
    } catch (err) {
      if (attempt >= 2) throw err;
    }
  }
}

/** Sends a template to every number (max 100 per call). Returns the status line for the log. */
async function deliver(p: WaPayload) {
  const msg = BODIES[p.report](p.vars);
  const missing = waMissing();
  if (missing.length) {
    console.log(`whatsapp dry-run (${missing.join(", ")} not set): template=${p.template} recipients=${p.numbers.length} calls=${chunks(p.numbers, BATCH).length} msg="${msg}"`);
    return { status: "dry-run", response: `Not sent: ${missing.join(", ")} not set`, error: null as string | null };
  }
  const mediaUrl = await imageUrl(p);
  const key = process.env.WABA_API_KEY!;
  const results: string[] = [];
  let good = 0, bad = 0, err: string | null = null;
  for (const part of chunks(p.numbers, BATCH)) {
    const f = new FormData();
    f.set("userid", process.env.WABA_USER_ID!); f.set("wabaNumber", process.env.WABA_NUMBER || "919512516886");
    f.set("output", "json"); f.set("sendMethod", "quick"); f.set("mobile", part.join(","));
    f.set("msgType", "media"); f.set("mediaType", "image"); f.set("mediaUrl", mediaUrl);
    f.set("templateName", p.template); f.set("msg", msg);
    try {
      const r = await post(f, key);
      results.push(r.text);
      if (r.ok) good++; else bad++;
      if (!r.ok) console.error(`whatsapp: provider refused a batch of ${part.length}: ${r.text.slice(0, 120)}`);
    } catch (e) {
      bad++; err = e instanceof Error ? e.message : "Network error";
      console.error(`whatsapp: network error after a retry (batch of ${part.length}): ${err}`);
    }
  }
  return { status: bad === 0 ? "sent" : good === 0 ? "failed" : "partial", response: results.join(" | "), error: err };
}

async function finish(auth: string, p: WaPayload) {
  let out: { status: string; response: string | null; error: string | null };
  try { out = await deliver(p); } catch (e) { out = { status: "failed", response: null, error: e instanceof Error ? e.message : "Send failed" }; }
  const { error } = await supabase.rpc("wa_log_result", { p_auth: auth, p_id: p.id, p_status: out.status, p_response: out.response, p_error: out.error });
  if (error) console.error("whatsapp: couldn't log the result:", error.message);
  return out;
}

/** Scheduler: sends the report if it's due and hasn't gone yet today (the database decides). */
export async function runScheduled(report: Report, secret: string) {
  const { data, error } = await supabase.rpc("wa_claim", { p_secret: secret, p_report: report });
  if (error) return { report, error: error.message };
  if (!data) return { report, skipped: "not due, off, no recipients, or already sent" };
  const p = data as WaPayload;
  return { report, recipients: p.numbers.length, ...(await finish(secret, p)) };
}

/** Admin's "Send test to me". */
export async function runTest(report: Report, token: string) {
  const { data, error } = await supabase.rpc("wa_test_claim", { p_token: token, p_report: report });
  if (error) return { code: 403, body: { error: error.message } };
  return { code: 200, body: await finish(token, data as WaPayload) };
}
