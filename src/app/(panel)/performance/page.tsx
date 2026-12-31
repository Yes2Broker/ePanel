"use client";
// The period picker is not a draft; the appreciation note below keeps one.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Award, Check, Copy, Download, Share2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { Modal, inputCls } from "@/components/ui/modal";
import { EmptyState, ErrorBanner, PageHeader, Skeleton, Tabs } from "@/components/ui/page";
import { LogoIcon } from "@/components/ui/logo";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { DraftForm, useDraft } from "@/lib/drafts";
import { cn } from "@/lib/utils";
import type { PerfAward, PerfReport, PerfRow } from "@/types";
import { RankMove } from "@/components/performance/rank-move";
import { PERF_BOLD, PERF_COLS, PERF_COL_NAMES, perfCells, perfTotal } from "@/lib/perf-table";
import { CrmSettingsButton, crmWhen } from "@/components/performance/crm-panel";

const COLS = PERF_COLS, COL_NAMES = PERF_COL_NAMES, BOLD = PERF_BOLD, cells = perfCells;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const crmLine = (r: PerfReport) => r.crm && `CRM data as of ${crmWhen(r.crm.asOf)} · ${r.crm.total.toLocaleString("en-IN")} leads`;

/**
 * The WhatsApp text: an appreciation message, not the leaderboard. Every visit number is Site Visits
 * (Visit Done). Lines with a 0 are skipped and nobody with no activity is named.
 */
/** "fortnight" or "month", for the words in the note, text and image. */
const word = (r: PerfReport) => (r.kind === "month" ? "month" : "fortnight");

/**
 * The monthly text: a month-end recap that reads right in a good or a slow month (no "strong",
 * "best" or "outstanding"). Lines with a 0 are skipped; nobody with no activity is named.
 */
function monthText(r: PerfReport) {
  const month = new Date(`${r.period.start}T00:00:00`);
  const name = month.toLocaleString("en-IN", { month: "long" });
  const next = new Date(month.getFullYear(), month.getMonth() + 1, 1).toLocaleString("en-IN", { month: "long" });
  const active = r.rows.filter((x) => x.converted + x.siteVisits + x.revisits > 0);   // rank order
  const sum = (k: "siteVisits" | "revisits" | "converted") => r.rows.reduce((t, x) => t + x[k], 0);
  const team = [plural(sum("siteVisits"), "site visit", "site visits"), plural(sum("revisits"), "revisit", "revisits"), plural(sum("converted"), "closure", "closures")]
    .filter((t) => !t.startsWith("0 ")).join(" · ");
  const star = r.awards.find((a) => a.key === "revisits");
  const first = active[0];
  const lines: string[] = [];
  if (first) {
    const what = [first.siteVisits > 0 && plural(first.siteVisits, "site visit", "site visits"), first.converted > 0 && plural(first.converted, "closure", "closures"),
      !first.siteVisits && !first.converted && plural(first.revisits, "revisit", "revisits")].filter(Boolean).join(" and ");
    lines.push(`*Performer of the Month: ${first.name}* – ${what} in ${name}. Well done!`);
  }
  if (team) lines.push(`Team in ${name}: ${team}`);
  if (active.length >= 3) lines.push(`Top 3: ${active.slice(0, 3).map((x) => `*${x.name}*`).join(", ")}`);
  if (star && star.value > 0) lines.push(`*Follow-up Star of the Month: ${star.name}* – ${plural(star.value, "revisit", "revisits")}.`);
  return [`*Yes2Broker – ${r.period.label} Monthly Report*`, r.note.trim(), ...lines,
    `Thank you for your effort in ${name}, team. Every visit brings us closer to the next booking. Let's give ${next} our best!`]
    .filter(Boolean).join("\n\n");
}

function shareText(r: PerfReport) {
  if (r.kind === "month") return monthText(r);
  const active = r.rows.filter((x) => x.converted + x.siteVisits + x.revisits > 0);   // rows come in rank order
  const [first, ...rest] = active;
  const award = (key: PerfAward["key"]) => r.awards.find((a) => a.key === key);
  const closer = award("closer"), star = award("revisits");
  const lines: string[] = [];
  if (first) {
    const what = [first.siteVisits > 0 && plural(first.siteVisits, "site visit", "site visits"), first.converted > 0 && plural(first.converted, "closure", "closures")]
      .filter(Boolean).join(", and ");
    lines.push(`A big shout-out to *${first.name}* for leading the team this ${word(r)} with ${what}. Great work!`);
  }
  const top = rest.slice(0, 2).map((x) => `*${x.name}*`);
  if (top.length) lines.push(`Well done ${top.join(" and ")} for a strong effort in the top 3.`);
  if (closer && closer.value > 0 && closer.id !== first?.id) lines.push(`Congratulations *${closer.name}* on ${plural(closer.value, "closure", "closures")}!`);
  if (star && star.value > 0) lines.push(`*${star.name}* – excellent follow-ups with ${plural(star.value, "revisit", "revisits")}.`);
  // Every paragraph separated by one blank line; skipped lines leave no gap.
  return [`*Yes2Broker – ${r.kind === "month" ? "Monthly" : "Fortnight"} Performance*\n${r.period.label}`, r.note.trim(), ...lines,
    `Every visit brings us closer to the next booking. Let's keep the momentum going and make the next ${word(r)} even better. Keep it up, team!`]
    .filter(Boolean).join("\n\n");
}

