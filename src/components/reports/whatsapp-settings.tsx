"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, MessageCircle, Send } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton, Toggle } from "@/components/ui/button";
import { ErrorBanner, Loading } from "@/components/ui/page";
import { inputCls } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { ChipsInput } from "@/components/site-visits/fields";
import { api, errorMessage, getSessionToken } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { DraftForm, useDraft } from "@/lib/drafts";
import type { ListItem, WaSettings, WaSettingsForm } from "@/types";

type Report = "daily" | "fortnight";
type Form = Omit<WaSettingsForm, "dailyOn" | "fortnightOn" | "dailyNumbers" | "fortnightNumbers"> & { dailyNumbers: string; fortnightNumbers: string };
const toForm = (d: WaSettings): Form => ({
  dailyTemplate: d.dailyTemplate, fortnightTemplate: d.fortnightTemplate, dailyEmployees: d.dailyEmployees, fortnightEmployees: d.fortnightEmployees,
  dailyNumbers: d.dailyNumbers.join("\n"), fortnightNumbers: d.fortnightNumbers.join("\n"),
});
const split = (t: string) => t.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
/** A 10-digit Indian mobile ("+91", "0" and spaces allowed). Same rule as the database. */
export const validMobile = (t: string) => /^[6-9]\d{9}$/.test(t.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, ""));
const META: Record<Report, { title: string; text: string }> = {
  daily: { title: "Daily report", text: "Every day right after the 10 PM email: the team's daily table." },
  fortnight: { title: "Fortnight report", text: "On the 15th and the month's last day at 10:05 PM: the Performance image for the fortnight that just ended." },
};

