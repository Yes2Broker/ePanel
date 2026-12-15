"use client";
// The period picker is not a draft; the appreciation note below keeps one.

import { useEffect, useRef, useState } from "react";
import { Award, MapPin, Percent, Phone, Repeat, Share2, TrendingUp, Trophy } from "lucide-react";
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

const AWARD_ICON: Record<string, typeof Trophy> = { closer: Trophy, visits: MapPin, revisits: Repeat, rate: Percent, calls: Phone, improved: TrendingUp };
const COLS = ["Leads", "Calls", "Visits", "Revisits", "Converted", "Visit Rate %", "Revisit Rate %", "Closure Rate %"] as const;
const cells = (r: PerfRow) => [r.leads, r.calls, r.visits, r.revisits, r.converted, r.visitRate, r.revisitRate, r.closureRate];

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
          <Awards awards={d.awards} />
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

function Awards({ awards }: { awards: PerfAward[] }) {
  if (!awards.length) return <p className="text-sm text-ink-faint">No awards this period yet.</p>;
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" aria-label="Awards">
      {awards.map((a) => {
        const Icon = AWARD_ICON[a.key] ?? Award;
        return (
          <li key={a.key} data-award={a.key}><Card className="h-full p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand"><Icon className="h-3.5 w-3.5" aria-hidden />{a.title}</p>
            <p className="mt-1.5 break-words text-sm font-semibold text-ink">{a.name}</p>
            <p className="text-lg font-bold tabular-nums text-ink">{a.value} <span className="text-xs font-normal text-ink-faint">{a.unit}</span></p>
          </Card></li>
        );
      })}
    </ul>
  );
}

function PerfTable({ rows }: { rows: PerfRow[] }) {
  if (!rows.length) return <EmptyState icon={Award} title="No active employees" />;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm" aria-label="Performance">
        <thead><tr className="border-b border-surface-border text-xs font-medium uppercase tracking-wide text-ink-faint">
          <th className="px-3 py-2.5 text-left">#</th><th className="px-3 py-2.5 text-left">Name</th>
          {COLS.map((c) => <th key={c} className="px-3 py-2.5 text-right">{c}</th>)}
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-surface-border last:border-0" data-emp={r.id}>
              <td className="whitespace-nowrap px-3 py-2.5 font-semibold tabular-nums"><span data-rank>{r.rank}</span> <RankMove move={r.move} /></td>
              <td className="px-3 py-2.5 font-medium text-ink">{r.name}</td>
              {cells(r).map((v, i) => <td key={COLS[i]} className={cn("px-3 py-2.5 text-right tabular-nums", i === 4 && "font-semibold text-ink")}>{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** One clean portrait image (note + awards + table) for WhatsApp, in the daily report image's style. */
function ShareImage({ report, onClose }: { report: PerfReport; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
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
  const share = async () => {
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
  return (
    <Modal open onClose={onClose} title="Share Performance" size="lg"
      footer={<div className="flex justify-end gap-2"><SecondaryButton onClick={onClose}>Close</SecondaryButton><PrimaryButton onClick={share} disabled={busy}><Share2 className="h-4 w-4" />{busy ? "Preparing…" : "Share image"}</PrimaryButton></div>}>
      <div className="overflow-x-auto">
        <div ref={ref} data-share-image className="w-[560px] space-y-4 bg-white px-5 py-4 text-ink">
          <div className="flex items-center gap-3">
            <LogoIcon size={40} />
            <div>
              <p className="text-base font-bold">Fortnight Performance</p>
              <p className="text-sm text-ink-muted">{report.period.label}{report.period.current ? " (so far)" : ""}</p>
            </div>
          </div>
          {report.note && <p className="whitespace-pre-wrap rounded-xl bg-brand-soft px-3 py-2 text-sm text-ink">{report.note}</p>}
          {report.awards.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {report.awards.map((a) => (
                <div key={a.key} className="rounded-xl border border-surface-border px-2.5 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-brand">{a.title}</p>
                  <p className="truncate text-sm font-semibold">{a.name}</p>
                  <p className="text-sm font-bold tabular-nums">{a.value} <span className="text-[10px] font-normal text-ink-faint">{a.unit}</span></p>
                </div>
              ))}
            </div>
          )}
          <table className="w-full overflow-hidden rounded-xl border border-surface-border text-[11px]">
            <thead><tr className="bg-ink text-white">
              <th className="px-1.5 py-1.5 text-left font-medium">#</th><th className="px-1.5 py-1.5 text-left font-medium">Name</th>
              {["Leads", "Calls", "Visits", "Revisits", "Conv.", "Visit %", "Revisit %", "Closure %"].map((h) => <th key={h} className="px-1 py-1.5 text-right font-medium">{h}</th>)}
            </tr></thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.id} className="border-t border-surface-border">
                  <td className="whitespace-nowrap px-1.5 py-1.5 font-semibold">{r.rank} <RankMove move={r.move} className="text-[10px]" /></td>
                  <td className="px-1.5 py-1.5 font-medium">{r.name}</td>
                  {cells(r).map((v, i) => <td key={i} className={cn("px-1 py-1.5 text-right tabular-nums", i === 4 && "font-bold")}>{v}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-center text-[10px] text-ink-faint">Yes2Broker · Rank: Converted, then Visits, then Revisits</p>
        </div>
      </div>
    </Modal>
  );
}