type View = "fortnight" | "month";
const VIEWS = [{ value: "fortnight" as View, label: "Fortnight" }, { value: "month" as View, label: "Monthly" }];

/**
 * Performance (Admin): the fortnight report (1-15, 16-end; performance.sql) and the monthly report
 * (whole month; performance_monthly.sql). Every number comes from the database.
 */
export default function PerformancePage() {
  const { user } = useSession();
  const isAdmin = user?.role === "Admin";
  const [view, setViewState] = useState<View>("fortnight");
  const [start, setStart] = useState<string | null>(null);
  useEffect(() => { if (new URLSearchParams(window.location.search).get("view") === "month") setViewState("month"); }, []);
  const setView = (v: View) => { setViewState(v); setStart(null); window.history.replaceState(null, "", v === "month" ? "?view=month" : window.location.pathname); };
  const rep = useApi(() => (!isAdmin ? Promise.resolve(null) : view === "month" ? api.performanceMonthReport(start) : api.performanceReport(start)), [isAdmin, view, start]);
  const [sharing, setSharing] = useState(false);
  if (!isAdmin) return <EmptyState icon={Award} title="Performance is for Admin" text="Your own fortnight row is on your dashboard." />;
  const d = rep.data;
  return (
    <div className="space-y-4 pt-1 md:space-y-5 md:pt-4 pb-20">
      <PageHeader title="Performance" subtitle={view === "month" ? "Monthly report: the whole month." : "Fortnight report: 1–15 and 16–month end."} />
      <Tabs tabs={VIEWS} value={view} onChange={setView} />
      {/* Own row, so the buttons wrap on a phone instead of squeezing the title. */}
      <div className="flex flex-wrap gap-2">
        <CrmSettingsButton onSaved={rep.reload} />
        {d && <SecondaryButton onClick={() => setSharing(true)}><Share2 className="h-4 w-4" />Share</SecondaryButton>}
      </div>
      {rep.error ? <ErrorBanner message={rep.error} onRetry={rep.reload} /> : !d || (view === "month") !== (d.kind === "month") ? <Skeleton className="h-64" /> : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={d.period.start} onChange={(v) => setStart(v)} ariaLabel="Period"
              options={d.periods.map((p) => ({ value: p.start, label: p.current ? `${d.kind === "month" ? "This month" : "Current period"} so far (${p.label})` : p.label }))} />
            <span className="text-xs text-ink-faint">Compared with {d.previous.label}</span>
            <span className="text-xs text-ink-faint" data-crm-asof>{crmLine(d) ?? "No CRM data uploaded yet"} · <Link href="/lists" className="underline hover:text-ink">upload on the Lists page</Link></span>
          </div>
          <NoteBox key={`${d.kind ?? "f"}:${d.period.start}`} report={d} onSaved={rep.reload} />
          <PerfTable rows={d.rows} />
        </>
      )}
      {sharing && d && <ShareImage report={d} onClose={() => setSharing(false)} />}
    </div>
  );
}

function NoteBox({ report, onSaved }: { report: PerfReport; onSaved: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState(report.note);
  // Drafts: the note being typed stays until saved, Clear, or Ctrl+Shift+R.
  const draft = useDraft(`perf-note:${report.kind === "month" ? "month:" : ""}${report.period.start}`, note, setNote, { fresh: () => report.note });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await (report.kind === "month" ? api.performanceMonthNoteSave(report.period.start, note) : api.performanceNoteSave(report.period.start, note));
      draft.clear(); toast("Note saved."); onSaved();
    }
    catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  return (
    <Card className="p-4">
      <DraftForm draft={draft} className="space-y-2">
        <label className="block text-xs font-medium text-ink-muted" htmlFor="perf-note">Appreciation note for {report.period.label}</label>
        <textarea id="perf-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls}
          placeholder={`e.g. Great push this ${word(report)}, team. Keep it going!`} />
        <div className="flex justify-end"><PrimaryButton onClick={save} disabled={saving || note === report.note}>{saving ? "Saving…" : "Save note"}</PrimaryButton></div>
      </DraftForm>
    </Card>
  );
}