/** Admin: the WhatsApp reports (Daily Reports > WhatsApp). Sending happens on the server only. */
export function WhatsAppSettings() {
  const toast = useToast();
  const s = useApi(() => api.waSettingsGet());
  const [status, setStatus] = useState<{ configured: boolean; missing: string[] } | null>(null);
  useEffect(() => {
    fetch("/api/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: getSessionToken(), action: "status" }) })
      .then((r) => r.json()).then((b) => b.error ? null : setStatus(b)).catch(() => null);
  }, []);
  const [form, setForm] = useState<Form | null>(null);
  const fresh = useRef<Form | null>(null);
  useEffect(() => { if (s.data) { fresh.current = toForm(s.data); setForm((f) => f ?? fresh.current); } }, [s.data]);
  // Drafts: recipients and template names being typed stay until saved, Clear, or Ctrl+Shift+R.
  const draft = useDraft(form ? "whatsapp-settings" : null, form, setForm, { fresh: () => fresh.current });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<Report | null>(null);

  const payload = (d: WaSettings, f: Form | null, over: Partial<WaSettingsForm> = {}): WaSettingsForm => ({
    dailyOn: d.dailyOn, fortnightOn: d.fortnightOn,
    ...(f ? { ...f, dailyNumbers: split(f.dailyNumbers), fortnightNumbers: split(f.fortnightNumbers) } : {
      dailyTemplate: d.dailyTemplate, fortnightTemplate: d.fortnightTemplate, dailyEmployees: d.dailyEmployees, fortnightEmployees: d.fortnightEmployees,
      dailyNumbers: d.dailyNumbers, fortnightNumbers: d.fortnightNumbers }),
    ...over,
  });
  const bad = form ? [...split(form.dailyNumbers), ...split(form.fortnightNumbers)].filter((n) => !validMobile(n)) : [];
  const save = async () => {
    if (!s.data || !form) return;
    if (bad.length) return toast(`Not a 10-digit Indian mobile: ${bad.join(", ")}`, "error");
    setSaving(true);
    try { await api.waSettingsSave(payload(s.data, form)); draft.clear(); setForm(null); s.reload(); toast("WhatsApp settings saved."); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  // The switches save on click, with the saved recipients (not the ones being typed).
  const toggle = async (key: "dailyOn" | "fortnightOn", v: boolean) => {
    if (!s.data) return;
    try { await api.waSettingsSave(payload(s.data, null, { [key]: v })); s.setData({ ...s.data, [key]: v }); toast(v ? "Switched on." : "Switched off."); }
    catch (e) { toast(errorMessage(e), "error"); }
  };
  const test = async (report: Report) => {
    setTesting(report);
    try {
      const res = await fetch("/api/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: getSessionToken(), action: "test", report }) });
      const b = await res.json();
      if (!res.ok || b.error) throw new Error(b.error || "Send failed");
      toast(b.status === "dry-run" ? "Dry run: WhatsApp not configured, nothing sent." : b.status === "sent" ? "Test sent to your mobile." : `Test ${b.status}.`, b.status === "sent" || b.status === "dry-run" ? undefined : "error");
      s.reload();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setTesting(null); }
  };

  if (s.error) return <ErrorBanner message={s.error} onRetry={s.reload} />;
  if (!s.data || !form) return <Loading />;
  const d = s.data;
  const people = d.people.map((p) => ({ id: p.id, name: p.hasMobile ? p.name : `${p.name} (no mobile)` })) as unknown as ListItem[];
  return (
    <div className="max-w-2xl space-y-4">
      {status && !status.configured && (
        <p className="flex items-start gap-2 rounded-xl bg-status-warningBg px-3 py-2 text-sm text-status-warning" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />WhatsApp not configured: add {status.missing.join(" and ")} in Vercel. Until then sends are a dry run (logged, not sent).
        </p>
      )}
      <DraftForm draft={draft} className="space-y-4">
        {(["daily", "fortnight"] as const).map((r) => (
          <div key={r} className="space-y-3 rounded-card border border-surface-border bg-white p-4 shadow-card sm:p-5" data-wa-report={r}>
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2"><MessageCircle className="h-4 w-4 text-ink-muted" /><h3 className="text-sm font-semibold text-ink">{META[r].title}</h3></div>
                <p className="mt-1 text-sm text-ink-faint">{META[r].text}</p>
              </div>
              <Toggle checked={r === "daily" ? d.dailyOn : d.fortnightOn} onChange={(v) => toggle(r === "daily" ? "dailyOn" : "fortnightOn", v)} label={`${META[r].title} on WhatsApp`} />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-muted" htmlFor={`wa-${r}-tpl`}>Template name</label>
              <input id={`wa-${r}-tpl`} className={inputCls} value={r === "daily" ? form.dailyTemplate : form.fortnightTemplate}
                onChange={(e) => setForm({ ...form, [r === "daily" ? "dailyTemplate" : "fortnightTemplate"]: e.target.value })} />
            </div>
            <div>
              <p className="text-xs font-medium text-ink-muted">Employees (their mobile)</p>
              <ChipsInput label={`${META[r].title} employees`} placeholder="Search employees" options={people}
                value={r === "daily" ? form.dailyEmployees : form.fortnightEmployees}
                onChange={(v) => setForm({ ...form, [r === "daily" ? "dailyEmployees" : "fortnightEmployees"]: v })} />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-muted" htmlFor={`wa-${r}-nums`}>Extra numbers (10-digit mobiles, one per line)</label>
              <textarea id={`wa-${r}-nums`} rows={3} className={`${inputCls} font-mono`} value={r === "daily" ? form.dailyNumbers : form.fortnightNumbers}
                onChange={(e) => setForm({ ...form, [r === "daily" ? "dailyNumbers" : "fortnightNumbers"]: e.target.value })} />
            </div>
            <SecondaryButton onClick={() => test(r)} disabled={!!testing || !d.myMobile}>
              <Send className="h-3.5 w-3.5" />{testing === r ? "Sending…" : "Send test to me"}
            </SecondaryButton>
            {!d.myMobile && <p className="text-xs text-ink-faint">Add your mobile to your profile to send a test.</p>}
          </div>
        ))}
        {bad.length > 0 && <p className="text-sm text-status-danger" role="alert">Not a 10-digit Indian mobile: {bad.join(", ")}</p>}
        <PrimaryButton onClick={save} disabled={saving || bad.length > 0}>{saving ? "Saving…" : "Save WhatsApp settings"}</PrimaryButton>
      </DraftForm>
      <Card className="p-4 sm:p-5">
        <h3 className="mb-2 text-sm font-semibold text-ink">Send log (last 30)</h3>
        {d.log.length === 0 ? <p className="text-sm text-ink-faint">Nothing sent yet.</p> : (
          <ul className="divide-y divide-surface-border text-sm" aria-label="WhatsApp send log">
            {d.log.map((l) => (
              <li key={l.id} className="py-2" data-wa-log={l.status}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-ink">{l.report === "daily" ? "Daily" : "Fortnight"}{l.kind === "test" ? " (test)" : ""} · {l.recipients} recipient{l.recipients === 1 ? "" : "s"}</span>
                  <span className="text-xs text-ink-faint">{new Date(l.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })}</span>
                </div>
                <p className="text-xs"><b className={l.status === "sent" ? "text-status-success" : l.status === "dry-run" || l.status === "sending" ? "text-ink-muted" : "text-status-danger"}>{l.status}</b>
                  {l.response && <span className="break-all text-ink-faint"> · {l.response}</span>}</p>
                {l.error && <p className="text-xs text-status-danger">{l.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
