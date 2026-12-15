"use client";
// The period picker is not a draft; the appreciation note below keeps one.

import { useEffect, useRef, useState } from "react";
import { Award, Check, Copy, Download, Share2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PrimaryButton, SecondaryButton } from "@/components/ui/button";
import { Select } from "@/components/ui/pickers";
import { Modal, inputCls } from "@/components/ui/modal";
import { EmptyState, ErrorBanner, PageHeader, Skeleton } from "@/components/ui/page";
import { LogoIcon } from "@/components/ui/logo";
import { useToast } from "@/components/ui/toast";
import { useSession } from "@/context/session-context";
import { api, errorMessage } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { DraftForm, useDraft } from "@/lib/drafts";
import { cn } from "@/lib/utils";
import type { PerfAward, PerfReport, PerfRow } from "@/types";
import { RankMove } from "@/components/performance/rank-move";

const COLS = ["Leads", "Calls", "Visit Done", "Walk In Done", "Total Visit Done", "Revisits", "Converted", "Visit Rate %", "Revisit Rate %", "Closure Rate %"] as const;
const BOLD = 4;   // Total Visit Done
const cells = (r: PerfRow) => [r.leads, r.calls, r.visitDone, r.walkIn, r.totalDone, r.revisits, r.converted, r.visitRate, r.revisitRate, r.closureRate];
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The WhatsApp text: title, period, note (if saved), the three awards (skipped at 0) and the leaderboard. */
function shareText(r: PerfReport) {
  const award = (key: PerfAward["key"]) => r.awards.find((a) => a.key === key);
  const closer = award("closer"), visits = award("visits"), rev = award("revisits");
  const awards = [
    closer && `Top Closer: ${closer.name} – ${plural(closer.value, "closure", "closures")}`,
    visits && `Visit Champion: ${visits.name} – ${plural(visits.value, "visit", "visits")} (Total Visit Done)`,
    rev && `Follow-up Star: ${rev.name} – ${plural(rev.value, "revisit", "revisits")}`,
  ].filter(Boolean).join("\n");
  const board = r.rows.map((x) => `${x.rank}. ${x.name} – Conv ${x.converted} · Visits ${x.totalDone} · Revisits ${x.revisits}`).join("\n");
  return [`*Yes2Broker – Fortnight Performance*\n${r.period.label}${r.period.current ? " (so far)" : ""}`, r.note.trim(), awards, `Leaderboard:\n${board}`]
    .filter(Boolean).join("\n\n");
}