function PerfTable({ rows }: { rows: PerfRow[] }) {
  if (!rows.length) return <EmptyState icon={Award} title="No active Sales employees" />;
  return (
    <>
      {/* Wide screens: the table. Narrow screens: one card per person, so nothing scrolls sideways. */}
      <Card className="hidden lg:block">
        <table className="w-full table-fixed text-[13px]" aria-label="Performance">
          <colgroup><col className="w-12" /><col className="w-36" />{COLS.map((_, i) => <col key={i} />)}</colgroup>
          <thead><tr className="border-b border-surface-border text-[11px] font-medium uppercase leading-tight tracking-wide text-ink-faint">
            <th className="px-2 py-2 text-left align-bottom">#</th><th className="px-2 py-2 text-left align-bottom">Name</th>
            {COLS.map(([a, b], i) => <th key={i} className={cn("px-1.5 py-2 text-right align-bottom", i === BOLD && "text-ink")}>{a}{b && <><br />{b}</>}</th>)}
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-surface-border last:border-0" data-emp={r.id}>
                <td className="whitespace-nowrap px-2 py-2 font-semibold tabular-nums"><span data-rank>{r.rank}</span> <RankMove move={r.move} /></td>
                <td className="truncate px-2 py-2 font-medium text-ink" title={r.name}>{r.name}</td>
                {cells(r).map((v, i) => <td key={i} className={cn("px-1.5 py-2 text-right tabular-nums", i === BOLD && "font-bold text-ink")} data-col={COL_NAMES[i]}>{v}</td>)}
              </tr>
            ))}
            <tr className="border-t-2 border-surface-border bg-surface font-bold text-ink" data-total>
              <td className="px-2 py-2" /><td className="px-2 py-2">Total</td>
              {cells(perfTotal(rows)).map((v, i) => <td key={i} className="px-1.5 py-2 text-right tabular-nums" data-col={COL_NAMES[i]}>{v}</td>)}
            </tr>
          </tbody>
        </table>
      </Card>
      <div className="space-y-2 lg:hidden" aria-label="Performance">
        {rows.map((r) => (
          <div key={r.id} className="rounded-card border border-surface-border bg-white p-3 shadow-card" data-emp-card={r.id}>
            <p className="flex items-center gap-2 text-sm font-semibold text-ink"><span className="tabular-nums">#{r.rank}</span><RankMove move={r.move} /><span className="truncate">{r.name}</span></p>
            <dl className="mt-2 grid grid-cols-4 gap-x-2 gap-y-1.5 sm:grid-cols-7">
              {cells(r).map((v, i) => (
                <div key={i} className="min-w-0 text-right"><dt className="truncate text-[10px] text-ink-faint">{COL_NAMES[i]}</dt>
                  <dd className={cn("text-[13px] tabular-nums", i === BOLD ? "font-bold text-ink" : "font-medium")}>{v}</dd></div>
              ))}
            </dl>
          </div>
        ))}
        <div className="rounded-card border border-surface-border bg-surface p-3 shadow-card" data-total-card>
          <p className="text-sm font-bold text-ink">Team total</p>
          <dl className="mt-2 grid grid-cols-4 gap-x-2 gap-y-1.5 sm:grid-cols-7">
            {cells(perfTotal(rows)).map((v, i) => (
              <div key={i} className="min-w-0 text-right"><dt className="truncate text-[10px] text-ink-faint">{COL_NAMES[i]}</dt>
                <dd className="text-[13px] font-bold tabular-nums text-ink">{v}</dd></div>
            ))}
          </dl>
        </div>
      </div>
    </>
  );
}

