"use client";

import { useState } from "react";
import { CheckCircle2, ClipboardList, CloudSun, Flame, Trophy, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { time12 } from "@/lib/report-format";
import { dayMonth } from "@/components/reports/hot-clients";
import { OFFICE_TZ, cn, formatDate, initials } from "@/lib/utils";
import type { HotReportBlock, MeetingAnswers, MeetingPerson, SalesReportDetail } from "@/types";
import { AnswerForm } from "@/components/meeting/meeting-parts";
import { AbsentButton, TodoList } from "@/components/meeting/todos";

/*
 * The meeting side panel's "previous day" box: one card, two tabs.
 * Report = the whole previous day report (numbers + MTD, visits, hot & warm clients).
 * Meeting = the previous meeting's answers.
 */

const box = "rounded-2xl bg-white shadow-card";
const muted = "text-ink-muted";
const faint = "text-ink-faint";

function Shimmer({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl bg-surface", className)} />;
}

function SectionHead({ title, count }: { title: string; count?: number }) {
  return (
    <p className="mb-1.5 mt-4 flex items-baseline gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink-muted">
      {title}{count != null && <span className="font-semibold normal-case tracking-normal text-ink-faint">· {count}</span>}
    </p>
  );
}

/** A big number tile with MTD and a funnel bar. */
function BigTile({ label, value, mtd, pct, gold }: { label: string; value: number; mtd: number; pct: number; gold?: boolean }) {
  return (
    <div className={cn("min-w-0 flex-1 rounded-xl px-2.5 pb-2 pt-1.5", gold ? "bg-status-warningBg" : "bg-surface")}>
      <p className={cn("truncate text-[10px]", gold ? "text-status-warning" : muted)}>{label}</p>
      <p className={cn("text-[22px] font-extrabold leading-tight tabular-nums", gold ? "text-status-warning" : "text-ink")}>{value}</p>
      <p className={cn("text-[9.5px] tabular-nums", faint)}>MTD {mtd}</p>
      <div className="mt-1 h-[5px] overflow-hidden rounded-full bg-surface-border">
        <div className={cn("h-full rounded-full", gold ? "bg-status-warning" : "bg-brand")} style={{ width: `${Math.max(value > 0 ? 6 : 0, Math.min(100, pct))}%` }} />
      </div>
    </div>
  );
}

function SmallTile({ label, value, sub }: { label: string; value: React.ReactNode; sub: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface px-2.5 py-1.5">
      <p className={cn("truncate text-[10px]", muted)}>{label}</p>
      <p className="truncate text-sm font-bold tabular-nums text-ink">{value}</p>
      <p className={cn("truncate text-[9.5px] tabular-nums", faint)}>{sub}</p>
    </div>
  );
}

/** "26 Dec" or "7:42 pm", office time. */
const filedAt = (iso: string, part: "day" | "time") => new Date(iso).toLocaleString("en-IN", part === "day"
  ? { timeZone: OFFICE_TZ, day: "numeric", month: "short" }
  : { timeZone: OFFICE_TZ, hour: "numeric", minute: "2-digit", hour12: true }).replace(/\s?(AM|PM)$/i, (m) => m.toLowerCase());

function statusChip(v: { status: string; rescheduleDate: string | null }) {
  if (v.status === "Pending" && v.rescheduleDate) return { label: `Moved to ${dayMonth(v.rescheduleDate)}`, cls: "bg-brand-soft text-brand" };
  if (v.status === "Done") return { label: "Done", cls: "bg-status-successBg text-status-success" };
  if (v.status === "Pending") return { label: "Pending", cls: "bg-status-neutralBg text-ink-muted" };
  return { label: v.status, cls: "bg-status-dangerBg text-status-danger" };
}

/** Hot & warm clients, compact version of the report's table. */
function HotList({ hot, reportDate }: { hot: HotReportBlock | null | undefined; reportDate: string }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!hot || (!hot.active.length && !hot.won.length && !hot.lost.length)) return null;
  const groups = (["Hot", "Warm"] as const).map((t) => ({
    t, rows: hot.active.filter((c) => (c.temperature ?? "Hot") === t).sort((a, b) => a.expectedDate.localeCompare(b.expectedDate) || a.name.localeCompare(b.name)),
  })).filter((g) => g.rows.length);
  const named = (l: { name: string; project: string }[]) => l.map((c) => (c.project ? `${c.name} (${c.project})` : c.name)).join(", ");
  let n = 0;
  return (
    <div data-hot>
      <SectionHead title="Hot & warm clients" count={hot.active.length} />
      {groups.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-surface-border">
          {groups.map((g) => (
            <div key={g.t}>
              <p className={cn("flex items-center gap-1.5 px-2.5 py-1.5 text-[10.5px] font-extrabold tracking-[0.06em]", g.t === "Hot" ? "bg-orange-50 text-orange-700" : "bg-amber-50 text-amber-700")}>
                {g.t === "Hot" ? <Flame className="h-3.5 w-3.5" /> : <CloudSun className="h-3.5 w-3.5" />}{g.t.toUpperCase()} · {g.rows.length}
              </p>
              {g.rows.map((c) => {
                const i = n++;
                const late = c.expectedDate < reportDate;
                return (
                  <button key={i} type="button" onClick={() => setOpen(open === i ? null : i)} className="block w-full border-t border-surface-border px-2.5 py-2 text-left hover:bg-surface/60" data-hot-row={c.name}>
                    <span className="flex items-baseline gap-2">
                      <b className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink">{c.name}</b>
                      {c.project && <span className={cn("max-w-[42%] truncate text-[11px]", muted)}>{c.project}</span>}
                      <span className={cn("shrink-0 text-[11px] tabular-nums", late ? "font-bold text-status-danger" : muted)}>{dayMonth(c.expectedDate)}{late ? " · overdue" : ""}</span>
                    </span>
                    {c.remarks && <span className={cn("mt-0.5 block text-[11px] leading-snug", muted, open === i ? "whitespace-pre-wrap break-words" : "truncate")}>{c.remarks}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {(hot.won.length > 0 || hot.lost.length > 0) && (
        <div className={cn("mt-2 space-y-1 text-[11.5px] leading-snug", muted)}>
          {hot.won.length > 0 && <p className="flex items-start gap-1.5"><CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0 text-status-success" /><span><b className="font-semibold text-ink">Booked:</b> {named(hot.won)}</span></p>}
          {hot.lost.length > 0 && <p className="flex items-start gap-1.5"><XCircle className="mt-px h-3.5 w-3.5 shrink-0 text-ink-faint" /><span><b className="font-semibold text-ink">Not interested:</b> {named(hot.lost)}</span></p>}
        </div>
      )}
    </div>
  );
}

/** The whole report. */
function ReportPanel({ id }: { id: string }) {
  const q = useApi(() => api.meetingReport(id), [id]);
  if (q.error) return <p className="py-2 text-xs text-status-danger">{q.error}</p>;
  const r = q.data;
  if (!r) return <div className="space-y-2"><Shimmer className="h-[88px]" /><Shimmer className="h-28" /><Shimmer className="h-24" /></div>;
  return <ReportBody r={r} />;
}

function ReportBody({ r }: { r: SalesReportDetail & { hot: HotReportBlock | null } }) {
  const t = r.today, m = r.mtd;
  const sole = r.type === "Sole Selling";
  const top = Math.max(t.leads, t.positive, t.done, t.tokens, 1);
  const p = (v: number) => (v / top) * 100;
  return (
    <div data-report-panel>
      <div className="mb-2 flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-ink">{r.title}</p>
        {t.tokens > 0 && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gradient-to-r from-[#b7791f] to-[#d69e2e] px-2 py-0.5 text-[10.5px] font-bold text-white" data-token-band>
            <Trophy className="h-3 w-3" />{t.tokens} token{t.tokens === 1 ? "" : "s"}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-1.5 min-[420px]:grid-cols-4">
        <BigTile label="Leads" value={t.leads} mtd={m.leads} pct={p(t.leads)} />
        <BigTile label="Talks" value={t.positive} mtd={m.positive} pct={p(t.positive)} />
        <BigTile label="Visits done" value={t.done} mtd={m.done} pct={p(t.done)} />
        <BigTile label="Tokens" value={t.tokens} mtd={m.tokens} pct={p(t.tokens)} gold />
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5 min-[420px]:grid-cols-3">
        <SmallTile label="Calls" value={t.calls} sub={`MTD ${m.calls}`} />
        <SmallTile label="Visits scheduled" value={t.scheduled} sub={`MTD ${m.scheduled}`} />
        <SmallTile label="Walk-ins" value={t.walkIn} sub={`MTD ${m.walkIn}`} />
        <SmallTile label="Visit conv." value={t.siteVisitConversion} sub={`MTD ${m.siteVisitConversion}`} />
        <SmallTile label="Closure conv." value={t.closureConversion} sub={`MTD ${m.closureConversion}`} />
        <SmallTile label="Filed" value={r.submittedAt ? filedAt(r.submittedAt, "day") : "-"}
          sub={<>{r.submittedAt ? `${filedAt(r.submittedAt, "time")} · ` : ""}{r.filedLate ? <span className="font-semibold text-status-warning">late</span> : "on time"}</>} />
      </div>

      <SectionHead title="Visits done" count={r.doneVisits.length} />
      {r.doneVisits.length ? r.doneVisits.map((v, i) => (
        <p key={i} className="flex items-baseline gap-2 py-[3px] text-[12.5px] text-ink"><span className="min-w-0 flex-1 truncate">{v.client}</span><span className={cn("shrink-0 text-[11px] tabular-nums", muted)}>{v.time ? time12(v.time) : ""}</span></p>
      )) : <p className={cn("text-[11.5px]", faint)}>None</p>}

      {sole && (
        <>
          <SectionHead title="Walk-ins done" count={r.walkIns.length} />
          {r.walkIns.length ? <p className="text-[12.5px] leading-relaxed text-ink">{r.walkIns.join(" · ")}</p> : <p className={cn("text-[11.5px]", faint)}>None</p>}
        </>
      )}

      <SectionHead title="Visits scheduled" count={r.scheduledDetails.length} />
      {r.scheduledDetails.length ? r.scheduledDetails.map((v, i) => {
        const c = statusChip(v);
        return (
          <p key={i} className="flex items-center gap-2 py-[3px] text-[12.5px] text-ink">
            <span className="min-w-0 flex-1 truncate">{v.client}</span>
            <span className={cn("shrink-0 text-[11px] tabular-nums", muted)}>{dayMonth(v.date)}</span>
            <span className={cn("shrink-0 rounded-full px-1.5 text-[10px] font-bold leading-4", c.cls)}>{c.label}</span>
          </p>
        );
      }) : <p className={cn("text-[11.5px]", faint)}>None</p>}

      <HotList hot={r.hot} reportDate={r.date} />
    </div>
  );
}

function MeetingPanel({ a, short }: { a: MeetingAnswers | null; short?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!a) return <p className={cn("py-1 text-[12px]", faint)}>No earlier meeting answers.</p>;
  if (short) return (
    <div data-meeting-card>
      {a.absent && <p className="mb-1 text-[12px] font-semibold text-status-danger">Not attended</p>}
      <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-ink">{a.remarks || <span className={faint}>No remarks.</span>}</p>
    </div>
  );
  const lines = ([["Builder", a.builder_meeting], ["Suggestion", a.suggestion], ["Requirements", a.requirements], ["Remarks", a.remarks]] as [string, string][]);
  return (
    <div data-meeting-card>
      {a.absent && <p className="mb-1 text-[12px] font-semibold text-status-danger">Not attended</p>}
      <div className="mb-2 flex flex-wrap gap-1.5 text-[11px]">
        <span className="rounded-full bg-surface px-2 py-0.5 font-semibold text-ink">Visits {a.visits_today ?? "-"}</span>
        {a.lead_quality && (
          <span className={cn("rounded-full px-2 py-0.5 font-semibold",
            a.lead_quality === "Good" ? "bg-status-successBg text-status-success" : a.lead_quality === "Poor" ? "bg-status-dangerBg text-status-danger" : "bg-status-warningBg text-status-warning")}>Leads {a.lead_quality}</span>
        )}
      </div>
      {a.lead_note && <p className={cn("mb-1 text-[12px] leading-relaxed", muted)}>Lead note: <span className="text-ink">{a.lead_note}</span></p>}
      {lines.map(([label, v]) => (
        <button key={label} type="button" onClick={() => setOpen(open === label ? null : label)} className="block w-full py-[2px] text-left text-[12.5px] leading-relaxed">
          <span className={cn("block", open === label ? "whitespace-pre-wrap break-words" : "truncate")}><span className={muted}>{label}: </span><span className="text-ink">{v || "-"}</span></span>
        </button>
      ))}
    </div>
  );
}

/** One card, Report | Meeting tabs. Grows with its content: the page does the scrolling. */
export function PrevDayBox({ p }: { p: MeetingPerson }) {
  const [tab, setTab] = useState<"report" | "meeting">(p.short ? "meeting" : "report");
  const [pick, setPick] = useState(0);
  const reports = p.prevReports;
  const current = reports[Math.min(pick, reports.length - 1)];
  const tabCls = (on: boolean) => cn("min-w-0 flex-1 truncate rounded-lg py-2 text-[12px] font-semibold transition-colors", on ? "bg-white text-ink shadow-card" : "text-ink-muted hover:text-ink");
  return (
    <section className={cn(box, "p-3")} data-prev-day>
      {p.short ? <p className="text-[12px] font-semibold text-ink-muted" data-section="prev-meeting">Previous meeting{p.prevMeetingDate ? ` · ${dayMonth(p.prevMeetingDate)}` : ""}</p> : (
      <div className="flex gap-1 rounded-xl bg-surface p-[3px]" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "report"} onClick={() => setTab("report")} className={tabCls(tab === "report")} data-section="prev-report">
          Report{p.prevReportDate ? ` · ${dayMonth(p.prevReportDate)}` : ""}
        </button>
        <button type="button" role="tab" aria-selected={tab === "meeting"} onClick={() => setTab("meeting")} className={tabCls(tab === "meeting")} data-section="prev-meeting">
          Meeting{p.prevMeetingDate ? ` · ${dayMonth(p.prevMeetingDate)}` : ""}
        </button>
      </div>
      )}
      <div className="mt-3">
        {tab === "report" ? (
          !current ? <p className={cn("py-1 text-[12px]", faint)}>No report before this day.</p> : (
            <>
              {reports.length > 1 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {reports.map((r, i) => (
                    <button key={r.id} type="button" onClick={() => setPick(i)}
                      className={cn("rounded-full border px-2.5 py-1 text-[11px] font-semibold", i === pick ? "border-brand bg-brand-soft text-brand" : "border-transparent bg-surface text-ink-muted hover:text-ink")}>
                      {r.title.replace(/ Daily Report$/, "").replace(/^Sole Selling – /, "")}
                    </button>
                  ))}
                </div>
              )}
              <ReportPanel key={current.id} id={current.id} />
            </>
          )
        ) : <MeetingPanel a={p.prevAnswers} short={p.short} />}
      </div>
    </section>
  );
}

/** One person: who, the previous day card, today's questions. */
export function RoomPersonDetails({ employeeId, date, onSaved, onAnswered, actions, manage = true }: { employeeId: string; date: string; onSaved?: () => void; /** After "Save answers" (the Meeting tab goes back to the list) */ onAnswered?: () => void; actions?: React.ReactNode; manage?: boolean }) {
  const q = useApi(() => api.meetingPerson(employeeId, date), [employeeId, date]);
  const p = q.data;
  return (
    <div className="space-y-3" data-sidebar="open" aria-label="Person details">
      <div className={cn(box, "flex items-center gap-2.5 px-3 py-2.5")}>
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface text-sm font-semibold text-ink-muted">{p ? initials(p.name) : ""}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink" data-sidebar-name>{p?.name ?? "Loading…"}</p>
          <p className={cn("truncate text-xs", muted)}>{p ? `${p.groups.join(", ")} · ${formatDate(date, { weekday: true })}` : ""}</p>
        </div>
        {actions}
        {p && manage && <AbsentButton absent={!!p.answers?.absent} employeeId={p.id} date={date} onChange={() => { q.reload(); onSaved?.(); }} />}
      </div>
      {!p ? <><Shimmer className="h-72" /><Shimmer className="h-64" /></> : (
        <>
          {p.answers?.absent && <p className="rounded-2xl bg-status-dangerBg px-3 py-2 text-[12.5px] font-medium text-status-danger" data-absent>Marked as not attended today. You can still add remarks and tasks.</p>}
          <PrevDayBox key={p.id} p={p} />
          <TodoList todos={p.todos ?? []} employeeId={p.id} date={date} manage={manage} onChange={() => { q.reload(); onSaved?.(); }} />
          <section className={cn(box, "px-3 pt-3")} data-section="questions">
            <p className="mb-2.5 flex items-center gap-1.5 text-sm font-semibold text-ink"><ClipboardList className="h-4 w-4 text-brand" />{p.short ? "Remarks" : "Today\u2019s questions"}</p>
            <AnswerForm key={`${p.id}:${p.date}`} p={p} onSaved={() => { q.reload(); onSaved?.(); onAnswered?.(); }} />
          </section>
        </>
      )}
    </div>
  );
}