/** Performance (Admin): the fortnight report. Every number comes from performance_report (supabase/performance.sql). */
export default function PerformancePage() {
  const { user } = useSession();
  const isAdmin = user?.role === "Admin";
  const [start, setStart] = useState<string | null>(null);
  const rep = useApi(() => (isAdmin ? api.performanceReport(start) : Promise.resolve(null)), [isAdmin, start]);
  const [sharing, setSharing] = useState(false);
  if (!isAdmin) return <EmptyState icon={Award} title="Performance is for Admin" text="Your own fortnight row is on your dashboard." />;
  const d = rep.data;
  return (
    <div className="space-y-4 pb-20">
      <PageHeader title="Performance" subtitle="Fortnight report: 1–15 and 16–month end."
        actions={d && <SecondaryButton onClick={() => setSharing(true)}><Share2 className="h-4 w-4" />Share</SecondaryButton>} />
      {rep.error ? <ErrorBanner message={rep.error} onRetry={rep.reload} /> : !d ? <Skeleton className="h-64" /> : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={d.period.start} onChange={(v) => setStart(v)} ariaLabel="Period"
              options={d.periods.map((p) => ({ value: p.start, label: p.current ? `Current period so far (${p.label})` : p.label }))} />
            <span className="text-xs text-ink-faint">Compared with {d.previous.label}</span>
          </div>
          <NoteBox key={d.period.start} report={d} onSaved={rep.reload} />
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
  const draft = useDraft(`perf-note:${report.period.start}`, note, setNote, { fresh: () => report.note });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try { await api.performanceNoteSave(report.period.start, note); draft.clear(); toast("Note saved."); onSaved(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setSaving(false); }
  };
  return (
    <Card className="p-4">
      <DraftForm draft={draft} className="space-y-2">
        <label className="block text-xs font-medium text-ink-muted" htmlFor="perf-note">Appreciation note for {report.period.label}</label>
        <textarea id="perf-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls}
          placeholder="e.g. Great push this fortnight, team. Keep it going!" />
        <div className="flex justify-end"><PrimaryButton onClick={save} disabled={saving || note === report.note}>{saving ? "Saving…" : "Save note"}</PrimaryButton></div>
      </DraftForm>
    </Card>
  );
}

function PerfTable({ rows }: { rows: PerfRow[] }) {
  if (!rows.length) return <EmptyState icon={Award} title="No active employees" />;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[900px] text-sm" aria-label="Performance">
        <thead><tr className="border-b border-surface-border text-xs font-medium uppercase tracking-wide text-ink-faint">
          <th className="px-3 py-2.5 text-left">#</th><th className="px-3 py-2.5 text-left">Name</th>
          {COLS.map((c, i) => <th key={c} className={cn("px-3 py-2.5 text-right", i === BOLD && "text-ink")}>{c}</th>)}
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-surface-border last:border-0" data-emp={r.id}>
              <td className="whitespace-nowrap px-3 py-2.5 font-semibold tabular-nums"><span data-rank>{r.rank}</span> <RankMove move={r.move} /></td>
              <td className="px-3 py-2.5 font-medium text-ink">{r.name}</td>
              {cells(r).map((v, i) => <td key={COLS[i]} className={cn("px-3 py-2.5 text-right tabular-nums", i === BOLD && "font-bold text-ink")} data-col={COLS[i]}>{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** One landscape image for WhatsApp (logo, title, period, note if saved, the table), daily-report style; plus "Copy text". */
function ShareImage({ report, onClose }: { report: PerfReport; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<Promise<File | null> | null>(null);
  const name = `Y2B_Performance_${report.period.start}.png`;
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
      <div className="overflow-x-auto">
        {/* Landscape and large type, so every column and name reads clearly on a phone. */}
        <div ref={ref} data-share-image className="w-[1200px] space-y-5 bg-white px-8 py-6 text-ink">
          <div className="flex items-center gap-4">
            <LogoIcon size={56} />
            <div>
              <p className="text-2xl font-bold">Fortnight Performance</p>
              <p className="text-lg text-ink-muted">{report.period.label}{report.period.current ? " (so far)" : ""}</p>
            </div>
          </div>
          {report.note.trim() && <p className="whitespace-pre-wrap rounded-xl bg-brand-soft px-4 py-3 text-lg text-ink">{report.note}</p>}
          <table className="w-full overflow-hidden rounded-xl border border-surface-border text-[17px]">
            <thead><tr className="bg-ink text-white">
              <th className="px-3 py-3 text-left font-medium">#</th><th className="px-3 py-3 text-left font-medium">Name</th>
              {["Leads", "Calls", "Visit Done", "Walk In", "Total Visit Done", "Revisits", "Converted", "Visit %", "Revisit %", "Closure %"].map((h, i) =>
                <th key={h} className={cn("px-2 py-3 text-right", i === BOLD ? "font-bold" : "font-medium")}>{h}</th>)}
            </tr></thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.id} className="border-t border-surface-border">
                  <td className="whitespace-nowrap px-3 py-2.5 font-semibold">{r.rank} <RankMove move={r.move} className="text-sm" /></td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-medium">{r.name}</td>
                  {cells(r).map((v, i) => <td key={i} className={cn("px-2 py-2.5 text-right tabular-nums", i === BOLD && "font-bold")}>{v}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-center text-sm text-ink-faint">Yes2Broker · Rank: Converted, then Total Visit Done, then Revisits</p>
        </div>
      </div>
    </Modal>
  );
}