/** One landscape image for WhatsApp (logo, title, period, note if saved, the table), daily-report style; plus "Copy text". */
function ShareImage({ report, onClose }: { report: PerfReport; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<Promise<File | null> | null>(null);
  const name = `Y2B_Performance_${report.kind === "month" ? `Month_${report.period.start.slice(0, 7)}` : report.period.start}.png`;
  const render = () => {
    if (!fileRef.current) fileRef.current = (async () => {
      if (!ref.current) return null;
      const { toBlob } = await import("html-to-image");
      await document.fonts?.ready;
      const blob = await toBlob(ref.current, { pixelRatio: 2, backgroundColor: "#ffffff", cacheBust: true });
      return blob ? new File([blob], name, { type: "image/png" }) : null;
    })().catch(() => null);
    return fileRef.current;
  };
  // Phones need the image ready before the tap (share sheet), so draw it as soon as the preview shows.
  useEffect(() => { const t = window.setTimeout(render, 300); return () => window.clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const download = async () => {
    setBusy(true);
    try {
      const file = await render();
      if (!file) return toast("Couldn't make the image.", "error");
      if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: `Performance ${report.period.label}` }); return; }
        catch (e) { if ((e as Error).name === "AbortError") return; }
      }
      const url = URL.createObjectURL(file); const a = document.createElement("a"); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } finally { setBusy(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(shareText(report)); setCopied(true); window.setTimeout(() => setCopied(false), 2500); }
    catch { toast("Couldn't copy on this device.", "error"); }
  };
  return (
    <Modal open onClose={onClose} title="Share Performance" size="lg"
      footer={<div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onClose}>Close</SecondaryButton>
        <SecondaryButton onClick={copy} aria-live="polite">{copied ? <><Check className="h-4 w-4" />Copied</> : <><Copy className="h-4 w-4" />Copy text</>}</SecondaryButton>
        <PrimaryButton onClick={download} disabled={busy}><Download className="h-4 w-4" />{busy ? "Preparing…" : "Download"}</PrimaryButton>
      </div>}>
      <FitWidth width={1200}>
        {/* Landscape and large type, so every column and name reads clearly on a phone. */}
        <div ref={ref} data-share-image className="w-[1200px] space-y-5 bg-white px-7 py-6 text-ink">
          <div className="flex items-center gap-4">
            <LogoIcon size={56} />
            <div>
              <p className="text-2xl font-bold">{report.kind === "month" ? "Monthly" : "Fortnight"} Performance</p>
              <p className="text-lg text-ink-muted">{report.period.label}</p>
            </div>
          </div>
          {report.note.trim() && <p className="whitespace-pre-wrap rounded-xl bg-brand-soft px-4 py-3 text-lg text-ink">{report.note}</p>}
          <table className="w-full overflow-hidden rounded-xl border border-surface-border text-[16px]">
            <thead><tr className="bg-ink text-[14px] leading-tight text-white">
              <th className="px-2 py-2.5 text-left align-bottom font-medium">#</th><th className="px-2 py-2.5 text-left align-bottom font-medium">Name</th>
              {COLS.map(([a, b], i) =>
                <th key={i} className={cn("px-1.5 py-2.5 text-right align-bottom", i === BOLD ? "font-bold" : "font-medium")}>{a}{b && <><br />{b}</>}</th>)}
            </tr></thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.id} className="border-t border-surface-border">
                  <td className="whitespace-nowrap px-2 py-2 font-semibold">{r.rank} <RankMove move={r.move} className="text-sm" /></td>
                  <td className="whitespace-nowrap px-2 py-2 font-medium">{r.name}</td>
                  {cells(r).map((v, i) => <td key={i} className={cn("px-1.5 py-2 text-right tabular-nums", i === BOLD && "font-bold")}>{v}</td>)}
                </tr>
              ))}
              {report.rows.length > 0 && (
                <tr className="border-t-2 border-surface-border bg-surface font-bold" data-total>
                  <td className="px-2 py-2" /><td className="whitespace-nowrap px-2 py-2">Total</td>
                  {cells(perfTotal(report.rows)).map((v, i) => <td key={i} className="px-1.5 py-2 text-right tabular-nums">{v}</td>)}
                </tr>
              )}
            </tbody>
          </table>
          <p className="text-center text-sm text-ink-faint">Yes2Broker · Rank: Converted, Site Visits, Revisits, Hot Clients, Calls, Active Leads, Name{report.crm ? ` · ${crmLine(report)}` : ""}</p>
        </div>
      </FitWidth>
    </Modal>
  );
}

/** Shows a fixed-width block scaled down to the space available (no sideways scroll); the image itself keeps its size. */
function FitWidth({ width, children }: { width: number; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 1, height: 0 });
  useEffect(() => {
    const measure = () => {
      if (!box.current || !inner.current) return;
      const scale = Math.min(1, box.current.clientWidth / width);
      setFit({ scale, height: inner.current.offsetHeight * scale });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, [width]);
  return (
    <div ref={box} className="w-full overflow-hidden" style={{ height: fit.height || undefined }}>
      <div ref={inner} style={{ width, transform: `scale(${fit.scale})`, transformOrigin: "top left" }}>{children}</div>
    </div>
  );
}
